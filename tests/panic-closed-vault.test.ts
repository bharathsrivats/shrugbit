// A stop asked for on a closed vault is kept (2026-11-06, from the facts check of 19940a3). The server's panic page paused
// the connections only when the vault was open, because their file is sealed with the vault: on a vault already closed it paused
// nothing, and every app read again the moment the person next opened it. Also: "Lock everything" on this computer ended with
// an error, and left the vault open, when the connections file could not be written. Now both keep the stop as a plain mark,
// and the first opening that can read the connections pauses every one before any app is served.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { encryptVault, lock, unlock, vaultStatus } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { PAUSE_ALL_MARK, createGrant, grantActive, loadGrants, resumeGrants } from '../src/connect/grants.js';

const PASS = 'panic on a closed vault, test passphrase';
const HOST = 'vault.example.com';
const ORIGIN = `https://${HOST}`;
const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

type Res = { status: number; headers: http.IncomingHttpHeaders; text: string };
function req(port: number, method: string, p: string, o: { cookie?: string; body?: unknown; pub?: boolean } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const body = o.body === undefined ? undefined : JSON.stringify(o.body);
    const pub = o.pub !== false;
    const headers: Record<string, string> = { Host: pub ? HOST : `localhost:${port}`, Origin: pub ? ORIGIN : `http://localhost:${port}` };
    if (o.cookie) headers.Cookie = o.cookie;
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

async function vault(onServer: boolean): Promise<{ root: string; port: number }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-panic-closed-'));
  made.push(dir);
  const root = path.join(dir, 'vault');
  addItem({ kind: 'note', text: 'Ordinary note about the bike shed.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, ...(onServer ? { publicUrl: ORIGIN } : {}) });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  return { root, port };
}
const signIn = async (port: number) => String((await req(port, 'POST', '/login', { body: { secret: PASS } })).headers['set-cookie']?.[0] ?? '').split(';')[0];
const mark = (root: string) => path.join(root, PAUSE_ALL_MARK);
const active = (root: string) => loadGrants(root).filter(g => grantActive(g)).length;

describe('the panic code on a vault that is already closed', () => {
  it('pauses every connection at the next opening, before any app is served; Resume still lets them back', async () => {
    const w = await vault(true);
    const c = await signIn(w.port);
    createGrant({ vendor: 'Pet app', kinds: ['note'], shares: ['personal'] }, w.root);
    createGrant({ vendor: 'Work app', kinds: ['note'], shares: ['personal'] }, w.root);
    expect(active(w.root)).toBe(2);
    const code = JSON.parse((await req(w.port, 'POST', '/api/custody/panic-new', { cookie: c, body: { secret: PASS } })).text).code as string;
    expect((await req(w.port, 'POST', '/api/vault/lock', { cookie: c, body: {} })).status).toBe(200);
    expect(vaultStatus(w.root).unlocked).toBe(false);

    const sealed = fs.readFileSync(path.join(w.root, 'grants.json'));
    const r = await req(w.port, 'POST', '/panic', { body: { code } });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ ok: true, closed: true, pausedAtNextOpening: true });
    // Closed, nothing sealed is touched: only the plain mark, which holds nothing but its time.
    expect(fs.readFileSync(path.join(w.root, 'grants.json')).equals(sealed)).toBe(true);
    expect(Object.keys(JSON.parse(fs.readFileSync(mark(w.root), 'utf8')))).toEqual(['at']);

    // The person opens the vault again: the first read of the connections pauses them all, and the mark goes.
    await signIn(w.port);
    expect(vaultStatus(w.root).unlocked).toBe(true);
    expect(active(w.root)).toBe(0);
    expect(loadGrants(w.root).every(g => g.paused)).toBe(true);
    expect(fs.existsSync(mark(w.root))).toBe(false);
    // Resume works as after any stop, and a later opening does not pause them again.
    expect(resumeGrants('all', w.root)).toBe(2);
    lock(w.root);
    unlock(w.root, PASS);
    expect(active(w.root)).toBe(2);
  }, 60_000);

  it('on an open vault it pauses at once, as before, and leaves no mark', async () => {
    const w = await vault(true);
    const c = await signIn(w.port);
    createGrant({ vendor: 'Pet app', kinds: ['note'], shares: ['personal'] }, w.root);
    const code = JSON.parse((await req(w.port, 'POST', '/api/custody/panic-new', { cookie: c, body: { secret: PASS } })).text).code as string;
    const r = await req(w.port, 'POST', '/panic', { body: { code } });
    expect(JSON.parse(r.text)).toMatchObject({ ok: true, paused: 1, closed: true, pausedAtNextOpening: false });
    expect(fs.existsSync(mark(w.root))).toBe(false);
    await signIn(w.port);
    expect(active(w.root)).toBe(0);
  }, 60_000);
});

describe('Lock everything when the connections cannot be written', () => {
  it('still locks the vault, and the stop is applied once the connections can be read', async () => {
    const w = await vault(false);
    unlock(w.root, PASS);
    createGrant({ vendor: 'Pet app', kinds: ['note'], shares: ['personal'] }, w.root);
    const file = path.join(w.root, 'grants.json');
    const saved = fs.readFileSync(file);
    // A damaged connections file: something in its place that cannot be read or written as a file.
    fs.rmSync(file);
    fs.mkdirSync(file);
    const r = await req(w.port, 'POST', '/api/panic', { body: {}, pub: false });
    expect(r.status, r.text).toBe(200);
    expect(vaultStatus(w.root).unlocked).toBe(false);
    expect(fs.existsSync(mark(w.root))).toBe(true);
    // The file comes back (restored by the person), and the vault is opened: the connection is paused.
    fs.rmSync(file, { recursive: true });
    fs.writeFileSync(file, saved);
    unlock(w.root, PASS);
    expect(active(w.root)).toBe(0);
    expect(fs.existsSync(mark(w.root))).toBe(false);
  }, 60_000);
});
