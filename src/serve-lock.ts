/**
 * One server per vault. Two Shrugbit processes serving the same folder would each keep their own picture of the vault in
 * memory (the unlock keys, the search index, the log's last entry) and overwrite each other's files. `serve` takes a
 * lock file in the vault folder before it listens and removes it when it stops.
 *
 * A lock left by a process that is gone (a forced quit, a power cut) is taken over. A process number can be reused by
 * an unrelated program after a restart, so a lock whose process is alive is only believed if Shrugbit actually answers on
 * the port the lock names, or if the lock is young: a server takes a few seconds to listen (a busy Mac more), and until
 * 2026-10-27 a second `serve` started at the same moment found the first one's lock, got no answer on its port yet,
 * judged it stale and removed it, so both served (19 of 20 tries, scripts/stress/concurrency.ts). The lock is also
 * written whole or not at all (a draft linked into place), so no process ever reads a half-written lock.
 *
 * Who holds it (2026-10-29): a lock names a random instance and the computer's name, and the server that holds it touches
 * it every 20 seconds. A process number alone said too little: two containers on one vault both run Shrugbit as process 1, so
 * the second read the first one's lock as its own and took it; and on a folder shared by two computers, the other
 * computer's process looked gone here. A lock from another computer (or container) is believed while it was touched in the
 * last two minutes; on this computer, an alive process whose lock is being touched is believed even when its port is
 * busy. A lock written before this (no instance) is judged as it always was.
 */
import { localFetch } from './net/local-fetch.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

export const LOCK_NAME = 'serve.lock';
/** A lock younger than this whose process is alive is believed even when nothing answers on its port yet. */
export const STARTING_MS = 60_000;

/** A lock touched within this long is believed, from this computer or another. */
export const FRESH_MS = 120_000;
/**
 * A lock stamped in the future (the other computer's clock is ahead, or this one stepped back) is still believed up to this far ahead:
 * clocks drift by minutes, a time zone mistake is up to 14 hours. Further ahead than a day is a bad stamp and counts as stale, so a
 * dead owner with a stamp in 2099 cannot hold a vault for ever. Before 2026-11-18 the limit was FRESH_MS, so a computer whose clock ran
 * ten minutes fast looked stale and a second server could start on the same vault.
 */
export const MAX_AHEAD_MS = 24 * 3_600_000;
/** How often the holder touches its lock. */
export const TOUCH_MS = 20_000;

interface LockInfo { pid: number; port: number; started: string; instance?: string; host?: string }

/** This process's own mark: never the process number, which another container or computer may share. */
const INSTANCE = randomBytes(16).toString('hex');
/** This computer, as a short hash: the lock only compares computers, and the vault folder never holds the computer's name. */
const hostNow = (): string => createHash('sha256').update(os.hostname()).digest('hex').slice(0, 16);
/** This computer's mark as a lock writes it, by its name now (secure/owner-call.ts compares it before it trusts a lock's process
 *  number). A computer can be renamed while Shrugbit runs (a new network): the holder writes its lock's mark again at its next touch. */
export const thisHost = (): string => hostNow();
const isMine = (held: LockInfo | null): boolean => !!held && (held.instance ? held.instance === INSTANCE : held.pid === process.pid);

function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

async function answersAsShrugbit(port: number): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 1500);
  try {
    const r = await localFetch(`http://127.0.0.1:${port}/`, { signal: ctl.signal, redirect: 'manual' });
    const text = await r.text();
    return /Shrugbit/.test(text) || String(r.headers.get('location') ?? '').includes('/login');
  } catch { return false; } finally { clearTimeout(t); }
}

function read(file: string): LockInfo | null {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as LockInfo;
    if (typeof j.pid !== 'number' || typeof j.port !== 'number') return null;
    if (j.instance !== undefined && typeof j.instance !== 'string') return null;
    if (j.host !== undefined && typeof j.host !== 'string') return null;
    return j;
  } catch { return null; }
}

/** Whether the lock was touched less than FRESH_MS ago (a time in the future, up to MAX_AHEAD_MS, counts as fresh: refusing is the safe side). */
function fresh(file: string, now = Date.now()): boolean {
  try { const age = now - fs.statSync(file).mtimeMs; return age < FRESH_MS && age > -MAX_AHEAD_MS; } catch { return false; }
}

/** Whether the lock was written less than STARTING_MS ago. A lock stamped in the future (a clock that stepped back) counts as young: refusing is the safe side. */
function young(file: string, now = Date.now()): boolean {
  try { const age = now - fs.statSync(file).mtimeMs; return age < STARTING_MS && age > -MAX_AHEAD_MS; } catch { return false; }
}

/** A disk with no hard links (exFAT, many shared drives): create it exclusively instead. One writer still wins. */
function takeLock(draft: string, file: string): void {
  try { fs.linkSync(draft, file); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== 'ENOTSUP' && code !== 'EPERM' && code !== 'ENOSYS') throw e;
    fs.writeFileSync(file, fs.readFileSync(draft), { flag: 'wx', mode: 0o600 });
  }
}

/** Removes a stale lock. A folder in its place goes only if empty; with anything in it, the person decides. */
function clearLock(file: string): void {
  try { fs.rmSync(file, { force: true }); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EISDIR' && (e as NodeJS.ErrnoException).code !== 'ERR_FS_EISDIR') throw e;
    try { fs.rmdirSync(file); } catch { throw new Error(`There is a folder at ${file}, where Shrugbit keeps its lock. Move it out of the vault folder, then start again.`); }
  }
}

export class AlreadyServing extends Error {
  constructor(public info: LockInfo, public starting = false, public elsewhere = false) {
    super(elsewhere
      ? `Shrugbit is already running for this vault on another computer or container (process ${info.pid} there). Two at once would damage the vault: quit that one first. If it stopped without closing, try again in two minutes.`
      : starting
        ? `Shrugbit is already starting for this vault (process ${info.pid}, port ${info.port}). Wait a moment, or quit that one first.`
        : `Shrugbit is already running for this vault (process ${info.pid}): open http://localhost:${info.port}. To start it again, quit that one first.`);
  }
}

/**
 * Take the vault's lock for this process, or throw AlreadyServing. Returns a release function (also run on exit).
 * `answers` is replaceable for tests.
 */
export async function acquireServeLock(root: string, port: number, answers: (port: number) => Promise<boolean> = answersAsShrugbit, touchMs = TOUCH_MS, onLost?: () => void): Promise<() => void> {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = path.join(root, LOCK_NAME);
  const mine: LockInfo = { pid: process.pid, port, started: new Date().toISOString(), instance: INSTANCE, host: hostNow() };
  // The draft is named as every temporary file (swept at the next start if this process is killed here; never backed up).
  const draft = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(draft, JSON.stringify(mine), { mode: 0o600 });
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      // One link wins when several start at once; every other process sees EEXIST and reads a whole lock.
      try { takeLock(draft, file); return releaseOf(file, touchMs, onLost); } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
      const held = read(file);
      if (held && !isMine(held)) {
        if (held.host && held.host !== hostNow()) {
          // Another computer or container: its process cannot be checked from here, only whether it keeps touching the lock.
          if (fresh(file)) throw new AlreadyServing(held, false, true);
        } else if (held.instance && held.pid === process.pid ? true : alive(held.pid)) {
          // Same number as this process but another instance: another container on this computer's name; believed as alive.
          if (await answers(held.port)) throw new AlreadyServing(held);
          if (young(file)) throw new AlreadyServing(held, true);
          if (held.instance && fresh(file)) throw new AlreadyServing(held);
        }
      }
      // Stale: its process is gone, or the number now belongs to something else and the lock is old enough that a real
      // Shrugbit would be answering; or the file is damaged. Replace it and try again.
      clearLock(file);
    }
    throw new Error('Could not take the vault lock: another process keeps replacing it. Try again in a moment.');
  } finally { fs.rmSync(draft, { force: true }); }
}

function releaseOf(file: string, touchMs: number, onLost?: () => void): () => void {
  let released = false;
  // Touch the lock while it is ours, so another computer or container sees a running server; never touch someone else's.
  const touch = setInterval(() => {
    try {
      const held = read(file);
      if (isMine(held)) {
        // Renamed since the lock was written: written again whole (a draft moved into place), still this process's own lock.
        if (held!.host !== hostNow()) { const draft = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`; fs.writeFileSync(draft, JSON.stringify({ ...held, host: hostNow() }), { mode: 0o600 }); fs.renameSync(draft, file); }
        const now = new Date(); fs.utimesSync(file, now, now);
      }
      // Another Shrugbit took this vault over: two writers would damage it, so this one stops (`shrugbit serve` says how).
      else if (held && !released) onLost?.();
    } catch { /* the next touch tries again */ }
  }, touchMs);
  touch.unref();
  const release = () => {
    if (released) return;
    released = true;
    clearInterval(touch);
    if (isMine(read(file))) fs.rmSync(file, { force: true });
  };
  process.once('exit', release);
  return release;
}
