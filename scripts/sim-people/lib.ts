/**
 * Shared pieces of the people simulator (scripts/sim-people.ts). Nothing here is part of Shrugbit: it starts real Shrugbit
 * processes on made-up vaults in a run folder, talks to them the way a person's browser and their AI apps do, and keeps
 * the clock every process agrees on.
 *
 * Safety rules every piece here follows:
 * - every vault, key file and temporary file lives in the run folder (never the person's ~/.shrugbit, never their app
 *   settings): each Shrugbit process gets SHRUGBIT_HOME, SHRUGBIT_WORKSPACES_FILE, SHRUGBIT_WORKSPACES_DIR, SHRUGBIT_APP_CONFIGS and
 *   TMPDIR pointing into it;
 * - every port the harness chooses is between 4400 and 4498 (the phone door's own listener takes one the system picks,
 *   as it does in the product);
 * - the model is the stand-in from tests/helpers/fake-ollama.ts on this computer; nothing is sent anywhere else;
 * - the Keychain is never touched: a person "with the Keychain" is played by a key file (SHRUGBIT_VAULT_KEY_FILE), mode 600.
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { readLocalHost } from '../../src/secure/local-key.js';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PROBE = path.join(REPO, 'scripts', 'stress', 'probe.ts');
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// =====================================================================================================================
// Ports: 4400 to 4498 only, each handed out once per run (4499 is the address that never answers, for made-up sites)
// =====================================================================================================================
export const NOWHERE = 'http://127.0.0.1:4499';
const given = new Set<number>();
let nextPort = 4400 + Math.floor(Math.random() * 99);
function bindable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}
export async function port(): Promise<number> {
  for (let tries = 0; tries < 300; tries++) {
    const p = nextPort;
    nextPort = nextPort >= 4498 ? 4400 : nextPort + 1;
    if (given.has(p)) continue;
    if (await bindable(p)) { given.add(p); return p; }
  }
  throw new Error('no free port between 4400 and 4498');
}
/** A port given back (its server closed for good), for long runs that start many servers. */
export function release(p: number): void { given.delete(p); }

// =====================================================================================================================
// The simulated clock: this process and every Shrugbit process it starts read the same offset from the real clock
// (the children through scripts/stress/probe.ts, which reads the file every 100 ms). Timers keep real speed.
// =====================================================================================================================
const RealDate = Date;
export const realNow = () => RealDate.now();
export const clock = { offset: 0, file: '' };
class SimDate extends RealDate {
  constructor(...a: unknown[]) {
    if (a.length === 0) super(RealDate.now() + clock.offset);
    else super(...(a as [number, number, number, number, number, number, number]));
  }
  static override now(): number { return RealDate.now() + clock.offset; }
}
export function installClock(file: string): void {
  clock.file = file;
  clock.offset = 0;
  fs.writeFileSync(file, '0');
  (globalThis as { Date: DateConstructor }).Date = SimDate as unknown as DateConstructor;
}
/** The real clock again (the end of a run inside a longer process, such as the test suite). */
export function uninstallClock(): void {
  (globalThis as { Date: DateConstructor }).Date = RealDate;
  clock.offset = 0;
  clock.file = '';
}
/** Move every process's clock so that it now reads `simMs`. Waits until the children have read it. */
export async function setClock(simMs: number): Promise<void> {
  clock.offset = Math.round(simMs - RealDate.now());
  fs.writeFileSync(clock.file, String(clock.offset));
  await sleep(260);
}
export const simNow = () => RealDate.now() + clock.offset;

// =====================================================================================================================
// The run folder
// =====================================================================================================================
// Beside the checkout, never inside it (results stay out of git status) and never under a personal folder name.
export const DEFAULT_BASE = path.join(REPO, '..', 'shrugbit-runs', 'people-sim');
const ENV_KEYS = ['TMPDIR', 'SHRUGBIT_WORKSPACES_FILE', 'SHRUGBIT_WORKSPACES_DIR', 'SHRUGBIT_APP_CONFIGS', 'SHRUGBIT_PRACTICE_SHOPS', 'SHRUGBIT_HOME'] as const;
let savedEnv: Record<string, string | undefined> | null = null;
/** Puts back what makeRunDir changed in this process's environment. */
export function restoreEnv(): void {
  if (!savedEnv) return;
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  savedEnv = null;
}
export function makeRunDir(base: string): string {
  savedEnv ??= Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, 'run-'));
  process.env.TMPDIR = dir;
  process.env.SHRUGBIT_WORKSPACES_FILE = path.join(dir, 'workspaces.json');
  process.env.SHRUGBIT_WORKSPACES_DIR = path.join(dir, 'workspaces');
  process.env.SHRUGBIT_APP_CONFIGS = path.join(dir, 'app-configs');
  process.env.SHRUGBIT_PRACTICE_SHOPS = '0';
  process.env.SHRUGBIT_HOME = path.join(dir, 'home-unused');
  return dir;
}

// =====================================================================================================================
// Percentiles and counters
// =====================================================================================================================
export function pct(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return +s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * p) - 1))].toFixed(1);
}

// =====================================================================================================================
// One person's Shrugbit, as its own process: `shrugbit serve` (or, for phone access, the same with a stand-in for Tailscale)
// =====================================================================================================================
export interface ServeOptions {
  root: string;
  runDir: string;
  modelUrl: string;
  boardUrl: string;
  shopUrl: string;
  tz: string;
  keyFile?: string;
  phone?: { standinDir: string };
  probeOut?: string;
  appConfigs?: string;
  uiPort?: number;
  mcpPort?: number;
}

export interface Served {
  proc: ChildProcess; pid: number; uiPort: number; mcpPort: number; started: number;
  out: string[]; err: string[]; internalErrors: string[];
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  alive(): boolean; stop(): Promise<void>; kill9(): Promise<void>;
}

async function answers(port: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(2000) });
    await r.text();
    return r.status === 401 || r.status === 503;
  } catch { return false; }
}

export async function startServe(o: ServeOptions): Promise<Served> {
  const uiPort = o.uiPort ?? await port();
  const mcpPort = o.mcpPort ?? await port();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'en_US.UTF-8', TZ: o.tz, NODE_NO_WARNINGS: '1',
    TMPDIR: o.runDir,
    SHRUGBIT_HOME: o.root,
    SHRUGBIT_WORKSPACES_FILE: path.join(o.runDir, 'workspaces.json'),
    SHRUGBIT_WORKSPACES_DIR: path.join(o.runDir, 'workspaces'),
    SHRUGBIT_APP_CONFIGS: o.appConfigs ?? path.join(o.runDir, 'app-configs'),
    SHRUGBIT_PRACTICE_SHOPS: '0',
    SHRUGBIT_OLLAMA_URL: o.modelUrl,
    SHRUGBIT_DEMAND_BOARD: o.boardUrl,
    SHRUGBIT_SHOP_URL: o.shopUrl,
    SHRUGBIT_UI_URL: `http://127.0.0.1:${uiPort}`,
    SHRUGBIT_SELFTEST_APP_CONFIGS: '{}',
    // The language model sorts (the documented setting): the stand-in's keyword sorter is calibrated for that path.
    SHRUGBIT_SORTER: 'llm',
    SHRUGBIT_STRESS_CLOCK_FILE: clock.file,
    ...(o.probeOut ? { SHRUGBIT_STRESS_PROBE_OUT: o.probeOut, SHRUGBIT_STRESS_PROBE_MS: '2000' } : {}),
    ...(o.keyFile ? { SHRUGBIT_VAULT_KEY_FILE: o.keyFile } : {}),
    ...(process.env.SIM_PROFILE_DIR ? { SHRUGBIT_STRESS_PROFILE_DIR: process.env.SIM_PROFILE_DIR } : {}),
    ...(o.phone ? { SIM_PHONE_STANDIN: o.phone.standinDir } : {}),
  };
  const entry = o.phone ? [path.join(REPO, 'scripts', 'sim-people', 'serve-phone.ts'), String(uiPort), String(mcpPort)] : [path.join(REPO, 'src', 'index.ts'), 'serve', String(uiPort), '--mcp-port', String(mcpPort)];
  const proc = spawn(process.execPath, ['--import', 'tsx', '--import', PROBE, ...entry], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const out: string[] = [], err: string[] = [], internalErrors: string[] = [];
  proc.stdout!.setEncoding('utf8').on('data', (d: string) => { out.push(d); if (out.length > 300) out.splice(0, 150); });
  proc.stderr!.setEncoding('utf8').on('data', (d: string) => {
    err.push(d);
    if (err.length > 300) err.splice(0, 150);
    for (const line of d.split('\n')) if (/internal error|Uncaught|TypeError|ReferenceError|RangeError|unhandled/i.test(line)) internalErrors.push(line.slice(0, 300));
  });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(r => proc.once('exit', (code, signal) => r({ code, signal })));
  const alive = () => proc.exitCode === null && proc.signalCode === null;
  const s: Served = {
    proc, pid: proc.pid!, uiPort, mcpPort, started: realNow(), out, err, internalErrors, exited, alive,
    async stop() { if (alive()) { proc.kill('SIGTERM'); await Promise.race([exited, sleep(6000)]); if (alive()) { proc.kill('SIGKILL'); await exited; } } },
    async kill9() { if (alive()) { proc.kill('SIGKILL'); await exited; } },
  };
  const t0 = realNow();
  for (;;) {
    if (!alive()) throw new Error(`serve exited before it answered: ${err.join('').slice(-800)} ${out.join('').slice(-300)}`);
    if (await answers(mcpPort)) {
      // And the pages answer too (the UI listens a moment before or after the MCP endpoint).
      try { const r = await fetch(`http://127.0.0.1:${uiPort}/`, { signal: AbortSignal.timeout(2000) }); await r.text(); break; } catch { /* not yet */ }
    }
    if (realNow() - t0 > 120_000) { await s.kill9(); throw new Error('serve did not answer within 120 s'); }
    await sleep(60);
  }
  return s;
}

// =====================================================================================================================
// The person's browser: Shrugbit's own key link first, then every call with the key cookie and the page's Origin
// =====================================================================================================================
export interface Http { status: number; text: string; json: any; ms: number; headers: Record<string, string> }

export function rawRequest(port: number, method: string, p: string, o: { headers?: Record<string, string>; body?: string; host?: string; timeoutMs?: number } = {}): Promise<Http> {
  return new Promise(resolve => {
    const t0 = performance.now();
    const headers: Record<string, string> = { Host: o.host ?? `127.0.0.1:${port}`, ...(o.headers ?? {}) };
    if (o.body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(o.body));
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers, timeout: o.timeoutMs ?? 120_000 }, res => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', c => { t += c; });
      res.on('end', () => {
        let json: any = null;
        try { json = JSON.parse(t); } catch { json = null; }
        const h: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) h[k] = Array.isArray(v) ? v.join('; ') : String(v ?? '');
        resolve({ status: res.statusCode ?? 0, text: t, json, ms: performance.now() - t0, headers: h });
      });
      res.on('error', e => resolve({ status: 0, text: String(e), json: null, ms: performance.now() - t0, headers: {} }));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', e => resolve({ status: 0, text: String((e as Error).message ?? e), json: null, ms: performance.now() - t0, headers: {} }));
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

export class Browser {
  cookie = '';
  constructor(public uiPort: number, public root: string) {}
  /** Shrugbit's own host name (2026-11-28): the key cookie works only there, so the person's browser goes there after the open link. */
  get host() { return `${readLocalHost(this.root) ?? ''}:${this.uiPort}`; }
  get origin() { return `http://${this.host}`; }
  /** "shrugbit open": the key link, once per browser, on Shrugbit's own host; it answers 200 with the key cookie. */
  async open(): Promise<Http> {
    const key = fs.readFileSync(path.join(this.root, 'local-key'), 'utf8').trim();
    const r = await rawRequest(this.uiPort, 'GET', `/open?k=${encodeURIComponent(key)}&next=%2F`, { host: this.host });
    const set = (r.headers['set-cookie'] ?? '').split(/; (?=shrugbit_local)/).filter(c => !/Max-Age=0/i.test(c)).join('; ');
    this.cookie = set.split(';')[0];
    return r;
  }
  api(route: string, body: unknown = {}, o: { origin?: string | null; cookie?: string | null; timeoutMs?: number } = {}): Promise<Http> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const origin = o.origin === undefined ? this.origin : o.origin;
    const cookie = o.cookie === undefined ? this.cookie : o.cookie;
    if (origin) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    return rawRequest(this.uiPort, 'POST', route, { headers, body: JSON.stringify(body), timeoutMs: o.timeoutMs, host: this.host });
  }
  page(route: string, o: { cookie?: string | null; headers?: Record<string, string> } = {}): Promise<Http> {
    const cookie = o.cookie === undefined ? this.cookie : o.cookie;
    return rawRequest(this.uiPort, 'GET', route, { host: this.host, headers: { Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'same-origin', ...(cookie ? { Cookie: cookie } : {}), ...(o.headers ?? {}) } });
  }
}

/** The plain words of a page, for checks on what a person reads there. */
export function pageText(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
}

// =====================================================================================================================
// Phone access without Tailscale: the stand-in program scripts/sim-people/serve-phone.ts hands to phone mode
// =====================================================================================================================
/** The stand-in `tailscale` program (written into SIM_PHONE_STANDIN by the simulator), in the real program's phrases. */
export const STANDIN_TAILSCALE = `#!${process.execPath}
'use strict';
const fs = require('fs'), path = require('path');
const dir = __dirname;
const a = process.argv.slice(2);
const name = fs.readFileSync(path.join(dir, 'name'), 'utf8').trim();
const statePath = path.join(dir, 'serve.json');
const readState = () => { try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch (e) { return {}; } };
const writeState = (x) => fs.writeFileSync(statePath, JSON.stringify(x));
const web = (port) => ({ TCP: { '443': { HTTPS: true } }, Web: { [name + ':443']: { Handlers: { '/': { Proxy: 'http://127.0.0.1:' + port } } } }, AllowFunnel: { [name + ':443']: true } });
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({ argv: a, at: Date.now() }) + '\\n');
if (a.length === 2 && a[0] === 'status' && a[1] === '--json') {
  process.stdout.write(JSON.stringify({ Version: '1.104.2-standin', BackendState: 'Running', AuthURL: '', Self: { HostName: name.split('.')[0], DNSName: name + '.', Online: true, TailscaleIPs: ['100.64.0.9'] }, CertDomains: [name], CurrentTailnet: { Name: 'standin', MagicDNSSuffix: name.split('.').slice(1).join('.'), MagicDNSEnabled: true } }, null, 2));
  process.exit(0);
}
if (a.length === 3 && a[0] === 'funnel' && a[1] === 'status' && a[2] === '--json') {
  const st = readState();
  process.stdout.write(st.port ? JSON.stringify({ Foreground: { 'standin-session': web(st.port) } }, null, 2) : '{}');
  process.exit(0);
}
if (a.length === 3 && a[0] === 'funnel' && a[1] === '--https=443' && a[2] === 'off') { writeState({}); process.exit(0); }
if (a.length === 2 && a[0] === 'funnel' && /^[0-9]+$/.test(a[1])) {
  const end = () => { const st = readState(); if (st.fgPid === process.pid) writeState({}); process.exit(0); };
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, end);
  writeState({ port: Number(a[1]), fgPid: process.pid });
  process.stdout.write('Available on the internet:\\n\\nhttps://' + name + '/\\n|-- proxy http://127.0.0.1:' + a[1] + '\\n\\nPress Ctrl+C to exit.\\n');
  setInterval(() => {}, 1 << 30);
  return;
}
process.stderr.write('stand-in: unexpected arguments ' + JSON.stringify(a) + '\\n');
process.exit(2);
`;
