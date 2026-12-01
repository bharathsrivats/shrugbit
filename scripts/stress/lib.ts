/**
 * Shared pieces of the stress, soak and chaos harness (scripts/stress/). Nothing here is part of Shrugbit: it starts real
 * Shrugbit processes (`serve`, `mcp`, `guard`) on made-up vaults in a run folder, calls them the way apps do, samples them,
 * and cleans up after itself.
 *
 * Safety rules every script here follows:
 * - every vault, key file and temporary file lives under RUN_BASE (never the person's ~/.shrugbit, never their app settings):
 *   each child process gets SHRUGBIT_HOME, SHRUGBIT_WORKSPACES_FILE, SHRUGBIT_WORKSPACES_DIR, SHRUGBIT_APP_CONFIGS and TMPDIR pointing
 *   into the run folder, and the run folder is removed at the end;
 * - ports are picked free at run time and never one of Shrugbit's own (3456, 3457) or the demo's (3470 to 3472, 8771);
 * - the model is a stand-in on this computer (scripts/stress/model-standin.ts); nothing is sent anywhere else.
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile, execFileSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RUN_BASE = process.env.SHRUGBIT_STRESS_BASE ?? path.join(REPO, '..', 'shrugbit-runs', 'tmp');
const FORBIDDEN_PORTS = new Set([3456, 3457, 3470, 3471, 3472, 8771]);

/** A folder for one run under RUN_BASE; every temporary file of this process goes there too (os.tmpdir reads TMPDIR). */
export function runDir(name: string): string {
  fs.mkdirSync(RUN_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(RUN_BASE, `stress-${name}-`));
  process.env.TMPDIR = dir;
  // Same isolation the test suite gives itself (tests/helpers/global-setup.ts): never the person's lists or app settings.
  process.env.SHRUGBIT_WORKSPACES_FILE = path.join(dir, 'workspaces.json');
  process.env.SHRUGBIT_WORKSPACES_DIR = path.join(dir, 'workspaces');
  process.env.SHRUGBIT_APP_CONFIGS = path.join(dir, 'app-configs');
  process.env.SHRUGBIT_PRACTICE_SHOPS = '0';
  if (!process.env.SHRUGBIT_HOME || !process.env.SHRUGBIT_HOME.startsWith(RUN_BASE)) process.env.SHRUGBIT_HOME = path.join(dir, 'home-unused');
  return dir;
}

/** The environment every Shrugbit child process gets: the run's own folders, never the person's. */
export function childEnv(root: string, extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  if (!path.resolve(root).startsWith(path.resolve(RUN_BASE))) throw new Error(`refusing a vault outside the run folder: ${root}`);
  const base = path.dirname(path.resolve(root));
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, HOME: process.env.HOME, LANG: process.env.LANG ?? 'en_US.UTF-8', TZ: process.env.TZ,
    TMPDIR: process.env.TMPDIR ?? base,
    SHRUGBIT_HOME: root,
    SHRUGBIT_WORKSPACES_FILE: path.join(base, 'workspaces.json'),
    SHRUGBIT_WORKSPACES_DIR: path.join(base, 'workspaces'),
    SHRUGBIT_APP_CONFIGS: path.join(base, 'app-configs'),
    SHRUGBIT_PRACTICE_SHOPS: '0',
    NODE_NO_WARNINGS: '1',
  };
  for (const [k, v] of Object.entries(extra)) if (v === undefined) delete env[k]; else env[k] = v;
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  return env;
}

export async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const s = net.createServer();
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
    });
    if (!FORBIDDEN_PORTS.has(port) && !FORBIDDEN_PORTS.has(port + 1)) return port;
  }
}

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Load average and free memory, recorded next to every timing (other work shares this machine). */
export function machine(): { load1: number; load5: number; freeMb: number } {
  const [l1, l5] = os.loadavg();
  return { load1: +l1.toFixed(2), load5: +l5.toFixed(2), freeMb: Math.round(os.freemem() / 1e6) };
}
export function uptimeLine(): string { try { return execFileSync('uptime', { encoding: 'utf8' }).trim(); } catch { return `loadavg ${os.loadavg().map(x => x.toFixed(2)).join(' ')}`; } }

export function pct(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return +s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * p) - 1))].toFixed(2);
}
export const median = (xs: number[]) => pct(xs, 0.5);

/** Least-squares slope of y over x, and the fit's standard error (to say whether a trend is real or noise). */
export function slope(xs: number[], ys: number[]): { slope: number; se: number; r2: number } {
  const n = xs.length;
  if (n < 3) return { slope: 0, se: Infinity, r2: 0 };
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); syy += (ys[i] - my) ** 2; }
  const b = sxx ? sxy / sxx : 0;
  const resid = ys.reduce((s, y, i) => s + (y - (my + b * (xs[i] - mx))) ** 2, 0);
  const se = sxx && n > 2 ? Math.sqrt(resid / (n - 2) / sxx) : Infinity;
  return { slope: b, se, r2: syy ? 1 - resid / syy : 1 };
}

/** Files and sizes under a folder (logs and records grow; this is what the soak samples). */
export function fileSizes(root: string): Record<string, number> {
  const out: Record<string, number> = {};
  const visit = (dir: string, rel: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (e.name === 'context' || e.name === 'trash') { out[`${r}/ (${fs.readdirSync(path.join(dir, e.name)).length} files)`] = dirBytes(path.join(dir, e.name)); continue; } visit(path.join(dir, e.name), r); }
      else if (e.isFile()) { try { out[r] = fs.statSync(path.join(dir, e.name)).size; } catch { /* removed meanwhile */ } }
    }
  };
  visit(root, '');
  return out;
}
export function dirBytes(dir: string): number {
  let n = 0;
  const visit = (d: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) { const p = path.join(d, e.name); if (e.isDirectory()) visit(p); else if (e.isFile()) { try { n += fs.statSync(p).size; } catch { /* gone */ } } }
  };
  visit(dir);
  return n;
}

/** Open files of another process, from lsof (the probe inside the process counts them too; this is the outside view). */
export function openFiles(pid: number): number | null {
  try { return execFileSync('lsof', ['-n', '-P', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').length - 1; } catch { return null; }
}
/** The same two, without blocking the harness (lsof can take seconds on a loaded Mac; a blocked harness inflates every latency it times). */
export function openFilesAsync(pid: number): Promise<number | null> {
  return new Promise(resolve => execFile('lsof', ['-n', '-P', '-p', String(pid)], { encoding: 'utf8', timeout: 15_000, maxBuffer: 1 << 24 }, (err, out) => resolve(err && !out ? null : String(out).trim().split('\n').length - 1)));
}
export function rssMbAsync(pid: number): Promise<number | null> {
  return new Promise(resolve => execFile('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8', timeout: 10_000 }, (err, out) => resolve(err ? null : Math.round(Number(String(out).trim()) / 1024))));
}
export function rssMb(pid: number): number | null {
  try { return Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()) / 1024); } catch { return null; }
}

// ---------------------------------------------------------------------------------------------------------------------
// Shrugbit processes
// ---------------------------------------------------------------------------------------------------------------------
const TSX_IMPORT = ['--import', 'tsx'];
export const PROBE = path.join(REPO, 'scripts', 'stress', 'probe.ts');

export interface Served { proc: ChildProcess; pid: number; uiPort: number; mcpPort: number; out: string[]; err: string[]; exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>; stop(): Promise<void>; kill9(): Promise<void> }

/**
 * `shrugbit serve` as its own process, exactly as a person starts it, on a vault in the run folder. With `probe`, a module
 * loaded before Shrugbit (scripts/stress/probe.ts) samples the process from the inside and can move its clock.
 */
export async function startServe(root: string, opts: { env?: Record<string, string | undefined>; probe?: boolean; nodeArgs?: string[]; waitReady?: boolean; timeoutMs?: number } = {}): Promise<Served> {
  const uiPort = await freePort();
  let mcpPort = await freePort();
  while (mcpPort === uiPort) mcpPort = await freePort();
  const args = [...(opts.nodeArgs ?? []), ...TSX_IMPORT, ...(opts.probe ? ['--import', PROBE] : []), path.join(REPO, 'src', 'index.ts'), 'serve', String(uiPort), '--mcp-port', String(mcpPort)];
  const proc = spawn(process.execPath, args, { cwd: REPO, env: childEnv(root, opts.env), stdio: ['ignore', 'pipe', 'pipe'] });
  const out: string[] = [], err: string[] = [];
  proc.stdout!.setEncoding('utf8').on('data', (d: string) => { out.push(d); if (out.length > 200) out.splice(0, 100); });
  proc.stderr!.setEncoding('utf8').on('data', (d: string) => { err.push(d); if (err.length > 200) err.splice(0, 100); });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(r => proc.once('exit', (code, signal) => r({ code, signal })));
  const s: Served = {
    proc, pid: proc.pid!, uiPort, mcpPort, out, err, exited,
    async stop() { if (proc.exitCode === null && proc.signalCode === null) { proc.kill('SIGTERM'); await Promise.race([exited, sleep(5000)]); if (proc.exitCode === null && proc.signalCode === null) { proc.kill('SIGKILL'); await exited; } } },
    async kill9() { if (proc.exitCode === null && proc.signalCode === null) { proc.kill('SIGKILL'); await exited; } },
  };
  if (opts.waitReady !== false) {
    const t0 = Date.now();
    for (;;) {
      if (proc.exitCode !== null || proc.signalCode !== null) throw new Error(`serve exited before it answered (${proc.exitCode ?? proc.signalCode}): ${err.join('').slice(-800)}${out.join('').slice(-400)}`);
      if (await answers(mcpPort)) break;
      if (Date.now() - t0 > (opts.timeoutMs ?? 120_000)) { await s.kill9(); throw new Error(`serve did not answer within ${(opts.timeoutMs ?? 120_000) / 1000} s`); }
      await sleep(50);
    }
  }
  return s;
}

/** Whether something answers on this port with Shrugbit's MCP endpoint (a POST without a token gets 401 or 503). */
export async function answers(port: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(2000) });
    await r.text();
    return r.status === 401 || r.status === 503;
  } catch { return false; }
}

export interface Reply { status: number; body: string; ms: number; error?: string }
let rpcId = 1;
/** One MCP call over real HTTP with a bearer token, timed on the wall clock. */
export async function mcpCall(port: number, token: string, method: string, params: Record<string, unknown>, timeoutMs = 60_000): Promise<Reply> {
  const t0 = performance.now();
  try {
    const r = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }), signal: AbortSignal.timeout(timeoutMs) });
    const body = await r.text();
    return { status: r.status, body, ms: performance.now() - t0 };
  } catch (e) { return { status: 0, body: '', ms: performance.now() - t0, error: (e as Error).name === 'TimeoutError' ? 'timeout' : String((e as Error).message ?? e) }; }
}

export interface Stdio { proc: ChildProcess; pid: number; call(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<Reply>; stop(): Promise<void>; alive(): boolean }
/** `shrugbit mcp` over stdio as its own process (the path Claude Desktop uses without the extension). */
export function startStdio(root: string, token: string, env: Record<string, string | undefined> = {}, probe = false): Stdio {
  const proc = spawn(process.execPath, [...TSX_IMPORT, ...(probe ? ['--import', PROBE] : []), path.join(REPO, 'src', 'index.ts'), 'mcp'], { cwd: REPO, env: childEnv(root, { SHRUGBIT_TOKEN: token, ...env }), stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map<number, (line: string | null) => void>();
  let buf = '';
  let alive = true;
  proc.stdout!.setEncoding('utf8').on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let id: unknown = null;
      try { id = (JSON.parse(line) as { id?: unknown }).id; } catch { /* not a reply */ }
      const done = typeof id === 'number' ? pending.get(id) : undefined;
      if (done) { pending.delete(id as number); done(line); }
    }
  });
  proc.stderr!.on('data', () => { /* a refused token is reported on stderr: expected in some cells */ });
  proc.on('exit', () => { alive = false; for (const f of pending.values()) f(null); pending.clear(); });
  proc.stdin!.on('error', () => { /* the process ended under us: the pending call resolves to null */ });
  return {
    proc, pid: proc.pid!, alive: () => alive,
    call(method, params, timeoutMs = 60_000) {
      const id = rpcId++;
      const t0 = performance.now();
      return new Promise<Reply>(resolve => {
        if (!alive) return resolve({ status: 0, body: '', ms: 0, error: 'process gone' });
        const t = setTimeout(() => { pending.delete(id); resolve({ status: 0, body: '', ms: performance.now() - t0, error: 'timeout' }); }, timeoutMs);
        pending.set(id, line => { clearTimeout(t); resolve(line === null ? { status: 0, body: '', ms: performance.now() - t0, error: 'process gone' } : { status: 200, body: line, ms: performance.now() - t0 }); });
        proc.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    },
    async stop() { if (alive) { proc.stdin!.end(); await Promise.race([new Promise(r => proc.once('exit', r)), sleep(3000)]); if (alive) proc.kill('SIGKILL'); } },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The stand-in model as its own process (scripts/stress/model-standin.ts), so its work never shares a clock or an event
// loop with the process being measured, and chaos cells can make it hang or talk nonsense.
// ---------------------------------------------------------------------------------------------------------------------
export interface Model { url: string; proc: ChildProcess; setMode(mode: string): Promise<void>; stats(): Promise<Record<string, number>>; stop(): Promise<void> }
export async function startModel(mode = 'normal'): Promise<Model> {
  const proc = spawn(process.execPath, [...TSX_IMPORT, path.join(REPO, 'scripts', 'stress', 'model-standin.ts'), mode], { cwd: REPO, env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const url = await new Promise<string>((resolve, reject) => {
    let out = '';
    const t = setTimeout(() => reject(new Error('the stand-in model did not start')), 30_000);
    proc.stdout!.setEncoding('utf8').on('data', (d: string) => { out += d; const m = /listening (http:\/\/127\.0\.0\.1:\d+)/.exec(out); if (m) { clearTimeout(t); resolve(m[1]); } });
    proc.once('exit', c => { clearTimeout(t); reject(new Error(`the stand-in model exited (${c})`)); });
  });
  return {
    url, proc,
    async setMode(m: string) { const r = await fetch(`${url}/__mode`, { method: 'POST', body: m }); await r.text(); },
    async stats() { return await (await fetch(`${url}/__stats`)).json() as Record<string, number>; },
    async stop() { proc.kill('SIGTERM'); await Promise.race([new Promise(r => proc.once('exit', r)), sleep(2000)]); if (proc.exitCode === null) proc.kill('SIGKILL'); },
  };
}

/** Remove a run folder, and say if anything could not be removed (a disk image still attached, say). */
export function cleanup(dir: string): void {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { console.error(`could not remove ${dir}: ${(e as Error).message}`); }
}

export const deterministic = (seed: number) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
