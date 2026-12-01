/**
 * The access log, chained (2026-11-21, ledger item T40). Each read and download by an app, and each refused attempt that is recorded, is one line, and since
 * this date each line carries the fingerprint of the line before it, exactly as the log of what left this computer does: the same
 * code (sentinel/chain.ts), the same lock every Shrugbit process honours (so two apps reading at once in two processes cannot both
 * write entry 41), and the same anchor beside the log (`access-log.anchor`), so entries cut from its end are seen.
 *
 * A log written before this date has lines with no fingerprint. They are never rewritten. The first chained line is a marked starting
 * point (`access-chain-start`) that records how many unchained lines came before it and the fingerprint of all of them together, so
 * a line written before the chain began that is later edited, added or removed is seen too. Only the time of each earlier read is not
 * vouched for line by line: the starting point seals them as a whole, from the moment it was written.
 *
 * Kept out of ledger.ts, whose exports are pinned to the access log's two functions (tests/no-money.test.ts).
 */
import { anchorFile, appendChainedMany, readChain, sha256, type ChainEntry } from '../sentinel/chain.js';
import { readLinesInfo, readTextIfExists } from '../secure/vault-fs.js';
import { ensureHome } from '../home.js';
import type { AccessEntry } from './ledger.js';

/** The type of a chained line that records a read. */
export const ACCESS_TYPE = 'access';
/** The type of the chain's first entry: the marked starting point. */
export const START_TYPE = 'access-chain-start';
/**
 * The type of an entry written when an append found chained entries and no anchor (audit R4-AC-1). Every chained access log is
 * written with an anchor beside it from its first entry, so a missing one was deleted, or a stop came between an entry and its
 * anchor. Without this entry the append would write a fresh anchor over a log whose newest entries were cut along with the old one.
 */
export const NO_ANCHOR_TYPE = 'access-anchor-missing';

/** What the starting point records of the lines written before it. */
interface StartRecord { unchainedBefore: number; unchainedSha256: string; note: string }

const isEntryShape = (j: unknown): j is ChainEntry => !!j && typeof j === 'object' && !Array.isArray(j)
  && typeof (j as ChainEntry).seq === 'number' && typeof (j as ChainEntry).prev === 'string' && typeof (j as ChainEntry).h === 'string';

/** The fingerprint of the unchained lines, in order, as the log holds them (opened, in an encrypted vault). */
const sealOf = (lines: string[]) => sha256(lines.join('\n'));

/**
 * What one parsed line of the access log holds for a reader: a chained read's record, the line itself for a line written before
 * the chain (as every reader took it until now), or undefined for a chained line that records no read (the starting point).
 */
export function unchainAccess(j: unknown): unknown {
  if (!isEntryShape(j)) return j;
  return j.type === ACCESS_TYPE ? j.data : undefined;
}

/** Appends one read's line to the access log, chained; the first chained line of a log is preceded by its marked starting point. */
export function appendAccessChained(file: string, rec: AccessEntry): void {
  appendChainedMany<unknown>(file, [{ type: ACCESS_TYPE, data: rec }], new Date(), {
    // Under the log's lock, and only while the log holds no chained entry: every line in it was written before the chain.
    first: () => {
      const lines = readLinesInfo(file).lines;
      const start: StartRecord = { unchainedBefore: lines.length, unchainedSha256: sealOf(lines), note: 'the lines before this entry were written before the access log was chained' };
      return [{ type: START_TYPE, data: start }];
    },
    noAnchor: after => [{ type: NO_ANCHOR_TYPE, data: { after, note: 'the record of the newest entry was missing: entries cut from the end before this one could not be checked' } }],
  });
}

/**
 * Whether the access log is unchanged since it was written, for the Ledger page.
 * `reads`: chained reads. `since`: when the chain began. `days`: calendar days from then to its newest entry (1 on the first day).
 * `before`: unchained lines written before the chain began, sealed by its starting point. `brokenAt`: the first entry that does not
 * check out, with `reason` in plain words and `after`, the time of the last entry before it that does.
 */
export interface AccessChainStatus {
  ok: boolean; started: boolean; reads: number; entries: number; since: string | null; days: number; before: number;
  brokenAt: number | null; reason: string | null; after: string | null; torn: boolean; skipped: number;
}

export function accessChainStatus(root?: string): AccessChainStatus {
  const file = ensureHome(root).accessLog;
  // The chain first (it reads the anchor before the log), then the lines: an append landing in between only adds chained lines.
  const c = readChain<unknown>(file);
  const info = readLinesInfo(file);
  // Looked for after the log: the anchor is written after its entries, so a log that already shows an entry has its anchor by now.
  let anchorMissing = false;
  try { anchorMissing = readTextIfExists(anchorFile(file)) === null; } catch (e) { if ((e as { code?: string }).code === 'locked') throw e; }
  const before: string[] = [];
  let started = false;
  let lastSeq = 0;
  let outside: { after: number; count: number } | null = null;
  for (const line of info.lines) {
    let j: unknown;
    try { j = JSON.parse(line); } catch { if (!started) before.push(line); continue; }
    if (isEntryShape(j)) { started = true; lastSeq = j.seq; continue; }
    if (!started) { before.push(line); continue; }
    // A whole line after the chain began that is not part of it: added by hand, or by a version of Shrugbit from before the chain.
    // A piece that does not parse is a write cut off by a stop, which the chain runs across (counted in `skipped`).
    if (outside) outside.count++; else outside = { after: lastSeq, count: 1 };
  }
  const breaks: Array<{ at: number; reason: string }> = [];
  if (!c.ok && c.brokenAt !== null) breaks.push({ at: c.brokenAt, reason: c.reason ?? 'the chain does not check out' });
  const first = c.entries[0];
  if (first && first.seq === 1) {
    const s = first.data as Partial<StartRecord> | null;
    if (first.type !== START_TYPE || !s || typeof s !== 'object') breaks.push({ at: 1, reason: 'the chain\'s marked starting point is missing' });
    else if (s.unchainedBefore !== before.length || s.unchainedSha256 !== sealOf(before)) {
      breaks.push({ at: 1, reason: `a line written before the chain began was changed, added or removed (the starting point sealed ${s.unchainedBefore} such line${s.unchainedBefore === 1 ? '' : 's'}; the log now holds ${before.length})` });
    }
  }
  for (const e of c.entries) if (e.type === NO_ANCHOR_TYPE) breaks.push({ at: e.seq, reason: `the record of the newest entry was missing when entry ${e.seq} was written, so entries cut from the end before it cannot be ruled out (the record was deleted, or a stop came between an entry and its record)` });
  if (c.entries.length && anchorMissing) breaks.push({ at: (c.entries.at(-1)?.seq ?? 0) + 1, reason: 'the record of the newest entry (access-log.anchor) is missing, so entries cut from the end of the log cannot be ruled out' });
  if (outside) breaks.push({ at: outside.after + 1, reason: `${outside.count} line${outside.count === 1 ? ' was' : 's were'} added after entry ${outside.after} without being chained` });
  const b = breaks.sort((x, y) => x.at - y.at)[0] ?? null;
  const since = first?.type === START_TYPE ? first.ts : first?.ts ?? null;
  const newest = c.entries.at(-1)?.ts ?? null;
  const span = since && newest ? Date.parse(newest) - Date.parse(since) : NaN;
  const after = b ? c.entries.filter(e => e.seq < b.at).at(-1)?.ts ?? null : null;
  return {
    ok: !b, started: c.entries.length > 0, reads: c.entries.filter(e => e.type === ACCESS_TYPE).length, entries: c.entries.length,
    since, days: Number.isFinite(span) ? Math.floor(Math.max(0, span) / 86_400_000) + 1 : 0, before: before.length,
    // readChain counts every line that is not an entry as a piece it runs across; the unchained lines are counted above instead.
    brokenAt: b?.at ?? null, reason: b?.reason ?? null, after, torn: c.torn, skipped: Math.max(0, c.skipped - before.length - (outside?.count ?? 0)),
  };
}
