// Verification, 2026-10-27, area 1: phone mode's public listener (src/phone/public-entry.ts), the only door Tailscale Funnel
// opens to a Shrugbit on a person's Mac. Adds cases that tests/public-entry-routes.test.ts does not have: request targets in
// absolute form, encoded, doubled, dotted, mixed case and very long; Host and X-Forwarded-Host forms; hostile client names
// on the approval page; the window closing between the page and the decision, and eight approvals at once; codes refused
// for each wrong part, expired, or redeemed twice at once; refresh reuse; the client-id document fetch with a stubbed DNS
// (no real query is made, and a tripwire refuses any connection off this computer); and guessing counted apart from the Mac.
//
// A test marked it.fails is written to the documented property and fails today: the gap is visible while the suite stays
// green. Sample data only; temporary folders; listeners on 127.0.0.1, ports 4700 to 4729.
import { vi } from 'vitest';
const CLOSED = vi.hoisted(() => {
  // A model, a demand board and shops that do not answer (ports set aside and never listened on), before src/server.ts reads them.
  process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:4797';
  process.env.SHRUGBIT_DEMAND_BOARD = 'http://127.0.0.1:4798';
  process.env.SHRUGBIT_SHOP_URL = 'http://127.0.0.1:4799';
  process.env.SHRUGBIT_SELFTEST_APP_CONFIGS = '{}';
  return true;
});
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import dnsPromises from 'node:dns/promises';
import { randomBytes } from 'node:crypto';
import { addItem } from '../../src/context/vault.js';
import { SUBS } from '../../src/context/silo.js';
import { analyzeVault } from '../../src/sentinel/analyze.js';
import { recordUser } from '../../src/sentinel/state.js';
import { encryptVault, vaultStatus } from '../../src/secure/vault-fs.js';
import { createGrant, loadGrants } from '../../src/connect/grants.js';
import { PRESETS, presetInput } from '../../src/connect/presets.js';
import { renderConsent } from '../../src/ui/oauth.js';
import { Codes, cleanClientName, fetchPublicJson, isPublicAddress, resolveClient, s256 } from '../../src/connect/oauth.js';
import { createMcpHttpServer } from '../../src/connect/mcp-http.js';
import { resetRateLimits } from '../../src/connect/mcp.js';
import { Sessions, TrustedDevices } from '../../src/secure/session.js';
import { createUiServer } from '../../src/server.js';
import { readLocalKey, localCookieName } from '../../src/secure/local-key.js';
import { ConnectionWindow } from '../../src/phone/window.js';
import { createPublicEntry } from '../../src/phone/public-entry.js';
import { freeIn, listenIn, outgoingTripwire, rawRequest, request, type Res } from './helpers.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-verify-phone-'));
const PASS = 'copper lantern orbit meadow sixty';
const NAME = 'shrugbit-v7q2xk.tail0000.ts.net';
const PUBLIC = `https://${NAME}`;
const RESOURCE = `${PUBLIC}/mcp`;
const CB = 'https://claude.ai/api/mcp/auth_callback';
const FACT = 'Planted verify line: the spare studio key is under the blue planter.';
const FACT_WORDS = 'spare studio key is under the blue planter';
let clock = Date.now();
const now = () => clock;
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); });

type Entry = { port: number; window: ConnectionWindow; events: Array<{ kind: string; app?: string }> };
let entryN = 0;
async function startEntry(): Promise<Entry> {
  const window = new ConnectionWindow(now);
  const events: Entry['events'] = [];
  const mcp = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
  const server = createPublicEntry({ root, publicUrl: PUBLIC, window, mcp, limiter: new Sessions(), devices: new TrustedDevices(`${path.resolve(root)}.phone-devices-${++entryN}.json`), codes: new Codes(), probe: () => null, now, onEvent: e => events.push(e) });
  servers.push(server);
  return { port: await listenIn(server, 4700, 4729), window, events };
}

/** A request as Tailscale's service on the Mac forwards it from the internet: to 127.0.0.1, with the public Host. */
function req(e: Entry, method: string, p: string, o: { host?: string; headers?: Record<string, string>; body?: unknown; form?: Record<string, string>; auth?: string; origin?: string; cookie?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = { Host: o.host ?? NAME, 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https', ...(o.headers ?? {}) };
  if (o.origin) headers.Origin = o.origin;
  if (o.cookie) headers.Cookie = o.cookie;
  if (o.auth) headers.Authorization = o.auth;
  return request(e.port, method, p, { headers, body: o.body, form: o.form });
}
const pair = () => { const v = randomBytes(32).toString('base64url'); return { verifier: v, challenge: s256(v) }; };
const qs = (q: Record<string, string>) => new URLSearchParams(q).toString();
const authorizeQuery = (clientId: string, challenge: string, over: Record<string, string> = {}) => ({ response_type: 'code', client_id: clientId, redirect_uri: CB, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-verify', resource: RESOURCE, ...over });
async function register(e: Entry, name = 'Claude', uris = [CB]): Promise<string> {
  const r = await req(e, 'POST', '/oauth/register', { body: { client_name: name, redirect_uris: uris } });
  expect(r.status, r.text).toBe(201);
  return r.json().client_id;
}
const decide = (e: Entry, q: Record<string, string>, secret: string, o: { cookie?: string; headers?: Record<string, string> } = {}) =>
  req(e, 'POST', '/oauth/authorize/decide', { origin: PUBLIC, cookie: o.cookie, headers: o.headers, body: { ...q, allow: true, preset: 'assistant', pair: e.window.code(), secret } });
const token = (e: Entry, form: Record<string, string>) => req(e, 'POST', '/oauth/token', { form });
let rpcId = 0;
const rpc = (e: Entry, tok: string, method: string, params: Record<string, unknown> = {}) => req(e, 'POST', '/mcp', { auth: `Bearer ${tok}`, body: { jsonrpc: '2.0', id: ++rpcId, method, params } });

/** Register, approve with the passphrase, and return the code (not redeemed) with what redeeming it needs. */
async function approve(e: Entry, name = 'Claude'): Promise<{ clientId: string; verifier: string; code: string; cookie: string }> {
  e.window.open();
  const clientId = await register(e, name);
  const { verifier, challenge } = pair();
  const d = await decide(e, authorizeQuery(clientId, challenge), PASS);
  expect(d.status, d.text).toBe(200);
  return { clientId, verifier, code: new URL(d.json().redirect).searchParams.get('code')!, cookie: String(d.headers['set-cookie'] ?? '').split(';')[0] };
}
async function connect(e: Entry, name = 'Claude'): Promise<{ clientId: string; tokens: { access_token: string; refresh_token: string }; cookie: string }> {
  const a = await approve(e, name);
  const t = await token(e, { grant_type: 'authorization_code', code: a.code, client_id: a.clientId, redirect_uri: CB, code_verifier: a.verifier, resource: RESOURCE });
  expect(t.status, t.text).toBe(200);
  return { clientId: a.clientId, tokens: t.json(), cookie: a.cookie };
}
const empty404 = (r: Res) => r.status === 404 && r.text === '' && (r.headers['content-length'] ?? '0') === '0';

beforeAll(async () => {
  expect(CLOSED).toBe(true);
  resetRateLimits();
  addItem({ kind: 'note', text: FACT, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.text === FACT) recordUser(root, a.file.id, s.key, { silo: 'work', sub: SUBS.work[0] });
  encryptVault(root, { keychain: false, passphrase: PASS });
}, 120_000);

describe('1a. only the nine addresses answer', () => {
  let e: Entry;
  beforeAll(async () => { e = await startEntry(); });

  // Targets whose path, read the way the listener reads it, is not one of the nine: each must be 404 with nothing in it.
  const TARGETS = [
    // absolute form (a proxy-style request line)
    `http://${NAME}/me`, `https://${NAME}/api/vault/unlock`, 'http://127.0.0.1/me', 'http://evil.example/', `https://${NAME}/oauth`, `http://${NAME}/mcp/`,
    `http://${NAME}/.well-known/openid-configuration`, `https://${NAME}/open?k=x`, `http://${NAME}/../../me`,
    // encoded slashes and dots
    '/oauth%2Ftoken', '/oauth%2ftoken', '/.well-known%2Foauth-authorization-server', '/%6Dcp', '/%4Dcp', '/m%63p', '/mcp%2F', '/mcp%2f..%2fapi',
    '/%2e%2e%2fapi/vault/unlock', '/%2E%2E/%2E%2E/me', '/api%2Fvault%2Funlock', '/oauth/token%00', '/mcp%00', '/mcp%20', '/mcp%09', '/oauth/authorize%3Fx',
    '/%252e%252e/me', '/.well-known/oauth-authorization-server%2F', '/oauth/token%3B', '/%2e%2e/%2e%2e/api/chest/list', '/oauth/authorize/%2e%2e/%2e%2e/me',
    // double slashes
    '//', '///me', '//api/vault/unlock', '/oauth//token', '/.well-known//oauth-authorization-server', '//oauth/token', '/mcp//', '//.well-known/oauth-authorization-server', '/\\me',
    // trailing dots
    '/mcp.', '/mcp..', '/oauth/token.', '/oauth/register.', '/.well-known/oauth-authorization-server.', '/me.', '/oauth/authorize/decide.', '/.well-known/oauth-protected-resource.',
    // mixed case
    '/Mcp', '/mCP', '/OAuth/Token', '/oauth/Token', '/OAUTH/REGISTER', '/.Well-Known/oauth-authorization-server', '/.well-known/OAuth-Authorization-Server',
    '/oauth/Authorize', '/Me', '/API/vault/unlock', '/.well-known/oauth-protected-resource/MCP',
    // near misses
    '/mcp;jsessionid=x', '/oauth/token;', '/mcp/x', '/oauth/authorize/decide/x', '/.well-known/oauth-protected-resource/mcp/x', '/.well-known/oauth-protected-resource/',
  ];

  it('every target that is not one of the nine, in absolute form, encoded, doubled, dotted or mixed case, is 404 with an empty body', async () => {
    const wrong: string[] = [];
    let n = 0;
    for (const p of TARGETS) for (const m of ['GET', 'POST', 'PUT', 'OPTIONS']) {
      const r = await req(e, m, p, m === 'GET' || m === 'OPTIONS' ? {} : { body: { secret: PASS }, origin: PUBLIC });
      n++;
      if (!empty404(r)) wrong.push(`${m} ${p} -> ${r.status} [${r.text.slice(0, 60)}]`);
    }
    expect(wrong, wrong.join('\n')).toEqual([]);
    expect(n).toBe(TARGETS.length * 4);
    console.log(`area 1a: ${TARGETS.length} targets x 4 methods = ${n} requests, all 404 with an empty body`);
  });

  it('very long paths are 404 with an empty body; past the header limit Node refuses before Shrugbit reads it, also with nothing in the body', async () => {
    for (const len of [1024, 4096, 8000]) {
      for (const p of [`/mcp/${'a'.repeat(len)}`, `/${'b'.repeat(len)}`, `/oauth/token/${'..%2f'.repeat(len / 5)}`, `/.well-known/${'x'.repeat(len)}`]) {
        const r = await req(e, 'GET', p);
        expect(`${p.length}: ${r.status} [${r.text.slice(0, 40)}]`).toBe(`${p.length}: 404 []`);
      }
    }
    // Past Node's 16 KB header limit: Node answers 431 and closes (or resets) the connection; Shrugbit's code never runs.
    for (const len of [20_000, 70_000]) {
      const out = await rawRequest(e.port, `GET /mcp/${'c'.repeat(len)} HTTP/1.1\r\nHost: ${NAME}\r\nConnection: close\r\n\r\n`).catch((err: NodeJS.ErrnoException) => (err.code === 'ECONNRESET' ? '' : Promise.reject(err)));
      expect(out === '' || /^HTTP\/1\.1 (404|414|431) /.test(out), out.slice(0, 60)).toBe(true);
      expect(out.split('\r\n\r\n')[1] ?? '').toBe('');
    }
  });

  it('an HTTP/1.0 request with no Host and an asterisk-form request are refused with nothing in the body', async () => {
    const a = await rawRequest(e.port, 'GET /.well-known/oauth-authorization-server HTTP/1.0\r\n\r\n');
    expect(a).toMatch(/^HTTP\/1\.[01] 421 /);
    expect(a.split('\r\n\r\n')[1] ?? '').toBe('');
    const b = await rawRequest(e.port, `OPTIONS * HTTP/1.1\r\nHost: ${NAME}\r\nConnection: close\r\n\r\n`);
    expect(b).toMatch(/^HTTP\/1\.1 404 /);
    expect(b.split('\r\n\r\n')[1] ?? '').toBe('');
  });

  // Request targets that are not literally one of the nine, but that the listener reads as one after the URL parser has
  // worked out "." and "..", a %2e, a second leading slash or an absolute-form host. docs/PHONE.md: "Everything else
  // answers 404 ... and lookalikes (... `..` tricks)". They reach the same nine endpoints with the same checks, so no new
  // capability; but the allow-list is matched after normalising, not on the target as sent. P2.
  it('a target that is not literally one of the nine but normalises to one is 404 (P2: the same endpoints, the same checks)', async () => {
    const answered: string[] = [];
    for (const [m, p] of [
      ['GET', '/./.well-known/oauth-authorization-server'], ['GET', '/x/../.well-known/oauth-authorization-server'], ['GET', '/%2e/.well-known/oauth-authorization-server'],
      ['GET', '//evil.example/.well-known/oauth-authorization-server'], ['GET', 'http://evil.example/.well-known/oauth-authorization-server'],
      ['GET', '/\\evil.example/.well-known/oauth-protected-resource'], ['POST', '/./mcp'], ['POST', '/x/../mcp'], ['POST', '/%2E%2E/mcp'], ['POST', '//x/mcp'],
      ['POST', 'https://evil.example/mcp'], ['POST', '/.well-known/../oauth/token'],
    ]) {
      const r = await req(e, m, p, m === 'POST' ? { body: { jsonrpc: '2.0', id: 1, method: 'ping' } } : {});
      if (!empty404(r)) answered.push(`${m} ${p} -> ${r.status}`);
    }
    console.log(`area 1a: targets answered as one of the nine after normalising: ${answered.length} of 12\n  ${answered.join('\n  ')}`);
    expect(answered).toEqual([]);
  });
});

describe('1b. another Host or X-Forwarded-Host is 421', () => {
  let e: Entry;
  beforeAll(async () => { e = await startEntry(); });

  it('Host forms other than the public name: ports, trailing dots, other names, loopback and IPv6 forms, user info', async () => {
    const hosts = [
      `${NAME}:8443`, `${NAME}:80`, `${NAME}:`, `${NAME}:0443`, `${NAME}:443:443`, `${NAME}.`, `${NAME}.:443`, `${NAME}..`, 'evil.example', 'EVIL.EXAMPLE',
      `${NAME}.evil.example`, `evil.${NAME}`, `x${NAME}`, `${NAME.replace('.ts.net', '.ts.net.evil.example')}`, '127.0.0.1', `127.0.0.1:${e.port}`, `localhost:${e.port}`,
      `[::1]:${e.port}`, `[::ffff:127.0.0.1]:${e.port}`, '[::1]', `0.0.0.0:${e.port}`, `127.1:${e.port}`, `2130706433:${e.port}`, `user@${NAME}`, `${NAME}@evil.example`,
      `${NAME}%2e`, `${NAME}/`, `${NAME}\\`, `${NAME.toUpperCase()}:8443`, `${NAME.toUpperCase()}.`, '',
    ];
    const wrong: string[] = [];
    for (const h of hosts) for (const [m, p] of [['GET', '/.well-known/oauth-authorization-server'], ['POST', '/oauth/token'], ['POST', '/mcp']]) {
      const r = await req(e, m, p, { host: h, ...(m === 'POST' ? { form: { grant_type: 'refresh_token', refresh_token: 'x' } } : {}) });
      if (r.status !== 421 || r.text !== '') wrong.push(`${m} ${p} Host "${h}" -> ${r.status} [${r.text.slice(0, 40)}]`);
    }
    expect(wrong, wrong.join('\n')).toEqual([]);
  });

  it('X-Forwarded-Host other than the public name, or from an address that is not this Mac\'s 127.0.0.1 or localhost with this port', async () => {
    const cases: Array<[string, string]> = [
      [`127.0.0.1:${e.port}`, 'evil.example'], [`127.0.0.1:${e.port}`, `${NAME}.`], [`127.0.0.1:${e.port}`, `${NAME}:8443`], [`127.0.0.1:${e.port}`, `${NAME}, evil.example`],
      [`127.0.0.1:${e.port}`, `evil.example, ${NAME}`], [`127.0.0.1:${e.port}`, '[::1]'], [`127.0.0.1:${e.port}`, ''], [`127.0.0.1:${e.port}`, `${NAME}.evil.example`],
      [`127.0.0.1:${e.port}`, `user@${NAME}`], [`[::1]:${e.port}`, NAME], [`[::ffff:127.0.0.1]:${e.port}`, NAME], [`127.0.0.1:${e.port + 1}`, NAME], ['127.0.0.1', NAME],
      [`127.0.0.2:${e.port}`, NAME], [`evil.example`, NAME], [`localhost.:${e.port}`, NAME], [`0.0.0.0:${e.port}`, NAME],
    ];
    const wrong: string[] = [];
    for (const [h, fwd] of cases) {
      const r = await req(e, 'GET', '/.well-known/oauth-authorization-server', { host: h, headers: { 'X-Forwarded-Host': fwd } });
      if (r.status !== 421 || r.text !== '') wrong.push(`Host "${h}" X-Forwarded-Host "${fwd}" -> ${r.status}`);
    }
    expect(wrong, wrong.join('\n')).toEqual([]);
  });

  it('the public name in capitals is the same name (host names ignore case) and is answered; so is the forwarded form from this Mac', async () => {
    for (const h of [NAME.toUpperCase(), `${NAME.toUpperCase()}:443`, `${NAME}:443`]) expect((await req(e, 'GET', '/.well-known/oauth-authorization-server', { host: h })).status, h).toBe(200);
    for (const [h, fwd] of [[`LOCALHOST:${e.port}`, NAME.toUpperCase()], [`127.0.0.1:${e.port}`, `${NAME}:443`]]) {
      expect((await req(e, 'GET', '/.well-known/oauth-authorization-server', { host: h, headers: { 'X-Forwarded-Host': fwd } })).status, `${h} ${fwd}`).toBe(200);
    }
  });
});

describe('1c. what an app calls itself, on the approval page', () => {
  let e: Entry;
  beforeAll(async () => { e = await startEntry(); });
  /** Registers a client with this name (and redirect) and opens its approval page. */
  async function pageFor(name: string, redirect = CB, state = 'st-verify'): Promise<Res> {
    clock += 3600_001; // a new hour: the 30-an-hour registration limit is not what is tested here
    e.window.open();
    const id = await register(e, name, [redirect]);
    const r = await req(e, 'GET', `/oauth/authorize?${qs(authorizeQuery(id, pair().challenge, { redirect_uri: redirect, state }))}`);
    expect(r.status, r.text.slice(0, 200)).toBe(200);
    return r;
  }
  const lead = (html: string) => /<p class="lead"><b>([\s\S]*?)<\/b> wants to connect\.<\/p>/.exec(html)?.[1] ?? null;
  /** Every element and attribute name in the page outside its script and style: what a name could add shows up here. */
  const shape = (html: string) => [...html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g)]
    .map(m => `${m[1].toLowerCase()}[${[...m[2].matchAll(/\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=/g)].map(x => x[1].toLowerCase()).sort().join(',')}]`).sort();
  let baseline: string[] = [];
  beforeAll(async () => { baseline = shape((await pageFor('Sample app')).text); });
  /** The page's policy is the one the listener sets, with its nonce; the page has exactly one script, carrying that nonce. */
  function policyIntact(r: Res, sameShape = true): void {
    const csp = String(r.headers['content-security-policy']);
    const nonce = /script-src 'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
    expect(nonce, csp).toBeTruthy();
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).not.toMatch(/unsafe-eval|script-src[^;]*unsafe-inline/);
    expect(r.headers['x-frame-options']).toBe('DENY');
    const scripts = [...r.text.matchAll(/<script\b([^>]*)>/gi)];
    expect(scripts.length, scripts.map(s => s[0]).join(' ')).toBe(1);
    expect(scripts[0][1]).toBe(` nonce="${nonce}"`);
    // No element or attribute the name could have added: the page has the same elements as for a plain name.
    if (sameShape) expect(shape(r.text)).toEqual(baseline);
  }
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const HOSTILE = [
    '<script>alert(1)</script>', '</b><img src=x onerror=alert(2)>', '"><svg onload=alert(3)>', "' onmouseover='alert(4)", '</script><script nonce="x">alert(5)</script>',
    '<!-- Claude', "{{constructor.constructor('alert(6)')()}}", '<style>*{display:none}</style>Claude', '<meta http-equiv="refresh" content="0;url=https://evil.example">',
    '<base href="https://evil.example/">', '&lt;b&gt;Claude&lt;/b&gt;', 'Claude  </p><p>', '<iframe src=//evil.example>', '`${alert(9)}`',
  ];
  it('HTML, script and quotes in a client name are shown escaped, and the page keeps its policy', async () => {
    for (const name of HOSTILE) {
      const r = await pageFor(name);
      policyIntact(r);
      // Shown cleaned (control and invisible formatting characters removed, 2026-10-27) and escaped.
      expect(lead(r.text), name).toBe(esc(cleanClientName(name)));
    }
  });

  it('the state an app sends cannot leave the page\'s one script (it is data inside it)', async () => {
    for (const state of ['</script><script>alert(7)</script>', ' alert(8)//', '"});alert(9);({"', '<!--<script>']) {
      const r = await pageFor('Claude', CB, state);
      policyIntact(r);
      const script = /<script\b[^>]*>([\s\S]*?)<\/script>/i.exec(r.text)![1];
      const params = /const params = (\{[\s\S]*?\});\n/.exec(script)?.[1];
      expect(params, state).toBeTruthy();
      expect(JSON.parse(params!).state).toBe(state);
    }
  });

  // The phone door takes registered apps only: a client identified by a document is refused there even when its document is
  // already remembered, so its name never reaches this page. Where documents are taken (remote mode) the consent page still
  // escapes the name and the address; that page is checked directly here.
  it('a client identified by a document (client-id metadata) is refused at the phone door, and the consent page escapes its name and address', async () => {
    const id = `https://doc.example/c"lient<x>${randomBytes(4).toString('hex')}.json`;
    const name = '"><img src=x onerror=alert(10)>Doc app';
    const c = await resolveClient(id, root, async () => ({ client_id: id, client_name: name, redirect_uris: [CB] }));
    expect(c?.kind).toBe('cimd');
    e.window.open();
    const r = await req(e, 'GET', `/oauth/authorize?${qs(authorizeQuery(id, pair().challenge))}`);
    expect(r.status, r.text.slice(0, 200)).toBe(400);
    expect(r.text).toContain('not registered');
    expect(r.text).not.toContain('<img src=x');
    expect(r.text).not.toContain('type="password"');
    const page = renderConsent({ clientName: c!.client_name, redirectHost: new URL(CB).host, kind: 'cimd', clientId: id, params: {}, presets: PRESETS }, 'n0nce');
    expect(lead(page)).toBe(esc(c!.client_name));
    expect(page).toContain(`<code>${esc(id)}</code>`);
    expect(page).not.toContain('<img src=x');
  });

  // docs/PHONE.md and src/ui/oauth.ts: a client name is the app's own claim, shown escaped; registerClient removes line
  // breaks and C0 controls but not the direction overrides (U+202A-202E, U+2066-2069) or invisible marks (U+200B-200F,
  // U+061C, U+2060, U+FEFF). esc() leaves them, so they reach the page as live characters and reorder or hide letters.
  const BIDI = /[؜​-‏‪-‮⁠⁦-⁩﻿]/;
  it('direction overrides and invisible marks in a client name do not reach the page as live characters (P1: a name can be made to read as another app)', async () => {
    const live: string[] = [];
    for (const name of ['‮edualc', 'Claude‮ moc.live', '⁦Claude⁩ helper', 'Cla​ude', '‏Claude', 'Claude؜', 'C⁠laude', '﻿Claude']) {
      const r = await pageFor(name);
      policyIntact(r);
      if (BIDI.test(lead(r.text) ?? '')) live.push(JSON.stringify(name));
    }
    console.log(`area 1c: client names whose direction or invisible characters reach the page live: ${live.length} of 8`);
    expect(live).toEqual([]);
  });

  // src/ui/oauth.ts spoofWarning: an app that calls itself Claude but goes back to another address is called out. The
  // check reads the name's letters, so a name that only displays as "Claude" (a direction override reversing "edualc",
  // a zero-width space or joiner inside it) is not called out. The redirect address line is still shown. P1.
  it('a name that displays as "Claude" but is spelled with a direction override or an invisible character, going back to another address, is called out like the plain name (P1)', async () => {
    const other = 'https://claude-login.example/cb';
    expect((await pageFor('Claude', other)).text).toContain('id="spoof"');
    const missed: string[] = [];
    for (const name of ['‮edualc', 'Cla​ude', 'C‍laude', 'Clau­de', '⁦Claude⁩'.replace('Claude', 'Cl‌aude')]) {
      if (!(await pageFor(name, other)).text.includes('id="spoof"')) missed.push(JSON.stringify(name));
    }
    console.log(`area 1c: names that display as Claude, go elsewhere, and get no warning: ${missed.length} of 5`);
    expect(missed).toEqual([]);
  });
});

describe('1d. the approval window', () => {
  let e: Entry;
  beforeAll(async () => { e = await startEntry(); });

  it('closed: no registration (any body), no approval page, no code with the right passphrase, and wrong tries are not even counted', async () => {
    expect(e.window.isOpen()).toBe(false);
    for (const body of [{ client_name: 'Claude', redirect_uris: [CB] }, {}, { client_name: 'x'.repeat(10_000), redirect_uris: [CB] }]) {
      const r = await req(e, 'POST', '/oauth/register', { body });
      expect(r.status).toBe(403);
      expect(r.text).not.toContain('client_id');
    }
    e.window.open();
    const id = await register(e, 'Registered while open');
    e.window.close('closed');
    const page = await req(e, 'GET', `/oauth/authorize?${qs(authorizeQuery(id, pair().challenge))}`);
    expect(page.status).toBe(403);
    expect(page.text).not.toContain('type="password"');
    expect(page.text).not.toContain('Registered while open');
    for (let i = 0; i < 15; i++) {
      const d = await decide(e, authorizeQuery(id, pair().challenge), i === 14 ? PASS : `wrong guess ${i} while closed`);
      expect(d.status).toBe(403);
      expect(d.text).not.toContain('code=');
    }
    expect(e.events.filter(x => x.kind === 'wrong-passphrase')).toEqual([]);
    // Fifteen tries while closed used none of the strangers' ten: a new browser approves at once when the window opens.
    e.window.open();
    // A registration lasts only as long as the window it was made in (night audit A-3, 2026-11-28): the app registers again.
    const ok = await decide(e, authorizeQuery(await register(e, 'Same app again'), pair().challenge), PASS);
    expect(ok.status, ok.text).toBe(200);
    expect(ok.text).toContain('code=');
  });

  it('the page was opened in time, but the decision comes after 15 minutes, a lock or Stop: no code', async () => {
    for (const end of ['expired', 'lock', 'stopped'] as const) {
      e.window.open();
      const id = await register(e, `App ${end}`);
      const q = authorizeQuery(id, pair().challenge);
      expect((await req(e, 'GET', `/oauth/authorize?${qs(q)}`)).status).toBe(200);
      if (end === 'expired') clock += 15 * 60_000; else e.window.close(end);
      const d = await decide(e, q, PASS);
      expect(`${end}: ${d.status}`).toBe(`${end}: 403`);
      expect(d.text).not.toContain('code=');
      expect(e.window.status().closedBecause).toBe(end);
    }
  });

  it('one approval closes it: a second app, even one registered in the same window, gets no page and no code', async () => {
    clock += 3600_001;
    e.window.open();
    const first = await register(e, 'First app');
    const second = await register(e, 'Second app');
    expect((await decide(e, authorizeQuery(first, pair().challenge), PASS)).status).toBe(200);
    expect(e.window.status().closedBecause).toBe('used');
    const q2 = authorizeQuery(second, pair().challenge);
    expect((await req(e, 'GET', `/oauth/authorize?${qs(q2)}`)).status).toBe(403);
    const d2 = await decide(e, q2, PASS);
    expect(d2.status).toBe(403);
    expect(d2.text).not.toContain('code=');
    expect((await req(e, 'POST', '/oauth/register', { body: { client_name: 'Third', redirect_uris: [CB] } })).status).toBe(403);
  });

  it('eight approvals at the same moment, from eight apps and browsers: at most one code, one "approved" in the log', async () => {
    clock += 3600_001;
    e.window.open();
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) ids.push(await register(e, `Racer ${i}`));
    const before = e.events.filter(x => x.kind === 'approved').length;
    const rs = await Promise.all(ids.map((id, i) => decide(e, authorizeQuery(id, pair().challenge), PASS, { headers: { 'X-Forwarded-For': `198.51.100.${i + 1}`, 'User-Agent': `browser-${i}` } })));
    const codes = rs.filter(r => r.status === 200 && r.text.includes('code='));
    expect(codes.length).toBe(1);
    expect(rs.filter(r => r.status !== 200).every(r => r.status === 403)).toBe(true);
    expect(e.events.filter(x => x.kind === 'approved').length - before).toBe(1);
  });

  it('an approval racing a denial and a wrong passphrase: one code, and the window is shut after', async () => {
    clock += 3600_001;
    e.window.open();
    const id = await register(e, 'Raced');
    const [allow, deny, wrong] = await Promise.all([
      decide(e, authorizeQuery(id, pair().challenge), PASS),
      req(e, 'POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...authorizeQuery(id, pair().challenge), allow: false } }),
      decide(e, authorizeQuery(id, pair().challenge), 'not it, a wrong passphrase'),
    ]);
    expect([allow, deny, wrong].filter(r => r.text.includes('code=')).length).toBe(1);
    expect(allow.text).toContain('code=');
    expect(e.window.isOpen()).toBe(false);
  });
});

describe('1e. codes and refresh tokens at the phone door', () => {
  let e: Entry;
  beforeAll(async () => { e = await startEntry(); });
  afterEach(() => { vi.useRealTimers(); });
  const redeem = (a: { clientId: string; verifier: string; code: string }, over: Record<string, string> = {}) =>
    token(e, { grant_type: 'authorization_code', code: a.code, client_id: a.clientId, redirect_uri: CB, code_verifier: a.verifier, resource: RESOURCE, ...over });
  const grantErr = (r: Res) => `${r.status} ${r.status === 200 ? 'tokens' : r.json().error}`;

  it('a code works once: a second use, and a second use at the same moment, get invalid_grant', async () => {
    clock += 3600_001;
    const a = await approve(e);
    expect((await redeem(a)).status).toBe(200);
    expect(grantErr(await redeem(a))).toBe('400 invalid_grant');
    const b = await approve(e);
    const both = await Promise.all([redeem(b), redeem(b)]);
    expect(both.map(grantErr).sort()).toEqual(['200 tokens', '400 invalid_grant']);
  });

  it('wrong verifier, wrong redirect, wrong client: invalid_grant, and the failed try uses the code up', async () => {
    clock += 3600_001;
    e.window.open();
    const other = await register(e, 'Other app');
    const cases: Array<[string, Record<string, string>]> = [
      ['wrong verifier', { code_verifier: pair().verifier }],
      ['verifier too short', { code_verifier: 'a'.repeat(42) }],
      ['the challenge sent as the verifier', { code_verifier: 'x' }],
      ['another redirect', { redirect_uri: 'https://evil.example/cb' }],
      ['the redirect with a slash added', { redirect_uri: `${CB}/` }],
      ['the redirect with a query added', { redirect_uri: `${CB}?x=1` }],
      ['another registered client', { client_id: other }],
      ['no client', { client_id: '' }],
      ['a document client id', { client_id: 'https://claude.ai/oauth/client.json' }],
    ];
    for (const [label, over] of cases) {
      clock += 3600_001;
      const a = await approve(e);
      expect(`${label}: ${grantErr(await redeem(a, over))}`).toBe(`${label}: 400 invalid_grant`);
      expect(`${label}, then right: ${grantErr(await redeem(a))}`).toBe(`${label}, then right: 400 invalid_grant`);
    }
  });

  it('a code expires after a minute (59 seconds: works; 61 seconds: invalid_grant); one for another server is invalid_target', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date());
    const t0 = Date.now();
    clock += 3600_001;
    const a = await approve(e);
    vi.setSystemTime(t0 + 59_000);
    expect(grantErr(await redeem(a))).toBe('200 tokens');
    // The date only moves forward here (night audit A-5, 2026-11-27): codes now count on steadyNow, which never goes back, so the
    // second code is made two minutes on and redeemed 61 seconds after it was made (was: the date set back to t0 first). steadyNow also
    // counts real time passing while the date is held still, so the real time the approval took is added.
    const t1 = t0 + 120_000;
    vi.setSystemTime(t1);
    clock += 3600_001;
    const m0 = performance.now();
    const b = await approve(e);
    vi.setSystemTime(t1 + 61_000 + Math.ceil(performance.now() - m0));
    expect(grantErr(await redeem(b))).toBe('400 invalid_grant');
    vi.useRealTimers();
    clock += 3600_001;
    const c = await approve(e);
    expect(grantErr(await redeem(c, { resource: 'https://vault.example.com/mcp' }))).toBe('400 invalid_target');
  });

  it('a refresh token used twice revokes its family: the newest pair stops too, and the connection is revoked', async () => {
    clock += 3600_001;
    const c = await connect(e, 'Refresh twice');
    const refresh = (tok: string) => token(e, { grant_type: 'refresh_token', refresh_token: tok, client_id: c.clientId, resource: RESOURCE });
    const second = await refresh(c.tokens.refresh_token);
    expect(second.status).toBe(200);
    const pair2 = second.json();
    expect((await rpc(e, pair2.access_token, 'tools/call', { name: 'get_context', arguments: {} })).status).toBe(200);
    expect(grantErr(await refresh(c.tokens.refresh_token))).toBe('400 invalid_grant');
    const after = await rpc(e, pair2.access_token, 'tools/call', { name: 'get_context', arguments: {} });
    expect(after.status).toBe(401);
    expect(after.text).not.toContain(FACT_WORDS);
    expect(grantErr(await refresh(pair2.refresh_token))).toBe('400 invalid_grant');
    expect(loadGrants(root).filter(g => g.vendor === 'Refresh twice (phone access)').every(g => g.revoked)).toBe(true);
  });

  it('a refresh token used twice at the same moment: at most one new pair, and it does not outlive the theft check', async () => {
    clock += 3600_001;
    const c = await connect(e, 'Refresh race');
    const refresh = () => token(e, { grant_type: 'refresh_token', refresh_token: c.tokens.refresh_token, client_id: c.clientId, resource: RESOURCE });
    const rs = await Promise.all([refresh(), refresh()]);
    expect(rs.filter(r => r.status === 200).length).toBeLessThanOrEqual(1);
    for (const r of rs.filter(x => x.status === 200)) expect((await rpc(e, r.json().access_token, 'tools/call', { name: 'get_context', arguments: {} })).status).toBe(401);
    expect(loadGrants(root).filter(g => g.vendor === 'Refresh race (phone access)').every(g => g.revoked)).toBe(true);
  });
});

describe('1f. the client-id document fetch never reaches an address off the public internet', () => {
  // src/connect/oauth.ts isPublicAddress and fetchPublicJson. DNS is a stub (no query leaves this computer), and a tripwire
  // refuses any socket to an address other than loopback, so a mistake here cannot connect anywhere.
  const NOT_PUBLIC = [
    '127.0.0.1', '127.255.255.254', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:1', '::FFFF:127.0.0.1', '::127.0.0.1',
    '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '::ffff:10.0.0.1', '::ffff:192.168.1.1', 'fc00::1', 'fd12:3456::1',
    '169.254.169.254', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', 'fe80::1', 'FE80::1', 'fe80::1%en0', 'febf::1',
    '100.64.0.1', '100.127.255.254', '::ffff:100.64.0.1', '0.0.0.0', '::', '::ffff:0.0.0.0',
    '2130706433', '0177.0.0.1', '0x7f.0.0.1', '127.1', '017700000001', '0x7f000001',
    '64:ff9b::7f00:1', '2002:7f00:1::1', '2001::1', '255.255.255.255', '224.0.0.1', 'ff02::1', '198.18.0.1', '192.0.2.1',
  ];
  let trip: ReturnType<typeof outgoingTripwire>;
  let lookups: string[] = [];
  let answer: (host: string) => Array<{ address: string; family: number }> = () => [];
  beforeAll(() => {
    trip = outgoingTripwire();
    // An IP written as the host is answered as the system would: itself. Any other name gets this test's answer.
    vi.spyOn(dnsPromises, 'lookup').mockImplementation((async (host: string) => {
      lookups.push(host);
      const bare = host.replace(/^\[|\]$/g, '');
      return /^[\d.]+$|:/.test(bare) ? [{ address: bare, family: bare.includes(':') ? 6 : 4 }] : answer(host);
    }) as unknown as typeof dnsPromises.lookup);
  });
  afterAll(() => { trip.restore(); vi.restoreAllMocks(); });

  it('the address check: loopback (IPv4, IPv6, mapped), private, link-local, carrier-grade NAT, 0.0.0.0, decimal, octal and hex 127.0.0.1 are not public', () => {
    const passed = NOT_PUBLIC.filter(ip => { try { return isPublicAddress(ip) === true; } catch { return false; } });
    expect(passed).toEqual([]);
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) expect(isPublicAddress(ip), ip).toBe(true);
  });

  // fec0::/10 (site-local, deprecated by RFC 3879 but still unroutable on the internet) and 4000::/3 (not allocated) are
  // outside global unicast (2000::/3). The block list names special ranges instead of allowing only 2000::/3. P2.
  it('an IPv6 address outside global unicast (2000::/3) is not public (P2)', () => {
    expect(['fec0::1', 'feff::1', '4000::1', 'e000::1'].filter(ip => isPublicAddress(ip))).toEqual([]);
  });

  it('a host name whose DNS answer is any of those addresses is refused before any connection', async () => {
    const httpsSpy = vi.spyOn(https, 'request');
    for (const ip of NOT_PUBLIC.filter(x => /^[\d.]+$/.test(x) && x.split('.').length === 4 || x.includes(':'))) {
      lookups = [];
      answer = () => [{ address: ip.replace(/%.*$/, ''), family: ip.includes(':') ? 6 : 4 }];
      await expect(fetchPublicJson(`https://doc-${randomBytes(3).toString('hex')}.example/client.json`), ip).rejects.toThrow(/public/);
      expect(lookups.length, ip).toBe(1);
    }
    // DNS rebinding: one public answer and one private one.
    answer = () => [{ address: '93.184.215.14', family: 4 }, { address: '127.0.0.1', family: 4 }];
    await expect(fetchPublicJson('https://rebind.example/client.json')).rejects.toThrow(/public/);
    answer = () => [{ address: '10.0.0.5', family: 4 }, { address: '93.184.215.14', family: 4 }];
    await expect(fetchPublicJson('https://rebind2.example/client.json')).rejects.toThrow(/public/);
    answer = () => [];
    await expect(fetchPublicJson('https://nothing.example/client.json')).rejects.toThrow(/public/);
    expect(httpsSpy).not.toHaveBeenCalled();
    expect(trip.attempts).toEqual([]);
    httpsSpy.mockRestore();
  });

  it('client ids written with an IP for a host (decimal, octal, hex, short, IPv6 and mapped) are refused before any connection', async () => {
    const httpsSpy = vi.spyOn(https, 'request');
    for (const h of ['2130706433', '0177.0.0.1', '0x7f.1', '127.1', '017700000001', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:a9fe:a9fe]', '169.254.169.254', '[fe80::1]', '100.100.100.100', '0']) {
      await expect(fetchPublicJson(`https://${h}/client.json`), h).rejects.toThrow(/public|Invalid URL/);
    }
    expect(httpsSpy).not.toHaveBeenCalled();
    expect(trip.attempts).toEqual([]);
    httpsSpy.mockRestore();
  });

  it('the whole path: an approval page for a client id whose host answers 127.0.0.1 is refused, nothing is fetched, nothing is stored', async () => {
    const e = await startEntry();
    const id = `https://loopback-doc-${randomBytes(3).toString('hex')}.example/client.json`;
    answer = () => [{ address: '127.0.0.1', family: 4 }];
    lookups = [];
    e.window.open();
    const r = await req(e, 'GET', `/oauth/authorize?${qs(authorizeQuery(id, pair().challenge))}`);
    expect(r.status).toBe(400);
    expect(r.text).toContain('not registered');
    expect(r.text).not.toContain('type="password"');
    // The phone door takes registered apps only: the address is not even looked up.
    expect(lookups).toEqual([]);
    expect(trip.attempts).toEqual([]);
    const d = await decide(e, authorizeQuery(id, pair().challenge), PASS);
    expect(d.status).toBe(400);
    expect(d.text).not.toContain('code=');
  });

  // fetchPublicJson pins the connection to the checked address with a `lookup` that answers (null, address, family). Node 22
  // (measured, v22.23.2) asks a custom lookup for every address ({ all: true }, for its happy-eyeballs connect) and refuses
  // that answer ("Invalid IP address: undefined"), so no document is ever fetched: every app that identifies itself by a
  // client-id metadata document is refused. Fail-closed, not a leak; P2 (P1 if an app the person uses picks documents over
  // registration). Here the lookup Node passes is called exactly as Node calls it, and its answer is recorded; the test's
  // own lookup then refuses, so no connection is made either way. (The socket tripwire is lifted for this one test, since it
  // stops a connection before Node asks the lookup; the host handed to Node is a name, so Node must ask the lookup, and the
  // wrapper always ends with an error, so nothing connects whatever the pinned lookup answers.)
  it('a document at a public address is fetched from the address that was checked (P2: the pinned lookup answers in a shape Node 22 refuses)', async () => {
    answer = () => [{ address: '93.184.215.14', family: 4 }];
    const seen: unknown[] = [];
    const real = https.request.bind(https);
    const spy = vi.spyOn(https, 'request').mockImplementation(((opts: https.RequestOptions, cb?: (res: http.IncomingMessage) => void) => {
      if (typeof opts.lookup !== 'function') throw new Error('no pinned lookup: refused by the test before any connection');
      const pinned = opts.lookup as unknown as (h: string, o: object, cb: (...a: unknown[]) => void) => void;
      const wrapped = (h: string, o: object, done: (...a: unknown[]) => void) => {
        try { pinned(h, o, (...a: unknown[]) => { seen.push({ options: o, answer: a.slice(1) }); }); } finally { done(new Error('tripwire: this test makes no connection')); }
      };
      return real({ ...opts, host: 'pinned-check.invalid', lookup: wrapped as unknown as https.RequestOptions['lookup'] }, cb);
    }) as unknown as typeof https.request);
    trip.restore();
    try {
      await expect(fetchPublicJson('https://doc.public-test.example/client.json')).rejects.toThrow();
    } finally { spy.mockRestore(); trip = outgoingTripwire(); }
    expect(seen.length).toBe(1);
    const { options, answer: got } = seen[0] as { options: { all?: boolean }; answer: unknown[] };
    console.log(`area 1f: Node asked the pinned lookup with ${JSON.stringify(options)}; it answered ${JSON.stringify(got)}`);
    // What Node needs when it asks for all addresses: a list holding the checked address.
    expect(options.all ? got[0] : [{ address: got[0], family: got[1] }]).toEqual([{ address: '93.184.215.14', family: 4 }]);
  });
});

describe('1g. wrong passphrases are counted apart from the Mac', () => {
  let ui: http.Server;
  let uiPort = 0;
  let uiCookie = '';
  let localMcp: http.Server;
  let localMcpPort = 0;
  let localToken = '';
  beforeAll(async () => {
    uiPort = await freeIn(4700, 4729);
    const mcpPort = await freeIn(4700, 4729, [uiPort]);
    ui = createUiServer({ port: uiPort, mcpPort, root, localAuth: true, appConfigs: {} });
    servers.push(ui);
    await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
    uiCookie = `${localCookieName(uiPort)}=${readLocalKey(root)}`;
    localMcp = createMcpHttpServer({ port: 0, root });
    servers.push(localMcp);
    localMcpPort = await listenIn(localMcp, 4700, 4729);
    localToken = createGrant({ ...presetInput('assistant', 'App on the Mac'), origin: 'manual' }, root).token;
  });

  it('strangers changing their forwarded address, browser name or other headers still share one count of ten', async () => {
    const e = await startEntry();
    e.window.open();
    const id = await register(e, 'Guessing');
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) {
      statuses.push((await decide(e, authorizeQuery(id, pair().challenge), `wrong guess number ${i} long`, { headers: { 'X-Forwarded-For': `198.51.100.${i + 1}`, 'X-Real-IP': `192.0.2.${i + 1}`, Forwarded: `for=203.0.113.${i + 1}`, 'User-Agent': `Mozilla/5.0 guess ${i}`, 'Accept-Language': `x-${i}` } })).status);
    }
    expect(statuses).toEqual(Array(10).fill(401));
    for (const h of [{ 'X-Forwarded-For': '8.8.8.8' }, { 'User-Agent': 'a brand new browser' }, { 'X-Forwarded-For': '127.0.0.1', 'X-Real-IP': '127.0.0.1' }, { 'Tailscale-User-Login': 'owner@example.com' }] as Array<Record<string, string>>) {
      const r = await decide(e, authorizeQuery(id, pair().challenge), PASS, { headers: h });
      expect(`${JSON.stringify(h)} -> ${r.status}`).toBe(`${JSON.stringify(h)} -> 429`);
    }
    expect(e.events.filter(x => x.kind === 'wrong-passphrase').length).toBe(10);
  });

  it('after the limit, browsers without the owner\'s device cookie wait (forged, renamed, altered, or listed after a forged one); the owner\'s browser approves', async () => {
    const e = await startEntry();
    const owner = await connect(e, 'Owner phone');
    expect(owner.cookie).toMatch(/^shrugbit_device=[A-Za-z0-9_-]{43}$/);
    const value = owner.cookie.split('=')[1];
    e.window.open();
    const id = await register(e, 'Next app');
    for (let i = 0; i < 10; i++) expect((await decide(e, authorizeQuery(id, pair().challenge), `stranger wrong ${i} xx`)).status).toBe(401);
    const strangers = [
      `shrugbit_device=${'B'.repeat(43)}`, `shrugbit_device=${randomBytes(32).toString('base64url')}`, `shrugbit_device2=${value}`, `Shrugbit_Device=${value}`,
      `shrugbit_device=${value}x`, `shrugbit_device=${value.slice(0, 42)}`, `shrugbit_device=${value.toLowerCase() === value ? value.toUpperCase() : value.toLowerCase()}`,
      `shrugbit_device=${'C'.repeat(43)}; shrugbit_device=${value}`, `shrugbit_device="${value}"`, `shrugbit_device=${value};`.replace(';', '%3B'),
    ];
    for (const cookie of strangers) {
      const r = await decide(e, authorizeQuery(id, pair().challenge), PASS, { cookie });
      expect(`${cookie.replace(value, '<owner>')} -> ${r.status}`).toBe(`${cookie.replace(value, '<owner>')} -> 429`);
    }
    for (const cookie of [owner.cookie, `other=1; ${owner.cookie}`, `${owner.cookie}; shrugbit_device=${'D'.repeat(43)}`]) {
      e.window.open();
      // A registration lasts only as long as the window it was made in (night audit A-3, 2026-11-28): the app registers again.
      const r = await decide(e, authorizeQuery(await register(e, 'Next app'), pair().challenge), PASS, { cookie });
      expect(`${cookie.replace(value, '<owner>')} -> ${r.status}`).toBe(`${cookie.replace(value, '<owner>')} -> 200`);
    }
  });

  it('the owner\'s browser has its own count: ten wrong there pause only that browser, not a stranger with the passphrase', async () => {
    const e = await startEntry();
    const owner = await connect(e, 'Owner tablet');
    e.window.open();
    const id = await register(e, 'Typo app');
    for (let i = 0; i < 10; i++) expect((await decide(e, authorizeQuery(id, pair().challenge), `owner typo ${i} xxxxx`, { cookie: owner.cookie })).status).toBe(401);
    expect((await decide(e, authorizeQuery(id, pair().challenge), PASS, { cookie: owner.cookie })).status).toBe(429);
    expect((await decide(e, authorizeQuery(id, pair().challenge), PASS)).status).toBe(200);
  });

  it('the Mac is not touched by any of it: the vault stays open, its pages and unlock answer, and the app on the Mac reads', async () => {
    const e = await startEntry();
    e.window.open();
    const id = await register(e, 'Burn the count');
    for (let i = 0; i < 12; i++) await decide(e, authorizeQuery(id, pair().challenge), `burn ${i} wrong wrong`);
    expect((await decide(e, authorizeQuery(id, pair().challenge), PASS)).status).toBe(429);
    expect(vaultStatus(root).unlocked).toBe(true);
    expect(fs.existsSync(path.join(root, '.locked'))).toBe(false);
    const mac = (m: string, p: string, body?: unknown) => request(uiPort, m, p, { headers: { Host: `127.0.0.1:${uiPort}`, Cookie: uiCookie, Origin: `http://127.0.0.1:${uiPort}` }, body });
    expect((await mac('GET', '/')).status).toBe(200);
    expect((await mac('GET', '/phone')).status).toBe(200);
    // The Mac's own unlock has no count of its own to use up: a wrong passphrase there, then the right one, both answer.
    expect((await mac('POST', '/api/vault/unlock', { secret: 'a wrong passphrase on the Mac' })).status).toBe(401);
    expect((await mac('POST', '/api/vault/unlock', { secret: PASS })).status).toBe(200);
    const read = await request(localMcpPort, 'POST', '/mcp', { headers: { Host: `127.0.0.1:${localMcpPort}`, Authorization: `Bearer ${localToken}`, Accept: 'application/json, text/event-stream' }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } } });
    expect(read.status).toBe(200);
    expect(read.text).toContain(FACT_WORDS);
    expect(vaultStatus(root).unlocked).toBe(true);
  });
});
