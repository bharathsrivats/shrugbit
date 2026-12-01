// The panic-code page (/panic: anyone holding the code stops everything, from any browser) tells the standby server too (AUD21-18,
// army round 1, 2026-11-21). It paused the connections and closed the vault, and never told the standby server or said so. Now: with
// the vault open it tells the server before closing (the same call as the panic button); with the vault already closed it says
// plainly the server was not told and leaves the plain reminder the first tick after the next opening honours. Graded on the page's
// answer and on what the standby server answers. Made-up data; an in-memory wire stands in for SSH; no network.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault, unlock, vaultStatus } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { STANDBY_TELL_MARK, addSlot, standbyOn, startStandbySync, type StandbyWire } from '../src/standby/sync.js';
import { StandbyCore } from '../src/standby/core.js';

const PASS = 'panic page standby test, vault passphrase';
const SB_PASS = 'panic page standby passphrase';
const KDF = { t: 1, m: 8192, p: 1 };
const HOST = 'vault.example.com';
const ORIGIN = `https://${HOST}`;
const PAUSED_RE = /^This standby connection is paused on its owner's Mac\. Nothing was read\./;
const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function req(port: number, method: string, p: string, o: { cookie?: string; body?: unknown } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const body = o.body === undefined ? undefined : JSON.stringify(o.body);
    const headers: Record<string, string> = { Host: HOST, Origin: ORIGIN };
    if (o.cookie) headers.Cookie = o.cookie;
    if (body) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(body)); }
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t })); });
    r.on('error', reject); if (body) r.write(body); r.end();
  });
}

async function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-panic-page-standby-')); made.push(dir);
  const root = path.join(dir, 'vault');
  const inDir = path.join(dir, 'server', 'backups', 'standby');
  const outDir = path.join(dir, 'server', 'backups', 'standby-log');
  const wire: StandbyWire = {
    async upload(n, d) { fs.mkdirSync(inDir, { recursive: true }); fs.writeFileSync(path.join(inDir, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(inDir, n))); },
    async rename(a, b) { fs.renameSync(path.join(inDir, a), path.join(inDir, b)); },
    async remove(n) { fs.rmSync(path.join(inDir, n), { force: true }); },
    async list() { try { return fs.readdirSync(inDir); } catch { return []; } },
    async downloadLog() { return null; },
    async rotateLog() { /* not used */ },
  };
  addItem({ kind: 'note', text: 'The spare key is with the neighbour at number nine.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).grant;
  const slotId = addSlot(root, g.id, 'My AI app on my phone').id;
  await standbyOn(root, SB_PASS, 'shrugbit-vault-test', wire, new Date(), KDF);
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: await freePort(), root, publicUrl: ORIGIN, standbyWire: () => wire });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const core = new StandbyCore({ inDir, outDir });
  expect(core.unlock(SB_PASS, 8)).toMatchObject({ ok: true });
  const get = (id: number) => core.handle({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, slotId) as { result?: { isError?: boolean }; error?: { message: string } };
  expect(get(0).result?.isError).toBeUndefined(); // the control: the standby app reads before the panic
  return { root, port, wire, core, get };
}
const signIn = async (port: number) => String((await req(port, 'POST', '/login', { body: { secret: PASS } })).headers['set-cookie']?.[0] ?? '').split(';')[0];

describe('the panic-code page and the standby server (AUD21-18)', () => {
  it('vault open: the page tells the standby server before closing, and its app is refused as paused', async () => {
    const w = await world();
    const c = await signIn(w.port);
    const code = JSON.parse((await req(w.port, 'POST', '/api/custody/panic-new', { cookie: c, body: { secret: PASS } })).text).code as string;
    const r = await req(w.port, 'POST', '/panic', { body: { code } });
    expect(r.status).toBe(200);
    const j = JSON.parse(r.text);
    expect(j).toMatchObject({ ok: true, paused: 1, closed: true, standby: { told: true } });
    expect(j.warning).toBeUndefined();
    expect(vaultStatus(w.root).unlocked).toBe(false);
    expect(w.get(1).error?.message).toMatch(PAUSED_RE);
    w.core.lock();
  }, 400_000);
  it('vault already closed: the page says plainly the server was not told, and the first tick after the next opening tells it', async () => {
    const w = await world();
    const c = await signIn(w.port);
    const code = JSON.parse((await req(w.port, 'POST', '/api/custody/panic-new', { cookie: c, body: { secret: PASS } })).text).code as string;
    expect((await req(w.port, 'POST', '/api/vault/lock', { cookie: c, body: {} })).status).toBe(200);
    expect(vaultStatus(w.root).unlocked).toBe(false);
    const r = await req(w.port, 'POST', '/panic', { body: { code } });
    expect(r.status).toBe(200);
    const j = JSON.parse(r.text);
    expect(j).toMatchObject({ ok: true, closed: true, pausedAtNextOpening: true, standby: { told: false } });
    expect(j.warning).toMatch(/Standby server not told/);
    expect(j.warning).toMatch(/at most 12 hours/);
    expect(w.get(1).result?.isError).toBeUndefined(); // not told yet, as the page says
    expect(fs.existsSync(path.join(w.root, STANDBY_TELL_MARK))).toBe(true);
    expect(unlock(w.root, PASS)).toBe(true);
    const sync = startStandbySync(w.root, () => w.wire);
    try { await sync.tickNow(); expect(sync.lastError()).toBeNull(); } finally { sync.stop(); }
    expect(loadGrants(w.root).every(g => g.paused)).toBe(true);
    expect(w.get(2).error?.message).toMatch(PAUSED_RE);
    expect(fs.existsSync(path.join(w.root, STANDBY_TELL_MARK))).toBe(false);
    w.core.lock();
  }, 400_000);
});

describe('a pause that failed is not reported as a server that refuses every app (AUD21-19)', () => {
  it('connections that cannot be read or written just now: the standby connections are held on the server anyway, by the button and by the code page', async () => {
    for (const via of ['button', 'code page'] as const) {
      const w = await world();
      const c = await signIn(w.port);
      const code = JSON.parse((await req(w.port, 'POST', '/api/custody/panic-new', { cookie: c, body: { secret: PASS } })).text).code as string;
      // The connections file cannot be read or written (a damaged file: something in its place that is not a file), as in
      // tests/panic-closed-vault.test.ts; the stop is kept for the next opening.
      const gfile = path.join(w.root, 'grants.json');
      const saved = fs.readFileSync(gfile);
      fs.rmSync(gfile); fs.mkdirSync(gfile);
      try {
        const r = via === 'button' ? await req(w.port, 'POST', '/api/panic', { cookie: c, body: {} }) : await req(w.port, 'POST', '/panic', { body: { code } });
        expect(r.status, `${via}: ${r.text}`).toBe(200);
        const j = JSON.parse(r.text);
        expect(j.standby?.told, via).toBe(true); // what it says is true: the server refuses the standby app
        expect(w.get(1).error?.message, via).toMatch(PAUSED_RE);
        expect(w.get(1).result, via).toBeUndefined();
      } finally { fs.rmSync(gfile, { recursive: true, force: true }); fs.writeFileSync(gfile, saved); w.core.lock(); }
    }
  }, 400_000);
});
