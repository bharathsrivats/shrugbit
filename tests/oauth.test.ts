// OAuth 2.1 for apps that connect to a vault on a cloud server.
// Graded on what an attacker would try: codes and tokens used by the wrong app, at the wrong address, twice, late or after
// revocation; requests that try to bounce the person to an address nobody registered; a page in a frame; a stolen refresh
// token; an address that points back into the server's own network. And on what the person expects: the app reads exactly
// what they picked on the consent page, and nothing works until they have signed in.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { SUBS } from '../src/context/silo.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { encryptVault, lock, readTextIfExists, writeText } from '../src/secure/vault-fs.js';
import { createGrant, loadGrants, revokeGrant } from '../src/connect/grants.js';
import { presetInput } from '../src/connect/presets.js';
import { CIMD_CACHE_MAX, Codes, cimdCacheSize, fetchPublicJson, isPublicAddress, issueTokens, resolveClient, s256 } from '../src/connect/oauth.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { renderLogin } from '../src/ui/vault.js';
import { spoofWarning } from '../src/ui/oauth.js';
import { freePort } from './helpers/ports.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-oauth-'));
const PASS = 'oauth test passphrase, long enough';
const PUBLIC = 'https://vault.example.com';
const RESOURCE = `${PUBLIC}/mcp`;
const CB = 'https://claude.ai/api/mcp/auth_callback';
const WORK = 'Planted work line: the release train leaves every second Tuesday.';
const HOBBY = 'Planted hobby line: bouldering at the Castle gym on Thursdays.';
let ui: http.Server;
let mcp: http.Server;
let port = 0;
let mcpPort = 0;
let cookie = '';


type Res = { status: number; headers: http.IncomingHttpHeaders; text: string; json: () => any };
/** A request as the HTTPS proxy forwards it: to this machine, with the public Host. Browser calls carry the Origin. */
function req(method: string, p: string, o: { to?: number; host?: string; origin?: string | null; cookie?: string; body?: unknown; form?: Record<string, string>; auth?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    let body: string | undefined;
    const headers: Record<string, string> = { Host: o.host ?? 'vault.example.com' };
    if (o.origin) headers.Origin = o.origin;
    if (o.cookie) headers.Cookie = o.cookie;
    if (o.auth) headers.Authorization = o.auth;
    if (o.form) { body = new URLSearchParams(o.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (o.body !== undefined) { body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
    if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port: o.to ?? port, method, path: p, headers }, res => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', c => { t += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t, json: () => JSON.parse(t) }));
    });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}
const browser = { origin: PUBLIC };
const verifierPair = () => { const v = randomBytes(32).toString('base64url'); return { verifier: v, challenge: s256(v) }; };

async function register(redirect_uris: string[] = [CB], extra: Record<string, unknown> = {}): Promise<string> {
  const r = await req('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris, ...extra } });
  expect(r.status).toBe(201);
  return r.json().client_id;
}
function authorizeQuery(clientId: string, challenge: string, over: Record<string, string> = {}): Record<string, string> {
  return { response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-123', resource: RESOURCE, ...over };
}
const qs = (q: Record<string, string>) => new URLSearchParams(q).toString();

/** The whole sign-in as the app and the person do it: register, consent, code, tokens. */
async function connect(preset: string, over: Record<string, string> = {}): Promise<{ clientId: string; tokens: any; verifier: string; redirect: URL }> {
  const clientId = over.client_id ?? await register(over.redirect_uri ? [over.redirect_uri] : [CB]);
  const { verifier, challenge } = verifierPair();
  const q = authorizeQuery(clientId, challenge, over);
  const page = await req('GET', `/oauth/authorize?${qs(q)}`, { cookie });
  expect(page.status).toBe(200);
  const d = await req('POST', '/oauth/authorize/decide', { cookie, ...browser, body: { ...q, allow: true, preset, secret: PASS } });
  expect(d.status).toBe(200);
  const redirect = new URL(d.json().redirect);
  const t = await req('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code: redirect.searchParams.get('code')!, client_id: clientId, redirect_uri: q.redirect_uri, code_verifier: verifier, resource: RESOURCE } });
  expect(t.status).toBe(200);
  return { clientId, tokens: t.json(), verifier, redirect };
}

let rpcId = 0;
const rpc = (token: string, method: string, params: Record<string, unknown> = {}) => req('POST', '/mcp', { to: mcpPort, auth: `Bearer ${token}`, body: { jsonrpc: '2.0', id: ++rpcId, method, params } });
async function context(token: string): Promise<string> {
  const r = await rpc(token, 'tools/call', { name: 'get_context', arguments: {} });
  expect(r.status).toBe(200);
  return JSON.stringify(r.json());
}

beforeAll(async () => {
  resetRateLimits();
  addItem({ kind: 'note', text: WORK, share: 'personal' }, root);
  addItem({ kind: 'note', text: HOBBY, share: 'personal' }, root);
  // Filed by the person, so they are shared whatever a sorter would think: one in an area every preset reads, one only some do.
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.text === WORK) recordUser(root, a.file.id, s.key, { silo: 'work', sub: SUBS.work[0] });
    if (s.text === HOBBY) recordUser(root, a.file.id, s.key, { silo: 'interests', sub: SUBS.interests[0] });
  }
  encryptVault(root, { keychain: false, passphrase: PASS });
  lock(root);
  port = await freePort();
  mcpPort = await freePort();
  ui = createUiServer({ port, mcpPort, root, publicUrl: PUBLIC });
  mcp = createMcpHttpServer({ port: mcpPort, root, publicUrl: PUBLIC });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  await new Promise<void>(r => mcp.listen(mcpPort, '127.0.0.1', () => r()));
}, 120_000);
afterAll(() => { ui?.close(); mcp?.close(); });

describe('before the owner signs in', () => {
  it('apps are told the vault is locked and where its owner opens it', async () => {
    const r = await req('POST', '/mcp', { to: mcpPort, body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
    expect(r.status).toBe(503);
    expect(r.json().error.message).toContain(`signing in at ${PUBLIC}`);
    // A browser page is refused as such even while the vault (and so the access log) is locked: 403, not a server error.
    expect((await req('POST', '/mcp', { to: mcpPort, origin: 'https://evil.example', body: { jsonrpc: '2.0', id: 1, method: 'ping' } })).status).toBe(403);
  });
  it('the owner signs in with the vault passphrase, which also opens the vault', async () => {
    const ok = await req('POST', '/login', { ...browser, body: { secret: PASS } });
    expect(ok.status).toBe(200);
    cookie = String(ok.headers['set-cookie']?.[0] ?? '').split(';')[0];
    expect(cookie).toMatch(/^shrugbit_session=/);
  });
});

describe('discovery', () => {
  it('the MCP endpoint points apps at the sign-in metadata; a bad token is named as such', async () => {
    const none = await req('POST', '/mcp', { to: mcpPort, body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
    expect(none.status).toBe(401);
    expect(none.headers['www-authenticate']).toBe(`Bearer resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource"`);
    const bad = await rpc(`sbo_${'A'.repeat(43)}`, 'ping');
    expect(bad.status).toBe(401);
    expect(bad.headers['www-authenticate']).toContain('error="invalid_token"');
  });
  it('protected-resource metadata (RFC 9728) at both addresses clients try', async () => {
    for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const r = await req('GET', p);
      expect(r.status).toBe(200);
      expect(r.json()).toMatchObject({ resource: RESOURCE, authorization_servers: [PUBLIC] });
    }
  });
  it('authorization-server metadata (RFC 8414): public clients, PKCE S256 only, client id documents, iss on the redirect', async () => {
    const r = await req('GET', '/.well-known/oauth-authorization-server');
    expect(r.status).toBe(200);
    const m = r.json();
    expect(m.issuer).toBe(PUBLIC);
    expect(m.authorization_endpoint).toBe(`${PUBLIC}/oauth/authorize`);
    expect(m.token_endpoint).toBe(`${PUBLIC}/oauth/token`);
    expect(m.registration_endpoint).toBe(`${PUBLIC}/oauth/register`);
    expect(m.code_challenge_methods_supported).toEqual(['S256']);
    expect(m.token_endpoint_auth_methods_supported).toEqual(['none']);
    expect(m.client_id_metadata_document_supported).toBe(true);
    expect(m.authorization_response_iss_parameter_supported).toBe(true);
    expect(m.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
  });
  it('another host is refused even for the open endpoints', async () => {
    expect((await req('GET', '/.well-known/oauth-authorization-server', { host: 'evil.example' })).status).toBe(421);
    expect((await req('POST', '/oauth/token', { host: 'evil.example', form: { grant_type: 'refresh_token' } })).status).toBe(421);
  });
});

describe('registration', () => {
  it('a public client with https or loopback addresses registers', async () => {
    const r = await req('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris: [CB, 'http://127.0.0.1:33418/callback'] } });
    expect(r.status).toBe(201);
    const c = r.json();
    // W6 F1 the id is the registration, signed (was a random c_ id with the app stored).
    expect(c.client_id).toMatch(/^s\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    expect(c.client_id.length).toBeLessThanOrEqual(4096);
    expect(c.token_endpoint_auth_method).toBe('none');
    expect(c).not.toHaveProperty('client_secret');
  });
  it('refuses: plain http off this machine, fragments, credentials in the address, no address, a client with a secret, a body that is not JSON', async () => {
    const cases: Array<[unknown, string]> = [
      [{ redirect_uris: ['http://evil.example/cb'] }, 'invalid_redirect_uri'],
      [{ redirect_uris: ['https://claude.ai/cb#frag'] }, 'invalid_redirect_uri'],
      [{ redirect_uris: ['https://user:pw@claude.ai/cb'] }, 'invalid_redirect_uri'],
      [{ redirect_uris: ['javascript:alert(1)'] }, 'invalid_redirect_uri'],
      [{ redirect_uris: [] }, 'invalid_redirect_uri'],
      [{}, 'invalid_redirect_uri'],
      [{ redirect_uris: [CB], token_endpoint_auth_method: 'client_secret_basic' }, 'invalid_client_metadata'],
      ['not json', 'invalid_client_metadata'],
    ];
    for (const [body, code] of cases) {
      const r = await req('POST', '/oauth/register', { body });
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.json().error, JSON.stringify(body)).toBe(code);
    }
  });
});

describe('authorization', () => {
  it('without a session, the request waits for the person to sign in and then comes back to the same request', async () => {
    const clientId = await register();
    const q = authorizeQuery(clientId, verifierPair().challenge);
    const r = await req('GET', `/oauth/authorize?${qs(q)}`);
    expect(r.status).toBe(303);
    const next = new URL(r.headers.location!, PUBLIC);
    expect(next.pathname).toBe('/login');
    expect(next.searchParams.get('next')).toBe(`/oauth/authorize?${qs(q)}`);
  });
  it('the sign-in page returns only to an authorization request on this site (no open redirect)', () => {
    const html = renderLogin('n');
    const src = /location\.href = (\/.+\/)\.test\(next\)/.exec(html)?.[1];
    expect(src).toBeTruthy();
    const re = new Function(`return ${src}`)() as RegExp;
    expect(re.test('/oauth/authorize?client_id=x&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback')).toBe(true);
    for (const bad of ['//evil.example/oauth/authorize?x', '/oauth/authorize?x\\y', 'https://evil.example/', '/me', '/\\evil.example', 'javascript:alert(1)', '/oauth/authorizeX?y']) expect(re.test(bad), bad).toBe(false);
  });
  it('the consent page names the app and where it goes back to, escapes what the app chose to call itself, and cannot be framed', async () => {
    const r0 = await req('POST', '/oauth/register', { body: { client_name: '<img src=x onerror=alert(1)>Claude', redirect_uris: [CB] } });
    const clientId = r0.json().client_id;
    const r = await req('GET', `/oauth/authorize?${qs(authorizeQuery(clientId, verifierPair().challenge))}`, { cookie });
    expect(r.status).toBe(200);
    expect(r.text).toContain('claude.ai');
    expect(r.text).not.toContain('<img src=x');
    expect(r.text).toContain('&lt;img src=x');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(String(r.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    // Paid presets are not offered to an app that signs in this way; answers-only is.
    expect(r.text).not.toContain('value="shopping"');
    expect(r.text).toContain('value="coding"');
  });
  it('an app that calls itself Claude but goes back to another address is called out on the consent page', async () => {
    const r0 = await req('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris: ['https://claude-login.example/cb'] } });
    const page = await req('GET', `/oauth/authorize?${qs(authorizeQuery(r0.json().client_id, verifierPair().challenge, { redirect_uri: 'https://claude-login.example/cb' }))}`, { cookie });
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="spoof"');
    expect(page.text).toContain('not a Claude address');
    const real = await req('GET', `/oauth/authorize?${qs(authorizeQuery(await register(), verifierPair().challenge))}`, { cookie });
    expect(real.text).not.toContain('id="spoof"');
    expect(spoofWarning('ChatGPT', 'chatgpt.com')).toBeNull();
    expect(spoofWarning('Claude Code', '127.0.0.1:53682')).toBeNull();
    expect(spoofWarning('My notes app', 'notes.example')).toBeNull();
    expect(spoofWarning('OpenAI helper', 'openai.com.evil.example')).toMatch(/not a ChatGPT address/);
    expect(spoofWarning('claude', 'evilclaude.ai')).toMatch(/not a Claude address/);
  });
  it('a name written with look-alike letters of another alphabet is called out too', async () => {
    // Cyrillic С, Cyrillic а, Greek Α: each reads as "Claude" or "ChatGPT" on the page.
    for (const [name, brand] of [['Сlaude', 'Claude'], ['Clаude', 'Claude'], ['ChаtGPT', 'ChatGPT'], ['Αnthropic helper', 'Claude'], ['Cοpilot', 'Microsoft']] as const) {
      const w = spoofWarning(name, 'login.evil.example');
      expect(w, name).toMatch(new RegExp(`not a ${brand} address`));
      expect(w, name).toContain('letters from another alphabet');
    }
    // Through the real route: registered with a Cyrillic С, shown with the warning on the consent page.
    const r0 = await req('POST', '/oauth/register', { body: { client_name: 'Сlaude', redirect_uris: ['https://claude-login.example/cb'] } });
    const page = await req('GET', `/oauth/authorize?${qs(authorizeQuery(r0.json().client_id, verifierPair().challenge, { redirect_uri: 'https://claude-login.example/cb' }))}`, { cookie });
    expect(page.text).toContain('id="spoof"');
    expect(page.text).toContain('not a Claude address');
    // Not over-eager: the real addresses, an accent, and names in other alphabets that claim no known app.
    expect(spoofWarning('Сlaude', 'claude.ai')).toBeNull();
    expect(spoofWarning('Café notes', 'notes.example')).toBeNull();
    expect(spoofWarning('Мои заметки', 'notes.example')).toBeNull();
    expect(spoofWarning('Claude', 'evil.example')).not.toContain('another alphabet');
  });
  it('a request that cannot be checked is shown as an error here and never sent anywhere', async () => {
    const clientId = await register([CB, 'http://127.0.0.1:4000/callback']);
    const { challenge } = verifierPair();
    const bad: Array<Record<string, string>> = [
      { client_id: 'c_unknown_client_xxxxxxxxxxx' },
      { redirect_uri: 'https://evil.example/cb' },
      { redirect_uri: `${CB}/extra` },
      { redirect_uri: 'http://localhost:4000/callback' },
      { redirect_uri: 'http://127.0.0.1:4000/other' },
      { code_challenge_method: 'plain' },
      { code_challenge: 'short' },
      { response_type: 'token' },
      { resource: 'https://other.example/mcp' },
      { state: 'x'.repeat(501) },
    ];
    for (const over of bad) {
      const r = await req('GET', `/oauth/authorize?${qs(authorizeQuery(clientId, challenge, over))}`, { cookie });
      expect(r.status, JSON.stringify(over)).toBe(400);
      expect(r.headers.location, JSON.stringify(over)).toBeUndefined();
      expect(r.text).toContain('Nothing was shared');
    }
    // A loopback address matches on any port (desktop apps pick a new one each time); a trailing slash on the resource is the same server.
    const ok = await req('GET', `/oauth/authorize?${qs(authorizeQuery(clientId, challenge, { redirect_uri: 'http://127.0.0.1:59123/callback', resource: `${RESOURCE}/` }))}`, { cookie });
    expect(ok.status).toBe(200);
  });
  it('deciding needs the session and this site; a denial sends the app away with nothing', async () => {
    const clientId = await register();
    const q = authorizeQuery(clientId, verifierPair().challenge);
    expect((await req('POST', '/oauth/authorize/decide', { ...browser, body: { ...q, allow: true, preset: 'coding' } })).status).toBe(401);
    expect((await req('POST', '/oauth/authorize/decide', { cookie, origin: 'https://evil.example', body: { ...q, allow: true, preset: 'coding' } })).status).toBe(403);
    expect((await req('POST', '/oauth/authorize/decide', { cookie, ...browser, body: 'not json' })).status).toBe(400);
    const before = loadGrants(root).length;
    const d = await req('POST', '/oauth/authorize/decide', { cookie, ...browser, body: { ...q, allow: false } });
    expect(d.status).toBe(200);
    const back = new URL(d.json().redirect);
    expect(`${back.origin}${back.pathname}`).toBe(CB);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('state')).toBe('st-123');
    expect(back.searchParams.get('iss')).toBe(PUBLIC);
    expect(back.searchParams.get('code')).toBeNull();
    expect(loadGrants(root).length).toBe(before);
  });
  it('a paid preset, or an address changed between the consent page and the decision, is refused', async () => {
    const clientId = await register();
    const q = authorizeQuery(clientId, verifierPair().challenge);
    expect((await req('POST', '/oauth/authorize/decide', { cookie, ...browser, body: { ...q, allow: true, preset: 'shopping', secret: PASS } })).status).toBe(400);
    expect((await req('POST', '/oauth/authorize/decide', { cookie, ...browser, body: { ...q, allow: true, preset: 'coding', redirect_uri: 'https://evil.example/cb', secret: PASS } })).status).toBe(400);
  });
});

describe('codes and tokens', () => {
  async function approved(preset = 'coding') {
    const clientId = await register();
    const { verifier, challenge } = verifierPair();
    const q = authorizeQuery(clientId, challenge);
    const d = await req('POST', '/oauth/authorize/decide', { cookie, ...browser, body: { ...q, allow: true, preset, secret: PASS } });
    const back = new URL(d.json().redirect);
    expect(back.searchParams.get('iss')).toBe(PUBLIC);
    expect(back.searchParams.get('state')).toBe('st-123');
    return { clientId, verifier, code: back.searchParams.get('code')! };
  }
  const exchange = (f: Record<string, string>) => req('POST', '/oauth/token', { form: { grant_type: 'authorization_code', redirect_uri: CB, resource: RESOURCE, ...f } });

  it('the connection appears only when the app redeems the code', async () => {
    const before = loadGrants(root).length;
    const a = await approved();
    expect(loadGrants(root).length).toBe(before);
    const t = await exchange({ code: a.code, client_id: a.clientId, code_verifier: a.verifier });
    expect(t.status).toBe(200);
    expect(loadGrants(root).length).toBe(before + 1);
  });
  it('a wrong verifier, another app, another address or another server gets nothing, and a failed try uses the code up', async () => {
    const other = await register();
    const cases: Array<[Record<string, string>, string]> = [
      [{ code_verifier: verifierPair().verifier }, 'invalid_grant'],
      [{ code_verifier: 'short' }, 'invalid_grant'],
      [{ client_id: other }, 'invalid_grant'],
      [{ redirect_uri: 'https://claude.ai/api/mcp/other' }, 'invalid_grant'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
    ];
    for (const [over, code] of cases) {
      const a = await approved();
      const r = await exchange({ code: a.code, client_id: a.clientId, code_verifier: a.verifier, ...over });
      expect(r.status, JSON.stringify(over)).toBe(400);
      expect(r.json().error, JSON.stringify(over)).toBe(code);
      // The right request after a wrong one: the code is gone.
      const again = await exchange({ code: a.code, client_id: a.clientId, code_verifier: a.verifier });
      expect(again.status).toBe(400);
      expect(again.json().error).toBe('invalid_grant');
    }
  });
  it('a code works once, as form or JSON; the second use fails', async () => {
    const a = await approved();
    const ok = await req('POST', '/oauth/token', { body: { grant_type: 'authorization_code', code: a.code, client_id: a.clientId, redirect_uri: CB, code_verifier: a.verifier } });
    expect(ok.status).toBe(200);
    const t = ok.json();
    expect(t.access_token).toMatch(/^sbo_[A-Za-z0-9_-]{43}$/);
    expect(t.refresh_token).toMatch(/^sbr_[A-Za-z0-9_-]{43}$/);
    expect(t.token_type).toBe('Bearer');
    expect(t.expires_in).toBe(3600);
    expect(ok.headers['cache-control']).toContain('no-store');
    const twice = await exchange({ code: a.code, client_id: a.clientId, code_verifier: a.verifier });
    expect(twice.json().error).toBe('invalid_grant');
  });
  it('a code expires after a minute', () => {
    const c = new Codes();
    const code = c.issue({ clientId: 'c', clientName: 'n', redirectUri: CB, challenge: 'x', resource: RESOURCE, preset: 'coding' }, 0);
    expect(c.redeem(code, 60_001)).toBeNull();
    const code2 = c.issue({ clientId: 'c', clientName: 'n', redirectUri: CB, challenge: 'x', resource: RESOURCE, preset: 'coding' }, 0);
    expect(c.redeem(code2, 59_000)?.clientId).toBe('c');
  });
  it('a body the server cannot read is an OAuth error, not a crash', async () => {
    const r = await req('POST', '/oauth/token', { body: '{not json' });
    expect(r.status).toBe(400);
    expect(r.json().error).toBe('invalid_request');
    const g = await req('POST', '/oauth/token', { form: { grant_type: 'password', username: 'x', password: 'y' } });
    expect(g.json().error).toBe('unsupported_grant_type');
  });
});

describe('what a connected app can read', () => {
  it('exactly the preset the person picked: a coding tool reads work notes, not hobbies; an assistant reads both', async () => {
    const coding = await connect('coding');
    const c = await context(coding.tokens.access_token);
    expect(c).toContain('release train');
    expect(c).not.toContain('bouldering');
    const assistant = await connect('assistant');
    const a = await context(assistant.tokens.access_token);
    expect(a).toContain('release train');
    expect(a).toContain('bouldering');
    const grant = loadGrants(root).find(g => g.vendor === 'Claude' && g.preset === 'coding');
    expect(grant?.scope.silos).toEqual(['style', 'learning', 'work']);
  });
  it('a token for another server, or an expired one, does not open this one', async () => {
    const coding = await connect('coding');
    const g = loadGrants(root).at(-1)!;
    const other = issueTokens(g.id, coding.clientId, 'https://other.example/mcp', root);
    expect((await rpc(other.access_token, 'ping')).status).toBe(401);
    const old = issueTokens(g.id, coding.clientId, RESOURCE, root, undefined, Date.now() - 2 * 3600_000);
    expect((await rpc(old.access_token, 'ping')).status).toBe(401);
    expect((await rpc(coding.tokens.access_token, 'ping')).status).toBe(200);
  });
  it('tokens are kept only as hashes', async () => {
    const coding = await connect('coding');
    const stored = readTextIfExists(path.join(root, 'connect', 'oauth.json')) ?? '';
    expect(stored.length).toBeGreaterThan(0);
    expect(stored).not.toContain(coding.tokens.access_token);
    expect(stored).not.toContain(coding.tokens.refresh_token);
    expect(stored).not.toContain(coding.tokens.access_token.slice(4));
  });
});

describe('refresh and revocation', () => {
  const refresh = (token: string, clientId: string) => req('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: token, client_id: clientId, resource: RESOURCE } });

  it('refresh rotates: the new pair works, the old access token stops', async () => {
    const s = await connect('coding');
    const r = await refresh(s.tokens.refresh_token, s.clientId);
    expect(r.status).toBe(200);
    const n = r.json();
    expect(n.refresh_token).not.toBe(s.tokens.refresh_token);
    expect((await rpc(n.access_token, 'ping')).status).toBe(200);
    expect((await rpc(s.tokens.access_token, 'ping')).status).toBe(401);
  });
  // The app is revoked, then the vault's files are copied back from before the revoke, outside Shrugbit. The
  // vault's own list says live; this computer's list of ended connections says ended, and every door must believe the second.
  // No new sign-in (registration is rate limited in this file): the connection and its pair are made as the token route makes them,
  // then used through the real /mcp and /oauth/token routes. Each door is checked on its own (soft), so either one failing shows.
  it('A revoked app whose files were rolled back is refused at access and at refresh, and its tokens go', async () => {
    const { grant: g } = createGrant({ ...presetInput('coding', 'Rolled back app'), origin: 'manual' }, root);
    const s = { clientId: 'c_audf2_5', tokens: issueTokens(g.id, 'c_audf2_5', RESOURCE, root) };
    expect((await rpc(s.tokens.access_token, 'ping')).status).toBe(200);
    const grantsFile = path.join(root, 'grants.json');
    const oauthFile = path.join(root, 'connect', 'oauth.json');
    const before = { grants: readTextIfExists(grantsFile)!, oauth: readTextIfExists(oauthFile)! };
    expect(revokeGrant(g.id, root)).toBe(true);
    writeText(grantsFile, before.grants);
    writeText(oauthFile, before.oauth);
    expect(loadGrants(root).find(x => x.id === g.id)!.revoked).toBeNull();
    expect.soft((await rpc(s.tokens.access_token, 'ping')).status, 'access').toBe(401);
    const r = await refresh(s.tokens.refresh_token, s.clientId);
    expect.soft(r.status, 'refresh').toBe(400);
    expect.soft(r.json().error, 'refresh').toBe('invalid_grant');
    expect.soft(readTextIfExists(oauthFile) ?? '', 'tokens dropped').not.toContain(createHash('sha256').update(s.tokens.refresh_token).digest('hex'));
  });
  it('a refresh token used twice is treated as stolen: the connection is revoked and every token of it stops', async () => {
    const s = await connect('coding');
    const grantId = loadGrants(root).at(-1)!.id;
    const n = (await refresh(s.tokens.refresh_token, s.clientId)).json();
    const reuse = await refresh(s.tokens.refresh_token, s.clientId);
    expect(reuse.status).toBe(400);
    expect(reuse.json().error).toBe('invalid_grant');
    expect(loadGrants(root).find(g => g.id === grantId)?.revoked).toBeTruthy();
    expect((await rpc(n.access_token, 'ping')).status).toBe(401);
    expect((await refresh(n.refresh_token, s.clientId)).status).toBe(400);
  });
  it('another app cannot use a refresh token, and trying does not revoke the owner', async () => {
    const s = await connect('coding');
    const other = await register();
    expect((await refresh(s.tokens.refresh_token, other)).json().error).toBe('invalid_grant');
    expect((await refresh(s.tokens.refresh_token, s.clientId)).status).toBe(200);
  });
  it('the app can revoke its own tokens (RFC 7009); an unknown token is not an error', async () => {
    const s = await connect('coding');
    expect((await req('POST', '/oauth/revoke', { form: { token: s.tokens.access_token } })).status).toBe(200);
    expect((await rpc(s.tokens.access_token, 'ping')).status).toBe(401);
    expect((await req('POST', '/oauth/revoke', { form: { token: s.tokens.refresh_token } })).status).toBe(200);
    expect((await refresh(s.tokens.refresh_token, s.clientId)).status).toBe(400);
    expect((await req('POST', '/oauth/revoke', { form: { token: 'sbo_nothing' } })).status).toBe(200);
  });
  it('a refresh token under the earlier prefix is refused even when its hash is stored, and nothing is revoked', async () => {
    const s = await connect('coding');
    const grantId = loadGrants(root).at(-1)!.id;
    const f = path.join(root, 'connect', 'oauth.json');
    const store = JSON.parse(readTextIfExists(f)!);
    const mine = store.tokens.find((t: any) => t.kind === 'refresh' && t.clientId === s.clientId && !t.used);
    const old = `axr_${randomBytes(32).toString('base64url')}`;
    store.tokens.push({ ...mine, hash: createHash('sha256').update(old).digest('hex'), family: 'earlier-prefix' });
    writeText(f, JSON.stringify(store));
    const r = await refresh(old, s.clientId);
    expect(r.status).toBe(400);
    expect(r.json().error).toBe('invalid_grant');
    expect(loadGrants(root).find(g => g.id === grantId)?.revoked).toBeFalsy();
    expect((await refresh(s.tokens.refresh_token, s.clientId)).status).toBe(200);
  });
  it('revoking the connection on the Share tab ends its tokens, including refresh', async () => {
    const s = await connect('coding');
    const grantId = loadGrants(root).at(-1)!.id;
    expect(readTextIfExists(path.join(root, 'connect', 'oauth.json')) ?? '').toContain(grantId);
    const r = await req('POST', '/api/grants/revoke', { cookie, ...browser, body: { id: grantId } });
    expect(r.status).toBe(200);
    // Nothing of the connection is left in the sign-in store, before anything else touches it.
    expect(readTextIfExists(path.join(root, 'connect', 'oauth.json')) ?? '').not.toContain(grantId);
    expect((await rpc(s.tokens.access_token, 'ping')).status).toBe(401);
    const f = await refresh(s.tokens.refresh_token, s.clientId);
    expect(f.status).toBe(400);
    expect(f.json().error).toBe('invalid_grant');
  });
  it('a connection ended by any path (even one that leaves its tokens behind) stops them: access and refresh', async () => {
    const s = await connect('coding');
    const grantId = loadGrants(root).at(-1)!.id;
    expect(revokeGrant(grantId, root)).toBe(true);
    expect((await rpc(s.tokens.access_token, 'ping')).status).toBe(401);
    const f = await refresh(s.tokens.refresh_token, s.clientId);
    expect(f.status).toBe(400);
    expect(f.json().error).toBe('invalid_grant');
  });
});

describe('client id documents and the server\'s own network', () => {
  const ID = 'https://app.example/oauth/client.json';
  it('a client that identifies itself by an https document is accepted only if the document names it and its addresses are sound', async () => {
    let calls = 0;
    const good = async () => { calls++; return { client_id: ID, client_name: 'Example app', redirect_uris: ['https://app.example/cb'] }; };
    const c = await resolveClient(ID, root, good, 1_000);
    expect(c).toMatchObject({ client_id: ID, client_name: 'Example app', kind: 'cimd' });
    await resolveClient(ID, root, good, 2_000);
    expect(calls).toBe(1);
    const t0 = 100_000_000;
    expect(await resolveClient('https://b.example/c.json', root, async () => ({ client_id: 'https://someone-else.example/c.json', redirect_uris: ['https://b.example/cb'] }), t0)).toBeNull();
    expect(await resolveClient('https://c.example/c.json', root, async () => ({ client_id: 'https://c.example/c.json', redirect_uris: ['http://evil.example/cb'] }), t0)).toBeNull();
    expect(await resolveClient('https://d.example/', root, good, t0)).toBeNull();
    expect(await resolveClient('https://e.example/c.json', root, async () => { throw new Error('down'); }, t0)).toBeNull();
  });
  it('the remembered client documents have a ceiling; the oldest is dropped first', async () => {
    const fetched: string[] = [];
    const doc = async (u: string) => { fetched.push(u); return { client_id: u, client_name: 'Many', redirect_uris: ['https://many.example/cb'] }; };
    const ids = Array.from({ length: CIMD_CACHE_MAX + 50 }, (_, i) => `https://many.example/c/${i}.json`);
    const t = 200_000_000;
    for (const id of ids) await resolveClient(id, root, doc, t);
    expect(cimdCacheSize()).toBeLessThanOrEqual(CIMD_CACHE_MAX);
    fetched.length = 0;
    await resolveClient(ids.at(-1)!, root, doc, t + 1);
    expect(fetched).toEqual([]);
    await resolveClient(ids[0], root, doc, t + 1);
    expect(fetched).toEqual([ids[0]]);
  });
  it('the fetcher refuses plain http and addresses inside the server\'s network (cloud metadata, loopback)', async () => {
    await expect(fetchPublicJson('http://app.example/c.json')).rejects.toThrow(/https/);
    await expect(fetchPublicJson('https://127.0.0.1/c.json')).rejects.toThrow(/public/);
    await expect(fetchPublicJson('https://169.254.169.254/latest/meta-data')).rejects.toThrow(/public/);
    await expect(fetchPublicJson('https://localhost/c.json')).rejects.toThrow(/public/);
  });
  it('public-address table', () => {
    const T: Array<[string, boolean]> = [
      ['8.8.8.8', true], ['172.32.0.1', true], ['2606:4700::1111', true], ['::ffff:8.8.8.8', true],
      ['10.0.0.1', false], ['127.0.0.1', false], ['169.254.169.254', false], ['172.16.0.1', false], ['192.168.1.1', false], ['100.64.0.1', false], ['0.0.0.0', false], ['224.0.0.1', false],
      ['::1', false], ['fe80::1', false], ['fd00::1', false], ['::ffff:127.0.0.1', false], ['::ffff:7f00:1', false], ['::ffff:a9fe:a9fe', false], ['64:ff9b::7f00:1', false], ['2002:7f00:1::', false], ['not an ip', false],
    ];
    for (const [ip, want] of T) expect(isPublicAddress(ip), ip).toBe(want);
  });
});

describe('restart', () => {
  it('after a restart the vault is closed; apps wait until the owner signs in, then their tokens work again', async () => {
    const s = await connect('coding');
    ui.close();
    mcp.close();
    lock(root);
    const p2 = await freePort();
    const m2 = await freePort();
    ui = createUiServer({ port: p2, mcpPort: m2, root, publicUrl: PUBLIC });
    mcp = createMcpHttpServer({ port: m2, root, publicUrl: PUBLIC });
    await new Promise<void>(r => ui.listen(p2, '127.0.0.1', () => r()));
    await new Promise<void>(r => mcp.listen(m2, '127.0.0.1', () => r()));
    port = p2;
    mcpPort = m2;
    expect((await rpc(s.tokens.access_token, 'ping')).status).toBe(503);
    // The door answers 'locked' before it looks at any token: a sample token gets the same answer, not a token refusal (the
    // real token was refused 503 by a deeper layer too, so the door check could be removed unnoticed).
    expect((await rpc('sbo_not-a-token', 'ping')).status).toBe(503);
    // Refreshing while locked: come back later, and the refresh token is not used up.
    const early = await req('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: s.tokens.refresh_token, client_id: s.clientId, resource: RESOURCE } });
    expect(early.status).toBe(503);
    expect(early.json().error).toBe('temporarily_unavailable');
    expect(early.headers['retry-after']).toBe('60');
    expect((await req('POST', '/oauth/register', { body: { client_name: 'x', redirect_uris: [CB] } })).status).toBe(503);
    // The old session is gone with the old process.
    expect((await req('GET', '/', { cookie })).status).toBe(303);
    expect((await req('POST', '/login', { ...browser, body: { secret: PASS } })).status).toBe(200);
    expect((await rpc(s.tokens.access_token, 'ping')).status).toBe(200);
    const later = await req('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: s.tokens.refresh_token, client_id: s.clientId, resource: RESOURCE } });
    expect(later.status).toBe(200);
  });
  it('the owner can lock the vault for every app at once, and open it again', async () => {
    const login = await req('POST', '/login', { ...browser, body: { secret: PASS } });
    cookie = String(login.headers['set-cookie']?.[0] ?? '').split(';')[0];
    const s = await connect('coding');
    expect((await rpc(s.tokens.access_token, 'ping')).status).toBe(200);
    expect((await req('POST', '/api/vault/lock', { cookie, ...browser, body: {} })).status).toBe(200);
    expect((await rpc(s.tokens.access_token, 'ping')).status).toBe(503);
    // Closing ends every session too, so the old cookie opens nothing: signing in again needs the passphrase.
    expect((await req('POST', '/api/vault/unlock', { cookie, ...browser, body: { secret: PASS } })).status).toBe(401);
    expect((await req('POST', '/login', { ...browser, body: { secret: 'not the passphrase at all' } })).status).toBe(401);
    const again = await req('POST', '/login', { ...browser, body: { secret: PASS } });
    expect(again.status).toBe(200);
    cookie = String(again.headers['set-cookie']?.[0] ?? '').split(';')[0];
    expect((await rpc(s.tokens.access_token, 'ping')).status).toBe(200);
  });
  // W6 F1 registration stores nothing (a signed id), so it is not counted; the old 30-an-hour count let a
  // stranger keep the owner's app out. A flood registers, and none of it is written to the sign-in file.
  it('registration is not counted and stores nothing: 40 in a row are all made, each a signed id', async () => {
    const statuses: number[] = [];
    const ids: string[] = [];
    for (let i = 0; i < 40; i++) { const r = await req('POST', '/oauth/register', { body: { client_name: `x${i}`, redirect_uris: [CB] } }); statuses.push(r.status); ids.push(r.json().client_id); }
    expect(statuses).toEqual(Array(40).fill(201));
    expect(ids.every(id => id.startsWith('s.'))).toBe(true);
  });
});
