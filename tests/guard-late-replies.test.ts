// Two answers that went unanswered when the vault closed (2026-11-06, from the facts check of 19940a3). Guard for a vault that
// does not open by itself carries messages to the Shrugbit the person opened. Two kinds of answer from the tool server reached nobody
// when that Shrugbit closed while they were on their way, and the AI app waited for ever (no vault text passed either way):
//   - the answer to a start-up request (initialize, tools/list), which is kept to tell a new session what the server can do;
//   - the answer to a call released later, by the person's yes in the app or by the timer that looks again after a yes on the
//     Guard page, which was never noted against a session.
// Now each gets the real answer where the core that knows the question can give it, and otherwise "Shrugbit was locked before this
// answer arrived". Real processes, as in tests/guard-via-vault.test.ts: a real server, real Guards, a stand-in tool server.
import { describe, it, expect, afterAll, afterEach, beforeAll } from 'vitest';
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
const PASS = 'late replies through the vault, passphrase';
const ORDINARY = 'The plumber comes Thursday at ten.';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-late-'));
const home = path.join(dir, 'vault');
const toolLog = path.join(dir, 'tool.log');
const delayFile = path.join(dir, 'delay.json');
const bigFile = path.join(dir, 'big.txt');
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

let port = 0;
let server: ChildProcess;
const guards: ChildProcess[] = [];
const env = () => ({ PATH: process.env.PATH ?? '', HOME: dir, SHRUGBIT_HOME: home, SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9', SHRUGBIT_APP_CONFIGS: '', GUARD_TEST_LOG: toolLog, GUARD_TEST_DELAY_FILE: delayFile, GUARD_TEST_BIG_FILE: bigFile, GUARD_TEST_INBOX: ORDINARY });
async function startServer() {
  let errors = '';
  let exited: number | null | undefined;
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
const api = async (p: string, body: unknown = {}) => {
  const key = readLocalKey(home) ?? '';
  const r = await fetch(`http://localhost:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://localhost:${port}`, ...(key ? { Cookie: `${localCookieName(port)}=${key}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, unknown> };
};
const close = async () => expect((await api('/api/vault/lock')).status).toBe(200);
const open = async () => expect((await api('/api/vault/unlock', { secret: PASS })).status).toBe(200);
const toolSaw = (method: string, name?: string) => (fs.existsSync(toolLog) ? fs.readFileSync(toolLog, 'utf8') : '').split('\n').filter(l => l.includes(`"method":"${method}"`) && (!name || l.includes(`"name":"${name}"`))).length;
const delay = (d: Record<string, number> | null) => { if (d) fs.writeFileSync(delayFile, JSON.stringify(d)); else fs.rmSync(delayFile, { force: true }); };
async function until(test: () => boolean, ms = 10_000): Promise<void> { for (const end = Date.now() + ms; Date.now() < end;) { if (test()) return; await sleep(50); } throw new Error('it did not happen in time'); }

/** One Guard process, and the AI app's end of its pipe. `ask`: the app can be asked questions (elicitation). */
function guard(name: string, ask: boolean) {
  const g = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'guard', '--name', name, ...(ask ? [] : ['--no-ask']), '--', process.execPath, FAKE], { cwd: REPO, env: env(), stdio: ['pipe', 'pipe', 'inherit'] });
  guards.push(g);
  const lines: Array<Record<string, unknown>> = [];
  readline.createInterface({ input: g.stdout! }).on('line', l => lines.push(JSON.parse(l)));
  const say = (m: unknown) => g.stdin!.write(`${JSON.stringify(m)}\n`);
  /** The message that passes the test, waiting at most 10 s: an answer that never comes fails here, not after a minute. */
  const next = async (test: (m: Record<string, unknown>) => boolean, ms = 10_000) => {
    for (const end = Date.now() + ms; Date.now() < end;) { const i = lines.findIndex(test); if (i >= 0) return lines.splice(i, 1)[0]; await sleep(50); }
    throw new Error('no answer came: dropped in silence');
  };
  return { say, next };
}
const hello = (caps: Record<string, unknown> = {}) => ({ jsonrpc: '2.0', method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: caps, clientInfo: { name: 'app', version: '1' } } });

beforeAll(async () => {
  addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, home);
  encryptVault(home, { keychain: false, passphrase: PASS });
  lock(home);
  forgetRoot(home);
  port = await freePort();
  await startServer();
  await open();
}, 90_000);
afterAll(() => { for (const g of guards) g.kill('SIGKILL'); server?.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
// A failed case may leave the vault closed or a delay in place: the next case starts open, with no delay.
afterEach(async () => { delay(null); await api('/api/vault/unlock', { secret: PASS }); });

describe('the answer to a start-up request, on its way while the vault closed', () => {
  it('closed and opened again before it came: the app gets the real tool list', async () => {
    const g = guard('Mail late list', false);
    g.say({ ...hello(), id: 1 });
    await g.next(m => m.id === 1);
    delay({ 'tools/list': 1500 });
    const seen = toolSaw('tools/list');
    g.say({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    await until(() => toolSaw('tools/list') > seen);
    await close();
    await open();
    const r = await g.next(m => m.id === 2);
    delay(null);
    expect(JSON.stringify(r)).toContain('read_inbox');
    expect(r.error).toBeUndefined();
  }, 60_000);

  it('still closed when it came: the app is told Shrugbit was locked, and nothing of the answer passes', async () => {
    const g = guard('Mail late list closed', false);
    g.say({ ...hello(), id: 1 });
    await g.next(m => m.id === 1);
    delay({ 'tools/list': 1500 });
    const seen = toolSaw('tools/list');
    g.say({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    await until(() => toolSaw('tools/list') > seen);
    await close();
    const r = await g.next(m => m.id === 2);
    delay(null);
    expect(JSON.stringify(r)).toMatch(/locked before this answer/i);
    expect(JSON.stringify(r)).not.toContain('read_inbox');
    await open();
  }, 60_000);

  it('the handshake itself, still closed when it came: the app gets the handshake, as a locked Guard always gives', async () => {
    const g = guard('Mail late hello', false);
    delay({ initialize: 1500 });
    const seen = toolSaw('initialize');
    g.say({ ...hello(), id: 1 });
    await until(() => toolSaw('initialize') > seen);
    await close();
    try {
      const r = await g.next(m => m.id === 1);
      expect(r.error, JSON.stringify(r)).toBeUndefined();
      // What a locked Guard always passes: the version and what kinds of thing the server offers, under a plain name, nothing else.
      expect(r.result).toEqual({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'tool server', version: '0' } });
    } finally { delay(null); await open(); }
  }, 60_000);
});

describe('the answer to a call released later, on its way while the vault closed', () => {
  /** A send to a new address: held, the person is asked in the app; `release` lets it go; the vault closes before the answer. */
  async function released(name: string, release: (g: ReturnType<typeof guard>, q: Record<string, unknown>, to: string) => Promise<void>, reopen: boolean) {
    const g = guard(name, true);
    g.say({ ...hello({ elicitation: {} }), id: 1 });
    await g.next(m => m.id === 1);
    g.say({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    await g.next(m => m.id === 2);
    const to = `${name.replace(/\W+/g, '-').toLowerCase()}@new.example`;
    delay({ send_email: 1500 });
    const seen = toolSaw('tools/call', 'send_email');
    g.say({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'send_email', arguments: { to, body: 'hello' } } });
    const q = await g.next(m => m.method === 'elicitation/create');
    await release(g, q, to);
    await until(() => toolSaw('tools/call', 'send_email') > seen);
    await close();
    if (reopen) await open();
    const r = await g.next(m => m.id === 3);
    delay(null);
    if (!reopen) await open();
    return JSON.stringify(r);
  }
  const inApp = async (g: ReturnType<typeof guard>, q: Record<string, unknown>) => { g.say({ jsonrpc: '2.0', id: q.id, result: { action: 'accept', content: { allow: true } } }); };
  const onGuardPage = async (_g: ReturnType<typeof guard>, _q: Record<string, unknown>, to: string) => { expect((await api('/api/guard/approve', { server: 'Mail late page', value: to, secret: PASS })).status).toBe(200); };

  it('released by the person\'s yes in the app, the vault then closed: the app is told Shrugbit was locked', async () => {
    expect(await released('Mail late yes', inApp, false)).toMatch(/locked before this answer/i);
  }, 60_000);

  it('released by the person\'s yes in the app, the vault closed and opened again: still told, not left waiting', async () => {
    expect(await released('Mail late yes again', inApp, true)).toMatch(/locked before this answer/i);
  }, 60_000);

  it('released by the timer after a yes on the Guard page, the vault then closed: the app is told Shrugbit was locked', async () => {
    expect(await released('Mail late page', onGuardPage, false)).toMatch(/locked before this answer/i);
  }, 60_000);

  it('released and answered with the vault open: the answer passes, as before', async () => {
    const g = guard('Mail late open', true);
    g.say({ ...hello({ elicitation: {} }), id: 1 });
    await g.next(m => m.id === 1);
    g.say({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    await g.next(m => m.id === 2);
    g.say({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'open-case@new.example', body: 'hello' } } });
    const q = await g.next(m => m.method === 'elicitation/create');
    g.say({ jsonrpc: '2.0', id: q.id, result: { action: 'accept', content: { allow: true } } });
    const r = await g.next(m => m.id === 3);
    expect(JSON.stringify(r)).toContain('Sent.');
  }, 60_000);
});

describe('an answer too large to check, through the vault', () => {
  it('the app is told so at once, not left waiting; the next ordinary answer still passes', async () => {
    const g = guard('Mail big', false);
    g.say({ ...hello(), id: 1 });
    await g.next(m => m.id === 1);
    g.say({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    await g.next(m => m.id === 2);
    fs.writeFileSync(bigFile, String(9_000_000));
    g.say({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_inbox', arguments: {} } });
    const big = await g.next(m => m.id === 3, 20_000);
    fs.rmSync(bigFile, { force: true });
    expect((big.error as { code: number }).code).toBe(-32004);
    expect(JSON.stringify(big)).toMatch(/too large for Shrugbit Guard to check/);
    g.say({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'read_inbox', arguments: {} } });
    const ok = await g.next(m => m.id === 4);
    expect(JSON.stringify(ok)).toContain('plumber');
  }, 90_000);
});

describe('a protection that cannot be read, with the vault open', () => {
  it('Guard says it cannot check its protections, not that Shrugbit is locked, and passes nothing', async () => {
    expect((await api('/api/chest/add', { label: 'Door code', value: 'QX7741-CANARY-2290' })).status).toBe(200);
    const g = guard('Mail chest gone', false);
    g.say({ ...hello(), id: 1 });
    await g.next(m => m.id === 1);
    const file = path.join(home, 'chest', 'chest.json');
    const kept = fs.readFileSync(file);
    fs.rmSync(file);
    try {
      g.say({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'read_inbox', arguments: {} } });
      const r = await g.next(m => m.id === 2);
      const text = JSON.stringify(r);
      expect(text).toMatch(/cannot check its protections/);
      expect(text).not.toMatch(/locked|plumber|chest|QX7741/i);
    } finally { fs.writeFileSync(file, kept); }
  }, 60_000);
});
