/**
 * The standby server's own record of every read, and how the Mac takes it back (2026-11-20, `docs/STANDBY.md`, D-STANDBY-3).
 *
 * On the server: one chained entry per answer or refusal, in the same shape as the Mac's chained logs (seq, ts, type, data, prev, h,
 * with h = sha256 of the canonical entry: `sentinel/chain.ts`), each line sealed under the pack key, so the server's disk shows no app,
 * tool or note id. An anchor beside it (sealed too) records the newest entry, so entries cut from the end are seen.
 *
 * On the Mac: `mergeServerLog` opens the lines, checks the whole chain and its anchor, checks that it continues exactly from the last
 * entry already taken back, and only then copies the new entries into the Mac's own chained log `standby/reads.jsonl`, as one stretch
 * labelled "read while the Mac was off", and into the access log the Ledger shows (same label). A chain that does not check is not
 * taken back as if it were whole: the Mac records that it was broken, where, and why, and imports nothing from it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { canonical, sha256 } from '../sentinel/canon.js';
import { appendChainedMany, readChain, GENESIS, type ChainEntry } from '../sentinel/chain.js';
import { appendAccess, type AccessEntry } from '../connect/ledger.js';
import { ensureHome } from '../home.js';
import { openLogLine, sealLogLine } from './seal.js';

export const LOG_FILE = 'standby-log.jsonl';
export const ANCHOR_FILE = 'standby-log.anchor';
export const OFF_LABEL = 'read while the Mac was off';

export interface StandbyRead {
  slot: string;
  vendor: string;
  tool: string;
  ids: string[];
  bytes: number;
  outcome: AccessEntry['outcome'];
  /** The copy (pack) the answer came from. */
  copy: number;
  detail?: string;
}

const digest = (e: Omit<ChainEntry, 'h'>) => sha256(canonical({ seq: e.seq, ts: e.ts, type: e.type, data: e.data, prev: e.prev }));

export interface ChainVerdict { entries: Array<ChainEntry<StandbyRead>>; ok: boolean; reason: string | null }

/** Checks a list of opened entries: numbers in order from 1, each linked to the one before, none changed, and the anchor matches. */
export function checkEntries(lines: Array<string | null>, anchor: { seq: number; h: string } | null): ChainVerdict {
  const entries: Array<ChainEntry<StandbyRead>> = [];
  let prev = GENESIS;
  let expect = 1;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const last = i === lines.length - 1;
    if (raw === null) {
      // A last line that does not open is a write cut off by a stop; anywhere else it is a removed or changed entry.
      if (last) break;
      return { entries, ok: false, reason: `line ${i + 1} of the server's log does not open` };
    }
    let e: ChainEntry<StandbyRead>;
    try { e = JSON.parse(raw) as ChainEntry<StandbyRead>; } catch { return { entries, ok: false, reason: `line ${i + 1} of the server's log is not an entry` }; }
    if (e.seq !== expect) return { entries, ok: false, reason: e.seq > expect ? `entries ${expect} to ${e.seq - 1} are missing` : `entry ${e.seq} is out of order` };
    if (e.prev !== prev) return { entries, ok: false, reason: `entry ${e.seq} does not follow entry ${e.seq - 1}` };
    if (digest(e) !== e.h) return { entries, ok: false, reason: `entry ${e.seq} was changed after it was written` };
    entries.push(e);
    prev = e.h;
    expect++;
  }
  const lastSeq = entries.at(-1)?.seq ?? 0;
  // AUD21-8 (2026-11-21): the server writes the anchor after every entry, so a log with entries and no anchor lost it; without this,
  // removing the anchor together with the last lines hid the cut.
  if (!anchor && entries.length > 0) return { entries, ok: false, reason: 'the record of the newest entry of the server\'s log is missing, so entries cut from its end could not be seen' };
  if (anchor) {
    if (anchor.seq > lastSeq) return { entries, ok: false, reason: `entries ${lastSeq + 1} to ${anchor.seq} are missing from the end of the server's log` };
    if (anchor.seq > 0 && entries[anchor.seq - 1]?.h !== anchor.h) return { entries, ok: false, reason: `entry ${anchor.seq} was changed after it was written` };
  }
  return { entries, ok: true, reason: null };
}

/** The server side: appends to the sealed chain. Holds the tail in memory; `open` reads and checks what is already there. */
export class ServerLog {
  private tail: { seq: number; h: string } = { seq: 0, h: GENESIS };
  constructor(private dir: string, private key: () => Uint8Array | null, private now: () => Date) {}

  /** Reads the existing log with the key. A log that does not check stops the opening: reads are never served unlogged. */
  open(): void {
    const key = this.key();
    if (!key) throw new Error('Standby is locked.');
    const { lines, anchor } = readSealed(this.dir, key);
    const v = checkEntries(lines, anchor);
    if (!v.ok) throw new Error(`The standby server's log does not check (${v.reason}). Reads stay stopped until the Mac takes the log back.`);
    const last = v.entries.at(-1);
    this.tail = last ? { seq: last.seq, h: last.h } : { seq: 0, h: GENESIS };
  }

  /** Writes one entry (line, then anchor). A write that fails throws, and the caller sends nothing. */
  append(data: StandbyRead): ChainEntry<StandbyRead> {
    const key = this.key();
    if (!key) throw new Error('Standby is locked.');
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    // The Mac moved the log aside (reset after a break): a new chain starts. A log removed by anyone else is caught on the Mac,
    // which finds its last taken-back entry missing.
    if (!fs.existsSync(path.join(this.dir, LOG_FILE))) this.tail = { seq: 0, h: GENESIS };
    const base0 = { seq: this.tail.seq + 1, ts: this.now().toISOString(), type: 'standby-read', data, prev: this.tail.h };
    const e0: ChainEntry<StandbyRead> = { ...base0, h: digest(base0) };
    return this.write(key, e0);
  }

  private write(key: Uint8Array, e: ChainEntry<StandbyRead>): ChainEntry<StandbyRead> {
    const fd = fs.openSync(path.join(this.dir, LOG_FILE), 'a', 0o600);
    try { fs.writeSync(fd, `${sealLogLine(key, JSON.stringify(e))}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    const tmp = path.join(this.dir, `${ANCHOR_FILE}.tmp`);
    fs.writeFileSync(tmp, sealLogLine(key, JSON.stringify({ seq: e.seq, h: e.h })), { mode: 0o600 });
    fs.renameSync(tmp, path.join(this.dir, ANCHOR_FILE));
    this.tail = { seq: e.seq, h: e.h };
    return e;
  }
}

/** The log's lines and anchor, opened with the key (null for a line that does not open). */
export function readSealed(dir: string, key: Uint8Array): { lines: Array<string | null>; anchor: { seq: number; h: string } | null } {
  let text = '';
  try { text = fs.readFileSync(path.join(dir, LOG_FILE), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return parseSealed(text, readAnchorText(dir), key);
}

function readAnchorText(dir: string): string | null {
  try { return fs.readFileSync(path.join(dir, ANCHOR_FILE), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
}

export function parseSealed(text: string, anchorText: string | null, key: Uint8Array): { lines: Array<string | null>; anchor: { seq: number; h: string } | null } {
  const lines = text.split('\n').filter(l => l.length).map(l => openLogLine(key, l));
  let anchor: { seq: number; h: string } | null = null;
  if (anchorText !== null) {
    const a = openLogLine(key, anchorText.trim());
    if (a === null) throw new Error('The record of the newest entry of the server\'s log does not open.');
    const j = JSON.parse(a) as { seq?: unknown; h?: unknown };
    if (typeof j.seq !== 'number' || typeof j.h !== 'string') throw new Error('The record of the newest entry of the server\'s log is damaged.');
    anchor = { seq: j.seq, h: j.h };
  }
  return { lines, anchor };
}

// ---------- the Mac side ----------

export interface MergeState { server: string; seq: number; h: string }
export interface MergeReport { ok: boolean; imported: number; reason: string | null; from: number; to: number; chainOk: boolean; /** Entries left out because their fields were not well formed (cov2 F2). */ dropped?: number }

const OUTCOMES = new Set(['ok', 'denied', 'not_found', 'error', 'rate_limited']);
const short = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max && !/[\u0000-\u001f\u007f]/.test(x);
/** The shape the standby server itself writes (core.ts): anything else is not taken into the Mac's records. */
function goodRead(e: ChainEntry<StandbyRead>): boolean {
  const d = e.data as unknown as Record<string, unknown> | null;
  if (typeof d !== 'object' || d === null || Array.isArray(d)) return false;
  return short(e.ts, 40) && !Number.isNaN(Date.parse(e.ts))
    && typeof d.slot === 'string' && /^sb_[A-Za-z0-9_-]{8,64}$/.test(d.slot)
    && short(d.vendor, 120) && typeof d.tool === 'string' && /^[a-z_/]{1,32}$/.test(d.tool)
    && Array.isArray(d.ids) && d.ids.length <= 100 && d.ids.every(i => short(i, 200))
    && Number.isSafeInteger(d.bytes) && (d.bytes as number) >= 0 && typeof d.outcome === 'string' && OUTCOMES.has(d.outcome)
    && Number.isSafeInteger(d.copy) && (d.copy as number) >= 0 && (d.detail === undefined || short(d.detail, 300));
}

export const readsFile = (root: string) => path.join(ensureHome(root).root, 'standby', 'reads.jsonl');

/**
 * Takes the server's log back into the Mac's records. `log` and `anchor` are the downloaded files (sealed text), `last` what was
 * taken back before (null the first time). Returns what happened and the new state to keep; on a broken chain nothing is imported.
 */
export function mergeServerLog(root: string, server: string, log: string, anchor: string | null, key: Uint8Array, last: MergeState | null): { report: MergeReport; state: MergeState | null } {
  const file = readsFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  let parsed: ReturnType<typeof parseSealed>;
  try { parsed = parseSealed(log, anchor, key); } catch (e) {
    return broken(file, server, (e as Error).message, last);
  }
  const v = checkEntries(parsed.lines, parsed.anchor);
  if (!v.ok) return broken(file, server, v.reason!, last);
  const startAt = last && last.server === server ? last.seq : 0;
  if (startAt > 0 && v.entries[startAt - 1]?.h !== last!.h) {
    return broken(file, server, `the server's log no longer holds entry ${startAt} as it was when it was last taken back`, last);
  }
  const all = v.entries.slice(startAt);
  if (!all.length) return { report: { ok: true, imported: 0, reason: null, from: startAt, to: startAt, chainOk: readChain(file).ok }, state: last };
  const first = all[0];
  const end = all[all.length - 1];
  // cov2 F2 (2026-11-28): the chain proves order, not shape. An entry whose fields are not what this server writes (a number for a
  // name, a 200 KB vendor, an unknown outcome) is dropped and counted, never written into this Mac's records.
  const fresh = all.filter(e => goodRead(e));
  const dropped = all.length - fresh.length;
  appendChainedMany<Record<string, unknown>>(file, [
    { type: 'standby-stretch', data: { label: OFF_LABEL, server, from: first.seq, to: end.seq, first_h: first.h, last_h: end.h, count: fresh.length, ...(dropped ? { dropped } : {}) } },
    ...fresh.map(e => ({ type: 'standby-read', data: { label: OFF_LABEL, server, server_seq: e.seq, server_h: e.h, server_ts: e.ts, ...e.data } as Record<string, unknown> })),
  ]);
  for (const e of fresh) {
    appendAccess({
      ts: e.ts, grantId: e.data.slot, vendor: e.data.vendor, surface: 'mcp-http', action: e.data.tool, ids: e.data.ids, bytes: e.data.bytes,
      outcome: e.data.outcome, detail: `${OFF_LABEL} (standby copy ${e.data.copy}${e.data.detail ? `; ${e.data.detail}` : ''})`,
    }, root);
  }
  const check = readChain(file);
  return { report: { ok: true, imported: fresh.length, reason: dropped ? `${dropped} of the server's entries were not in the form this server writes and were left out` : null, from: first.seq, to: end.seq, chainOk: check.ok, ...(dropped ? { dropped } : {}) }, state: { server, seq: end.seq, h: end.h } };
}

function broken(file: string, server: string, reason: string, last: MergeState | null): { report: MergeReport; state: MergeState | null } {
  appendChainedMany(file, [{ type: 'standby-log-broken', data: { label: OFF_LABEL, server, reason, after: last?.seq ?? 0 } }]);
  return { report: { ok: false, imported: 0, reason, from: last?.seq ?? 0, to: last?.seq ?? 0, chainOk: readChain(file).ok }, state: last };
}
