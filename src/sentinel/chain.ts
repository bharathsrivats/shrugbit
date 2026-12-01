/**
 * Append-only logs where every entry carries the hash of the one before it. Editing, deleting or
 * reordering any entry breaks the chain from that point, and readChain says where.
 *
 * Each log also has an anchor beside it (`egress.jsonl` has `egress.anchor`): the number and hash of the newest entry,
 * rewritten after every append (sealed like every file in an encrypted vault). The chain alone cannot tell a log whose
 * newest entries were deleted from one that simply ended there; the anchor can (S6-3, 2026-10-27). It is written after
 * the entry, so a stop between the two leaves it one entry behind, which is not a break; and it is read before the log,
 * so an append landing while a reader looks is never mistaken for a removal. A log written before anchors existed has
 * none: it is read as before, and its first append writes one. A missing anchor cannot be told from that, so deleting
 * the anchor together with the newest entries is not detected (an older copy of the anchor put back is not either).
 *
 * The anchor also holds the log's length in bytes after that entry, and a checksum of its own three values. An append, holding
 * the log's lock, trusts it when the log is exactly that long and the log's last line is the entry it names, with a valid hash:
 * then the next entry links to it without reading the rest of the log, so the time the lock is held does not grow with the
 * log's length. Before, every append after another process had written re-checked the whole chain under the lock (473 ms at
 * 100,000 entries on this computer, benchmark section 54), and on a loaded computer waiting appends queued behind those holds
 * past the lock's five seconds, so an app's read was refused. Any mismatch (no anchor, a damaged one, a log of another length,
 * a last line that is not the entry named) falls back to checking the whole chain once, as before, and the next anchor is
 * written from that. Readers take no lock: every reader checks the whole chain it reads, as before (readChain).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { appendLines, markVaultHeld, physicalPath, readLastLine, readLinesInfo, readTextIfExists, vaultHeld, writeText } from '../secure/vault-fs.js';

export interface ChainEntry<T = unknown> { seq: number; ts: string; type: string; data: T; prev: string; h: string }
export const GENESIS = '0'.repeat(64);

import { canonical, sha256 } from './canon.js';
export { canonical, sha256 };
const digest = (e: Omit<ChainEntry, 'h'>) => sha256(canonical({ seq: e.seq, ts: e.ts, type: e.type, data: e.data, prev: e.prev }));
/** An entry's chain hash, for checking an exported copy of a log (demand/rewards-statement.ts). */
export const entryDigest = digest;

const tails = new Map<string, { seq: number; h: string; bytes: number; anchor: string | null }>();
/** The anchor file as the disk describes it (which file, its size and time), without opening it: an on-access scanner reads a
 * file just replaced before an open returns, and `stat` is not intercepted. Null when there is none. */
const anchorStamp = (file: string): string | null => {
  try { const st = fs.statSync(physicalPath(anchorFile(file))); return `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}`; } catch { return null; }
};
const size = (file: string) => { try { return fs.statSync(file).size; } catch { return 0; } };

/**
 * `torn`: the last line is the start of an entry that was never finished (the process stopped mid-write); it is not
 * counted and is not tampering. `skipped`: unreadable pieces the chain runs straight across. Neither can hide a change:
 * a finished entry that was altered, removed or replaced breaks the link from the entry after it.
 */
export interface ChainCheck<T = unknown> { entries: Array<ChainEntry<T>>; ok: boolean; brokenAt: number | null; reason: string | null; torn: boolean; skipped: number }

/** The record of a log's newest entry; `bytes`, the log's length right after it (absent in anchors written before 2026-11-15). */
interface Anchor { seq: number; h: string; bytes?: number }
const anchorSum = (seq: number, h: string, bytes: number) => sha256(canonical({ seq, h, bytes })).slice(0, 16);
/** Where a log's anchor lives: `egress.jsonl` keeps it in `egress.anchor` (named so a backup reads it before the log). */
export const anchorFile = (file: string): string => `${file.replace(/\.jsonl$/, '')}.anchor`;

/*
 * The egress log's anchor is recorded in vault.json once written (LOG-5, 2026-11-28), as the sorting decisions are (vaultHeld):
 * cutting the newest entries and deleting egress.anchor with them used to read as a log from before anchors, a whole chain.
 * Where vault.json says the anchor existed, a missing one is a break, and the next append writes a marked entry first so the
 * fresh anchor cannot hide the cut (as the access log does, connect/access-chain.ts NO_ANCHOR_TYPE). A vault with no vault.json
 * (plain, never encrypted) records nothing, and a missing anchor there still reads as a log from before anchors (stated limit).
 */
export const EGRESS_NO_ANCHOR_TYPE = 'egress-anchor-missing';
const EGRESS_HELD = 'egress-anchor';
const egressRootOf = (file: string): string | null => path.basename(file) === 'egress.jsonl' && path.basename(path.dirname(file)) === 'sentinel' ? path.dirname(path.dirname(file)) : null;
const egressAnchorHeld = (file: string): boolean => { const r = egressRootOf(file); try { return r !== null && vaultHeld(r, EGRESS_HELD); } catch { return false; } };

/** The anchor, null when there is none (a log from before anchors), 'unreadable' when it is damaged. A locked vault throws. */
function readAnchor(file: string): Anchor | null | 'unreadable' {
  let raw: string | null;
  try { raw = readTextIfExists(anchorFile(file)); } catch (e) {
    if ((e as { code?: string }).code === 'locked') throw e;
    return 'unreadable';
  }
  if (raw === null) return null;
  try {
    const j = JSON.parse(raw) as { v?: unknown; seq?: unknown; h?: unknown; bytes?: unknown; c?: unknown };
    if (j.v === 1 && typeof j.seq === 'number' && Number.isSafeInteger(j.seq) && j.seq >= 0 && typeof j.h === 'string' && /^[0-9a-f]{64}$/.test(j.h)) {
      // An anchor from before the length was kept has neither field. One with either must have both, and its checksum must
      // match: a damaged length is never used.
      if (j.bytes === undefined && j.c === undefined) return { seq: j.seq, h: j.h };
      if (typeof j.bytes === 'number' && Number.isSafeInteger(j.bytes) && j.bytes >= 0 && j.c === anchorSum(j.seq, j.h, j.bytes)) return { seq: j.seq, h: j.h, bytes: j.bytes };
    }
  } catch { /* judged below */ }
  return 'unreadable';
}

/** Whether the log ends where its anchor says: null when it does (or there is no anchor), else where and why not. */
function anchorBreak<T>(entries: Array<ChainEntry<T>>, anchor: Anchor | null | 'unreadable'): { at: number; reason: string } | null {
  const last = entries.at(-1)?.seq ?? 0;
  if (anchor === null) return null;
  if (anchor === 'unreadable') return { at: last + 1, reason: `the record of the newest entry cannot be read, so entries after entry ${last} cannot be checked` };
  if (anchor.seq > last) return { at: last + 1, reason: anchor.seq === last + 1 ? `entry ${last + 1} is missing from the end of the log` : `entries ${last + 1} to ${anchor.seq} are missing from the end of the log` };
  if (anchor.seq > 0 && entries.find(e => e.seq === anchor.seq)?.h !== anchor.h) return { at: anchor.seq, reason: `entry ${anchor.seq} was changed after it was written` };
  return null;
}

const isEntry = (e: unknown): e is ChainEntry => !!e && typeof e === 'object' && typeof (e as ChainEntry).seq === 'number'
  && typeof (e as ChainEntry).prev === 'string' && typeof (e as ChainEntry).h === 'string';

export function readChain<T = unknown>(file: string): ChainCheck<T> {
  const { anchor: _anchor, ...check } = inspectChain<T>(file);
  return check;
}

function inspectChain<T>(file: string): ChainCheck<T> & { anchor: Anchor | null | 'unreadable' } {
  // The anchor first: it is written after its entry, so read in this order it is never ahead of a log being appended to.
  const anchor = readAnchor(file);
  const before = size(file);
  const entries: Array<ChainEntry<T>> = [];
  let prev = GENESIS;
  let expect = 1;
  let brokenAt: number | null = null;
  let reason: string | null = null;
  let skipped = 0;
  let lastUnreadable = false;
  const info = readLinesInfo(file);
  for (const line of info.lines) {
    let e: ChainEntry<T>;
    // An unreadable line is judged by what follows it: if the next entry links to the one before the piece, the piece
    // was never part of the chain (a write cut off by a crash). If it was a real entry, the link breaks below.
    try { const j = JSON.parse(line) as unknown; if (!isEntry(j)) throw new Error('not an entry'); e = j as ChainEntry<T>; } catch { skipped++; lastUnreadable = true; continue; }
    lastUnreadable = false;
    if (brokenAt === null) {
      if (e.seq !== expect) { brokenAt = expect; reason = e.seq > expect ? `entries ${expect} to ${e.seq - 1} are missing` : `entry ${e.seq} is out of order`; }
      else if (e.prev !== prev) { brokenAt = e.seq; reason = `entry ${e.seq} does not follow entry ${e.seq - 1}`; }
      else if (digest(e) !== e.h) { brokenAt = e.seq; reason = `entry ${e.seq} was changed after it was written`; }
    }
    entries.push(e);
    prev = e.h;
    expect = e.seq + 1;
  }
  // Entries removed from the end leave a chain that is whole up to where it stops: only the anchor shows it (S6-3).
  const end = brokenAt === null ? anchorBreak(entries, anchor) : null;
  if (end) { brokenAt = end.at; reason = end.reason; }
  if (egressRootOf(file) !== null) {
    const marked = entries.find(e => e.type === EGRESS_NO_ANCHOR_TYPE);
    const gone = anchor === null && entries.length > 0 && egressAnchorHeld(file) ? (entries.at(-1)?.seq ?? 0) + 1 : null;
    const at = Math.min(marked?.seq ?? Infinity, gone ?? Infinity);
    if (Number.isFinite(at) && (brokenAt === null || at < brokenAt)) {
      brokenAt = at;
      reason = at === marked?.seq
        ? `the record of the newest entry was missing when entry ${at} was written, so entries cut from the end before it cannot be ruled out`
        : 'the record of the newest entry (egress.anchor) is missing, so entries cut from the end of the log cannot be ruled out';
    }
  }
  // Cut off: the file does not end with a newline and its last line could not be read (parsed here, or opened when sealed).
  const cut = !info.endsCleanly && (lastUnreadable || info.lastDropped);
  // A cut-off end that another process is still writing is an append in flight, not a stop mid-write: the log grew while it
  // was read, or another live process holds its lock. It is left out like a torn line, and not reported as one. This changes
  // only that flag: a finished entry that is missing still breaks the chain or the anchor check above.
  const inFlight = cut && (size(file) !== before || writerHolds(`${file}.lock`));
  const unreadable = skipped + info.dropped;
  return { entries, ok: brokenAt === null, brokenAt, reason, torn: cut && !inFlight, skipped: cut ? unreadable - 1 : unreadable, anchor };
}

/** Whether another running Shrugbit process holds this lock now (read, never taken). */
function writerHolds(lock: string): boolean {
  let text: string;
  try { text = fs.readFileSync(lock, 'utf8'); } catch { return false; }
  const pid = Number(text.trim().split(':')[0]);
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
}

/**
 * The newest entry as its anchor records it, trusted only when the log is exactly as long as the anchor says and its last line
 * is that very entry with a valid hash; else null, and the caller checks the whole chain. Reads the anchor and the end of the
 * log, whatever the log's length.
 */
function committedTail(file: string, bytes: number, a: Anchor | null | 'unreadable'): { seq: number; h: string; bytes: number } | null {
  if (bytes === 0 || !a || a === 'unreadable' || a.bytes !== bytes) return null;
  const last = readLastLine(file);
  if (last.line === null || last.size !== bytes) return null;
  let e: unknown;
  try { e = JSON.parse(last.line); } catch { return null; }
  if (!isEntry(e) || e.seq !== a.seq || e.h !== a.h || digest(e) !== e.h) return null;
  return { seq: e.seq, h: e.h, bytes };
}

/**
 * How appends found the newest entry, in this process: from memory (this process wrote last), from the anchor (another process
 * wrote last), or by checking the whole chain (no usable anchor), with that check's time. Numbers only, in memory, never written.
 */
export interface ChainCounter { appends: number; fromMemory: number; fromAnchor: number; fullChecks: number; fullMs: number; maxFullMs: number }
const chainCounter: ChainCounter = { appends: 0, fromMemory: 0, fromAnchor: 0, fullChecks: 0, fullMs: 0, maxFullMs: 0 };
export function chainStats(): ChainCounter { return { ...chainCounter }; }
export function resetChainStats(): void { for (const k of Object.keys(chainCounter) as Array<keyof ChainCounter>) chainCounter[k] = 0; }

export function appendChained<T>(file: string, type: string, data: T, now = new Date()): ChainEntry<T> {
  return appendChainedMany(file, [{ type, data }], now)[0];
}

/**
 * Several entries in order, under one hold of the lock (the sort records a batch of notes at once).
 *
 * `first`, when given, is asked for the entries that open the chain, under the same hold of the lock, only when the log holds no
 * entry yet (an empty log, or one written before it was chained): the access log opens with a marked starting point that seals
 * the unchained lines before it (src/connect/access-chain.ts). Two processes appending at once can never both open it.
 *
 * `noAnchor`, when given, is asked for entries to write first, under the same hold, when the log holds entries but no anchor: the
 * access log records that its anchor was missing, so the fresh anchor this append writes cannot hide entries cut from its end
 * (audit R4-AC-1, 2026-11-21). The egress log passes neither and behaves as before.
 */
export function appendChainedMany<T>(file: string, items: Array<{ type: string; data: T }>, now = new Date(), opts: { first?: () => Array<{ type: string; data: T }>; noAnchor?: (lastSeq: number) => Array<{ type: string; data: T }> } = {}): Array<ChainEntry<T>> {
  // Read the last entry and append the next as one step for every Shrugbit process: the stdio server beside the app, or a
  // command line, wrote the same number in between (52 duplicates in 100 reads at once, found by the life simulator).
  return withFileLock(`${file}.lock`, () => {
    chainCounter.appends++;
    const mem = tails.get(file);
    const now0 = size(file);
    let tail: { seq: number; h: string; bytes: number } | null = null;
    let anchorless = false;
    // What this process wrote last is used only while the log and its anchor file are both still exactly as it left them (same
    // length; the same anchor file, size and time): an anchor changed by anything else (set ahead of the log, put back from an
    // older copy, written by another process) is read and judged below, never written over unread.
    if (mem && mem.bytes === now0 && mem.anchor !== null && mem.anchor === anchorStamp(file)) { tail = mem; chainCounter.fromMemory++; }
    else if ((tail = committedTail(file, now0, readAnchor(file)))) chainCounter.fromAnchor++;
    else {
      const t0 = performance.now();
      const c = inspectChain(file);
      const last = c.entries.at(-1);
      tail = { seq: last?.seq ?? 0, h: last?.h ?? GENESIS, bytes: size(file) };
      // The log does not end where its anchor says (entries removed from its end, or replaced): carry on from the anchor,
      // so the gap stays in the chain for every later check instead of being written over by the next entry.
      const a = c.anchor;
      if (a && a !== 'unreadable' && anchorBreak(c.entries, a)) tail = { seq: a.seq, h: a.h, bytes: tail.bytes };
      anchorless = a === null && c.entries.length > 0;
      const ms = performance.now() - t0;
      chainCounter.fullChecks++; chainCounter.fullMs += ms; chainCounter.maxFullMs = Math.max(chainCounter.maxFullMs, ms);
    }
    const out: Array<ChainEntry<T>> = [];
    let prev = tail;
    const egressCut = anchorless && !opts.noAnchor && egressAnchorHeld(file)
      ? [{ type: EGRESS_NO_ANCHOR_TYPE, data: { after: tail.seq, note: 'the record of the newest entry was missing: entries cut from the end before this one could not be checked' } as unknown as T }] : [];
    const opening = tail.seq === 0 && opts.first ? opts.first() : anchorless && opts.noAnchor ? opts.noAnchor(tail.seq) : egressCut;
    for (const { type, data } of [...opening, ...items]) {
      const base = { seq: prev.seq + 1, ts: now.toISOString(), type, data, prev: prev.h };
      const entry: ChainEntry<T> = { ...base, h: digest(base) };
      out.push(entry);
      prev = { seq: entry.seq, h: entry.h, bytes: 0 };
    }
    appendLines(file, out.map(e => JSON.stringify(e)));
    // The anchor after the entries, never before: a stop in between leaves it behind the log, which is not a break. One
    // small whole-file write, not flushed to the drive (the log lines are not either). If it fails, the entries stand and
    // the anchor stays behind: the check of the newest entries is weaker until the next append, never wrong.
    // The length is the log's size right after these entries, read while the lock is still held, so no other entry is in it.
    const bytes = size(file);
    let written = false;
    try { writeText(anchorFile(file), JSON.stringify({ v: 1, seq: prev.seq, h: prev.h, bytes, c: anchorSum(prev.seq, prev.h, bytes) }), { durable: false }); written = true; } catch { /* see above */ }
    // Recorded once, after the first anchor (LOG-5): from then on a missing egress.anchor is a cut, never a log from before anchors.
    const er = egressRootOf(file);
    if (written && er !== null) { try { markVaultHeld(er, EGRESS_HELD); } catch { /* the entries stand; recorded at the next append */ } }
    // Remembered only with the anchor just written: if that write failed, the next append reads the log's end again.
    tails.set(file, { seq: prev.seq, h: prev.h, bytes, anchor: written ? anchorStamp(file) : null });
    return out.slice(opening.length);
  });
}

const pause = new Int32Array(new SharedArrayBuffer(4));

/**
 * Counters of every lock taken in this process, by lock name (the file's base name: `egress.jsonl.lock`, `grants.json.lock`;
 * a Guard guess file is counted as `guesses.json.lock`, so no tool server name is kept). Numbers and milliseconds only, in
 * memory, never written anywhere and never sent: they let a benchmark or a test say how long a read waited for the log and
 * whether a refusal was a lock that could not be taken. They change nothing the lock does.
 */
export interface LockCounter { taken: number; retries: number; waitMs: number; maxWaitMs: number; holdMs: number; maxHoldMs: number; staleTaken: number; busy: number; waitsOver1s: number }
const lockCounters = new Map<string, LockCounter>();
const counterOf = (lock: string): LockCounter => {
  const name = path.basename(lock).replace(/^guesses-.*\.json\.lock$/, 'guesses.json.lock');
  let c = lockCounters.get(name);
  if (!c) { c = { taken: 0, retries: 0, waitMs: 0, maxWaitMs: 0, holdMs: 0, maxHoldMs: 0, staleTaken: 0, busy: 0, waitsOver1s: 0 }; lockCounters.set(name, c); }
  return c;
};
/** A copy of the counters since the process started or since the last reset. */
export function lockStats(): Record<string, LockCounter> { return Object.fromEntries([...lockCounters].map(([k, v]) => [k, { ...v }])); }
export function resetLockStats(): void { lockCounters.clear(); }

/**
 * The locks this process holds now, by their mark: one list for the whole process, so copies of this module loaded apart see each other's.
 * No Shrugbit code takes a lock from a worker thread, which would have a list of its own.
 */
const HELD = Symbol.for('shrugbit.locks-held');
const heldNow = (): Set<string> => ((globalThis as Record<symbol, unknown>)[HELD] ??= new Set<string>()) as Set<string>;

/**
 * Where this process's number means one process: this computer, or this container (2026-11-29, referee on 1f3b6735). On the server kit
 * Shrugbit is always process 1, so a lock left by a kill named the number of the server started after it, and was never stale: later
 * "keep private", passkey and chest changes failed. A mark of the same place and number that this process does not hold is one of a process
 * that has ended. Two containers are two places even with one hostname (the kit's network_mode is host, and `docker compose run` starts a
 * second process 1 on the same vault): the container's own id, which a restart keeps. Outside Docker and Podman, Linux's number space and
 * boot. Not known: an empty place, whose locks are never judged this way.
 */
export function lockPlace(platform: string = process.platform, readFile: (f: string) => string = f => fs.readFileSync(f, 'utf8'), readLink: (f: string) => string = f => fs.readlinkSync(f)): string {
  let id = '';
  try {
    if (platform === 'linux') {
      const c = /\/(?:overlay-)?containers\/([0-9a-f]{64})\/(?:userdata\/)?(?:hostname|resolv\.conf|hosts)\s/.exec(readFile('/proc/self/mountinfo'));
      id = c ? `container ${c[1]}` : `${readLink('/proc/self/ns/pid')} ${readFile('/proc/sys/kernel/random/boot_id').trim()}`;
    } else id = `computer ${os.hostname()}`;
  } catch { return ''; }
  return createHash('sha256').update(`shrugbit-lock-place-v1\u0000${id}`).digest('hex').slice(0, 16);
}
let placeHere: string | null = null;
const place = () => (placeHere ??= lockPlace());

/**
 * Run `fn` while holding a lock file every Shrugbit process honours (created exclusively, holding the holder's process id,
 * removed after). A lock whose holder no longer runs (a process killed mid-append; found by the crash test) is taken over
 * at once; one older than 10 s is taken over in any case. Not taken within 5 s: an error, so the caller fails closed (an
 * app's read whose log line cannot be written is not served).
 */
export function withFileLock<R>(lock: string, fn: () => R, busy = 'the log is busy in another Shrugbit process; try again'): R {
  const t0 = Date.now();
  // The log's folder may not exist yet: its first entry creates it, as before the lock.
  fs.mkdirSync(path.dirname(lock), { recursive: true, mode: 0o700 });
  // This holder's mark: its process and a fresh token. The lock appears with the mark already in it (a hard link to a
  // file holding it), so no other process ever sees an empty lock, and a holder never removes a lock that is not its own.
  const here = place();
  const mine = `${process.pid}:${randomBytes(8).toString('hex')}${here ? `:${here}` : ''}`;
  // Named as every temporary file is (name.tmp-<process>-<hex>): left by a process killed at this moment, it is swept at the
  // next start, and no backup or encryption pass takes it for a vault file (a backup made under load listed one as damaged,
  // and a draft left by a kill was never removed; scripts/stress/concurrency.ts, 2026-10-27).
  const draft = `${lock}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(draft, mine, { mode: 0o600 });
  // The lock is this very file once linked: at release it is recognised by its file number, not by reading it back. Opening
  // a file just made makes an on-access antivirus read it first: about 1 ms of every append here (2026-10-27,
  // scripts/stress/). A lock another process put in its place is another file, with another number.
  let made: fs.Stats;
  try { made = fs.statSync(draft); } catch (e) { fs.rmSync(draft, { force: true }); throw e; }
  const count = counterOf(lock);
  const w0 = performance.now();
  heldNow().add(mine); // before the lock can appear, and until after it is gone
  let taken = false;
  try {
    for (let wait = 1; ; wait = Math.min(wait * 2, 8)) {
      try { fs.linkSync(draft, lock); break; } catch (e) {
        // A disk with no hard links (exFAT, many shared drives): created exclusively instead, and known by its own file number.
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOTSUP' || code === 'EPERM' || code === 'ENOSYS') {
          try { fs.writeFileSync(lock, mine, { flag: 'wx', mode: 0o600 }); made = fs.statSync(lock); break; } catch (e2) { if ((e2 as NodeJS.ErrnoException).code !== 'EEXIST') throw e2; }
        } else if (code !== 'EEXIST') throw e;
        count.retries++;
        const seen = stale(lock);
        // Every way round this loop counts against the 5 s limit (green audit A5-2, 2026-11-28): a lock that could not be judged
        // (a folder, an unreadable file, a link to nothing) read as "released" on every turn, so the loop never ended, panic never
        // returned and the app it was meant to stop kept reading. Now it waits out the limit and throws: the write does not happen.
        const over = Date.now() - t0 > 5_000;
        if (seen === 'gone' && !over) continue; // released between two looks: try again at once, removing nothing
        // Taken over only if it is still the very lock judged stale (same holder mark, same time).
        if (seen && seen !== 'gone' && sameLock(lock, seen)) { count.staleTaken++; fs.rmSync(lock, { force: true }); continue; }
        if (over) {
          count.busy++;
          const bad = unjudgeable(lock);
          throw new Error(bad ? `${busy} (its lock file ${lock} ${bad}: if no Shrugbit is running, remove it and try again)` : busy);
        }
        Atomics.wait(pause, 0, 0, wait + Math.random() * wait);
      }
    }
    taken = true;
  } finally {
    if (!taken) heldNow().delete(mine);
    try { fs.rmSync(draft, { force: true }); } catch (e) {
      // As before this throws; the lock just taken then goes unheld, so it must not count as held by this process.
      heldNow().delete(mine);
      throw e;
    }
  }
  const waited = performance.now() - w0;
  count.taken++; count.waitMs += waited; count.maxWaitMs = Math.max(count.maxWaitMs, waited); if (waited > 1_000) count.waitsOver1s++;
  const h0 = performance.now();
  try { return fn(); } finally {
    const held = performance.now() - h0;
    count.holdMs += held; count.maxHoldMs = Math.max(count.maxHoldMs, held);
    if (isMine(lock, made)) { try { fs.rmSync(lock, { force: true }); } catch { /* already gone */ } }
    heldNow().delete(mine); // a lock that could not be removed is now nobody's
  }
}

const isMine = (lock: string, made: fs.Stats) => { try { const st = fs.statSync(lock); return st.ino === made.ino && st.dev === made.dev; } catch { return false; } };

/** Why a lock that is there cannot be judged, in plain words, or null when it is an ordinary lock file (A5-2). */
export function unjudgeable(lock: string): string | null {
  let l: fs.Stats;
  try { l = fs.lstatSync(lock); } catch { return null; }
  if (l.isSymbolicLink()) { try { fs.statSync(lock); } catch { return 'is a link to nothing'; } }
  try { if (fs.statSync(lock).isDirectory()) return 'is a folder'; } catch { return 'cannot be read'; }
  try { fs.readFileSync(lock); return null; } catch { return 'cannot be read'; }
}

type Mark = { text: string; mtimeMs: number };
const readMark = (lock: string): string | null => { try { return fs.readFileSync(lock, 'utf8'); } catch { return null; } };
const sameLock = (lock: string, seen: Mark) => { try { return fs.statSync(lock).mtimeMs === seen.mtimeMs && readMark(lock) === seen.text; } catch { return false; } };

/**
 * A lock left behind: its holder's process has ended. Returns what was seen of it when stale, null when it is live, and
 * 'gone' when it was released between two looks. A lock whose holder is running is never taken, however old it looks:
 * judging age by the clock against the file's time took live locks from a process whose clock differed (the life
 * simulator runs days ahead), and two writers then numbered the same entry (2026-10-03). Only a lock with no readable
 * holder (never written by this version) is judged by age. Before 2026-10-03 a lock released between two looks counted as
 * stale too, and the waiter removed whichever lock was there by then: eight processes wrote 53 duplicate numbers.
 */
function stale(lock: string): Mark | null | 'gone' {
  let st: fs.Stats;
  let text: string;
  try { st = fs.statSync(lock); text = fs.readFileSync(lock, 'utf8'); } catch (e) {
    // Released only when nothing at all is at that name. A link to nothing (stat says ENOENT while the link is there), a folder or a
    // file this process cannot read is a lock that cannot be judged: never taken over, never "released" (A5-2).
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return null;
    try { fs.lstatSync(lock); return null; } catch { return 'gone'; }
  }
  const seen = { text, mtimeMs: st.mtimeMs };
  const pid = Number(text.trim().split(':')[0]);
  if (!Number.isInteger(pid) || pid <= 0) return Date.now() - st.mtimeMs > 10_000 ? seen : null;
  // This process's own number, from this very place: held by this process, or left by one that had the number before it. Any other mark
  // with this number (another container's, another computer's, a build's from before 2026-11-29) cannot be judged and is never taken.
  if (pid === process.pid) { const mark = text.trim(), p = mark.split(':')[2]; return p && p === place() && !heldNow().has(mark) ? seen : null; }
  try { process.kill(pid, 0); return null; } catch (err) { return (err as NodeJS.ErrnoException).code === 'ESRCH' ? seen : null; }
}
