// Lanes for agents that sign in by themselves (src/connect/lanes.ts, oauth.ts, phone/public-entry.ts): an agent connects one
// thread to a lane's own address, signs in with OAuth 2.1, and the person approves that lane. Graded with the official MCP
// SDK client doing the whole sign-in (discovery from the 401, the lane's own protected-resource document, registration,
// PKCE, the code for a token) through the phone door exactly as Tailscale forwards it; then on what a thief or a hijacked
// thread would try: the key at another lane's address or at /mcp, a /mcp key at a lane's address, a code for one lane
// redeemed for another, a locked area the lane is not for, a refresh moved to another address, and the door's path tricks.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { loadGrants } from '../src/connect/grants.js';
import { Codes, s256 } from '../src/connect/oauth.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { readAccess } from '../src/connect/ledger.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { ConnectionWindow } from '../src/phone/window.js';
import { PUBLIC_ROUTES, createPublicEntry } from '../src/phone/public-entry.js';
import { createUiServer } from '../src/server.js';
import { listenInRange } from './helpers/lane-ports.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lanes-oauth-'));
const PASS = 'lanes oauth passphrase, long enough to pass';
const NAME = 'shrugbit-lanes7.tail9876.ts.net';
const PUBLIC = `https://${NAME}`;
const CB = 'https://agent.example.com/oauth/callback';
const LINES = {
  shopping: { word: 'Tamberlo', sub: 'wishlist', text: 'Tamberlo line: I want a green rain jacket from a small outdoor brand.' },
  work: { word: 'Velmora', sub: 'meetings', text: 'Velmora line: the quarterly roadmap review moves to Thursday mornings.' },
  health: { word: 'Brindlecap', sub: 'condition', text: 'Brindlecap line: my physiotherapist suggested gentle stretching for my knee.' },
  style: { word: 'Fennimore', sub: 'answers', text: 'Fennimore line: I like short answers with bullet points.' },
} as const;
type Area = keyof typeof LINES;
const areasIn = (text: string): Area[] => (Object.keys(LINES) as Area[]).filter(a => text.includes(LINES[a].word));

let clock = Date.now();
const now = () => clock;
const window = new ConnectionWindow(now);
let door: http.Server;
let doorPort = 0;

type Res = { status: number; headers: http.IncomingHttpHeaders; text: string; json: () => any };
/** As Tailscale's service on the Mac forwards a request from the internet: to 127.0.0.1, with the public Host. Raw target. */
function req(method: string, target: string, o: { to?: number; host?: string; origin?: string; cookie?: string; body?: unknown; form?: Record<string, string>; auth?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    let body: string | undefined;
    const headers: Record<string, string> = { Host: o.host ?? NAME, 'X-Forwarded-Proto': 'https' };
    if (o.origin) headers.Origin = o.origin;
    if (o.cookie) headers.Cookie = o.cookie;
    if (o.auth) headers.Authorization = o.auth;
    if (o.form) { body = new URLSearchParams(o.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (o.body !== undefined) { body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
    if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port: o.to ?? doorPort, method, path: target, headers }, res => {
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
let rpcId = 0;
const rpc = (target: string, token: string, method: string, params: Record<string, unknown> = {}, to?: number, host?: string) => req('POST', target, { to, host, auth: `Bearer ${token}`, body: { jsonrpc: '2.0', id: ++rpcId, method, params } });
const pair = () => { const v = randomBytes(32).toString('base64url'); return { verifier: v, challenge: s256(v) }; };
const qs = (q: Record<string, string>) => new URLSearchParams(q).toString();

/**
 * The SDK's fetch, as the internet reaches this Mac: https://<name>/... becomes a request to the door on 127.0.0.1 with the
 * public Host, sent with node:http so nothing is added or tidied on the way.
 */
const viaDoor = (port: number) => async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (u.origin !== PUBLIC) throw new Error(`the client tried to reach ${u.origin}`);
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
  headers.host = NAME;
  headers['x-forwarded-proto'] = 'https';
  const raw = init?.body;
  const body = raw === undefined || raw === null ? undefined : typeof raw === 'string' ? raw : raw instanceof URLSearchParams ? raw.toString() : String(raw);
  if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body));
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method: init?.method ?? 'GET', path: `${u.pathname}${u.search}`, headers }, res => {
      const chunks: Buffer[] = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(', ') : v);
        const status = res.statusCode ?? 500;
        resolve(new Response(status === 202 || status === 204 ? null : Buffer.concat(chunks), { status, headers: h }));
      });
    });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
};

/** An agent's thread as the SDK sees it: in memory, one thread, one lane. */
class Thread implements OAuthClientProvider {
  info: any;
  saved: any;
  verifier = '';
  authUrl: URL | null = null;
  constructor(private readonly name: string) {}
  get redirectUrl() { return CB; }
  get clientMetadata() { return { client_name: this.name, redirect_uris: [CB], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }; }
  clientInformation() { return this.info; }
  saveClientInformation(i: unknown) { this.info = i; }
  tokens() { return this.saved; }
  saveTokens(t: unknown) { this.saved = t; }
  redirectToAuthorization(u: URL) { this.authUrl = u; }
  saveCodeVerifier(v: string) { this.verifier = v; }
  codeVerifier() { return this.verifier; }
}

beforeAll(async () => {
  resetRateLimits();
  for (const a of Object.keys(LINES) as Area[]) addItem({ kind: 'note', text: LINES[a].text, share: 'personal' }, root);
  for (const an of analyzeVault(root)) for (const s of an.spans) {
    const a = (Object.keys(LINES) as Area[]).find(x => LINES[x].text === s.text);
    if (a) recordUser(root, an.file.id, s.key, { silo: a, sub: LINES[a].sub });
  }
  encryptVault(root, { keychain: false, passphrase: PASS });
  const mcp = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
  const codes = new Codes();
  const limiter = new Sessions();
  const devices = new TrustedDevices(`${path.resolve(root)}.phone-devices.json`);
  ({ server: door, port: doorPort } = await listenInRange(() => createPublicEntry({ root, publicUrl: PUBLIC, window, mcp, limiter, devices, codes, probe: () => null, now })));
}, 120_000);
afterAll(() => { door?.close(); });

const tokensOf: Record<string, { access_token: string; refresh_token: string; clientId: string }> = {};

describe('the official MCP client signs one thread in to a lane, through the phone door', () => {
  it('discovery from the 401, the lane\'s own document, registration, PKCE and the token: the key reads the Shopping lane only', async () => {
    window.open();
    const thread = new Thread('Muse');
    const target = new URL(`${PUBLIC}/mcp/lane/shopping`);
    const first = new Client({ name: 'Muse shopping thread', version: '1.0.0' });
    await expect(first.connect(new StreamableHTTPClientTransport(target, { authProvider: thread, fetch: viaDoor(doorPort) }))).rejects.toThrow(/Unauthorized/);
    // The SDK found the lane's own document and asked for a key bound to the lane's address (RFC 8707).
    expect(thread.authUrl).not.toBeNull();
    const q = Object.fromEntries(thread.authUrl!.searchParams);
    expect(thread.authUrl!.origin + thread.authUrl!.pathname).toBe(`${PUBLIC}/oauth/authorize`);
    expect(q).toMatchObject({ resource: `${PUBLIC}/mcp/lane/shopping`, code_challenge_method: 'S256', redirect_uri: CB });
    // The phone door's registration is stateless: a signed id, nothing stored until approval.
    expect(thread.info.client_id).toMatch(/^p\./);
    // The person sees the Shopping lane, already chosen, and approves with the passphrase.
    const page = await req('GET', `${thread.authUrl!.pathname}${thread.authUrl!.search}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('Shopping lane');
    expect(page.text).toContain('value="lane:shopping" checked');
    expect(page.text).toContain('Never gets work, health, money, family or identity.');
    expect(page.text).not.toContain('value="assistant"');
    const d = await req('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...q, allow: true, pair: window.code(), preset: 'lane:shopping', secret: PASS } });
    expect(d.status, d.text).toBe(200);
    const code = new URL(d.json().redirect).searchParams.get('code')!;
    const t1 = new StreamableHTTPClientTransport(target, { authProvider: thread, fetch: viaDoor(doorPort) });
    await t1.finishAuth(code);
    expect(thread.saved.access_token).toMatch(/^sbo_/);
    // Connected: the tools, and only the Shopping lane's part.
    const client = new Client({ name: 'Muse shopping thread', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(target, { authProvider: thread, fetch: viaDoor(doorPort) }));
    const ctx = await client.callTool({ name: 'get_context', arguments: {} });
    expect(areasIn(JSON.stringify(ctx)).sort()).toEqual(['shopping', 'style']);
    const found = await client.callTool({ name: 'search', arguments: { query: 'Velmora roadmap Brindlecap knee' } });
    expect(areasIn(JSON.stringify(found))).toEqual([]);
    await client.close();
    const g = loadGrants(root).find(x => x.lane === 'shopping' && x.agent === 'Muse')!;
    expect(g).toMatchObject({ vendor: 'Muse (Shopping lane, phone access)', agent: 'Muse', lane: 'shopping', preset: 'lane:shopping' });
    expect(g.scope.silos).toEqual(['shopping', 'style', 'interests']);
    tokensOf.shopping = { ...thread.saved, clientId: thread.info.client_id };
  }, 60_000);

  it('the same key at /mcp and at every other lane\'s address: 401, and the refusal is in the record under the Shopping lane', async () => {
    const key = tokensOf.shopping.access_token;
    for (const target of ['/mcp', '/mcp/lane/work', '/mcp/lane/health', '/mcp/lane/general']) {
      const r = await rpc(target, key, 'tools/call', { name: 'get_context', arguments: {} });
      expect(`${target} ${r.status}`).toBe(`${target} 401`);
      expect(areasIn(r.text)).toEqual([]);
      expect(String(r.headers['www-authenticate'])).toContain('error="invalid_token"');
    }
    expect((await rpc('/mcp/lane/shopping', key, 'tools/call', { name: 'get_context', arguments: {} })).status).toBe(200);
    const denied = readAccess(root, 200).filter(e => e.outcome === 'denied' && e.lane === 'shopping' && e.agent === 'Muse');
    expect(denied.map(e => e.detail)).toEqual(expect.arrayContaining(['a key for /mcp/lane/shopping used at /mcp', 'a key for /mcp/lane/shopping used at /mcp/lane/work']));
  });

  it('a refresh keeps the key on its lane: naming no address renews it there; naming /mcp or another lane is refused', async () => {
    const t = tokensOf.shopping;
    const moved = await req('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.clientId, resource: `${PUBLIC}/mcp` } });
    expect(moved.status).toBe(400);
    expect(moved.json().error).toBe('invalid_grant');
    const other = await req('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.clientId, resource: `${PUBLIC}/mcp/lane/work` } });
    expect(other.status).toBe(400);
    const r = await req('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.clientId } });
    expect(r.status, r.text).toBe(200);
    const fresh = r.json().access_token;
    expect((await rpc('/mcp/lane/shopping', fresh, 'tools/call', { name: 'get_context', arguments: {} })).status).toBe(200);
    expect((await rpc('/mcp', fresh, 'tools/call', { name: 'get_context', arguments: {} })).status).toBe(401);
  });
});

describe('the reverse: a key made for /mcp at a lane\'s address', () => {
  it('is refused at every lane\'s address, and works at /mcp', async () => {
    window.open();
    const thread = new Thread('Claude');
    const target = new URL(`${PUBLIC}/mcp`);
    await expect(new Client({ name: 'c', version: '1' }).connect(new StreamableHTTPClientTransport(target, { authProvider: thread, fetch: viaDoor(doorPort) }))).rejects.toThrow(/Unauthorized/);
    const q = Object.fromEntries(thread.authUrl!.searchParams);
    expect(q.resource).toBe(`${PUBLIC}/mcp`);
    const page = await req('GET', `${thread.authUrl!.pathname}${thread.authUrl!.search}`);
    expect(page.text).toContain('value="assistant"');
    const d = await req('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...q, allow: true, pair: window.code(), preset: 'assistant', secret: PASS } });
    await new StreamableHTTPClientTransport(target, { authProvider: thread, fetch: viaDoor(doorPort) }).finishAuth(new URL(d.json().redirect).searchParams.get('code')!);
    const key = thread.saved.access_token;
    for (const id of ['shopping', 'work', 'health', 'travel', 'money', 'family', 'companion', 'general']) {
      const r = await rpc(`/mcp/lane/${id}`, key, 'tools/call', { name: 'get_context', arguments: {} });
      expect(`${id} ${r.status}`).toBe(`${id} 401`);
    }
    const ok = await rpc('/mcp', key, 'tools/call', { name: 'get_context', arguments: {} });
    expect(ok.status).toBe(200);
    expect(areasIn(ok.text).sort()).toEqual(['style', 'work']);
    const g = loadGrants(root).find(x => x.vendor === 'Claude (phone access)')!;
    expect(g.lane).toBeUndefined();
    expect(g.agent).toBeUndefined();
  }, 60_000);
});

describe('what the approval may make for a lane', () => {
  async function start(laneId: string, name = 'Grok Bot') {
    window.open();
    const reg = await req('POST', '/oauth/register', { body: { client_name: name, redirect_uris: [CB] } });
    expect(reg.status, reg.text).toBe(201);
    const clientId = reg.json().client_id;
    const p = pair();
    const q = { response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: p.challenge, code_challenge_method: 'S256', state: 's', resource: `${PUBLIC}/mcp/lane/${laneId}` };
    return { clientId, p, q };
  }

  it('a lane\'s address connects as that lane only; a locked area opens only for the lane it is for, and only when ticked', async () => {
    const a = await start('shopping');
    expect((await req('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...a.q, allow: true, pair: window.code(), preset: 'assistant', secret: PASS } })).status).toBe(400);
    expect((await req('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...a.q, allow: true, pair: window.code(), preset: 'lane:work', secret: PASS } })).status).toBe(400);
    expect((await req('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...a.q, allow: true, pair: window.code(), preset: 'lane:shopping', open: ['health'], secret: PASS } })).status).toBe(400);
    expect(window.isOpen()).toBe(true);
    // The Health coach: the page offers to open Health, unticked; approving without ticking it keeps Health closed.
    const h = await start('health', 'Muse');
    const page = await req('GET', `/oauth/authorize?${qs(h.q)}`);
    expect(page.text).toContain('name="open" value="health"');
    expect(page.text).not.toContain('value="health" checked');
    const closed = await req('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...h.q, allow: true, pair: window.code(), preset: 'lane:health', secret: PASS } });
    const t1 = await req('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code: new URL(closed.json().redirect).searchParams.get('code')!, client_id: h.clientId, redirect_uri: CB, code_verifier: h.p.verifier, resource: h.q.resource } });
    expect(t1.status, t1.text).toBe(200);
    expect(areasIn((await rpc('/mcp/lane/health', t1.json().access_token, 'tools/call', { name: 'get_context', arguments: {} })).text)).toEqual(['style']);
    // Ticked: Health opens for this lane, and only for it.
    const h2 = await start('health', 'Muse');
    const open = await req('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...h2.q, allow: true, pair: window.code(), preset: 'lane:health', open: ['health'], secret: PASS } });
    const t2 = await req('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code: new URL(open.json().redirect).searchParams.get('code')!, client_id: h2.clientId, redirect_uri: CB, code_verifier: h2.p.verifier, resource: h2.q.resource } });
    expect(areasIn((await rpc('/mcp/lane/health', t2.json().access_token, 'tools/call', { name: 'get_context', arguments: {} })).text).sort()).toEqual(['health', 'style']);
  });

  it('a code made for one lane cannot be redeemed for another address, and is used up by trying', async () => {
    for (const resource of [`${PUBLIC}/mcp`, `${PUBLIC}/mcp/lane/shopping`]) {
      const a = await start('work');
      const d = await req('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...a.q, allow: true, pair: window.code(), preset: 'lane:work', secret: PASS } });
      const code = new URL(d.json().redirect).searchParams.get('code')!;
      const r = await req('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: a.clientId, redirect_uri: CB, code_verifier: a.p.verifier, resource } });
      expect(r.status).toBe(400);
      expect(r.json().error).toBe('invalid_target');
      const again = await req('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: a.clientId, redirect_uri: CB, code_verifier: a.p.verifier, resource: a.q.resource } });
      expect(again.json().error).toBe('invalid_grant');
    }
  });

  it('an address that is not one of this vault\'s lanes is refused on the approval page', async () => {
    for (const resource of [`${PUBLIC}/mcp/lane/Shopping`, `${PUBLIC}/mcp/lane/unknown`, `${PUBLIC}/mcp/lane/shopping/../work`, `https://evil.example/mcp/lane/shopping`, `${PUBLIC}/mcp/lane/`]) {
      const a = await start('shopping');
      const r = await req('GET', `/oauth/authorize?${qs({ ...a.q, resource })}`);
      expect(`${resource} ${r.status}`).toBe(`${resource} 400`);
      expect(r.text).toContain('different server');
    }
    window.close('closed');
  });
});

describe('the phone door answers each lane\'s address exactly, and nothing near it', () => {
  it('lists the eight lane addresses and their documents, and each document names its lane\'s address', async () => {
    const lanes = PUBLIC_ROUTES.filter(r => r.path.includes('/lane/'));
    expect(lanes.length).toBe(16);
    for (const id of ['shopping', 'work', 'health', 'travel', 'money', 'family', 'companion', 'general']) {
      const doc = await req('GET', `/.well-known/oauth-protected-resource/mcp/lane/${id}`);
      expect(doc.status).toBe(200);
      expect(doc.json()).toMatchObject({ resource: `${PUBLIC}/mcp/lane/${id}`, authorization_servers: [PUBLIC] });
      const none = await req('POST', `/mcp/lane/${id}`, { body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
      expect(none.status).toBe(401);
      expect(none.headers['www-authenticate']).toBe(`Bearer resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource/mcp/lane/${id}"`);
    }
  });

  it('path tricks on a lane\'s address are 404 with an empty body, even with a good key', async () => {
    const key = tokensOf.shopping?.access_token ?? `sbo_${'A'.repeat(43)}`;
    const tricks = [
      '/mcp/lane/shopping/../work', '/mcp/lane/work/../shopping', '/mcp/lane/./shopping', '/mcp/lane/shopping/.', '/mcp/lane/%2e%2e/work',
      '/mcp/lane/shopping%2F..%2Fwork', '/mcp/lane%2Fshopping', '/mcp%2Flane%2Fshopping', '/mcp/lane/shopping%2f', '/mcp/lane/%73hopping',
      '//mcp/lane/shopping', '/mcp//lane/shopping', '/mcp/lane//shopping', '///mcp/lane/shopping',
      '/mcp/lane/shopping/', '/mcp/lane/shoppingx', '/mcp/lane/shopping.json', '/mcp/lane/shopping;x', '/mcp/lane/shopping%00', '/mcp/lane/shopping%20', '/mcp/lane/', '/mcp/lane',
      '/MCP/lane/shopping', '/mcp/LANE/shopping', '/mcp/lane/Shopping', '/mcp/lane/SHOPPING', '/Mcp/Lane/Shopping',
      '/mcp/lane/unknown', '/mcp/lanes/shopping', '/lane/shopping', `${PUBLIC}/mcp/lane/shopping`,
      '/.well-known/oauth-protected-resource/mcp/lane/Shopping', '/.well-known/oauth-protected-resource/mcp/lane/shopping/', '/.well-known/oauth-protected-resource/mcp/lane/../lane/work',
      '/.well-known/oauth-protected-resource/mcp/lane', '/.well-known/oauth-authorization-server/mcp/lane/shopping',
    ];
    let checked = 0;
    for (const p of tricks) for (const m of ['GET', 'POST']) {
      const r = await req(m, p, m === 'POST' ? { auth: `Bearer ${key}`, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } } } : { auth: `Bearer ${key}` });
      checked++;
      expect(`${m} ${p} -> ${r.status} [${r.text.slice(0, 40)}]`).toBe(`${m} ${p} -> 404 []`);
    }
    // A lane's document takes GET only.
    for (const m of ['POST', 'PUT', 'DELETE']) expect((await req(m, '/.well-known/oauth-protected-resource/mcp/lane/shopping', { body: {} })).status).toBe(404);
    expect(checked).toBe(tricks.length * 2);
    console.log(`phone door: ${checked} lane path tricks, all 404 with an empty body`);
  });
});

describe('remote mode (a vault on a server): the same lanes', () => {
  const REMOTE = 'https://vault.lanes.example';
  let ui: http.Server;
  let mcp: http.Server;
  let uiPort = 0;
  let mcpPort = 0;
  let cookie = '';
  const remoteRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lanes-remote-'));
  const r = (method: string, target: string, o: Parameters<typeof req>[2] = {}) => req(method, target, { host: 'vault.lanes.example', ...o });

  beforeAll(async () => {
    for (const a of Object.keys(LINES) as Area[]) addItem({ kind: 'note', text: LINES[a].text, share: 'personal' }, remoteRoot);
    for (const an of analyzeVault(remoteRoot)) for (const s of an.spans) {
      const a = (Object.keys(LINES) as Area[]).find(x => LINES[x].text === s.text);
      if (a) recordUser(remoteRoot, an.file.id, s.key, { silo: a, sub: LINES[a].sub });
    }
    encryptVault(remoteRoot, { keychain: false, passphrase: PASS });
    ({ server: mcp, port: mcpPort } = await listenInRange(() => createMcpHttpServer({ port: 0, root: remoteRoot, publicUrl: REMOTE })));
    ({ server: ui, port: uiPort } = await listenInRange(p => createUiServer({ port: p, mcpPort, root: remoteRoot, publicUrl: REMOTE })));
    const login = await r('POST', '/login', { to: uiPort, origin: REMOTE, body: { secret: PASS } });
    expect(login.status).toBe(200);
    cookie = String(login.headers['set-cookie']?.[0] ?? '').split(';')[0];
  }, 120_000);
  afterAll(() => { ui?.close(); mcp?.close(); });

  it('each lane\'s document, the consent page with the lane chosen, and a key that works only at its lane\'s address', async () => {
    const doc = await r('GET', '/.well-known/oauth-protected-resource/mcp/lane/work', { to: uiPort });
    expect(doc.json()).toMatchObject({ resource: `${REMOTE}/mcp/lane/work`, authorization_servers: [REMOTE] });
    const none = await r('POST', '/mcp/lane/work', { to: mcpPort, body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
    expect(none.headers['www-authenticate']).toBe(`Bearer resource_metadata="${REMOTE}/.well-known/oauth-protected-resource/mcp/lane/work"`);
    const reg = await r('POST', '/oauth/register', { to: uiPort, body: { client_name: 'dots', redirect_uris: [CB] } });
    const clientId = reg.json().client_id;
    const p = pair();
    const q = { response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: p.challenge, code_challenge_method: 'S256', state: 's', resource: `${REMOTE}/mcp/lane/work` };
    const page = await r('GET', `/oauth/authorize?${qs(q)}`, { to: uiPort, cookie });
    expect(page.status).toBe(200);
    expect(page.text).toContain('value="lane:work" checked');
    // dots pools what it learns across its threads: the page says so.
    expect(page.text).toContain('pools what it learns across its threads');
    const d = await r('POST', '/oauth/authorize/decide', { to: uiPort, cookie, origin: REMOTE, body: { ...q, allow: true, pair: window.code(), preset: 'lane:work', secret: PASS } });
    expect(d.status, d.text).toBe(200);
    const t = await r('POST', '/oauth/token', { to: uiPort, form: { grant_type: 'authorization_code', code: new URL(d.json().redirect).searchParams.get('code')!, client_id: clientId, redirect_uri: CB, code_verifier: p.verifier, resource: q.resource } });
    expect(t.status, t.text).toBe(200);
    const key = t.json().access_token;
    // Sent with the remote vault's own Host: its apps' port refuses any other.
    const ok = await rpc('/mcp/lane/work', key, 'tools/call', { name: 'get_context', arguments: {} }, mcpPort, 'vault.lanes.example');
    expect(ok.status).toBe(200);
    expect(areasIn(ok.text).sort()).toEqual(['style', 'work']);
    for (const target of ['/mcp', '/mcp/lane/shopping']) expect((await rpc(target, key, 'tools/call', { name: 'get_context', arguments: {} }, mcpPort, 'vault.lanes.example')).status).toBe(401);
    expect(loadGrants(remoteRoot).find(g => g.lane === 'work')).toMatchObject({ vendor: 'dots (Work lane)', agent: 'dots' });
  });
});
