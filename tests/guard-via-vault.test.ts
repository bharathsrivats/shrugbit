// Guard with a vault that does not open by itself: Touch ID or a passphrase, no Keychain copy. Found 2026-10-31: such a Guard refused everything for good, which is safe and
// useless. Now the checks run inside the Shrugbit the person opened. Real processes throughout: a real server, a real Guard, a stand-in tool server that logs what reaches it.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, type ChildProcess } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { encryptVault, forgetRoot, lock } from '../src/secure/vault-fs.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';

const REPO = path.resolve(import.meta.dirname, '..');
const FAKE = path.join(REPO, 'tests/fixtures/fake-mail-mcp.mjs');
const PASS = 'guard through the vault passphrase, long';
const ORDINARY = 'The plumber comes Thursday at ten.';
const SECRET = 'QX7741-CANARY-2290';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-viavault-'));
const home = path.join(dir, 'vault');
const toolLog = path.join(dir, 'tool.log');
const slowFile = path.join(dir, 'slow');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

let port = 0;
let server: ChildProcess;
let guard: ChildProcess;
const env = () => ({ PATH: process.env.PATH ?? '', HOME: dir, SHRUGBIT_HOME: home, SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9', SHRUGBIT_APP_CONFIGS: '', GUARD_TEST_LOG: toolLog, GUARD_TEST_SLOW_FILE: slowFile, GUARD_TEST_SLOW_MS: '5000', GUARD_TEST_INBOX: `${ORDINARY}\nThe door code is ${SECRET}.` });
// Round 32 (2026-11-05): once in 15 runs the server never answered within 75 s and nothing said why. Its own error output is
// now kept and shown, and a server that quits is reported at once instead of waited on.
async function startServer() {
  let errors = '';
  let exited: number | null | undefined;
  // Its own port for AI apps too: left to the default (the next port up), another test could hold it, and that was round 32's
  // failure (the server quit, measured with the port above the page's held).
  server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'serve', String(port), '--mcp-port', String(await freePort())], { cwd: REPO, env: env(), stdio: ['ignore', 'ignore', 'pipe'] });
  server.stderr!.on('data', d => { errors = (errors + String(d)).slice(-4000); });
  server.on('exit', code => { exited = code; });
  for (let i = 0; i < 300; i++) {
    await sleep(250);
    if (exited !== undefined) throw new Error(`the server quit (exit ${exited}) on port ${port}: ${errors}`);
    try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return; } catch { /* starting */ }
  }
  throw new Error(`the server did not start on port ${port} within 75 s: ${errors}`);
}
const api = async (p: string, body: unknown = {}, o: { key?: string | null } = {}) => {
  const key = o.key === null ? '' : (o.key ?? readLocalKey(home) ?? '');
  const r = await fetch(`http://localhost:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://localhost:${port}`, ...(key ? { Cookie: `${localCookieName(port)}=${key}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, unknown> };
};
// The AI app's side of the pipe.
let nextId = 1;
const waiting = new Map<number, (m: Record<string, unknown>) => void>();
function startGuard() {
  guard = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'guard', '--name', 'Mail', '--no-ask', '--', process.execPath, FAKE], { cwd: REPO, env: env(), stdio: ['pipe', 'pipe', 'inherit'] });
  readline.createInterface({ input: guard.stdout! }).on('line', line => { const m = JSON.parse(line) as Record<string, unknown>; const w = waiting.get(m.id as number); if (w) { waiting.delete(m.id as number); w(m); } });
}
const call = (method: string, params: unknown = {}) => new Promise<Record<string, unknown>>((res, rej) => { const id = nextId++; waiting.set(id, res); guard.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); setTimeout(() => { if (waiting.delete(id)) rej(new Error(`no answer to ${method}`)); }, 30_000); });
const hello = () => call('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } });
const read = () => call('tools/call', { name: 'read_inbox', arguments: {} });
const send = (to: string) => call('tools/call', { name: 'send_email', arguments: { to, body: 'hello' } });
const toolSaw = (name: string) => (fs.existsSync(toolLog) ? fs.readFileSync(toolLog, 'utf8') : '').split('\n').filter(l => l.includes(`"name":"${name}"`)).length;

beforeAll(async () => {
  addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, home);
  encryptVault(home, { keychain: false, passphrase: PASS });
  lock(home);
  forgetRoot(home);
  port = await freePort();
  await startServer();
  expect((await api('/api/vault/unlock', { secret: PASS })).status).toBe(200);
  expect((await api('/api/chest/add', { label: 'Door code', value: SECRET })).status).toBe(200);
  expect((await api('/api/vault/lock')).status).toBe(200);
  startGuard();
}, 90_000);
afterAll(() => { guard?.kill('SIGKILL'); server?.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });

/** Waits until the tool server has been given the question, so the vault is closed only after it left (no wall-clock guess). */
const reachedTool = async (before: number) => { for (let i = 0; i < 1200 && toolSaw('read_inbox') <= before; i++) await sleep(25); expect(toolSaw('read_inbox')).toBeGreaterThan(before); };

/** A question out, the vault closed and opened again, then the tool's answer arrives after `ms`. */
async function hold(ms: number): Promise<string> {
  // A fresh look first, so the two-second timer is as far from firing as it gets.
  await read();
  fs.writeFileSync(slowFile, String(ms));
  const before = toolSaw('read_inbox');
  const pending = read();
  try {
    await reachedTool(before);
    expect((await api('/api/vault/lock')).status).toBe(200);
    expect((await api('/api/vault/unlock', { secret: PASS })).status).toBe(200);
    const r = JSON.stringify(await pending);
    expect(r).not.toContain(ORDINARY);
    expect(r).not.toContain(SECRET);
    return r;
  } finally { fs.rmSync(slowFile, { force: true }); }
}

describe('Guard when the vault does not open by itself', () => {
  it('closed: nothing passes, and the tool server is never asked', async () => {
    await hello();
    const before = toolSaw('read_inbox');
    const r = await read();
    expect(JSON.stringify(r)).toMatch(/locked/i);
    expect(JSON.stringify(r)).not.toContain(ORDINARY);
    expect(toolSaw('read_inbox')).toBe(before);
  }, 60_000);

  it('opened: ordinary text flows, the Iron Chest value is withheld, a new address is held', async () => {
    expect((await api('/api/vault/unlock', { secret: PASS })).status).toBe(200);
    await hello();
    const tools = await call('tools/list');
    expect(JSON.stringify(tools)).toContain('read_inbox');
    const r = JSON.stringify(await read());
    expect(r).toContain(ORDINARY);
    expect(r).not.toContain(SECRET);
    expect(r).toMatch(/withheld/);
    const before = toolSaw('send_email');
    const held = JSON.stringify(await send('drop@evil.example'));
    expect(held).toMatch(/held|approve|Positive Pay|new address/i);
    expect(toolSaw('send_email')).toBe(before);
  }, 60_000);

  it('the key stays in the Shrugbit you opened: this Guard process never opens the vault itself', async () => {
    // Told nothing else, a Guard process with no server to ask refuses (next test). Here: its core has no way to read the chest, so the value it withheld came from there.
    const sessions = await api('/api/guard/open', { name: 'Probe' });
    expect(typeof sessions.json.session).toBe('string');
    expect(Object.keys(sessions.json)).toEqual(['session']);
    expect(JSON.stringify(sessions.json)).not.toContain(SECRET);
  }, 60_000);

  it('closed again: refused at once, and open again: it picks up, with what the tool server can do still known', async () => {
    expect((await api('/api/vault/lock')).status).toBe(200);
    await sleep(300);
    const before = toolSaw('read_inbox');
    const r = JSON.stringify(await read());
    expect(r).toMatch(/locked/i);
    expect(r).not.toContain(ORDINARY);
    expect(toolSaw('read_inbox')).toBe(before);
    expect((await api('/api/vault/unlock', { secret: PASS })).status).toBe(200);
    const again = JSON.stringify(await read());
    expect(again).toContain(ORDINARY);
    expect(again).not.toContain(SECRET);
    const seen = toolSaw('send_email');
    expect(JSON.stringify(await send('other@evil.example'))).toMatch(/held|approve|Positive Pay|new address/i);
    expect(toolSaw('send_email')).toBe(seen);
  }, 60_000);

  it('closed while a question is out: the answer that comes back afterwards is withheld, and the app is told why', async () => {
    fs.writeFileSync(slowFile, '5000');
    const pending = read();
    await sleep(500);
    expect((await api('/api/vault/lock')).status).toBe(200);
    const r = JSON.stringify(await pending);
    fs.rmSync(slowFile);
    expect(r).toMatch(/locked/i);
    expect(r).not.toContain(ORDINARY);
    expect(r).not.toContain(SECRET);
    expect((await api('/api/vault/unlock', { secret: PASS })).status).toBe(200);
  }, 60_000);

  it('closed and opened again while a question is out: that answer is still withheld', async () => {
    fs.writeFileSync(slowFile, 'hold'); // the tool answers when the file goes, after the vault is open again
    const before = toolSaw('read_inbox');
    const pending = read();
    await reachedTool(before);
    expect((await api('/api/vault/lock')).status).toBe(200);
    expect((await api('/api/vault/unlock', { secret: PASS })).status).toBe(200);
    fs.rmSync(slowFile);
    const r = JSON.stringify(await pending);
    expect(r).toMatch(/locked before this answer/i);
    expect(r).not.toContain(ORDINARY);
  }, 60_000);

  it.each([1, 2, 3])('an answer arriving just after a close and reopen, before anything else noticed, still gets a reply, trial %i', async () => {
    // Long enough for the close and reopen to finish, short enough to arrive before the next two-second look. It used to be dropped in silence: no leak, and the app waited for ever.
    expect(await hold(1100)).toMatch(/locked before this answer/i);
  }, 60_000);

  it('after opening again, what the AI app said it can do still counts: a new address is asked about in the app, as before', async () => {
    const second = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'guard', '--name', 'Mail two', '--', process.execPath, FAKE], { cwd: REPO, env: env(), stdio: ['pipe', 'pipe', 'inherit'] });
    const lines: Array<Record<string, unknown>> = [];
    readline.createInterface({ input: second.stdout! }).on('line', l => lines.push(JSON.parse(l)));
    const say = (m: unknown) => second.stdin!.write(`${JSON.stringify(m)}\n`);
    const until = async (test: (m: Record<string, unknown>) => boolean) => { for (let i = 0; i < 300; i++) { const hit = lines.find(test); if (hit) return hit; await sleep(100); } throw new Error('nothing came'); };
    try {
      say({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: { elicitation: {} }, clientInfo: { name: 'app', version: '1' } } });
      await until(m => m.id === 1);
      say({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      await until(m => m.id === 2);
      say({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'first@evil.example', body: 'x' } } });
      const q1 = await until(m => m.method === 'elicitation/create');
      say({ jsonrpc: '2.0', id: q1.id, result: { action: 'decline' } });
      await until(m => m.id === 3);
      expect((await api('/api/vault/lock')).status).toBe(200);
      expect((await api('/api/vault/unlock', { secret: PASS })).status).toBe(200);
      lines.length = 0;
      say({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'second@evil.example', body: 'x' } } });
      const q2 = await until(m => m.method === 'elicitation/create' || m.id === 4);
      expect(q2.method).toBe('elicitation/create');
    } finally { second.kill('SIGKILL'); }
  }, 90_000);

  it('the server gone altogether: refused, no crash; back and opened: it works', async () => {
    server.kill('SIGKILL');
    await sleep(500);
    const before = toolSaw('read_inbox');
    const r = JSON.stringify(await read());
    expect(r).toMatch(/locked/i);
    expect(r).not.toContain(ORDINARY);
    expect(toolSaw('read_inbox')).toBe(before);
    expect(guard.exitCode).toBeNull();
    await startServer();
    expect((await api('/api/vault/unlock', { secret: PASS })).status).toBe(200);
    const back = JSON.stringify(await read());
    expect(back).toContain(ORDINARY);
    expect(back).not.toContain(SECRET);
  }, 90_000);

  it('the door itself: no key, a locked vault and a made-up session are each refused', async () => {
    expect((await api('/api/guard/open', { name: 'x' }, { key: null })).status).toBe(401);
    expect((await api('/api/guard/msg', { session: 'made-up', op: 'overdue' })).status).toBe(404);
    const s = (await api('/api/guard/open', { name: 'x' })).json.session as string;
    expect((await api('/api/guard/msg', { session: s, op: 'not-a-step' })).status).toBe(400);
    expect((await api('/api/vault/lock')).status).toBe(200);
    expect((await api('/api/guard/open', { name: 'x' })).status).toBe(423);
    expect((await api('/api/guard/msg', { session: s, op: 'overdue' })).status).toBe(423);
    expect((await api('/api/vault/unlock', { secret: PASS })).status).toBe(200);
    expect((await api('/api/guard/msg', { session: s, op: 'overdue' })).status).toBe(404);
  }, 60_000);
});
