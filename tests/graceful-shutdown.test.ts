// Stopping cleanly, and the health answer (2026-10-29), through the real `shrugbit serve` process. A stop signal used to end
// the process at once, so a request still being answered got a reset connection. Now the request in progress is answered,
// new connections are refused, the vault's lock is released and the process ends with 0. /healthz says only "ok".
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { createGrant } from '../src/connect/grants.js';
import { addItem } from '../src/context/vault.js';

const REPO = path.resolve(import.meta.dirname, '..');
const TSX = path.join(REPO, 'node_modules/.bin/tsx');

function freePort(): Promise<number> {
  return new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
}

interface Serve { child: ChildProcess; root: string; ui: number; mcp: number; token: string; err: () => string; exited: Promise<{ code: number | null; signal: NodeJS.Signals | null; ms: number }>; signalAt: { t: number } }
async function serve(): Promise<Serve> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-stop-'));
  addItem({ kind: 'note', title: 'Plan', text: 'The Harrow weekly meeting moved to Monday.', share: 'personal' }, root);
  const { token } = createGrant({ vendor: 'Stop test', kinds: ['about', 'note'], shares: ['personal'] }, root);
  const ui = await freePort();
  const mcp = await freePort();
  // No model server: the person's shared one is never asked (port 9 answers nothing).
  const child = spawn(TSX, ['src/index.ts', 'serve', String(ui), '--mcp-port', String(mcp)], { cwd: REPO, env: { ...process.env, SHRUGBIT_HOME: root, SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr!.on('data', d => { err += d; });
  child.stdout!.on('data', () => {});
  const signalAt = { t: 0 };
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null; ms: number }>(res => child.on('exit', (code, signal) => res({ code, signal, ms: Date.now() - signalAt.t })));
  // Ready when both ports take connections (not the ready line: the proof on the old code must reach the stop itself).
  const t0 = Date.now();
  let up = false;
  while (!up && Date.now() - t0 < 60_000) { await new Promise(r => setTimeout(r, 100)); up = !(await refused(ui)) && !(await refused(mcp)); }
  if (!up) { child.kill('SIGKILL'); throw new Error(`serve did not start: ${err}`); }
  await new Promise(r => setTimeout(r, 200));
  return { child, root, ui, mcp, token, err: () => err, exited, signalAt };
}
function stop(s: Serve): void { s.signalAt.t = Date.now(); s.child.kill('SIGTERM'); }

/** Opens a request whose body arrives in two parts; returns the raw answer once the connection ends. */
function slowRequest(port: number, token: string): { sendRest: () => void; answer: Promise<string> } {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  const sock = net.connect(port, '127.0.0.1');
  let data = '';
  const answer = new Promise<string>(res => { sock.on('data', d => { data += d; }); sock.on('close', () => res(data)); sock.on('error', () => res(data)); });
  sock.write(`POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nMCP-Protocol-Version: 2025-06-18\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body.slice(0, 20)}`);
  return { sendRest: () => sock.write(body.slice(20)), answer };
}

function refused(port: number): Promise<boolean> {
  return new Promise(res => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); res(false); }); s.once('error', () => res(true)); });
}

describe('stopping Shrugbit', () => {
  it('a request in progress when the stop signal comes is answered; new connections are refused; it ends with 0 and frees the vault', async () => {
    const s = await serve();
    try {
      const r = slowRequest(s.mcp, s.token);
      await new Promise(res => setTimeout(res, 300));
      stop(s);
      await new Promise(res => setTimeout(res, 500));
      expect(await refused(s.ui)).toBe(true);
      r.sendRest();
      const answer = await r.answer;
      expect(answer, s.err()).toMatch(/^HTTP\/1\.1 200 /);
      expect(answer).toContain('"tools"');
      const e = await s.exited;
      expect(e.code, s.err()).toBe(0);
      expect(e.ms).toBeLessThan(7_000);
      expect(fs.existsSync(path.join(s.root, 'serve.lock'))).toBe(false);
      expect(s.err()).toContain('Shrugbit stopped.');
    } finally { s.child.kill('SIGKILL'); fs.rmSync(s.root, { recursive: true, force: true }); }
  }, 90_000);

  it('with nothing in progress it ends at once, with 0', async () => {
    const s = await serve();
    try {
      stop(s);
      const e = await s.exited;
      expect(e.code, s.err()).toBe(0);
      expect(e.ms).toBeLessThan(3_000);
    } finally { s.child.kill('SIGKILL'); fs.rmSync(s.root, { recursive: true, force: true }); }
  }, 90_000);

  it('the ready line says how long starting took and nothing about the vault', async () => {
    const s = await serve();
    try {
      const line = s.err().split('\n').find(l => l.includes('Shrugbit ready in'))!;
      expect(line).toMatch(/^Shrugbit ready in \d+ ms \(port \d+\)\.$/);
      stop(s);
      await s.exited;
    } finally { s.child.kill('SIGKILL'); fs.rmSync(s.root, { recursive: true, force: true }); }
  }, 90_000);
});

describe('/healthz', () => {
  let s: Serve;
  beforeAll(async () => { s = await serve(); }, 90_000);
  afterAll(async () => { stop(s); await s.exited; fs.rmSync(s.root, { recursive: true, force: true }); });
  const get = (method: string, host?: string) => fetch(`http://127.0.0.1:${s.ui}/healthz`, { method, headers: host ? { Host: host } : {} });

  it('answers "ok" with no key, and says nothing else: no version, no counts, no vault state', async () => {
    const r = await get('GET');
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('{"status":"ok"}');
    expect(r.headers.get('cache-control')).toBe('no-store');
    const head = await get('HEAD');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect((await get('POST')).status).toBe(405);
  });

  it('a page posing as this computer under another name is refused first (the rebinding guard runs before it)', async () => {
    const r = await new Promise<string>(res => {
      const sock = net.connect(s.ui, '127.0.0.1', () => sock.end('GET /healthz HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n'));
      let d = ''; sock.on('data', x => { d += x; }); sock.on('close', () => res(d));
    });
    expect(r).toMatch(/^HTTP\/1\.1 421 /);
  });

  it('the Dockerfile\'s HEALTHCHECK runs `shrugbit health`, which passes against a running Shrugbit and fails against a closed port', async () => {
    const line = fs.readFileSync(path.join(REPO, 'deploy/Dockerfile'), 'utf8').split('\n').find(l => l.startsWith('HEALTHCHECK'))!;
    expect(line).toMatch(/CMD \["node", "dist\/index\.js", "health", "3456"\]$/);
    const run = (port: number) => new Promise<number | null>(res => spawn(TSX, ['src/index.ts', 'health', String(port)], { cwd: REPO, stdio: 'ignore' }).on('exit', c => res(c)));
    expect(await run(s.ui)).toBe(0);
    expect(await run(await freePort())).toBe(1);
  }, 60_000);
});
