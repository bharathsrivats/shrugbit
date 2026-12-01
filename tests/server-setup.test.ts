// First-run setup on a rented server with no terminal (secure/setup.ts, 2026-10-21). Until the vault has a passphrase it
// serves one page, and only to someone holding the one-time code from the server's console: no code means no page, a
// wrong code is counted and paused, plain HTTP is refused, the code works once, and the page never comes back. After
// setup, a page shows the address AI apps connect to.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { createUiServer, startServer } from '../src/server.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { createGrant } from '../src/connect/grants.js';
import { unlockForChanges, vaultStatus } from '../src/secure/vault-fs.js';
import { initVault, markSetupDone, normalizeSetupCode, setupCodeMatches, setupMarker, validCodeHash } from '../src/secure/setup.js';

const PUBLIC = 'https://vault.example.com';
const CODE = 'K7QM3XRPW9TDHV4C';
const SHOWN = 'k7qm-3xrp-w9td-hv4c'; // as a person might type it off the console
const HASH = createHash('sha256').update(CODE).digest('hex');
const PASS = 'lantern pebble orbit meadow';
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); });

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const newRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-setup-'));

async function start(root: string, setupCodeSha256?: string, publicUrl: string | null = PUBLIC): Promise<number> {
  const port = await freePort();
  const s = createUiServer({ port, mcpPort: port + 1, root, publicUrl: publicUrl ?? undefined, setupCodeSha256 });
  servers.push(s);
  await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
  return port;
}

interface Opts { host?: string; origin?: string | null; cookie?: string; body?: unknown; proto?: string | null; from?: string; auth?: string }
/** A request as Caddy forwards it: the public Host, X-Forwarded-Proto https and X-Forwarded-For unless a test says otherwise. */
function req(port: number, method: string, p: string, o: Opts = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const body = o.body === undefined ? undefined : JSON.stringify(o.body);
    const headers: Record<string, string> = { Host: o.host ?? 'vault.example.com' };
    if (o.origin !== null) headers.Origin = o.origin ?? PUBLIC;
    if (o.proto !== null) headers['X-Forwarded-Proto'] = o.proto ?? 'https';
    headers['X-Forwarded-For'] = o.from ?? '198.51.100.7';
    if (o.cookie) headers.Cookie = o.cookie;
    if (o.auth) headers.Authorization = o.auth;
    if (body) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(body)); }
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', c => { t += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}
const cookieFrom = (h: http.IncomingHttpHeaders) => (h['set-cookie'] ?? []).map(c => c.split(';')[0]).join('; ');

describe('the setup code', () => {
  it('is read the way a person types it, and only a real hash of a real code opens setup', () => {
    expect(normalizeSetupCode(SHOWN)).toBe(CODE);
    expect(setupCodeMatches(SHOWN, HASH)).toBe(true);
    expect(setupCodeMatches('K7QM 3XRP W9TD HV4C', HASH)).toBe(true);
    expect(setupCodeMatches('K7QM3XRPW9TDHV4D', HASH)).toBe(false);
    expect(setupCodeMatches('', HASH)).toBe(false);
    expect(setupCodeMatches(CODE, null)).toBe(false);
    expect(validCodeHash(HASH.toUpperCase())).toBe(HASH);
    for (const bad of [undefined, '', 'abc', HASH.slice(1), `${HASH}0`, createHash('sha256').update('').digest('hex')]) expect(validCodeHash(bad), String(bad)).toBeNull();
  });
});

describe('before setup', () => {
  it('no setup code: no setup page, no form, nothing else either', async () => {
    for (const hash of [undefined, 'not a hash', createHash('sha256').update('').digest('hex')]) {
      const root = newRoot();
      const port = await start(root, hash);
      const page = await req(port, 'GET', '/setup');
      expect(page.status, String(hash)).toBe(503);
      expect(page.text).toContain('Setup is closed');
      expect(page.text).not.toContain('name="code"');
      expect((await req(port, 'POST', '/setup', { body: { code: CODE, passphrase: PASS, again: PASS, accepted: true } })).status).toBe(503);
      expect((await req(port, 'GET', '/')).status).toBe(503);
      expect(vaultStatus(root).encrypted).toBe(false);
    }
  });

  it('plain HTTP is refused: the page and the call answer only what arrived over HTTPS', async () => {
    const root = newRoot();
    const port = await start(root, HASH);
    for (const proto of [null, 'http', 'HTTPS ', 'ws']) {
      const page = await req(port, 'GET', '/setup', { proto });
      expect(page.status, String(proto)).toBe(403);
      expect(page.text).not.toContain('name="code"');
      expect((await req(port, 'POST', '/setup', { proto, body: { code: CODE, passphrase: PASS, again: PASS, accepted: true } })).status).toBe(403);
    }
    expect(vaultStatus(root).encrypted).toBe(false);
    const ok = await req(port, 'GET', '/setup');
    expect(ok.status).toBe(200);
    expect(ok.text).toContain('name="code"');
  });

  it('serves nothing but the setup page: no vault page, no sign-in, no app registration, no MCP', async () => {
    const root = newRoot();
    const port = await start(root, HASH);
    const home = await req(port, 'GET', '/');
    expect(home.status).toBe(303);
    expect(home.headers.location).toBe('/setup');
    expect((await req(port, 'GET', '/share')).headers.location).toBe('/setup');
    expect((await req(port, 'GET', '/.well-known/oauth-authorization-server')).status).toBe(503);
    expect((await req(port, 'POST', '/oauth/register', { origin: null, body: { client_name: 'x', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] } })).status).toBe(503);
    expect((await req(port, 'POST', '/login', { body: { secret: PASS } })).status).toBe(503);
    expect((await req(port, 'POST', '/api/chest/list', { body: {} })).status).toBe(503);
    // Another host or another site is still refused first.
    expect((await req(port, 'GET', '/setup', { host: 'evil.example' })).status).toBe(421);
    expect((await req(port, 'POST', '/setup', { origin: 'https://evil.example', body: { code: CODE, passphrase: PASS, again: PASS, accepted: true } })).status).toBe(403);
    // A valid app token on a vault that was never set up answers nothing on a server (it would on this computer).
    const { token } = createGrant({ vendor: 'Setup test app', kinds: ['note'], shares: ['personal'] }, root);
    const mcpCall = async (publicUrl?: string) => {
      const p = await freePort();
      const s = createMcpHttpServer({ port: p, root, publicUrl });
      servers.push(s);
      await new Promise<void>(r => s.listen(p, '127.0.0.1', () => r()));
      return new Promise<number>((resolve, reject) => {
        const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
        const r = http.request({ host: '127.0.0.1', port: p, method: 'POST', path: '/mcp', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
        r.on('error', reject);
        r.end(body);
      });
    };
    expect(await mcpCall()).toBe(200);
    expect(await mcpCall(PUBLIC)).toBe(503);
  });

  it('a wrong code is refused and counted: 10 from one address pause that address, 100 in all pause everyone', async () => {
    const root = newRoot();
    const port = await start(root, HASH);
    const wrong = (from: string) => req(port, 'POST', '/setup', { from, body: { code: 'AAAA-BBBB-CCCC-DDDD', passphrase: PASS, again: PASS, accepted: true } });
    const right = (from: string) => req(port, 'POST', '/setup', { from, body: { code: SHOWN, passphrase: 'short', again: 'short', accepted: true } });
    expect((await wrong('203.0.113.1')).status).toBe(401);
    for (let i = 0; i < 9; i++) await wrong('203.0.113.1');
    // The right code from that address now waits too (the weak passphrase would get 400 if the code were even checked).
    const paused = await right('203.0.113.1');
    expect(paused.status).toBe(429);
    expect(paused.text).toMatch(/15 minutes/);
    // Another address still has its own count.
    expect((await right('203.0.113.2')).status).toBe(400);
    // Many addresses together: after 100 wrong codes, every address waits.
    for (let a = 3; a < 12; a++) for (let i = 0; i < 10; i++) await wrong(`203.0.113.${a}`);
    expect((await right('203.0.113.200')).status).toBe(429);
    expect(vaultStatus(root).encrypted).toBe(false);
  });

  it('a weak or mistyped passphrase changes nothing (the right code is not used up)', async () => {
    const root = newRoot();
    const port = await start(root, HASH);
    const weak = await req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: 'password1234', again: 'password1234', accepted: true } });
    expect(weak.status).toBe(400);
    expect(weak.text).toMatch(/common password/);
    expect((await req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: PASS, again: `${PASS}x`, accepted: true } })).status).toBe(400);
    expect(vaultStatus(root).encrypted).toBe(false);
    expect((await req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: PASS, again: PASS, accepted: true } })).status).toBe(200);
  });
});

describe('setting the passphrase', () => {
  it('the code sets it once, signs the owner in, shows a working recovery key, and the setup page is gone for good', async () => {
    const root = newRoot();
    const port = await start(root, HASH);
    // Two at the same moment: exactly one sets the passphrase.
    const [a, b] = await Promise.all([
      req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: PASS, again: PASS, accepted: true } }),
      req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: 'another long passphrase here', again: 'another long passphrase here', accepted: true } }),
    ]);
    expect([a.status, b.status].filter(s => s === 200)).toHaveLength(1);
    const won = a.status === 200 ? a : b;
    const pass = a.status === 200 ? PASS : 'another long passphrase here';
    const other = a.status === 200 ? 'another long passphrase here' : PASS;
    const { recoveryKey } = JSON.parse(won.text) as { recoveryKey: string };
    expect(recoveryKey).toMatch(/^SHRUGBIT-/);
    expect(won.text).not.toContain(pass);
    const st = vaultStatus(root);
    expect(st.encrypted).toBe(true);
    expect(st.methods).toContain('passphrase');
    expect(unlockForChanges(root, recoveryKey)).toBe(true);
    expect(fs.existsSync(setupMarker(root))).toBe(true);
    const cookie = cookieFrom(won.headers);
    expect(cookie).toMatch(/shrugbit_session=/);
    expect(cookie).toMatch(/shrugbit_device=/);

    // The same code again: no setup page, and the passphrase does not change.
    const again = await req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: other, again: other, accepted: true } });
    expect(again.status).not.toBe(200);
    expect((await req(port, 'POST', '/setup', { cookie, body: { code: SHOWN, passphrase: other, again: other, accepted: true } })).status).not.toBe(200);
    expect((await req(port, 'GET', '/setup')).headers.location).toBe('/login');
    expect((await req(port, 'POST', '/login', { body: { secret: other } })).status).toBe(401);
    expect((await req(port, 'POST', '/login', { body: { secret: pass } })).status).toBe(200);

    // Restarted with the same code: still no setup page.
    const port2 = await start(root, HASH);
    const after = await req(port2, 'GET', '/setup');
    expect(after.status).toBe(303);
    expect(after.headers.location).toBe('/login');

    // Even if the owner later turns encryption off, the setup page does not come back in this process.
    const off = await req(port, 'POST', '/api/vault/decrypt', { cookie, body: { confirm: 'turn off', current: pass } });
    expect(off.status, off.text).toBe(200);
    expect(vaultStatus(root).encrypted).toBe(false);
    const page = await req(port, 'GET', '/setup');
    expect(page.text).not.toContain('name="code"');
    expect((await req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: other, again: other, accepted: true } })).status).not.toBe(200);
  });

  it('a vault that was ever set up never shows the setup page, whatever its state', async () => {
    const root = newRoot();
    markSetupDone(root);
    const port = await start(root, HASH);
    const page = await req(port, 'GET', '/setup');
    expect(page.status).toBe(303);
    expect(page.headers.location).toBe('/login');
    expect((await req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: PASS, again: PASS, accepted: true } })).status).not.toBe(200);
    expect(vaultStatus(root).encrypted).toBe(false);
  });

  it('a vault given its passphrase another way (vault-init over SSH) never shows the setup page, even with a code', async () => {
    const root = newRoot();
    initVault(root, PASS);
    expect(fs.existsSync(setupMarker(root))).toBe(false);
    const port = await start(root, HASH);
    const page = await req(port, 'GET', '/setup');
    expect(page.status).toBe(303);
    expect(page.headers.location).toBe('/login');
    expect((await req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: 'another long passphrase here', again: 'another long passphrase here', accepted: true } })).status).not.toBe(200);
    expect(unlockForChanges(root, PASS)).toBe(true);
  });

  it('starting the server: waits for setup only with a code and no earlier setup; otherwise refuses an unencrypted vault as before', async () => {
    const saved = { home: process.env.SHRUGBIT_HOME, url: process.env.SHRUGBIT_PUBLIC_URL, code: process.env.SHRUGBIT_SETUP_CODE_SHA256 };
    try {
      process.env.SHRUGBIT_PUBLIC_URL = PUBLIC;
      process.env.SHRUGBIT_HOME = newRoot();
      delete process.env.SHRUGBIT_SETUP_CODE_SHA256;
      const p0 = await freePort();
      expect(() => startServer(p0)).toThrow(/needs an encrypted vault/);
      process.env.SHRUGBIT_SETUP_CODE_SHA256 = HASH;
      const port = await freePort();
      const s = startServer(port);
      servers.push(s);
      await new Promise(r => s.once('listening', r));
      expect((await req(port, 'GET', '/setup')).status).toBe(200);
      markSetupDone(process.env.SHRUGBIT_HOME);
      const p1 = await freePort();
      expect(() => startServer(p1)).toThrow(/needs an encrypted vault/);
    } finally {
      for (const [k, v] of [['SHRUGBIT_HOME', saved.home], ['SHRUGBIT_PUBLIC_URL', saved.url], ['SHRUGBIT_SETUP_CODE_SHA256', saved.code]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
});

describe('after setup: the connect page', () => {
  it('shows the address apps connect to, with copy buttons and a line each for Claude, ChatGPT and Cursor', async () => {
    const root = newRoot();
    const port = await start(root, HASH);
    const done = await req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: PASS, again: PASS, accepted: true } });
    expect(JSON.parse(done.text).next).toBe('/connect');
    const cookie = cookieFrom(done.headers);
    const page = await req(port, 'GET', '/connect', { cookie });
    expect(page.status).toBe(200);
    expect(page.text).toContain('https://vault.example.com/mcp');
    expect((page.text.match(/data-action="copy"/g) ?? []).length).toBeGreaterThanOrEqual(3);
    for (const app of ['Claude', 'ChatGPT', 'developer mode', 'Cursor', 'cursor://anysphere.cursor-deeplink/mcp/install', 'claude mcp add --transport http shrugbit https://vault.example.com/mcp']) expect(page.text, app).toContain(app);
    // The Cursor link carries only the address, never a token.
    const cfg = /config=([^"&]+)/.exec(page.text)![1];
    expect(JSON.parse(Buffer.from(decodeURIComponent(cfg), 'base64').toString('utf8'))).toEqual({ url: 'https://vault.example.com/mcp' });
    // The Share page links to it and names the public address, not this machine's.
    const share = await req(port, 'GET', '/share', { cookie });
    expect(share.text).toContain('href="/connect"');
    expect(share.text).not.toContain('http://127.0.0.1');
    // Signed out: sign in first. On a computer (not a server) there is no such page.
    expect((await req(port, 'GET', '/connect')).headers.location).toBe('/login');
    const local = await start(newRoot(), HASH, null);
    expect((await req(local, 'GET', '/connect', { host: `127.0.0.1:${local}`, origin: null })).status).toBe(404);
  });
});
