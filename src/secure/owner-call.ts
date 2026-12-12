/**
 * The one way a process on this computer (shrugbit panic, phone, selftest, Guard) gives the owner's browser key
 * (secure/local-key.ts) to the running Shrugbit. 
 *
 * The key leaves only when all of this holds, and anything that cannot be checked counts as no:
 * - the run lock was written on this computer (a shared folder carries other computers' locks);
 * - the process it names is alive and this account's, and was already running when the lock was written (a process number taken
 * over later by another program is not the one that wrote it);
 * - the system itself says that process is the one listening on 127.0.0.1 at that port, and nothing else listens at that port on any
 * address it shows (lsof; on Linux without lsof, /proc).
 * The request goes to 127.0.0.1, the address checked, and follows no redirect. A link for the browser says localhost, which a browser
 * tries as::1 first, so it is made only while that same process holds::1 there too. A process that stops between the check and the request is the gap this leaves.
 */
import { localFetch } from '../net/local-fetch.js';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOCK_NAME, thisHost } from '../serve-lock.js';
import { localCookieName, openLink, readLocalHost, readLocalKey } from './local-key.js';

export interface Running {
  port: number;
  pid: number | null;
  /** Some process has the lock's number. */
  there: boolean;
  /** And it is this account's. */
  mine: boolean;
  /** When the lock says it was written. */
  started: string | null;
}
/** `host`: the running Shrugbit's own host with its port, the one Host its key is taken on. */
export interface OwnerAccess { port: number; cookie: string; host: string }

/** What the run lock of this vault says is running on this computer, or null. Nothing here proves it: see ownerAccess. */
export function runningShrugbit(root: string): Running | null {
  let held: { port?: unknown; pid?: unknown; host?: unknown; started?: unknown };
  try { held = JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')) as typeof held; } catch { return null; }
  const port = held?.port;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  // Another computer's lock: its process number means nothing here.
  if (held.host !== undefined && held.host !== thisHost()) return null;
  const pid = typeof held.pid === 'number' && Number.isInteger(held.pid) && held.pid > 0 ? held.pid : null;
  let there = false, mine = false;
  if (pid !== null) {
    try { process.kill(pid, 0); there = true; mine = true; } catch (e) { there = (e as NodeJS.ErrnoException).code === 'EPERM'; }
  }
  return { port, pid, there, mine, started: typeof held.started === 'string' ? held.started : null };
}

/** Where lsof is. Never looked up on PATH: whoever sets PATH would then say who is listening. */
const LSOF = ['/usr/sbin/lsof', '/usr/bin/lsof'];

/** Whether this computer has the other loopback address,::1, which a browser tries first for "localhost". */
export const hasSecondLoopback = (): boolean => Object.values(os.networkInterfaces()).some(list => list?.some(a => a.address === '::1'));

/**
 * Linux's own list, for a system without lsof: every socket listening at `port` on any address (/proc/net/tcp and tcp6), all of which
 * must be among the files process `pid` holds open, one of them on 127.0.0.1 (and, when asked, one on::1). Anything unreadable: no.
 */
function procListens(pid: number, port: number, proc: string, both: boolean): boolean {
  try {
    const at = port.toString(16).toUpperCase().padStart(4, '0');
    const rows = (name: string) => fs.readFileSync(path.join(proc, 'net', name), 'utf8').split('\n').map(l => l.trim().split(/\s+/)).filter(f => f[1]?.endsWith(`:${at}`) && f[3] === '0A'); // 0A: listening
    let six: string[][] = [];
    try { six = rows('tcp6'); } catch (e) { if (both || (e as NodeJS.ErrnoException).code !== 'ENOENT') return false; }
    const four = rows('tcp');
    // 127.0.0.1 and::1 as a little-endian machine writes them.
    if (!four.some(f => f[1] === `0100007F:${at}`) || (both && !six.some(f => f[1] === `00000000000000000000000001000000:${at}`))) return false;
    const open = path.join(proc, String(pid), 'fd');
    const mine = new Set(fs.readdirSync(open).map(fd => { try { return fs.readlinkSync(path.join(open, fd)); } catch { return ''; } }));
    return [...four, ...six].every(f => mine.has(`socket:[${f[9]}]`));
  } catch { return false; }
}

/**
 * Whether process `pid` is the one listening at `port`: it listens on 127.0.0.1 there (and on::1 too when `both`), and nothing else
 * the system shows listens at that port on any address. An lsof that fails or is slow: no. No lsof at all: on Linux the system's own
 * list decides; anywhere else, no.
 */
export async function listensOn(pid: number, port: number, tools: readonly string[] = LSOF, system: { linux: boolean; proc: string } = { linux: process.platform === 'linux', proc: '/proc' }, both = false): Promise<boolean> {
  const tool = tools.find(t => fs.existsSync(t));
  if (!tool) return system.linux && procListens(pid, port, system.proc, both);
  return new Promise(resolve => {
    execFile(tool, ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpn'], { encoding: 'utf8', timeout: 3000 }, (error, out) => {
      if (error) { resolve(false); return; }
      let of = '';
      const held: Array<{ pid: string; at: string }> = [];
      for (const line of out.split('\n')) { if (line.startsWith('p')) of = line.slice(1); else if (line.startsWith('n')) held.push({ pid: of, at: line.slice(1) }); }
      const has = (at: string) => held.some(h => h.at === `${at}:${port}`);
      resolve(held.length > 0 && held.every(h => h.pid === String(pid)) && has('127.0.0.1') && (!both || has('[::1]')));
    });
  });
}

const PS = ['/bin/ps', '/usr/bin/ps'];

/** Whether process `pid` was already running when the lock was written (`started`, as the lock says it). Anything unreadable: no. */
export async function ranBeforeLock(pid: number, started: string | null, tools: readonly string[] = PS): Promise<boolean> {
  const written = Date.parse(started ?? '');
  const tool = tools.find(t => fs.existsSync(t));
  if (Number.isNaN(written) || !tool) return false;
  return new Promise(resolve => {
    execFile(tool, ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 3000, env: { LC_ALL: 'C', TZ: 'UTC' } }, (error, out) => {
      const began = Date.parse(`${out.trim()} UTC`);
      resolve(!error && !Number.isNaN(began) && began <= written + 2000); // the list gives whole seconds
    });
  });
}

/** The key, as the cookie the running Shrugbit asks for, only when every check above holds; otherwise null and the key is not read out. */
export async function ownerAccess(root: string, running: Running | null = runningShrugbit(root)): Promise<OwnerAccess | null> {
  if (!running || !running.mine || running.pid === null || !(await listensOn(running.pid, running.port)) || !(await ranBeforeLock(running.pid, running.started))) return null;
  const key = readLocalKey(root);
  const host = ownHostAt(root, running.port);
  return key && host ? { port: running.port, cookie: `${localCookieName(running.port)}=${key}`, host } : null;
}

/** This vault's own host with `port`, the one Host its key is taken on, or null when it has none. */
export function ownHostAt(root: string, port: number): string | null {
  const own = readLocalHost(root);
  return own ? `${own}:${port}` : null;
}

/** The run lock names another computer than this one's name says now. */
function lockOfAnotherComputer(root: string): boolean {
  try { const held = JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')) as { host?: unknown }; return held?.host !== undefined && held.host !== thisHost(); } catch { return false; }
}

/**
 * Why Guard is not given the key although a Shrugbit seems to run, in words for the person; null when none seems to run (then Guard
 * says, as always, that Shrugbit is locked). Guard passes nothing in both cases.
 */
export function whyUnconfirmed(root: string): string | null {
  let held: { host?: unknown } | null = null;
  try { held = JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')) as { host?: unknown }; } catch { return null; }
  if (held?.host !== undefined && held.host !== thisHost()) return 'Shrugbit\'s run lock was written by another computer, or this computer\'s name has changed since Shrugbit started, so Shrugbit Guard cannot confirm it is your Shrugbit and passes nothing. Quit Shrugbit and start it again.';
  return runningShrugbit(root)?.there ? 'Shrugbit Guard could not confirm that what answers on this computer is your Shrugbit (the system could not show that the program named in Shrugbit\'s run lock is the one answering), so it passes nothing. Quit Shrugbit and start it again.' : null;
}

export type OwnerLink = { url: string; port: number } | { why: 'never-started' | 'not-running' | 'other-computer' | 'unconfirmed'; port: number | null };

/**
 * The link that hands this vault's key to the person's own browser, made only for a Shrugbit shown to hold its port, by the same
 * checks: a browser sends the key to whatever answers at the link (`shrugbit open` and the workspace links built it for
 * any port).
 */
export async function ownerLink(root: string, next = '/'): Promise<OwnerLink> {
  const key = readLocalKey(root);
  if (!key) return { why: 'never-started', port: null };
  const running = runningShrugbit(root);
  if (!running && lockOfAnotherComputer(root)) return { why: 'other-computer', port: null };
  if (!running || !running.there) return { why: 'not-running', port: running?.port ?? null };
  if (!(await ownerAccess(root, running)) || (hasSecondLoopback() && !(await listensOn(running.pid!, running.port, undefined, undefined, true)))) return { why: 'unconfirmed', port: running.port };
  return { url: openLink(running.port, key, next), port: running.port };
}

/**
 * A request to the running Shrugbit as its own page makes it. Without a cookie it carries no key (and a Shrugbit refuses it). Sent to
 * 127.0.0.1 with the own host as Host and Origin, the only place the key is taken; without the host it is refused too.
 */
export function ownerPost(to: { port: number; cookie?: string; host?: string }, route: string, body: unknown, timeoutMs: number): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: `http://${to.host ?? `localhost:${to.port}`}` };
  if (to.host) headers.Host = to.host;
  if (to.cookie) headers.Cookie = to.cookie;
  return localFetch(`http://127.0.0.1:${to.port}${route}`, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
}
