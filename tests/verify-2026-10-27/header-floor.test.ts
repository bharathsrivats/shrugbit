// Verification, 2026-10-27, area 4: the header floor (docs/SECURITY.md control 95; src/server.ts FLOOR_HEADERS,
// src/connect/mcp-http.ts). Every address named in src/server.ts (read from the file, as tests/public-entry-routes.test.ts
// does), with seven methods, on this computer (with the browser key and without) and in remote mode (before setup, signed
// out and signed in), must carry nosniff and frame-ancestors 'none'; in remote mode also HSTS. The app endpoint (/mcp)
// the same, locally and hosted. tests/headers-every-answer.test.ts checks a handful of answers; this is the whole matrix.
//
// Safety: the Keychain module is replaced (no call reaches macOS's Keychain); the model, demand board and shop addresses
// point at closed ports on this computer; the self-test reads no app settings; no phone mode is given (so no tailscale);
// the practice vault (which starts another Shrugbit) is only asked in ways that are refused; a tripwire refuses any socket to
// an address other than loopback, and the test checks none was tried. Ports 4730 to 4769.
import { vi } from 'vitest';
const ENV = vi.hoisted(() => {
  process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:4797';
  process.env.SHRUGBIT_DEMAND_BOARD = 'http://127.0.0.1:4798';
  process.env.SHRUGBIT_SHOP_URL = 'http://127.0.0.1:4799';
  process.env.SHRUGBIT_SELFTEST_APP_CONFIGS = '{}';
  return true;
});
vi.mock('../../src/secure/keychain.js', () => ({
  KEYCHAIN_SERVICE: 'Shrugbit vault key',
  LEGACY_KEYCHAIN_SERVICES: [],
  keychainAvailable: () => false,
  keychainGet: () => null,
  keychainSet: () => { throw new Error('the Keychain is not used in this test'); },
  keychainDelete: () => false,
}));
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { addItem } from '../../src/context/vault.js';
import { encryptVault } from '../../src/secure/vault-fs.js';
import { createGrant } from '../../src/connect/grants.js';
import { Codes } from '../../src/connect/oauth.js';
import { createMcpHttpServer } from '../../src/connect/mcp-http.js';
import { createUiServer } from '../../src/server.js';
import { readLocalKey, localCookieName } from '../../src/secure/local-key.js';
import { Sessions, TrustedDevices } from '../../src/secure/session.js';
import { ConnectionWindow } from '../../src/phone/window.js';
import { createPublicEntry } from '../../src/phone/public-entry.js';
import { freeIn, listenIn, outgoingTripwire, request, type Res } from './helpers.js';

const METHODS = ['GET', 'POST', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'];
/** Routes run last: they lock the vault, pause every app, or remove what the pages show. */
const LAST = ['/api/demo/reset', '/api/tour/reset', '/api/sample/remove', '/api/vault/decrypt', '/api/panic', '/api/panic/resume', '/api/vault/lock', '/logout'];
/** Started for real, it would start a second Shrugbit on its own ports (outside this test's range): asked only in ways refused before it runs. */
const NOT_RUN = new Set(['/api/practice/open']);
const servers: http.Server[] = [];
const roots: string[] = [];
let trip: ReturnType<typeof outgoingTripwire>;
beforeAll(() => { expect(ENV).toBe(true); trip = outgoingTripwire(); });
afterAll(() => { trip.restore(); for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const tmp = (n: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-verify-headers-${n}-`)); roots.push(r); return r; };

/** Every address src/server.ts knows: its `case` labels, the paths it compares, the beginnings it matches (as tests/public-entry-routes.test.ts). */
function serverRoutes(): string[] {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'server.ts'), 'utf8');
  const found = new Set<string>();
  for (const m of src.matchAll(/['`](\/[A-Za-z0-9._~%/-]*)['`$]/g)) found.add(m[1]);
  for (const pre of ['/note/', '/slice/', '/api/', '/.well-known/', '/oauth/']) found.add(`${pre}x`);
  const all = [...found].filter(p => p.length < 120);
  return [...all.filter(p => !LAST.includes(p)), ...LAST.filter(p => all.includes(p))];
}

/** What the floor asks of one answer; the list of what is missing. */
function missing(r: Res, remote: boolean): string[] {
  const out: string[] = [];
  if (String(r.headers['x-content-type-options'] ?? '').toLowerCase() !== 'nosniff') out.push('nosniff');
  const csp = String(r.headers['content-security-policy'] ?? '');
  const fa = csp.split(';').map(d => d.trim().split(/\s+/)).find(d => d[0]?.toLowerCase() === 'frame-ancestors');
  if (!fa || fa.length !== 2 || fa[1] !== "'none'") out.push(`frame-ancestors (policy: "${csp.slice(0, 60)}")`);
  if (remote) {
    const age = /max-age=(\d+)/i.exec(String(r.headers['strict-transport-security'] ?? ''));
    if (!age || Number(age[1]) < 15_552_000) out.push('HSTS');
  }
  return out;
}

type Sweep = { answers: number; statuses: Map<number, number>; gaps: string[] };
/** Every route with every method, with these headers; each answer graded. `relock` puts the session back when a call ended it. */
async function sweep(label: string, port: number, base: Record<string, string>, remote: boolean, o: { origin?: string; relock?: () => Promise<void>; signedIn?: boolean } = {}): Promise<Sweep> {
  const s: Sweep = { answers: 0, statuses: new Map(), gaps: [] };
  for (const p of serverRoutes()) for (const m of METHODS) {
    const write = m === 'POST' || m === 'PUT' || m === 'PATCH';
    const headers: Record<string, string> = { ...base };
    // The practice vault: asked without this page's Origin, so it is refused before it starts anything.
    if (write && o.origin && !NOT_RUN.has(p)) headers.Origin = o.origin;
    if (write) headers['Content-Type'] = 'application/json';
    const r = await request(port, m, p, write ? { headers, raw: '{}' } : { headers });
    s.answers++;
    s.statuses.set(r.status, (s.statuses.get(r.status) ?? 0) + 1);
    const miss = missing(r, remote);
    if (miss.length) s.gaps.push(`${label}: ${m} ${p} -> ${r.status} missing ${miss.join(', ')}`);
    if (o.relock && (r.status === 423 || r.status === 401)) await o.relock();
  }
  console.log(`area 4, ${label}: ${s.answers} answers; statuses ${JSON.stringify(Object.fromEntries(s.statuses))}; without the floor: ${s.gaps.length}`);
  return s;
}

describe('4. every answer of the vault server carries the floor', () => {
  it('on this computer, with the browser key: every route, every method', async () => {
    const root = tmp('local');
    addItem({ kind: 'note', text: 'Header floor sample: the spare key is with Dana.', share: 'personal' }, root);
    const PASS = 'header floor sample passphrase, long enough';
    encryptVault(root, { keychain: false, passphrase: PASS });
    createGrant({ vendor: 'Header app', kinds: ['note'], shares: ['personal'] }, root);
    const port = await freeIn(4730, 4769);
    const mcpPort = await freeIn(4730, 4769, [port]);
    const server = createUiServer({ port, mcpPort, root, localAuth: true, appConfigs: {} });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const host = `localhost:${port}`;
    const cookie = `${localCookieName(port)}=${readLocalKey(root)}`;
    const relock = async () => { await request(port, 'POST', '/api/vault/unlock', { headers: { Host: host, Cookie: cookie, Origin: `http://${host}` }, body: { secret: PASS } }); };
    const s = await sweep('local, with the key', port, { Host: host, Cookie: cookie, Accept: 'text/html' }, false, { origin: `http://${host}`, relock });
    expect(s.gaps, s.gaps.slice(0, 30).join('\n')).toEqual([]);
    expect(s.answers).toBeGreaterThan(1000);
    // Strangers: no key, a wrong key, another Host, another site embedding a page.
    const strangers = [
      ['no key', { Host: host, Accept: 'text/html' }], ['wrong key', { Host: host, Cookie: `${localCookieName(port)}=${'f'.repeat(64)}` }],
      ['another Host', { Host: 'attacker.example', Cookie: cookie }], ['another Host with this port', { Host: `attacker.example:${port}`, Cookie: cookie }],
      ['another site', { Host: host, Cookie: cookie, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' }],
    ] as const;
    for (const [label, h] of strangers) {
      const t = await sweep(`local, ${label}`, port, { ...h }, false, { origin: `http://${host}` });
      expect(t.gaps, t.gaps.slice(0, 30).join('\n')).toEqual([]);
    }
    expect(trip.attempts).toEqual([]);
  }, 600_000);

  it('in remote mode, before setup (over HTTPS and plain HTTP), signed out, and signed in: every route, every method, with HSTS', async () => {
    const pub = 'vault.example.test';
    const code = `VRFY${randomBytes(6).toString('hex').toUpperCase()}`;
    // Before setup: a plain vault with a setup code.
    const fresh = tmp('remote-fresh');
    const fport = await freeIn(4730, 4769);
    const fserver = createUiServer({ port: fport, mcpPort: fport + 1, root: fresh, publicUrl: `https://${pub}`, setupCodeSha256: createHash('sha256').update(code).digest('hex'), appConfigs: {} });
    servers.push(fserver);
    await new Promise<void>(r => fserver.listen(fport, '127.0.0.1', () => r()));
    for (const [label, h] of [['before setup, HTTPS', { Host: pub, 'X-Forwarded-Proto': 'https' }], ['before setup, plain HTTP', { Host: pub }], ['before setup, another Host', { Host: 'attacker.example', 'X-Forwarded-Proto': 'https' }]] as const) {
      const t = await sweep(`remote, ${label}`, fport, { ...h, Accept: 'text/html' }, true, { origin: `https://${pub}` });
      expect(t.gaps, t.gaps.slice(0, 30).join('\n')).toEqual([]);
    }
    // Set up (an encrypted vault with a passphrase): signed out, then signed in.
    const root = tmp('remote');
    addItem({ kind: 'note', text: 'Remote header sample: the boat is moored at pier 7.', share: 'personal' }, root);
    const PASS = 'remote header floor passphrase, long enough';
    encryptVault(root, { keychain: false, passphrase: PASS });
    const port = await freeIn(4730, 4769, [fport]);
    const server = createUiServer({ port, mcpPort: port + 1, root, publicUrl: `https://${pub}`, appConfigs: {} });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const out = await sweep('remote, signed out', port, { Host: pub, 'X-Forwarded-Proto': 'https', Accept: 'text/html' }, true, { origin: `https://${pub}` });
    expect(out.gaps, out.gaps.slice(0, 30).join('\n')).toEqual([]);
    let session = '';
    const signIn = async () => {
      const r = await request(port, 'POST', '/login', { headers: { Host: pub, 'X-Forwarded-Proto': 'https', Origin: `https://${pub}` }, body: { secret: PASS } });
      expect(r.status, r.text).toBe(200);
      session = ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]).find(c => c.startsWith('shrugbit_session='))!;
    };
    await signIn();
    const headers = () => ({ Host: pub, 'X-Forwarded-Proto': 'https', Accept: 'text/html', Cookie: session });
    // A sweep reads the cookie once; a call that ends the session (logout, lock) is answered by signing in again.
    const s: Sweep = { answers: 0, statuses: new Map(), gaps: [] };
    for (const p of serverRoutes()) for (const m of METHODS) {
      const write = m === 'POST' || m === 'PUT' || m === 'PATCH';
      const h: Record<string, string> = { ...headers(), ...(write ? { 'Content-Type': 'application/json', ...(NOT_RUN.has(p) ? {} : { Origin: `https://${pub}` }) } : {}) };
      const r = await request(port, m, p, write ? { headers: h, raw: '{}' } : { headers: h });
      s.answers++;
      s.statuses.set(r.status, (s.statuses.get(r.status) ?? 0) + 1);
      const miss = missing(r, true);
      if (miss.length) s.gaps.push(`remote, signed in: ${m} ${p} -> ${r.status} missing ${miss.join(', ')}`);
      if (r.status === 401 || r.status === 423 || (p === '/logout' && m === 'POST')) await signIn();
    }
    console.log(`area 4, remote, signed in: ${s.answers} answers; statuses ${JSON.stringify(Object.fromEntries(s.statuses))}; without the floor: ${s.gaps.length}`);
    expect(s.gaps, s.gaps.slice(0, 30).join('\n')).toEqual([]);
    expect(s.statuses.get(200) ?? 0).toBeGreaterThan(50);
    expect(trip.attempts).toEqual([]);
  }, 600_000);
});

describe('4. every answer of the app endpoint (/mcp) carries the floor', () => {
  it('locally and hosted: every method, on /mcp and beside it, with no token, a wrong one, a right one, and a browser Origin', async () => {
    const gaps: string[] = [];
    let answers = 0;
    for (const hosted of [false, true]) {
      const root = tmp(hosted ? 'mcp-hosted' : 'mcp-local');
      addItem({ kind: 'note', text: 'MCP header sample note.', share: 'personal' }, root);
      encryptVault(root, { keychain: false, passphrase: 'mcp header passphrase, long enough' });
      const { token } = createGrant({ vendor: 'Header app', kinds: ['note'], shares: ['personal'] }, root);
      const server = createMcpHttpServer({ port: 0, root, ...(hosted ? { publicUrl: 'https://vault.example.test' } : {}) });
      servers.push(server);
      const port = await listenIn(server, 4730, 4769);
      const init = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'verify', version: '1' } } });
      for (const p of ['/mcp', '/', '/other', '/mcp/', '/MCP', '/.well-known/oauth-protected-resource', '/mcp?x=1']) for (const m of METHODS) {
        for (const auth of [null, 'Bearer sbt_wrong', `Bearer ${token}`, 'Basic eDp5']) for (const origin of [null, 'https://attacker.example']) {
          const headers: Record<string, string> = { Host: `127.0.0.1:${port}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}), ...(origin ? { Origin: origin } : {}) };
          const r = await request(port, m, p, m === 'GET' || m === 'HEAD' || m === 'OPTIONS' || m === 'DELETE' ? { headers } : { headers, raw: init });
          answers++;
          const miss = missing(r, hosted);
          if (miss.length) gaps.push(`${hosted ? 'hosted' : 'local'} ${m} ${p} auth=${auth ? auth.slice(0, 10) : 'none'} origin=${origin ?? 'none'} -> ${r.status} missing ${miss.join(', ')}`);
        }
      }
    }
    console.log(`area 4, /mcp: ${answers} answers; without the floor: ${gaps.length}`);
    expect(gaps, gaps.slice(0, 30).join('\n')).toEqual([]);
    expect(answers).toBe(2 * 7 * 7 * 4 * 2);
    expect(trip.attempts).toEqual([]);
  }, 300_000);
});

// Outside control 95's named files, but answering the internet: phone mode's own listener (src/phone/public-entry.ts).
// Its pages set a full policy; its JSON answers, its empty 404 and 421 and its /mcp 401 carry nosniff and HSTS
// (`base()`), but no Content-Security-Policy, so no frame-ancestors. JSON and empty answers are poor framing targets;
// the gap is that the floor "every answer" is not kept on the one listener the internet reaches. P2.
describe('4. the phone door (outside control 95\'s files)', () => {
  it('every answer of the phone door carries nosniff, frame-ancestors \'none\' and HSTS (P2)', async () => {
    const root = tmp('phone');
    encryptVault(root, { keychain: false, passphrase: 'phone header passphrase, long enough' });
    const NAME = 'shrugbit-hdr9k2.tail0000.ts.net';
    const window = new ConnectionWindow();
    const server = createPublicEntry({ root, publicUrl: `https://${NAME}`, window, mcp: createMcpHttpServer({ port: 0, root, publicUrl: `https://${NAME}` }), limiter: new Sessions(), devices: new TrustedDevices(`${root}.phone-devices.json`), codes: new Codes(), probe: () => null });
    servers.push(server);
    const port = await listenIn(server, 4730, 4769);
    const gaps: string[] = [];
    let answers = 0;
    for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server', '/oauth/register', '/oauth/authorize', '/oauth/authorize/decide', '/oauth/token', '/oauth/revoke', '/mcp', '/', '/me']) {
      for (const m of METHODS) for (const host of [NAME, 'attacker.example']) {
        const write = m === 'POST' || m === 'PUT' || m === 'PATCH';
        const r = await request(port, m, p, { headers: { Host: host, ...(write ? { 'Content-Type': 'application/json', Origin: `https://${NAME}` } : {}) }, ...(write ? { raw: '{}' } : {}) });
        answers++;
        const miss = missing(r, true);
        if (miss.length) gaps.push(`${m} ${p} Host ${host} -> ${r.status} missing ${miss.map(x => x.split(' ')[0]).join(', ')}`);
      }
    }
    console.log(`area 4, the phone door: ${answers} answers; without the floor: ${gaps.length}; for example:\n  ${gaps.slice(0, 6).join('\n  ')}`);
    expect(gaps).toEqual([]);
  });
});
