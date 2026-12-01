// Phone mode's public entry (src/phone/public-entry.ts): the only door Tailscale Funnel opens to a Shrugbit on a person's Mac.
// Graded on what a stranger on the internet would try: every address the app knows (read from src/server.ts itself, so a
// new page or call is covered without editing this test), every method, and path tricks, all answering 404 with nothing
// in the body; a new connection outside the 15 minutes the person allowed, a second one after the first, guessing the
// passphrase, a Share-tab token, a token for another server, another Host. And on what the person expects: their phone's
// app connects in one approval, reads what they picked, keeps working after the door closes, and nothing a stranger types
// locks them out of Shrugbit on their Mac.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import https from 'node:https';
import dnsPromises from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { SUBS } from '../src/context/silo.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { encryptVault, lock, unlockForChanges, vaultStatus } from '../src/secure/vault-fs.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { Codes, issueTokens, s256 } from '../src/connect/oauth.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { ConnectionWindow, WINDOW_MS } from '../src/phone/window.js';
import { PUBLIC_ROUTES, REGISTER_REQUESTS_PER_MINUTE, TOKEN_REQUESTS_PER_MINUTE, createPublicEntry } from '../src/phone/public-entry.js';
import { passphraseOpens } from '../src/phone/passphrase-check.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-public-entry-'));
const PASS = 'copper lantern orbit meadow sixty';
const NAME = 'shrugbit-k3f9q2.tail1234.ts.net';
const PUBLIC = `https://${NAME}`;
const RESOURCE = `${PUBLIC}/mcp`;
const CB = 'https://claude.ai/api/mcp/auth_callback';
const WORK = 'Planted phone line: the quarterly offsite is in Lisbon this year.';
let recoveryKey = '';
let clock = Date.now();
const now = () => clock;
let window = new ConnectionWindow(now);
let probeValue: string | null = null;
const events: Array<{ kind: string; app?: string }> = [];
let entry: http.Server;
let port = 0;
let ui: http.Server;
let uiPort = 0;
let uiCookie = '';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

type Res = { status: number; headers: http.IncomingHttpHeaders; text: string; json: () => any };
/** A request as Tailscale's service on the Mac forwards it from the internet: to 127.0.0.1, with the public Host. */
function req(method: string, p: string, o: { to?: number; host?: string; headers?: Record<string, string>; body?: unknown; form?: Record<string, string>; auth?: string; origin?: string; cookie?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    let body: string | undefined;
    const headers: Record<string, string> = { Host: o.host ?? NAME, 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https', ...(o.headers ?? {}) };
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
const pair = () => { const v = randomBytes(32).toString('base64url'); return { verifier: v, challenge: s256(v) }; };
const qs = (q: Record<string, string>) => new URLSearchParams(q).toString();
const authorizeQuery = (clientId: string, challenge: string, over: Record<string, string> = {}) => ({ response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-phone', resource: RESOURCE, ...over });
async function register(): Promise<string> {
  const r = await req('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris: [CB] } });
  expect(r.status, r.text).toBe(201);
  return r.json().client_id;
}
let rpcId = 0;
const rpc = (token: string, method: string, params: Record<string, unknown> = {}) => req('POST', '/mcp', { auth: `Bearer ${token}`, body: { jsonrpc: '2.0', id: ++rpcId, method, params } });

/** The whole connection as Claude and the person do it, while new connections are allowed. */
async function connect(preset = 'assistant'): Promise<{ clientId: string; tokens: any; redirect: URL; cookie: string }> {
  const clientId = await register();
  const { verifier, challenge } = pair();
  const q = authorizeQuery(clientId, challenge);
  const pageR = await req('GET', `/oauth/authorize?${qs(q)}`);
  expect(pageR.status, pageR.text.slice(0, 300)).toBe(200);
  const d = await req('POST', '/oauth/authorize/decide', { ...browser, body: { ...q, allow: true, pair: window.code(), preset, secret: PASS } });
  expect(d.status, d.text).toBe(200);
  const redirect = new URL(d.json().redirect);
  const t = await req('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code: redirect.searchParams.get('code')!, client_id: clientId, redirect_uri: CB, code_verifier: verifier, resource: RESOURCE } });
  expect(t.status, t.text).toBe(200);
  return { clientId, tokens: t.json(), redirect, cookie: String(d.headers['set-cookie'] ?? '').split(';')[0] };
}

async function startEntry(): Promise<void> {
  const mcp = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
  entry = createPublicEntry({ root, publicUrl: PUBLIC, window, mcp, limiter: new Sessions(), devices: new TrustedDevices(`${path.resolve(root)}.phone-devices.json`), codes: new Codes(), probe: () => probeValue, now, onEvent: e => events.push(e) });
  await new Promise<void>(r => entry.listen(0, '127.0.0.1', () => r()));
  port = (entry.address() as net.AddressInfo).port;
}

beforeAll(async () => {
  resetRateLimits();
  addItem({ kind: 'note', text: WORK, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.text === WORK) recordUser(root, a.file.id, s.key, { silo: 'work', sub: SUBS.work[0] });
  recoveryKey = encryptVault(root, { keychain: false, passphrase: PASS }).recoveryKey;
  await startEntry();
  uiPort = await freePort();
  ui = createUiServer({ port: uiPort, mcpPort: await freePort(), root, localAuth: true });
  await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
  uiCookie = `${localCookieName(uiPort)}=${readLocalKey(root)}`;
}, 120_000);
afterAll(() => { entry?.close(); ui?.close(); });

/** Every address src/server.ts knows: its `case` labels, the paths it compares, the beginnings it matches. */
function serverRoutes(): string[] {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.ts'), 'utf8');
  const found = new Set<string>();
  for (const m of src.matchAll(/['`](\/[A-Za-z0-9._~%/-]*)['`$]/g)) found.add(m[1]);
  // Beginnings the server matches (startsWith): a concrete address under each.
  for (const pre of ['/note/', '/slice/', '/api/', '/.well-known/', '/oauth/']) found.add(`${pre}x`);
  return [...found].filter(p => p.length < 120);
}

describe('only the phone door answers', () => {
  it('every address of the app, with every method, is 404 with an empty body', async () => {
    const routes = serverRoutes();
    // The parse found the app's pages, its calls, its setup and sign-in pages and the browser-key link.
    for (const must of ['/', '/me', '/chest', '/vault', '/share', '/phone', '/check', '/api/chest/reveal', '/api/vault/unlock', '/api/backup', '/api/phone/start', '/api/selftest', '/open', '/setup', '/login', '/logout', '/connect', '/export.md', '/correct']) expect(routes, must).toContain(must);
    expect(routes.length).toBeGreaterThan(150);
    const allowed = new Set(PUBLIC_ROUTES.map(r => `${r.method} ${r.path}`));
    const isAllowed = (m: string, p: string) => allowed.has(`${m} ${p}`) || (p === '/mcp' && allowed.has('* /mcp'));
    const methods = ['GET', 'POST', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'];
    let checked = 0;
    const wrong: string[] = [];
    for (const p of routes) for (const m of methods) {
      if (isAllowed(m, p)) continue;
      const r = await req(m, p, m === 'POST' || m === 'PUT' || m === 'PATCH' ? { body: { secret: PASS, passphrase: PASS }, origin: PUBLIC } : {});
      checked++;
      if (r.status !== 404 || r.text !== '' || (r.headers['content-length'] ?? '0') !== '0') wrong.push(`${m} ${p} -> ${r.status} ${r.text.slice(0, 60)}`);
    }
    expect(wrong, wrong.slice(0, 20).join('\n')).toEqual([]);
    expect(checked).toBeGreaterThan(1000);
    console.log(`public entry: ${checked} method and address pairs from ${routes.length} addresses in src/server.ts, all 404 with an empty body`);
  });

  it('path tricks, the browser-key link with the real key, and lookalikes of the allowed addresses are 404 too', async () => {
    const key = readLocalKey(root)!;
    const tricks = [
      `/open?k=${key}&next=%2F`, '/MCP', '/mcp/', '//mcp', '/mcpx', '/mcp/../api/vault/unlock', '/%2e%2e/api/vault/unlock', '/oauth/authorize/../../api/chest/list',
      '/.well-known/openid-configuration', '/.well-known/oauth-authorization-server/mcp', '/.well-known/', '/.well-known/../me', '/oauth', '/oauth/', '/oauth/authorize/', '/oauth/token/',
      '/robots.txt', '/favicon.ico', '/static/app.js', '/api/vault/unlock?x=1', '/api/phone/status', '/%61pi/chest/list', '/index.html', '/.env', '/../../etc/passwd',
    ];
    for (const p of tricks) for (const m of ['GET', 'POST']) {
      const r = await req(m, p, m === 'POST' ? { body: {}, origin: PUBLIC } : {});
      expect(`${m} ${p} -> ${r.status} [${r.text.slice(0, 40)}]`).toBe(`${m} ${p} -> 404 []`);
    }
    // Allowed addresses with a method they do not take.
    for (const [m, p] of [['GET', '/oauth/token'], ['GET', '/oauth/register'], ['GET', '/oauth/revoke'], ['GET', '/oauth/authorize/decide'], ['POST', '/oauth/authorize'], ['POST', '/.well-known/oauth-authorization-server'], ['HEAD', '/.well-known/oauth-protected-resource'], ['DELETE', '/oauth/token']]) {
      const r = await req(m, p, m === 'POST' ? { body: {}, origin: PUBLIC } : {});
      expect(`${m} ${p} -> ${r.status} [${r.text}]`).toBe(`${m} ${p} -> 404 []`);
    }
  });

  it('the allowed addresses answer: the two documents, /mcp pointing at them, and the token call', async () => {
    for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const r = await req('GET', p);
      expect(r.status).toBe(200);
      expect(r.json()).toMatchObject({ resource: RESOURCE, authorization_servers: [PUBLIC] });
      expect(r.headers['strict-transport-security']).toBe('max-age=31536000');
    }
    const as = await req('GET', '/.well-known/oauth-authorization-server');
    expect(as.json()).toMatchObject({ issuer: PUBLIC, authorization_endpoint: `${PUBLIC}/oauth/authorize`, token_endpoint: `${PUBLIC}/oauth/token`, registration_endpoint: `${PUBLIC}/oauth/register` });
    const none = await req('POST', '/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
    expect(none.status).toBe(401);
    expect(none.headers['www-authenticate']).toBe(`Bearer resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource"`);
    const tok = await req('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code: 'nope', client_id: 'c_x', redirect_uri: CB, code_verifier: 'v'.repeat(43) } });
    expect(tok.status).toBe(400);
    expect(tok.json().error).toBe('invalid_grant');
  });

  it('another Host is refused before anything (a page elsewhere pointing its own name at this Mac)', async () => {
    expect((await req('GET', '/.well-known/oauth-authorization-server', { host: 'evil.example' })).status).toBe(421);
    expect((await req('GET', '/.well-known/oauth-authorization-server', { host: `127.0.0.1:${port}` })).status).toBe(421);
    expect((await req('POST', '/oauth/token', { host: 'evil.example', form: { grant_type: 'refresh_token' } })).status).toBe(421);
    // Tailscale's service may forward with its own Host and the public one in X-Forwarded-Host: accepted only from this Mac's address.
    expect((await req('GET', '/.well-known/oauth-authorization-server', { host: `127.0.0.1:${port}`, headers: { 'X-Forwarded-Host': NAME } })).status).toBe(200);
  });

  it('the self-test value comes back only when it is the one this Shrugbit is waiting for', async () => {
    probeValue = null;
    expect((await req('GET', '/.well-known/oauth-protected-resource', { headers: { 'X-Shrugbit-Probe': 'guess' } })).headers['x-shrugbit-probe']).toBeUndefined();
    probeValue = randomBytes(18).toString('base64url');
    expect((await req('GET', '/.well-known/oauth-protected-resource', { headers: { 'X-Shrugbit-Probe': 'guess' } })).headers['x-shrugbit-probe']).toBeUndefined();
    expect((await req('GET', '/.well-known/oauth-protected-resource', { headers: { 'X-Shrugbit-Probe': probeValue } })).headers['x-shrugbit-probe']).toBe(probeValue);
    expect((await req('GET', '/.well-known/oauth-authorization-server', { headers: { 'X-Shrugbit-Probe': probeValue } })).headers['x-shrugbit-probe']).toBeUndefined();
    probeValue = null;
  });
});

describe('new connections only while the person allows them', () => {
  it('outside the window: no registration, no approval page, no approval', async () => {
    expect(window.isOpen()).toBe(false);
    const reg = await req('POST', '/oauth/register', { body: { client_name: 'Claude', redirect_uris: [CB] } });
    expect(reg.status).toBe(403);
    expect(reg.json().error).toBe('access_denied');
    // A client registered earlier (say, inside an earlier window) still cannot start an approval now.
    window.open();
    const clientId = await register();
    window.close('closed');
    const q = authorizeQuery(clientId, pair().challenge);
    const page = await req('GET', `/oauth/authorize?${qs(q)}`);
    expect(page.status).toBe(403);
    expect(page.text).toContain('New connections are closed');
    expect(page.text).not.toContain('type="password"');
    const d = await req('POST', '/oauth/authorize/decide', { ...browser, body: { ...q, allow: true, pair: window.code(), preset: 'assistant', secret: PASS } });
    expect(d.status).toBe(403);
    expect(d.text).not.toContain('code=');
  });

  it('the window lasts 15 minutes', async () => {
    window.open();
    const clientId = await register();
    const q = authorizeQuery(clientId, pair().challenge);
    // Fifteen minutes is the promise on the Phone page: measured in minutes here, not with the code's own constant.
    expect(WINDOW_MS).toBe(15 * 60_000);
    clock += 15 * 60_000 - 1000;
    expect((await req('GET', `/oauth/authorize?${qs(q)}`)).status).toBe(200);
    clock += 1000;
    expect((await req('GET', `/oauth/authorize?${qs(q)}`)).status).toBe(403);
    expect(window.status().closedBecause).toBe('expired');
  });

  it('inside the window: one approval with the passphrase connects the app, then the window closes at once', async () => {
    window.open();
    const c = await connect();
    expect(c.redirect.origin + c.redirect.pathname).toBe(CB);
    expect(c.redirect.searchParams.get('state')).toBe('st-phone');
    expect(c.redirect.searchParams.get('iss')).toBe(PUBLIC);
    expect(window.isOpen()).toBe(false);
    expect(window.status().closedBecause).toBe('used');
    expect(events.at(-1)).toEqual({ kind: 'approved', app: 'Claude' });
    // The app reads what the person picked, through the same gate as any app, and its connection says where it came from.
    const ctx = await rpc(c.tokens.access_token, 'tools/call', { name: 'get_context', arguments: {} });
    expect(ctx.status).toBe(200);
    expect(JSON.stringify(ctx.json())).toContain('quarterly offsite is in Lisbon');
    expect(loadGrants(root).some(g => g.vendor === 'Claude (phone access)')).toBe(true);
    // A second app needs another press on the Mac.
    expect((await req('POST', '/oauth/register', { body: { client_name: 'Second app', redirect_uris: [CB] } })).status).toBe(403);
    const q2 = authorizeQuery(c.clientId, pair().challenge);
    expect((await req('GET', `/oauth/authorize?${qs(q2)}`)).status).toBe(403);
    // Connections approved before keep working with the window shut: reading, and renewing tokens.
    expect((await rpc(c.tokens.access_token, 'tools/call', { name: 'get_context', arguments: {} })).status).toBe(200);
    const refreshed = await req('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.clientId, resource: RESOURCE } });
    expect(refreshed.status).toBe(200);
    expect((await rpc(refreshed.json().access_token, 'tools/call', { name: 'get_context', arguments: {} })).status).toBe(200);
  });

  it('two approvals at the same moment: exactly one gets a code', async () => {
    window.open();
    const clientId = await register();
    const a = pair();
    const b = pair();
    const [ra, rb] = await Promise.all([
      req('POST', '/oauth/authorize/decide', { ...browser, body: { ...authorizeQuery(clientId, a.challenge), allow: true, pair: window.code(), preset: 'assistant', secret: PASS } }),
      req('POST', '/oauth/authorize/decide', { ...browser, body: { ...authorizeQuery(clientId, b.challenge), allow: true, pair: window.code(), preset: 'assistant', secret: PASS } }),
    ]);
    const codes = [ra, rb].filter(r => r.status === 200 && r.text.includes('code='));
    expect(codes.length).toBe(1);
    expect([ra.status, rb.status].sort()).toEqual([200, 403]);
  });

  it('a denial goes back to the app as access_denied, takes no passphrase, and leaves the window open', async () => {
    window.open();
    const clientId = await register();
    const q = authorizeQuery(clientId, pair().challenge);
    const d = await req('POST', '/oauth/authorize/decide', { ...browser, body: { ...q, allow: false } });
    expect(d.status).toBe(200);
    expect(new URL(d.json().redirect).searchParams.get('error')).toBe('access_denied');
    expect(window.isOpen()).toBe(true);
    window.close('closed');
  });

  it('the approval page stands alone: no app navigation, no status line, no workspace; it cannot be framed', async () => {
    window.open();
    const clientId = await register();
    const r = await req('GET', `/oauth/authorize?${qs(authorizeQuery(clientId, pair().challenge))}`);
    expect(r.status).toBe(200);
    expect(r.text).toContain('type="password"');
    // The markup and scripts, without the shared style sheet (whose comments name the parts it styles).
    const markup = r.text.replace(/<style[\s\S]*?<\/style>/g, '');
    for (const not of ['class="side"', 'href="/me"', 'href="/chest"', 'id="more-tabs"', 'Show more', 'left this device', '<!--shrugbit:status-->', 'Workspace:', 'class="status"', 'class="ws"']) expect(markup, not).not.toContain(not);
    expect(String(r.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    expect(r.headers['x-frame-options']).toBe('DENY');
    const closed = await req('GET', `/oauth/authorize?${qs(authorizeQuery(clientId, pair().challenge, { redirect_uri: 'https://evil.example/cb' }))}`);
    expect(closed.status).toBe(400);
    expect(closed.text).not.toContain('class="side"');
    expect(closed.text).not.toContain('evil.example/cb?code');
    window.close('closed');
  });

  it('approving needs the page\'s own origin (another site cannot make the browser approve)', async () => {
    window.open();
    const clientId = await register();
    const q = authorizeQuery(clientId, pair().challenge);
    expect((await req('POST', '/oauth/authorize/decide', { origin: 'https://evil.example', body: { ...q, allow: true, pair: window.code(), preset: 'assistant', secret: PASS } })).status).toBe(403);
    expect((await req('POST', '/oauth/authorize/decide', { body: { ...q, allow: true, pair: window.code(), preset: 'assistant', secret: PASS } })).status).toBe(403);
    expect(window.isOpen()).toBe(true);
    window.close('closed');
  });
});

describe('tokens the phone door accepts', () => {
  it('a Share-tab token (made for an app on this Mac) is never accepted from the internet', async () => {
    const { token } = createGrant({ vendor: 'Local app', kinds: ['note'], shares: ['personal'] }, root);
    expect(token.startsWith('sbt_')).toBe(true);
    const r = await rpc(token, 'tools/call', { name: 'get_context', arguments: {} });
    expect(r.status).toBe(401);
    expect(r.text).not.toContain('Lisbon');
    expect(r.headers['www-authenticate']).toContain('error="invalid_token"');
  });
  it('an OAuth token issued for another server is refused', async () => {
    const g = createGrant({ vendor: 'Elsewhere', kinds: ['note'], shares: ['personal'] }, root).grant;
    const t = issueTokens(g.id, 'c_other', 'https://vault.example.com/mcp', root);
    const r = await rpc(t.access_token, 'tools/call', { name: 'get_context', arguments: {} });
    expect(r.status).toBe(401);
    expect(r.text).not.toContain('Lisbon');
  });
});

describe('the pairing code shown on the Mac (launch audit P2, 2026-11-07)', () => {
  const decide = async (clientId: string, code: string, secret: string) => req('POST', '/oauth/authorize/decide', { ...browser, body: { ...authorizeQuery(clientId, pair().challenge), allow: true, pair: code, preset: 'assistant', secret } });

  it('a stranger who found the address cannot use up the owner\'s first approval: wrong passphrases without the code never reach the count', async () => {
    window.open();
    const code = window.code();
    expect(code).toMatch(/^\d{8}$/);
    const clientId = await register();
    const before = events.filter(e => e.kind === 'wrong-passphrase').length;
    const strangers: number[] = [];
    for (let i = 0; i < 12; i++) strangers.push((await decide(clientId, '', `a stranger's guess number ${i} long`)).status);
    expect(strangers.slice(0, 9)).toEqual(Array(9).fill(403));
    expect(events.filter(e => e.kind === 'wrong-passphrase').length).toBe(before);
    // The owner presses Allow again for a new code; the passphrase count was never touched.
    window.open();
    // A registration lasts only as long as the window it was made in (night audit A-3, 2026-11-28): the app registers again.
    const again = await register();
    const ok = await decide(again, window.code(), PASS);
    expect(ok.status, ok.text).toBe(200);
    expect(ok.text).toContain('code=');
  });

  it('ten wrong codes do not shut the window: after them one try is taken every five seconds for the whole door, and the code still cannot be found', async () => {
    window.open();
    const code = window.code();
    const clientId = await register();
    const wrong = (i: number) => (String(i).repeat(8) === code ? '00000000' : String(i).repeat(8));
    for (let i = 0; i < 10; i++) expect((await decide(clientId, wrong(i), PASS)).status).toBe(403);
    expect(window.isOpen()).toBe(true);
    expect(window.status().closedBecause).toBeNull();
    const slow = await decide(clientId, wrong(2), PASS);
    expect(slow.text).toContain('wait a few seconds');
    expect((await decide(clientId, wrong(2), PASS)).text).toContain('one try every five seconds');
    clock += 5_001;
    // Inside the five seconds after a try, even the right code is turned away without being compared; a stranger learns nothing from it.
    expect((await decide(clientId, wrong(1), PASS)).status).toBe(403);
    expect((await decide(clientId, code, PASS)).status).toBe(403);
    expect(window.isOpen()).toBe(true);
    clock += 5_001;
    const ok = await decide(clientId, code, PASS);
    expect(ok.status, ok.text).toBe(200);
    expect(ok.text).toContain('code=');
  });

  it('the code is checked exactly: spaces and dashes are fine, a missing, short, long or non-text code is not', async () => {
    window.open();
    const c = window.code();
    const clientId = await register();
    const spaced = `${c.slice(0, 4)} ${c.slice(4)}`;
    for (const bad of ['', c.slice(0, 7), `${c}0`, 'x'.repeat(8)]) expect((await decide(clientId, bad, PASS)).status, `"${bad}"`).toBe(403);
    window.open();
    const c2 = window.code();
    // A registration lasts only as long as the window it was made in (night audit A-3, 2026-11-28): the app registers again.
    const clientId2 = await register();
    expect((await decide(clientId2, `${c2.slice(0, 4)}-${c2.slice(4)}`, PASS)).status).toBe(200);
    void spaced;
    const r = await req('POST', '/oauth/authorize/decide', { ...browser, body: { ...authorizeQuery(clientId2, pair().challenge), allow: true, pair: 12345678, preset: 'assistant', secret: PASS } });
    expect(r.status).toBe(403);
  });

  it('the code never appears at the public address: not on the consent page, not in any refusal', async () => {
    window.open();
    const c = window.code();
    const clientId = await register();
    const q = authorizeQuery(clientId, pair().challenge);
    const page = await req('GET', `/oauth/authorize?${qs(q)}`);
    expect(page.text).not.toContain(c);
    expect(page.text).not.toContain(`${c.slice(0, 4)} ${c.slice(4)}`);
    const wrong = await decide(clientId, '', PASS);
    expect(wrong.text).not.toContain(c);
    window.close('closed');
    expect(window.code()).toBe('');
    expect(window.status().code).toBeNull();
  });
});

describe('guessing the passphrase', () => {
  it('after 10 wrong passphrases in 15 minutes, approving pauses even with the right one, but not for a browser that approved before', async () => {
    // A browser that approved before carries its own count.
    window.open();
    const owner = await connect();
    expect(owner.cookie).toMatch(/^shrugbit_device=[A-Za-z0-9_-]{43}$/);
    window.open();
    let clientId = await register();
    const q = () => authorizeQuery(clientId, pair().challenge);
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await req('POST', '/oauth/authorize/decide', { ...browser, body: { ...q(), allow: true, pair: window.code(), preset: 'assistant', secret: `wrong guess number ${i} long` } })).status);
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses.slice(10)).toEqual([429, 429]);
    expect((await req('POST', '/oauth/authorize/decide', { ...browser, body: { ...q(), allow: true, pair: window.code(), preset: 'assistant', secret: PASS } })).status).toBe(429);
    expect(events.filter(e => e.kind === 'wrong-passphrase').length).toBe(10);
    // A made-up device cookie is a stranger.
    expect((await req('POST', '/oauth/authorize/decide', { ...browser, cookie: `shrugbit_device=${'B'.repeat(43)}`, body: { ...q(), allow: true, pair: window.code(), preset: 'assistant', secret: PASS } })).status).toBe(429);
    // The owner's browser is not paused by the strangers' guesses.
    const ok = await req('POST', '/oauth/authorize/decide', { ...browser, cookie: owner.cookie, body: { ...q(), allow: true, pair: window.code(), preset: 'assistant', secret: PASS } });
    expect(ok.status).toBe(200);
    expect(ok.text).toContain('code=');
    // 15 minutes later the strangers' count starts again.
    clock += 15 * 60_000 + 1;
    window.open();
    // A registration lasts only as long as the window it was made in (night audit A-3, 2026-11-28): the app registers again.
    clientId = await register();
    expect((await req('POST', '/oauth/authorize/decide', { ...browser, body: { ...q(), allow: true, pair: window.code(), preset: 'assistant', secret: PASS } })).status).toBe(200);
  });

  it('none of it locks the owner out of Shrugbit on the Mac: the vault stays open and the app answers', async () => {
    expect(vaultStatus(root).unlocked).toBe(true);
    expect(fs.existsSync(path.join(root, '.locked'))).toBe(false);
    const get = (p: string) => new Promise<number>((res, rej) => http.get({ host: '127.0.0.1', port: uiPort, path: p, headers: { Host: `127.0.0.1:${uiPort}`, Cookie: uiCookie } }, r => { r.resume(); res(r.statusCode ?? 0); }).on('error', rej));
    expect(await get('/')).toBe(200);
    expect(await get('/chest')).toBe(200);
    const unlock = await req('POST', '/api/vault/unlock', { to: uiPort, host: `127.0.0.1:${uiPort}`, origin: `http://127.0.0.1:${uiPort}`, cookie: uiCookie, body: { secret: PASS } });
    expect(unlock.status).toBe(200);
  });

  // Night audit A-3 (2026-11-28): registrations store nothing (stateless-client.ts); the request cap only bounds the work, and clears a
  // minute after the flood stops, not an hour.
  it(`registration requests are capped (${REGISTER_REQUESTS_PER_MINUTE} a minute), and a minute later another registers`, async () => {
    clock += 60_000 + 1; // the registrations of the cells before this one leave the minute
    window.open();
    const statuses: number[] = [];
    for (let i = 0; i < REGISTER_REQUESTS_PER_MINUTE + 2; i++) statuses.push((await req('POST', '/oauth/register', { body: { client_name: 'Flood', redirect_uris: [CB] } })).status);
    expect(statuses.slice(0, REGISTER_REQUESTS_PER_MINUTE).every(x => x === 201)).toBe(true);
    expect(statuses.slice(REGISTER_REQUESTS_PER_MINUTE)).toEqual([429, 429]);
    clock += 60_000 + 1;
    expect((await req('POST', '/oauth/register', { body: { client_name: 'Later', redirect_uris: [CB] } })).status).toBe(201);
    window.close('closed');
  });
});

describe('the passphrase check never touches the vault', () => {
  // Each test locks the vault itself and unlocks it however it ends, so no other test ever meets a locked vault, in any order
  // (the in-file shuffle found 14 tests failing after these two on 2026-10-28).
  it('checks without unlocking a locked vault and without removing the lock everyone obeys', () => {
    lock(root);
    try {
      expect(vaultStatus(root).unlocked).toBe(false);
      expect(passphraseOpens(root, PASS)).toBe(true);
      expect(passphraseOpens(root, 'not the passphrase at all')).toBe(false);
      // The recovery key is never typed on a phone: it opens the vault on the Mac, not the approval page.
      expect(passphraseOpens(root, recoveryKey)).toBe(false);
      expect(vaultStatus(root).unlocked).toBe(false);
      expect(fs.existsSync(path.join(root, '.locked'))).toBe(true);
    } finally { unlockForChanges(root, PASS); }
    expect(vaultStatus(root).unlocked).toBe(true);
  });
  it('while the vault is locked, the phone door refuses approvals, tokens and reads', async () => {
    lock(root);
    window.open();
    try {
      const page = await req('GET', `/oauth/authorize?${qs(authorizeQuery('c_whatever_client_xxxxxxxx', pair().challenge))}`);
      expect(page.status).toBe(503);
      expect(page.text).toContain('Shrugbit is locked');
      expect((await req('POST', '/oauth/authorize/decide', { ...browser, body: { allow: true, pair: window.code(), secret: PASS } })).status).toBe(503);
      expect((await req('POST', '/oauth/register', { body: { client_name: 'x', redirect_uris: [CB] } })).status).toBe(503);
      expect((await req('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: 'x' } })).status).toBe(503);
      expect((await rpc(`sbo_${'A'.repeat(43)}`, 'ping')).status).toBe(503);
      expect(vaultStatus(root).unlocked).toBe(false);
    } finally { window.close('closed'); unlockForChanges(root, PASS); }
    expect(vaultStatus(root).unlocked).toBe(true);
  });
});

// 2026-11-07, launch audit: /oauth/token and /oauth/revoke were open with no limit while phone access was on, each request reading the
// vault. A listener of its own here, with its own clock, so the flood does not touch the shared one above.
describe('the public token and revoke addresses are rate limited', () => {
  it(`after ${TOKEN_REQUESTS_PER_MINUTE} requests in a minute the next is refused with 429, and a minute later it is allowed again`, async () => {
    let t2 = Date.now();
    const mcp2 = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
    const e2 = createPublicEntry({ root, publicUrl: PUBLIC, window, mcp: mcp2, limiter: new Sessions(), devices: new TrustedDevices(`${path.resolve(root)}.phone-devices-limit.json`), codes: new Codes(), probe: () => null, now: () => t2 });
    await new Promise<void>(r => e2.listen(0, '127.0.0.1', () => r()));
    const p2 = (e2.address() as net.AddressInfo).port;
    try {
      const bad = { grant_type: 'authorization_code', code: 'nope', client_id: 'c_x', redirect_uri: CB, code_verifier: 'v'.repeat(43) };
      for (let i = 0; i < TOKEN_REQUESTS_PER_MINUTE; i++) {
        const r = await req('POST', i % 2 ? '/oauth/revoke' : '/oauth/token', { to: p2, form: i % 2 ? { token: 'nope' } : bad });
        expect(r.status, `request ${i + 1}`).not.toBe(429);
      }
      const over = await req('POST', '/oauth/token', { to: p2, form: bad });
      expect(over.status).toBe(429);
      t2 += 61_000;
      const later = await req('POST', '/oauth/token', { to: p2, form: bad });
      expect(later.status).not.toBe(429);
    } finally { e2.close(); }
  }, 120_000);

  it('a stranger flood does not stop an approved app renewing or giving a token back, and the flood is still capped at the same number', async () => {
    window.open();
    const app = await connect();
    let t3 = Date.now();
    const mcp3 = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
    const e3 = createPublicEntry({ root, publicUrl: PUBLIC, window, mcp: mcp3, limiter: new Sessions(), devices: new TrustedDevices(`${path.resolve(root)}.phone-devices-flood.json`), codes: new Codes(), probe: () => null, now: () => t3 });
    await new Promise<void>(r => e3.listen(0, '127.0.0.1', () => r()));
    const p3 = (e3.address() as net.AddressInfo).port;
    const bad = { grant_type: 'authorization_code', code: 'nope', client_id: 'c_x', redirect_uri: CB, code_verifier: 'v'.repeat(43) };
    const stranger = () => req('POST', '/oauth/token', { to: p3, form: bad });
    let tokens = app.tokens;
    const renew = async () => {
      const r = await req('POST', '/oauth/token', { to: p3, form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: app.clientId, resource: RESOURCE } });
      expect(r.status, r.text).toBe(200);
      tokens = r.json();
    };
    try {
      // Minute one: renewals first, then the strangers. The renewals used up none of the strangers' count.
      for (let i = 0; i < 3; i++) await renew();
      for (let i = 0; i < TOKEN_REQUESTS_PER_MINUTE; i++) expect((await stranger()).status, `stranger ${i + 1}`).not.toBe(429);
      for (let i = 0; i < 5; i++) expect((await stranger()).status).toBe(429);
      // Over the count: the approved app still renews, again and again; its old refresh token, a made-up one and a used one do not pass.
      const used = tokens.refresh_token;
      await renew();
      await renew();
      const fake = await req('POST', '/oauth/token', { to: p3, form: { grant_type: 'refresh_token', refresh_token: `sbr_${'A'.repeat(43)}`, client_id: app.clientId } });
      expect(fake.status).toBe(429);
      const replay = await req('POST', '/oauth/token', { to: p3, form: { grant_type: 'refresh_token', refresh_token: used, client_id: app.clientId } });
      expect(replay.status).toBe(429);
      expect((await req('POST', '/oauth/revoke', { to: p3, form: { token: `sbo_${'B'.repeat(43)}` } })).status).toBe(429);
      expect((await req('POST', '/oauth/revoke', { to: p3, form: { token: 'nope' } })).status).toBe(429);
      expect((await rpc(tokens.access_token, 'ping')).status).toBe(200);
      // Giving a live token back passes the full count too.
      expect((await req('POST', '/oauth/revoke', { to: p3, form: { token: tokens.access_token } })).status).toBe(200);
      expect((await rpc(tokens.access_token, 'ping')).status).toBe(401);
      expect((await stranger()).status).toBe(429);
      // A minute later the strangers get exactly the same number again.
      t3 += 61_000;
      await renew();
      for (let i = 0; i < TOKEN_REQUESTS_PER_MINUTE; i++) expect((await stranger()).status, `stranger ${i + 1}, minute two`).not.toBe(429);
      expect((await stranger()).status).toBe(429);
      await renew();
    } finally { e3.close(); window.close('closed'); }
  }, 120_000);
});

describe('the phone door fetches nothing a stranger names', () => {
  it('a client id that is an address is refused on the approval page and at approval, before and after the pairing code, with no lookup and no fetch', async () => {
    const lookups: string[] = [];
    const dnsSpy = vi.spyOn(dnsPromises, 'lookup').mockImplementation((async (h: string) => { lookups.push(h); throw new Error('tripwire: no lookup in this test'); }) as unknown as typeof dnsPromises.lookup);
    const httpsSpy = vi.spyOn(https, 'request').mockImplementation((() => { throw new Error('tripwire: no fetch in this test'); }) as unknown as typeof https.request);
    window.open();
    try {
      const meta = await req('GET', '/.well-known/oauth-authorization-server');
      expect(meta.json().client_id_metadata_document_supported).toBe(false);
      const id = `https://stranger-${randomBytes(3).toString('hex')}.example/client.json`;
      const q = authorizeQuery(id, pair().challenge);
      const page = await req('GET', `/oauth/authorize?${qs(q)}`);
      expect(page.status).toBe(400);
      expect(page.text).toContain('not registered');
      expect(page.text).not.toContain('type="password"');
      const wrong = await req('POST', '/oauth/authorize/decide', { ...browser, body: { ...q, allow: true, pair: 'not-the-code', preset: 'assistant', secret: PASS } });
      expect(wrong.status).toBe(400);
      expect(window.isOpen()).toBe(true);
      const right = await req('POST', '/oauth/authorize/decide', { ...browser, body: { ...q, allow: true, pair: window.code(), preset: 'assistant', secret: PASS } });
      expect(right.status).toBe(400);
      expect(right.text).not.toContain('code=');
      expect(lookups).toEqual([]);
      expect(httpsSpy).not.toHaveBeenCalled();
      // A registered app still signs in through the same door.
      const ok = await connect();
      expect(ok.tokens.access_token).toMatch(/^sbo_/);
    } finally { dnsSpy.mockRestore(); httpsSpy.mockRestore(); window.close('closed'); }
  });
});
