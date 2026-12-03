/**
 * The practice vault (2026-10-11): the demo ("See it work"), the tour and the sample notes run in a
 * vault of their own, so made-up facts never land in a person's real vault. Until then they wrote Maya's made-up notes, a
 * made-up wallet and demo app connections into whatever vault was open.
 *
 * The practice vault is a workspace (its own folder, process and ports) marked by a file in its folder. A person's vault
 * refuses every made-up write and offers to open the practice vault instead; this module starts it with the same command
 * a workspace is started with, waits until it answers, and stops it when the person's Shrugbit stops. A workspace that happens
 * to carry the practice name but holds notes and no marker is never taken over: that would let made-up data into it.
 */
import { hardeningFlags } from './secure/device-check.js';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createWorkspace, findWorkspace, type Workspace } from './workspaces.js';

export const PRACTICE_NAME = 'Practice vault';
const MARKER = 'practice-vault.json';

/** Whether this folder carries the practice vault's own marker file (the environment variable alone does not count). */
export function hasPracticeMarker(root: string): boolean {
  return fs.existsSync(path.join(root, MARKER));
}

/** A vault made for practice (its marker), or one started as one (`npm run demo` sets SHRUGBIT_PRACTICE=1 for its own folder). */
export function isPracticeVault(root: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SHRUGBIT_PRACTICE === '1' || fs.existsSync(path.join(root, MARKER));
}

function holdsNotes(root: string): boolean {
  try { return fs.readdirSync(path.join(root, 'context')).some(n => !n.startsWith('.')); } catch { return false; }
}

/** The practice workspace: made on first use and marked, or the one marked before. Never a vault that holds someone's notes. */
export function practiceWorkspace(env: NodeJS.ProcessEnv = process.env): Workspace {
  const found = findWorkspace(PRACTICE_NAME, env);
  if (found && !fs.existsSync(path.join(found.root, MARKER)) && (found.default || holdsNotes(found.root))) {
    throw new Error(`a workspace called "${PRACTICE_NAME}" holds notes of its own; rename it, and the practice vault gets a fresh folder`);
  }
  const w = found ?? createWorkspace(PRACTICE_NAME, { color: '#6b7280' }, env);
  const marker = path.join(w.root, MARKER);
  if (!fs.existsSync(marker)) {
    fs.mkdirSync(w.root, { recursive: true, mode: 0o700 });
    fs.writeFileSync(marker, `${JSON.stringify({ v: 1, made: new Date().toISOString(), note: 'A practice vault: made-up notes for trying Shrugbit.' })}\n`, { mode: 0o600 });
  }
  return w;
}

/** Whether a server answers on this port of this computer. */
function answers(port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', headers: { Host: `127.0.0.1:${port}` }, timeout: timeoutMs, agent: false }, r => { r.resume(); resolve(true); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

function portFree(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

/** How Shrugbit is started: the compiled build beside this file, or the source through tsx. */
function entry(): { args: string[]; cwd: string } {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const built = path.join(here, 'index.js');
  if (fs.existsSync(built)) return { args: [built], cwd: path.resolve(here, '..') };
  return { args: ['--import', 'tsx', path.join(here, 'index.ts')], cwd: path.resolve(here, '..') };
}

const children = new Set<ChildProcess>();

/** Stop every practice vault this process started. */
export function stopPractice(): void {
  for (const c of children) c.kill();
  children.clear();
}
process.once('exit', stopPractice);

/**
 * Open the practice vault: start its process unless it already answers, and wait until it does. `mainUrl` is the person's
 * own vault, linked from every practice page. The demo shops start with it when their ports are free.
 */
let opening: Promise<{ url: string; port: number; started: boolean; home: string }> | null = null;

export function openPractice(opts: { mainUrl: string; env?: NodeJS.ProcessEnv; waitMs?: number }): Promise<{ url: string; port: number; started: boolean; home: string }> {
  // A second click while the first is still starting waits for it, rather than starting a second copy.
  opening ??= openNow(opts).finally(() => { opening = null; });
  return opening;
}

async function openNow(opts: { mainUrl: string; env?: NodeJS.ProcessEnv; waitMs?: number }): Promise<{ url: string; port: number; started: boolean; home: string }> {
  const env = opts.env ?? process.env;
  if (env.SHRUGBIT_PUBLIC_URL) throw new Error('the practice vault runs on your own computer, not on a hosted vault');
  const w = practiceWorkspace(env);
  const url = `http://localhost:${w.port}`;
  if (await answers(w.port)) return { url, port: w.port, started: false, home: w.root };
  // The demo shops start with it when their ports are free (SHRUGBIT_PRACTICE_SHOPS=0 leaves them off, as tests do).
  const shops = env.SHRUGBIT_PRACTICE_SHOPS !== '0' && (await Promise.all([3470, 3471, 3472].map(portFree))).every(Boolean);
  const { args, cwd } = entry();
  const child = spawn(process.execPath, [...hardeningFlags(), ...args, 'serve', '--workspace', w.name, ...(shops ? ['--with-shops'] : [])], {
    cwd,
    env: { ...env, SHRUGBIT_PRACTICE: '1', SHRUGBIT_MAIN_URL: opts.mainUrl, SHRUGBIT_PARENT_PID: String(process.pid) },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  // The last of what it said on failing, so "could not start" carries the reason.
  let said = '';
  child.stderr?.on('data', d => { said = (said + String(d)).slice(-600); });
  children.add(child);
  child.once('exit', () => children.delete(child));
  const until = Date.now() + (opts.waitMs ?? 45_000);
  while (Date.now() < until) {
    if (await answers(w.port, 800)) return { url, port: w.port, started: true, home: w.root };
    if (child.exitCode !== null) throw new Error(`the practice vault could not start${said.trim() ? `: ${said.trim().split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300)}` : ''}`);
    await new Promise(r => setTimeout(r, 300));
  }
  child.kill();
  children.delete(child);
  throw new Error('the practice vault did not start in time; try again');
}

/** A practice vault started by a person's Shrugbit stops when that Shrugbit stops (checked every few seconds). */
export function followParent(env: NodeJS.ProcessEnv = process.env): void {
  const ppid = Number(env.SHRUGBIT_PARENT_PID);
  if (!Number.isInteger(ppid) || ppid <= 1) return;
  setInterval(() => {
    try { process.kill(ppid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') process.exit(0); }
  }, 3000).unref();
}
