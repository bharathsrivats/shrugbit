// A question asked before the vault closed never gets an answer through Guard after it opens again, in every ordering (referee of
// ae1460e, 2026-11-26: the test of this failed once under load). The close can fall before the question reaches the tool server (Guard
// was still preparing it), while the tool server works, or while the answer is being checked. Nothing here waits on a clock: the
// running Shrugbit (in this process) holds Guard's requests at chosen points, and the stand-in tool server answers when told.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import type http from 'node:http';
import { PassThrough } from 'node:stream';
import { spawn, type ChildProcess } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { encryptVault, lock } from '../src/secure/vault-fs.js';
import { localCookieName, readLocalKey } from '../src/secure/local-key.js';
import { createUiServer } from '../src/server.js';

const REPO = path.resolve(import.meta.dirname, '..');
const FAKE = path.join(REPO, 'tests/fixtures/fake-mail-mcp.mjs');
const PASS = 'guard orderings passphrase, long enough';
const ORDINARY = 'The plumber comes Thursday at ten.';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-orderings-'));
const home = path.join(dir, 'vault');
const toolLog = path.join(dir, 'tool.log');
const slowFile = path.join(dir, 'slow');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const until = async (test: () => boolean, what: string) => { for (let i = 0; i < 2400; i++) { if (test()) return; await sleep(25); } throw new Error(`never: ${what}`); };

let port = 0;
let ui: http.Server;
let guard: ChildProcess;
/** While set, a Guard request of this step is held until released. */
let holdOn: string | null = null;
let held: Array<() => void> = [];
const release = () => { holdOn = null; const h = held; held = []; for (const go of h) go(); };
const api = async (p: string, body: unknown = {}) => { const r = await fetch(`http://localhost:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://localhost:${port}`, Cookie: `${localCookieName(port)}=${readLocalKey(home)}` }, body: JSON.stringify(body) }); return r.status; };
let nextId = 1;
const waiting = new Map<number, (m: Record<string, unknown>) => void>();
const call = (method: string, params: unknown = {}) => new Promise<string>(res => { const id = nextId++; waiting.set(id, m => res(JSON.stringify(m))); guard.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
const read = () => call('tools/call', { name: 'read_inbox', arguments: {} });
const toolSaw = () => (fs.existsSync(toolLog) ? fs.readFileSync(toolLog, 'utf8') : '').split('\n').filter(l => l.includes('"name":"read_inbox"')).length;
const closeAndOpen = async () => { expect(await api('/api/vault/lock')).toBe(200); expect(await api('/api/vault/unlock', { secret: PASS })).toBe(200); };

beforeAll(async () => {
  addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, home);
  encryptVault(home, { keychain: false, passphrase: PASS });
  port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  ui = createUiServer({ port, mcpPort: port + 1, root: home, localAuth: true });
  // The server's own handler, with a gate in front of Guard's requests: the body is read, then the request waits if its step is held.
  const real = ui.listeners('request')[0] as (req: http.IncomingMessage, res: http.ServerResponse) => void;
  ui.removeAllListeners('request');
  ui.on('request', (req, res) => {
    if (req.url !== '/api/guard/msg') { real(req, res); return; }
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const op = (JSON.parse(body.toString('utf8')) as { op?: string }).op;
      const go = () => { const again = Object.assign(new PassThrough(), { url: req.url, method: req.method, headers: req.headers, socket: req.socket }); real(again as never, res); again.end(body); };
      if (holdOn === '*' || op === holdOn) held.push(go); else go();
    });
  });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  fs.writeFileSync(path.join(home, 'serve.lock'), JSON.stringify({ pid: process.pid, port, started: new Date().toISOString() }));
  guard = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'guard', '--name', 'Mail', '--no-ask', '--', process.execPath, FAKE], { cwd: REPO, env: { PATH: process.env.PATH ?? '', HOME: dir, SHRUGBIT_HOME: home, SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9', SHRUGBIT_APP_CONFIGS: '', GUARD_TEST_LOG: toolLog, GUARD_TEST_SLOW_FILE: slowFile, GUARD_TEST_INBOX: ORDINARY }, stdio: ['pipe', 'pipe', 'inherit'] });
  readline.createInterface({ input: guard.stdout! }).on('line', line => { const m = JSON.parse(line) as Record<string, unknown>; const w = waiting.get(m.id as number); if (w) { waiting.delete(m.id as number); w(m); } });
  await call('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } });
}, 120_000);
afterAll(() => { guard?.kill('SIGKILL'); ui?.closeAllConnections(); ui?.close(); try { lock(home); } catch { /* gone */ } fs.rmSync(dir, { recursive: true, force: true }); });

describe('a question asked before the vault closed gets no answer after it opens again', () => {
  it('the control: with no close, the answer arrives', async () => {
    expect(await read()).toContain(ORDINARY);
  }, 90_000);

  it('closed while Guard was still preparing the question: it never reaches the tool server', async () => {
    const before = toolSaw();
    holdOn = 'fromClient';
    const answer = read();
    await until(() => held.length > 0, 'the question held on its way');
    await closeAndOpen();
    release();
    const r = await answer;
    expect(r).toMatch(/locked before this question was passed on/);
    expect(r).not.toContain(ORDINARY);
    expect(toolSaw()).toBe(before);
    expect(await read()).toContain(ORDINARY); // a question asked after the opening is served
  }, 90_000);

  it('closed while the tool server worked: the answer is withheld', async () => {
    const before = toolSaw();
    fs.writeFileSync(slowFile, 'hold');
    const answer = read();
    await until(() => toolSaw() > before, 'the tool server has the question');
    await closeAndOpen();
    fs.rmSync(slowFile);
    const r = await answer;
    expect(r).toMatch(/locked before this answer/);
    expect(r).not.toContain(ORDINARY);
    expect(await read()).toContain(ORDINARY);
  }, 90_000);

  it('closed while the answer was being checked: it is withheld', async () => {
    holdOn = 'fromServer';
    const answer = read();
    await until(() => held.length > 0, 'the answer held on its way to be checked');
    await closeAndOpen();
    release();
    const r = await answer;
    expect(r).toMatch(/locked before this answer/);
    expect(r).not.toContain(ORDINARY);
    expect(await read()).toContain(ORDINARY);
  }, 90_000);

  it('closed and opened again wholly by another program, with no request to this server in between: withheld', async () => {
    const before = toolSaw();
    fs.writeFileSync(slowFile, 'hold');
    const answer = read();
    await until(() => toolSaw() > before, 'the tool server has the question');
    holdOn = '*'; // nothing of Guard's reaches the server while the other program works
    const script = path.join(dir, 'other.mts');
    fs.writeFileSync(script, `import { lock, unlock, registerRoot } from ${JSON.stringify(path.join(REPO, 'src/secure/vault-fs.ts'))};\nconst root = ${JSON.stringify(home)};\nregisterRoot(root); lock(root); if (!unlock(root, ${JSON.stringify(PASS)})) process.exit(1);\n`);
    const code = await new Promise<number | null>(res => { const c = spawn(process.execPath, ['--import', 'tsx', script], { cwd: REPO, stdio: 'inherit' }); c.on('close', res); });
    expect(code).toBe(0);
    fs.rmSync(slowFile);
    release();
    const r = await answer;
    expect(r).toMatch(/locked before this answer/);
    expect(r).not.toContain(ORDINARY);
    expect(await read()).toContain(ORDINARY);
  }, 120_000);

  it('closed by another process, so this server only learns it from the next request (the unlock): withheld too', async () => {
    const before = toolSaw();
    fs.writeFileSync(slowFile, 'hold');
    const answer = read();
    await until(() => toolSaw() > before, 'the tool server has the question');
    lock(home); // the lock mark, as `shrugbit panic` on the command line writes it: no request to the server says so
    expect(await api('/api/vault/unlock', { secret: PASS })).toBe(200);
    fs.rmSync(slowFile);
    const r = await answer;
    expect(r).toMatch(/locked before this answer/);
    expect(r).not.toContain(ORDINARY);
  }, 90_000);
});
