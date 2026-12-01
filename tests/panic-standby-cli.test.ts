// `shrugbit panic` with no running Shrugbit and standby on (P-1, army round 1, 2026-11-21). The command only told the standby server
// through a running Shrugbit; typed on its own (the case standby exists for: Shrugbit not running) it said nothing, exited 0, and an
// open standby copy stayed readable until its lease ended. Now it tells the person's own server by the same call, or says plainly
// that the copy stays readable and for how long, and exits with a failure code. Graded on the real command's output and exit code,
// and on what the standby server answers afterwards. Made-up data; an in-memory wire stands in for SSH; no network.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { STANDBY_TELL_MARK, standbyTellAtNextOpening, pushRevoked, addSlot, loadStandby, standbyOn, standbyPanicHere, startStandbySync, type StandbyWire } from '../src/standby/sync.js';
import { unlock } from '../src/secure/vault-fs.js';
import { loadGrants } from '../src/connect/grants.js';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { lock } from '../src/secure/vault-fs.js';
import { ensureLocalKey, localKeyFile, readLocalKey } from '../src/secure/local-key.js';
import { StandbyCore } from '../src/standby/core.js';

const REPO = path.join(import.meta.dirname, '..');
const KDF = { t: 1, m: 8192, p: 1 };
const PASS = 'standby panic cli test passphrase';
const MAC_PASS = 'panic cli mac vault passphrase';
const PAUSED_RE = /^This standby connection is paused on its owner's Mac\. Nothing was read\./;
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

async function world(o: { encrypted: boolean; standby: boolean }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-panic-standby-')); made.push(dir);
  const root = path.join(dir, 'mac');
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
  addItem({ kind: 'note', text: 'My bike is the green one with the basket.', share: 'personal' }, root);
  if (o.encrypted) encryptVault(root, { keychain: false, passphrase: MAC_PASS });
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS] }, root).grant;
  let slotId = '';
  if (o.standby) {
    slotId = addSlot(root, g.id, 'My AI app on my phone').id;
    await standbyOn(root, PASS, 'shrugbit-vault-test', wire, new Date(), KDF);
  }
  return { root, inDir, outDir, wire, slotId };
}

function panicCli(root: string): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    // No running Shrugbit (no serve.lock), no key file: the vault opens in this child only if it is not encrypted. No backup server
    // is connected in these homes, so no SSH command can start.
    const c = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'panic'], { cwd: REPO, env: { ...process.env, SHRUGBIT_HOME: root, SHRUGBIT_VAULT_KEY_FILE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
    c.on('error', reject);
    c.on('close', code => resolve({ code, out, err }));
  });
}

describe('shrugbit panic with no running Shrugbit, standby on (P-1)', () => {
  it('an unencrypted vault whose standby server cannot be reached: says plainly the copy stays readable and for how long, and exits 1', async () => {
    const w = await world({ encrypted: false, standby: true });
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir });
    expect(core.unlock(PASS, 8)).toMatchObject({ ok: true });
    const r = await panicCli(w.root);
    expect(r.out).toMatch(/1 app paused/); // the control: the panic itself ran
    expect(r.err).toMatch(/Standby server not told/);
    expect(r.err).toMatch(/its copy stays readable until the opening ends or you press Close now there/);
    expect(r.err).toMatch(/at most 12 hours/);
    expect(r.code).toBe(1);
    // The hold is kept inside the vault, so the next opening tells the server.
    const st = loadStandby(w.root);
    expect(st.revokePending).toBe(true);
    expect(st.paused).toContain(w.slotId);
    core.lock();
  }, 400_000);
  it('an encrypted vault, locked here: says plainly the standby server was not told and for how long, and exits 1', async () => {
    const w = await world({ encrypted: true, standby: true });
    const r = await panicCli(w.root);
    expect(r.out).toMatch(/Shrugbit is locked/); // the control: the lock mark was written
    // R4-TOLD-2: the sentence says what it covers; standby apps read the server's copy until it is told.
    expect(r.out).toContain('Shrugbit is locked: no app can read anything until it is unlocked, except through your standby server until it is told.');
    expect(r.err).toMatch(/Standby server not told/);
    expect(r.err).toMatch(/at most 12 hours/);
    expect(r.code).toBe(1);
  }, 400_000);
  it('the negative: no standby ever set up, so nothing about standby is said and the exit code is 0', async () => {
    const plain = await world({ encrypted: false, standby: false });
    const a = await panicCli(plain.root);
    expect(a.out).toMatch(/1 app paused/);
    expect(`${a.out}${a.err}`).not.toMatch(/[Ss]tandby/);
    expect(a.code).toBe(0);
    const locked = await world({ encrypted: true, standby: false });
    const b = await panicCli(locked.root);
    expect(b.out).toMatch(/Shrugbit is locked: no app can read anything until it is unlocked\./);
    expect(`${b.out}${b.err}`).not.toMatch(/[Ss]tandby/);
    expect(b.code).toBe(0);
  }, 400_000);
  it('with the server reachable, the command-line path tells it: its standby app is refused as paused from the next read', async () => {
    const w = await world({ encrypted: false, standby: true });
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir });
    core.unlock(PASS, 8);
    const before = core.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, w.slotId) as { result?: { isError?: boolean; content: Array<{ text: string }> } };
    expect(before.result?.isError).toBeUndefined(); // the control: it answered before
    expect(before.result?.content[0].text).toContain('offer');
    const { pauseAllGrants } = await import('../src/connect/grants.js');
    pauseAllGrants(w.root);
    const r = await standbyPanicHere(w.root, true, () => w.wire);
    expect(r).toMatchObject({ on: true, told: true });
    const after = core.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, w.slotId) as { result?: unknown; error?: { message: string } };
    expect(after.error?.message).toMatch(PAUSED_RE);
    expect(after.result).toBeUndefined();
    core.lock();
  });
});

describe('a panic typed while the vault is locked reaches the standby server at the next opening (AUD21-18)', () => {
  it('the locked command line keeps the stop and a plain reminder; the first tick after unlocking pauses every app and tells the server', async () => {
    const w = await world({ encrypted: true, standby: true });
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir });
    core.unlock(PASS, 8);
    const get = (id: number) => core.handle({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, w.slotId) as { result?: { isError?: boolean }; error?: { message: string } };
    expect(get(1).result?.isError).toBeUndefined(); // the control: it answers before
    const r = await panicCli(w.root);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/Every app stays paused when it is next unlocked/);
    expect(r.err).toMatch(/This Mac tells it the next time Shrugbit runs with the vault open/);
    // The reminder is plain and holds nothing but its time.
    const mark = path.join(w.root, STANDBY_TELL_MARK);
    expect(Object.keys(JSON.parse(fs.readFileSync(mark, 'utf8')))).toEqual(['at']);
    expect(get(2).result?.isError).toBeUndefined(); // not told yet: still served, exactly as the message says
    // The person opens the vault; the background tick runs once.
    expect(unlock(w.root, MAC_PASS)).toBe(true);
    const sync = startStandbySync(w.root, () => w.wire);
    try { expect(sync.revokePending()).toBe(true); await sync.tickNow(); expect(sync.lastError()).toBeNull(); } finally { sync.stop(); }
    expect(loadGrants(w.root).every(g => g.paused)).toBe(true);
    expect(get(3).error?.message).toMatch(PAUSED_RE);
    expect(fs.existsSync(mark)).toBe(false); // told: the reminder is gone
    expect(loadStandby(w.root).revokePending).toBe(false);
    core.lock();
  }, 400_000);
});

describe('the standby tick starts on a vault that is still locked when Shrugbit starts (AUD21-18, AUD21-20)', () => {
  const freePort = () => new Promise<number>(res => { const srv = net.createServer(); srv.listen(0, '127.0.0.1', () => { const p = (srv.address() as net.AddressInfo).port; srv.close(() => res(p)); }); });
  it('shrugbit serve on a locked vault with standby set up does not give up on standby at start', async () => {
    const w = await world({ encrypted: true, standby: true });
    const port = await freePort(); const mcp = await freePort();
    const r = await new Promise<{ out: string; err: string }>((resolve, reject) => {
      const c = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'serve', String(port), '--mcp-port', String(mcp)], { cwd: REPO, env: { ...process.env, SHRUGBIT_HOME: w.root, SHRUGBIT_VAULT_KEY_FILE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = ''; let err = '';
      const stop = setTimeout(() => c.kill('SIGTERM'), 300_000);
      c.stdout.on('data', d => { out += d; if (/MCP endpoint/.test(out)) setTimeout(() => c.kill('SIGTERM'), 500); });
      c.stderr.on('data', d => { err += d; });
      c.on('error', reject);
      c.on('close', () => { clearTimeout(stop); resolve({ out, err }); });
    });
    expect(r.out).toMatch(/MCP endpoint/); // the control: it really started
    expect(r.err).not.toMatch(/Standby copies are not being sent/);
  }, 400_000);

  it('a second panic made while the first reminder is being sent is not lost', async () => {
    const w = await world({ encrypted: false, standby: true });
    const mark = path.join(w.root, STANDBY_TELL_MARK);
    standbyTellAtNextOpening(w.root, new Date('2026-11-21T12:00:00.000Z'));
    const first = fs.readFileSync(mark, 'utf8');
    // While the list is on its way, the person panics again (a locked vault writes a new reminder).
    let second = '';
    const racing: StandbyWire = { ...w.wire, async rename(a, b) { if (!second) { standbyTellAtNextOpening(w.root, new Date('2026-11-21T12:00:05.000Z')); second = fs.readFileSync(mark, 'utf8'); } return w.wire.rename(a, b); } };
    await pushRevoked(w.root, racing, new Date('2026-11-21T12:00:06.000Z'));
    expect(second).not.toBe(first); // the control: the second panic really wrote a different reminder
    expect(fs.existsSync(mark)).toBe(true); // the first push must not remove the second panic's reminder
    expect(fs.readFileSync(mark, 'utf8')).toBe(second);
    // The next list, with nothing in the way, does remove it.
    await pushRevoked(w.root, w.wire, new Date('2026-11-21T12:00:07.000Z'));
    expect(fs.existsSync(mark)).toBe(false);
  }, 400_000);
});

// ---------- Shrugbit running (2026-11-26, real-server drill) ----------
// The command posted to the running Shrugbit without the owner's browser key; a normal `serve` requires it and answered 401. The command
// then took its "locked here" path, which cannot tell the standby server, and said the running Shrugbit "did not answer". On the real
// server standby apps kept reading until the next unlock. Here the running Shrugbit is this test's own server with the same key check as
// `serve`, and the command runs as its own process.

const port_ = () => new Promise<number>(res => { const srv = net.createServer(); srv.listen(0, '127.0.0.1', () => { const p = (srv.address() as net.AddressInfo).port; srv.close(() => res(p)); }); });
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } });

async function listen(server: http.Server, port: number) { servers.push(server); await new Promise<void>(res => server.listen(port, '127.0.0.1', () => res())); }
const lockFile = (root: string, port: number, pid = process.pid) => fs.writeFileSync(path.join(root, 'serve.lock'), JSON.stringify({ pid, port, started: new Date().toISOString() }));

async function running(o: { wire?: (w: StandbyWire) => StandbyWire } = {}) {
  const w = await world({ encrypted: true, standby: true });
  const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir });
  expect(core.unlock(PASS, 8)).toMatchObject({ ok: true });
  const port = await port_();
  const wire = o.wire ? o.wire(w.wire) : w.wire;
  await listen(createUiServer({ port, mcpPort: await port_(), root: w.root, localAuth: true, standbyWire: () => wire }), port);
  lockFile(w.root, port);
  const read = () => core.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, w.slotId) as { result?: { isError?: boolean }; error?: { message: string } };
  expect(read().result?.isError).toBeUndefined(); // the control: the standby app reads before
  return { ...w, core, port, read };
}

describe('shrugbit panic with Shrugbit running, standby on', () => {
  it('reaches the running Shrugbit with the owner key: apps paused, the standby server told, exit 0', async () => {
    const w = await running();
    // The control that the key is required: the same request without it is refused.
    const bare = await fetch(`http://127.0.0.1:${w.port}/api/panic`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://localhost:${w.port}` }, body: '{}' });
    expect(bare.status).toBe(401);
    const r = await panicCli(w.root);
    expect(r.out).toMatch(/1 app paused and the running Shrugbit locked/);
    expect(r.out).toMatch(/Your standby server was told/);
    expect(`${r.out}${r.err}`).not.toMatch(/did not answer|refused the request/);
    expect(`${r.out}${r.err}`).not.toContain(readLocalKey(w.root)!);
    expect(r.code).toBe(0);
    expect(w.read().error?.message).toMatch(PAUSED_RE);
    w.core.lock();
  }, 400_000);

  it('the running Shrugbit cannot reach the standby server: says not told, what happens next, and exits 1', async () => {
    let down = false;
    const w = await running({ wire: real => ({ ...real, upload: async (n, d) => { if (down) throw new Error('The server did not answer.'); return real.upload(n, d); } }) });
    down = true;
    const r = await panicCli(w.root);
    expect(r.out).toMatch(/1 app paused and the running Shrugbit locked/);
    expect(r.err).toMatch(/Standby server not told \(The server did not answer\.\)/);
    expect(r.err).toMatch(/This Mac tells it the next time Shrugbit runs with the vault open/);
    expect(r.code).toBe(1);
    expect(w.read().result?.isError).toBeUndefined(); // as the message says: not told, still served
    w.core.lock();
  }, 400_000);

  it('no answer from the standby server in time: says it is not known to be told', async () => {
    let slow = false;
    const w = await running({ wire: real => ({ ...real, upload: async (n, d) => { if (slow) await new Promise(res => setTimeout(res, 3500)); return real.upload(n, d); } }) });
    slow = true;
    const r = await panicCli(w.root);
    expect(r.err).toMatch(/Standby server not told for certain \(no answer within 2 seconds\): it may not have the pause yet/);
    expect(r.code).toBe(1);
    await new Promise(res => setTimeout(res, 4000)); // the late send finishes before the folders are removed
    w.core.lock();
  }, 400_000);

  it('the running Shrugbit refuses the request: says so (not "did not answer"), locks, says standby was not told, exits 1', async () => {
    const w = await running();
    fs.writeFileSync(localKeyFile(w.root), `${'0'.repeat(64)}\n`); // not the key the running Shrugbit holds
    const r = await panicCli(w.root);
    expect(r.out).toMatch(/Shrugbit is locked/);
    expect(r.out).toMatch(/The running Shrugbit refused the request \(HTTP 401\)/);
    expect(r.out).not.toMatch(/did not answer/);
    expect(r.err).toMatch(/Standby server not told/);
    expect(r.code).toBe(1);
  }, 400_000);

  it('the running Shrugbit is already locked: says so, and that standby is told at the next opening', async () => {
    const w = await running();
    lock(w.root);
    const r = await panicCli(w.root);
    expect(r.out).toMatch(/Shrugbit is locked/);
    expect(r.out).toMatch(/The running Shrugbit is locked too/);
    expect(r.out).not.toMatch(/did not answer|refused the request/);
    expect(r.err).toMatch(/This Mac tells it the next time Shrugbit runs with the vault open/);
    expect(r.code).toBe(1);
  }, 400_000);

  it('a running Shrugbit that never answers: the command gives up after 5 seconds, locks, and does not claim it knows about standby', async () => {
    const w = await world({ encrypted: true, standby: true });
    const port = await port_();
    await listen(http.createServer(() => { /* never answers */ }), port);
    lockFile(w.root, port);
    const r = await panicCli(w.root);
    expect(r.out).toMatch(/The running Shrugbit did not answer within 5 seconds/);
    expect(r.out).toMatch(/may still be telling your standby server/);
    expect(r.err).toMatch(/Standby server not told/);
    expect(r.code).toBe(1);
  }, 400_000);

  it('something else answers on the port with a yes it cannot read, and a lock or key that cannot be read: the vault is still locked and nothing is claimed', async () => {
    const w = await world({ encrypted: true, standby: true });
    const port = await port_();
    await listen(http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<p>hello</p>'); }), port);
    lockFile(w.root, port);
    // No key file: whatever answers yes was not given the key, so it is not this vault's Shrugbit.
    const first = await panicCli(w.root);
    expect(first.out).toMatch(/Shrugbit is locked/);
    expect(first.out).toMatch(/Something that is not this vault's Shrugbit answered on its port; its yes was not believed/);
    expect(first.out).not.toMatch(/paused and the running/);
    expect(first.code).toBe(1);
    // With the key (this process holds the port and is the one in the lock), an answer it cannot read is said to be that.
    ensureLocalKey(w.root);
    lock(w.root);
    const a = await panicCli(w.root);
    expect(a.out).toMatch(/Shrugbit is locked/);
    expect(a.out).toMatch(/gave an answer this command cannot read/);
    expect(a.out).not.toMatch(/paused and the running/);
    expect(a.code).toBe(1);
    // The key file is a folder: the request goes without it and the command still locks.
    fs.rmSync(localKeyFile(w.root), { force: true }); fs.mkdirSync(localKeyFile(w.root), { recursive: true });
    expect((await panicCli(w.root)).out).toMatch(/Shrugbit is locked/);
    // The run lock is a folder.
    fs.rmSync(path.join(w.root, 'serve.lock'), { force: true }); fs.mkdirSync(path.join(w.root, 'serve.lock'));
    const c = await panicCli(w.root);
    expect(c.out).toMatch(/Shrugbit is locked/);
    expect(c.out).not.toMatch(/running Shrugbit/);
    expect(c.code).toBe(1);
  }, 400_000);

  it('a lock left by a process that is gone: the owner key is sent to nobody, and no running Shrugbit is spoken of', async () => {
    const w = await world({ encrypted: true, standby: true });
    const port = await port_(); const mcp = await port_();
    createUiServer({ port, mcpPort: mcp, root: w.root, localAuth: true }); // makes the key file, never listens
    expect(readLocalKey(w.root)).toBeTruthy();
    const seen: string[] = [];
    await listen(http.createServer((req, res) => { seen.push(String(req.headers.cookie ?? '')); res.writeHead(401); res.end('{}'); }), port);
    const gone = await new Promise<number>(res => { const c = spawn(process.execPath, ['-e', '']); c.on('close', () => res(c.pid!)); });
    lockFile(w.root, port, gone);
    const r = await panicCli(w.root);
    expect(seen.join('')).not.toContain(readLocalKey(w.root)!);
    expect(r.out).toMatch(/Shrugbit is locked/);
    expect(r.out).not.toMatch(/running Shrugbit/);
    // The control: with a live process named in the lock, the key is sent.
    lockFile(w.root, port);
    await panicCli(w.root);
    expect(seen.join('')).toContain(readLocalKey(w.root)!);
  }, 400_000);
});

// ---------- something else on the port (referee of fe501a6, 2026-11-26) ----------
// A run lock left behind names a port that anything on this computer may hold. A well-formed "yes" from it made the command announce a
// full lock that never happened (nothing written, exit 0), and in three of these cells it also received the owner key.

describe('a yes from something that is not this vault\'s Shrugbit', () => {
  const YES = { paused: 4, locked: true, standby: { told: true, message: 'Your standby server was told: every standby app is refused there until you resume it on this Mac.' } };
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']); // an unrelated process of this account
  afterAll(() => { sleeper.kill(); });
  const gone = () => new Promise<number>(res => { const c = spawn(process.execPath, ['-e', '']); c.on('close', () => res(c.pid!)); });
  const write = (root: string, o: Record<string, unknown>) => fs.writeFileSync(path.join(root, 'serve.lock'), JSON.stringify(o));
  const CELLS: Array<[string, (root: string, port: number) => Promise<void>]> = [
    ['the process in the lock is gone', async (root, port) => write(root, { pid: await gone(), port, started: 'x' })],
    ['the process number was reused by an unrelated process of this account', async (root, port) => write(root, { pid: sleeper.pid, port, started: 'x' })],
    ['the process number belongs to another account', async (root, port) => write(root, { pid: 1, port, started: 'x' })],
    ['the lock was written by another computer, even naming the very process that listens', async (root, port) => write(root, { pid: process.pid, port, started: 'x', instance: 'f'.repeat(32), host: '0123456789abcdef' })],
    ['the lock is a link to a file elsewhere', async (root, port) => { const f = path.join(path.dirname(root), 'elsewhere.json'); fs.writeFileSync(f, JSON.stringify({ pid: sleeper.pid, port, started: 'x' })); fs.rmSync(path.join(root, 'serve.lock'), { force: true }); fs.symlinkSync(f, path.join(root, 'serve.lock')); }],
  ];
  it('something unconfirmed that does not say yes: said to be unconfirmed, locked here, the key not sent', async () => {
    const w = await world({ encrypted: true, standby: true });
    const key = ensureLocalKey(w.root);
    const port = await port_();
    const seen: string[] = [];
    await listen(http.createServer((req, res) => { seen.push(JSON.stringify(req.headers)); res.writeHead(401); res.end('{}'); }), port);
    write(w.root, { pid: sleeper.pid, port, started: 'x' });
    const r = await panicCli(w.root);
    expect(r.out).toMatch(/could not be confirmed to be it, so it was not given the owner key; it stops serving from its next request/);
    expect(r.out).not.toMatch(/refused the request/);
    expect(seen.join('')).not.toContain(key);
    expect(r.code).toBe(1);
  }, 400_000);
  for (const [what, setLock] of CELLS) {
    it(`${what}: not believed, the vault locked here, the owner key not sent`, async () => {
      const w = await world({ encrypted: true, standby: true });
      const key = ensureLocalKey(w.root);
      const port = await port_();
      const seen: string[] = [];
      await listen(http.createServer((req, res) => { seen.push(JSON.stringify(req.headers)); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(YES)); }), port);
      await setLock(w.root, port);
      const r = await panicCli(w.root);
      expect(seen.join(''), 'the owner key').not.toContain(key);
      expect(r.out).toMatch(/Shrugbit is locked/);
      expect(`${r.out}${r.err}`).not.toMatch(/apps? paused and the running|server was told/);
      expect(r.err).toMatch(/Standby server not told/);
      expect(r.code).toBe(1);
      // Done here, not only said: the mark that stops every running copy, and the stop kept for the next opening.
      expect(fs.existsSync(path.join(w.root, '.locked'))).toBe(true);
      expect(fs.existsSync(path.join(w.root, STANDBY_TELL_MARK))).toBe(true);
    }, 400_000);
  }
});

