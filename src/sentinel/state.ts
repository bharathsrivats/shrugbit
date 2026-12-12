/**
 * What the local model and the person decided about individual sentences, keyed by sentence.
 * The model can only tighten: a later run may move a sentence to a stricter silo or flag it, never
 * the reverse. Only the person loosens, one sentence at a time. Every change is also written to a
 * hash-chained log, so the history of decisions can be audited.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ensureHome } from '../home.js';
import { appendLines, chestRecord, chestRecordCopy, fileInfo, markVaultHeld, readLines, readLinesInfo, readTextIfExists, vaultHeld, writeChestRecord, writeLines, writeText } from '../secure/vault-fs.js';
import { SILO_INFO, SUBS, isBucket, isSilo, isSub, siloRank, type Silo } from '../context/silo.js';
import { appendChained, appendChainedMany, withFileLock } from './chain.js';
import type { PairRecord } from './pair.js';
import { tagBucket, tagLookup, tagSilo, type Tag } from '../context/tags.js';

export type ModelFlag = 'ok' | 'injection' | 'junk';

export interface ModelDecision {
  silo: Silo; sub: string; flag: ModelFlag; model: string; prompt: string; at: string;
  /** Embedding sorter only: best score minus the runner-up's. Small means uncertain. */
  margin?: number;
  /** A language model has reviewed this sentence after the embedding sorter. */
  reviewed?: boolean;
  /** Embedding sorter only: the next best areas, for the one-tap "which is it?" question. */
  alts?: string[];
  /** Embedding sorter only, for a locked filing: the nearest bucket that is not locked (second-opinion.ts opens into it, never anything else). */
  everyday?: string;
  /**
   * A local language model's own answer for a sentence the sorter was unsure of (adjudicate.ts, adjudicateAreas): the
   * same area releases the hold; a locked area locks it; another open area leaves it waiting. Kept only while the
   * sorter's decision is the one it was given.
   */
  adj?: { silo: Silo; model: string; at: string };
  /** Every other bucket ("area/sub") the sorter ever filed it under: a heading over it still needs those (analyze.ts headingAreas). */
  was?: string[];
  /**
   * Locked buckets the sorter found when it read a sentence that leans on the one before together with the sentences before it
   * (sweep.ts neighbourText, control 292b). Only ever added to: the analysis needs these areas as well as the sentence's own, and no
   * later sort takes one away.
   */
  ctx?: string[];
  /**
   * A local language model's answer about a sentence the sorter's model alone filed in a locked area (second-opinion.ts): the
   * protected subjects it found, and when it found none, the everyday bucket the sentence is read under instead. It belongs to one
   * filing (`of`, the locked bucket it was asked about) and counts for nothing once the sorter files the sentence elsewhere.
   */
  second?: { of: string; subjects: string[]; to?: string; model: string; at: string };
}
/**
 * Which of the person's tags a sentence carries, from the tag layer (tagger.ts). Kept apart from the area decisions: those
 * only ever tighten; a tag verdict is routing and is simply replaced when the tags or examples change.
 */
export interface TagDecision {
  /** The one tag the tagger is sure of, or null while the sentence waits for a tap. */
  tag: string | null;
  /** Best guesses in order, for the question "which is it?". */
  top: string[];
  margin: number;
  /** The runner-up's score: with the margin, enough to decide again under other thresholds without re-embedding. */
  second?: number;
  /**
   * The best guesses when a sentence that leans on the one before was read together with the sentences before it (sweep.ts
   * neighbourText). Only the helper's choice of which tag to ask about reads this; what reaches an app is decided by `top`, `margin`
   * and `second` alone.
   */
  ctxTop?: string[];
  /** Which tag definitions, examples and embedder produced this; a different one means it is stale. */
  sig: string;
  at: string;
  /**
   * A local language model's second opinion on a sentence the tagger was unsure of (adjudicate.ts): the tags it settled on
   * (["misc"] = none of the person's own), kept only while `sig` is current. The person's own answer still wins.
   */
  adj?: { tags: string[]; model: string; at: string; raw?: { primary: string | null; also: string[] } };
  /**
   * The second embedder's evidence (pair.ts): absent when it was not installed (the one-model rule applies), `failed` when it
   * was installed but did not answer for this sentence (the sentence waits).
   */
  pair?: PairRecord;
  /**
   * Set by a restore: the tags the vault in use gave this line when the backup was restored
   * over it. A verdict of the tag layer (or the adjudicator) that names any other set of tags counts as not sure, and the line waits
   * for the person: a re-sort after the restore cannot give a line a tag the vault in use did not give it. The person's own filing is
   * not limited by it. Kept across later verdicts (recordTagsMany).
   */
  cap?: string[];
  /**
   * The subject check (subject-check.ts, control 292h): the tags and protected matters a local language model found the sentence itself
   * mentions, asked about the one tag `of` this verdict gave it; null when the answer could not be read. Only ever makes the sentence
   * wait. A new verdict drops it.
   */
  chk?: { of: string; mentions: string[] | null; own?: boolean | null; model: string; at: string };
  /**
   * The whole-note reader asked about this sentence (whole-note.ts): `h` stands for the note, the person's tags and the readers it was
   * asked with, so the sentence is asked again only when one of them changes. A new verdict drops it.
   */
  wn?: { h: string; /** The note's own text when it was read (whole-note-config.ts noteHash): a filing stands only while the note is unchanged. */ nh?: string; /** The setting's token when it was read (whole-note-config.ts wholeNoteGeneration): a filing stands only under that token. */ g?: string; at: string;
    /** Rule S2, a line the tag layer itself delivers: the one tag the reader named for it, or null when it named none, several or could not answer (analyze.ts tagsFor delivers only when this is the layer's tag). */
    one?: string | null;
    /** Rule S2, a filing of the reader: the verification question's parsed answer (whole-note-verify.ts), in place of the subject check. */
    r2?: { own: boolean; this_tag: boolean; other_tags: string[] };
    /** Rule RX made this decision (whole-note.ts rxFinish): a delivery it made is filed without a tap while strict filing is on, but only
     * while the setting in force is RX under this same token (analyze.ts rxDelivered). Written only by rxFinish. */
    rx?: true;
    /** The RX release (rx-release.ts) may pass the product's holds for this record-path delivery: RX's everyday protected-subject checks
     * (R1b and T2E named nothing, and R1 nothing on a pending line) passed, or the tag is locked and hold X passed. Written only by rxFinish. */
    rel?: true };
  /**
   * The whole-note reader's own single tag for this line, DISPLAY ONLY: kept for every shown, unanswered line it read,
   * whether or not the line was one it was asked to decide, and whatever its verification said. `tag` is null when the reader named none,
   * several or could not answer. `prot` are the protected subjects it flagged on the line. Read only by analyze.ts (readerTag), and shown
   * only while `g` (the setting's token), `nh` (the note's text) and `tv` (the person's tags) are current. Never read by any gate: it never
   * files, delivers or teaches anything. Kept apart from `wn` and from `wn.one` (which rule S2 reads for delivery). A new verdict drops it,
   * and turning the reader off removes it.
   */
  wnNamed?: { tag: string | null; prot: string[]; h: string; nh: string; g: string; tv: string; at: string;
    /** Every reader answered for the line and named no tag at all (whole-note.ts readerNamedNone). Absent when it named one or
     * several, or any reader could not answer: `tag` null alone never means "no tag". Display only, read by nothing-to-file.ts. */
    none?: true };
  /**
   * The "nothing to file" verdict (sentinel/nothing-to-file.ts): when it was recorded (`at`), and when the person brought the line
   * back as a card (`back`). It only takes a waiting card out of the review queue while the rule still holds; it never files, delivers or
   * deletes anything. Kept across new verdicts so a line brought back stays a card; removed with the line.
   */
  ntf?: { at: string; back?: string };
  /**
   * The refit floor: what the day-one tag layer said about this sentence. `'day-one'` when the fit that
   * produced this verdict learned from none of the person's answered sentences (it is the day-one layer); otherwise the evidence of tag
   * models fitted on the same tag entries and starters without those answers, for both embedders. A refit may not deliver a sentence to an
   * everyday tag's app that the day-one layer would hold while either layer ranks a tag of a locked area among its first three guesses.
   * Absent on an older record: read as unknown, which holds such a delivery (fail closed) until the sentence is judged again.
   */
  base?: 'day-one' | { top: string[]; margin: number; second: number; pair?: PairRecord };
  /**
   * Made by the zero-question layer (sentinel/zero-question.ts): `none` is true when either embedder's first guess, over the person's tags
   * and the background class "none of my tags", was the background class. Such a verdict is read at the zero-question cut while the
   * setting is on, and never delivers unless `none` is exactly false (analyze.ts layerTags).
   */
  zq?: { none: boolean };
  /**
   * The local language model's label for this sentence (zero-question layer): one of the person's tags, "none" or "more than one", for the
   * tag definitions `for` (tags version). It only teaches the embedders that judge OTHER notes; kept across new verdicts, removed with the
   * sentence (prune), never shown to an app.
   */
  zl?: ZqLabel;
}
/** The signature of a verdict that holds only a restore's `cap` for a line the tag layer has not judged yet: stale, so it is judged. */
export const RESTORE_CAP_SIG = 'restore:cap';
export interface UserDecision {
  silo?: Silo; sub?: string; release?: boolean;
  /** "Keep this private": shared with no app, whatever its area. */
  hold?: boolean;
  /** The tags the person says this sentence carries (["misc"] = none of their own). Their answer replaces the tagger's and the area's. */
  tags?: string[];
  /**
   * "Looks right" on the import screen: the person says the local model's AREA for this line is right. Only the
   * area: the subtopic and any tag stay the model's suggestion, so an app limited to subtopics, a lane's ceiling or tags keeps waiting.
   * It counts only while the model's area is still this one; a re-sort that moves the line makes it wait again.
   */
  area?: Silo;
  /**
   * Written by a standing rule's approval (connect/helper-rule.ts), never by the person's own tap. While strict filing is on
   * (sentinel/strict-filing.ts) such a record counts for nothing and the line waits (analyze.ts). Any answer of the person's replaces it.
   */
  rule?: true;
  /**
   * An area answer written for many lines at once by the bulk phone-line filing (server.ts /api/review/file-phones), not by a tap on this
   * line. It decides the area for apps given areas, as before; while strict filing is on, the tag it would stand
   * for waits for a tap on the line's own card (analyze.ts tagsFor). Any answer of the person's on the line replaces it.
   */
  bulk?: true;
  at: string;
}
/** A decision that only confirms the model's area ("Looks right"): such a line can still be asked about on the Review page. */
export function areaOnlyDecision(u: UserDecision | null | undefined): boolean {
  return !!u && !!u.area && !u.silo && !u.tags?.length && !u.hold && !u.release;
}
export interface SentinelState {
  v: 1; model: Record<string, ModelDecision>; user: Record<string, UserDecision>; tag?: Record<string, TagDecision>;
  /**
   * For the headings over a line (analyze.ts tiesOf): TAKEN_BACK when the person took its filing (area or tags) back, until they file it
   * again; and every bucket ("area/sub") of a filing a restore did not keep, until they file it again.
   */
  undone?: Record<string, string[]>;
}
/** In `undone`: the person took this line's filing back. */
export const TAKEN_BACK = '*';
const noteUndone = (state: SentinelState, k: string, add: readonly string[]): boolean => {
  const was = state.undone?.[k] ?? [];
  const now = [...new Set([...was, ...add])];
  if (now.length === was.length) return false;
  state.undone = { ...state.undone, [k]: now };
  return true;
};
/** The person said where this line belongs (an area, or tags). */
const filed = (u: Pick<UserDecision, 'silo' | 'tags'> | null | undefined): boolean => !!(u?.silo || u?.tags?.length);

/** This build can record the person's tag answers (the benchmark harness checks for it). */
export const supportsTags = true;

export function sentinelPaths(root?: string) {
  const p = ensureHome(root);
  const dir = path.join(p.root, 'sentinel');
  return { dir, state: path.join(dir, 'state.json'), journal: path.join(dir, 'state-journal.jsonl'), mark: path.join(dir, 'state.mark'), decisions: path.join(dir, 'decisions.jsonl'), egress: path.join(dir, 'egress.jsonl') };
}

/** A sentence's identity: its note and its exact words. Editing a sentence makes it a new one, judged afresh. */
export function spanKey(fileId: string, text: string): string {
  return createHash('sha256').update(`${fileId}\u0000${text}`).digest('hex').slice(0, 24);
}

/**
 * The decisions are kept as a snapshot (state.json) and a journal. Each save appends one
 * line holding only the decisions it changed; when the journal passes COMPACT_BYTES, the next save writes a whole snapshot
 * and empties the journal. The journal is a log (`.jsonl`): sealed line by line
 * in an encrypted vault, backed up and restored like the other logs.
 */
export const COMPACT_BYTES = 4 * 1024 * 1024;
/** One journal line: a sequence number and, for each key a save touched, its value or null (removed). */
interface Delta { s: number; m?: Record<string, ModelDecision | null>; u?: Record<string, UserDecision | null>; t?: Record<string, TagDecision | null>; x?: Record<string, string[] | null> }
/** What a save touched, by kind; undefined means "write a whole snapshot" (a prune, which removes many keys). */
type Touched = { m?: Iterable<string>; u?: Iterable<string>; t?: Iterable<string>; x?: Iterable<string> };

interface Entry { state: SentinelState; bytes: number; mtime: number; jbytes: number; jmtime: number; mbytes: number; mmtime: number; version: number; damaged: string | null; seq: number; torn: boolean; marked: boolean }
const cache = new Map<string, Entry>();
/** For tests: forget what was read, as a restart does. */
export const forgetDecisions = () => cache.clear();
let counter = 0;

function stat(file: string): { bytes: number; mtime: number } {
  try { const st = fs.statSync(file); return { bytes: st.size, mtime: st.mtimeMs }; } catch { return { bytes: -1, mtime: 0 }; }
}

function applyDelta(state: SentinelState, d: Delta): void {
  for (const [k, v] of Object.entries(d.m ?? {})) { if (v === null) delete state.model[k]; else state.model[k] = v; }
  for (const [k, v] of Object.entries(d.u ?? {})) { if (v === null) delete state.user[k]; else state.user[k] = v; }
  if (d.t) { state.tag ??= {}; for (const [k, v] of Object.entries(d.t)) { if (v === null) delete state.tag[k]; else state.tag[k] = v; } }
  if (d.x) { state.undone ??= {}; for (const [k, v] of Object.entries(d.x)) { if (v === null) delete state.undone[k]; else state.undone[k] = v; } }
}

/**
 * The journal's lines after the snapshot's own sequence number, applied in order. Fail closed: a line that cannot be read
 * makes the decisions damaged (everything waits, nothing is shared), except the very last line of a journal that does not
 * end with a newline, which is a save cut off by a stop: that batch never happened, and the next save writes a snapshot.
 */
function replay(file: string, state: SentinelState, seq: number): { seq: number; torn: boolean; damaged: string | null } {
  const info = readLinesInfo(file);
  const lines = info.lines;
  let torn = false;
  if (info.dropped) {
    if (info.dropped === 1 && info.lastDropped && !info.endsCleanly) torn = true;
    else return { seq, torn, damaged: 'its journal has a line that cannot be read' };
  }
  // Numbers rise by one from the snapshot's own. A line at or under it is left from a stop during a compaction, and comes first; a
  // gap or a fall means the snapshot and journal do not belong together (one file put back from a sync tool, or an old sealed line
  // copied to the end, which needs no key). Until 2026-10-30 such a pair was accepted and the decisions between them vanished.
  let last = seq;
  for (let i = 0; i < lines.length; i++) {
    let d: Delta;
    try { d = JSON.parse(lines[i]) as Delta; } catch {
      if (i === lines.length - 1 && !info.endsCleanly) { torn = true; break; }
      return { seq, torn, damaged: 'its journal has a line that cannot be read' };
    }
    if (!d || typeof d.s !== 'number' || !Number.isInteger(d.s)) return { seq, torn, damaged: 'its journal has a line that cannot be read' };
    if (d.s <= seq && last === seq) continue;
    if (d.s !== last + 1) return { seq, torn, damaged: 'its journal does not follow from its snapshot' };
    applyDelta(state, d);
    last = d.s;
  }
  return { seq: last, torn, damaged: null };
}

/**
 * The sorting state. `damaged` says why a decisions file that exists cannot be used (unreadable, or from another version):
 * it is then read as empty, so every line waits and nothing is shared, and it is never saved over (see save).
 */
export function loadState(root?: string): { state: SentinelState; version: number; damaged: string | null } {
  const e = loadEntry(root);
  return { state: e.state, version: e.version, damaged: e.damaged };
}

/**
 * A read of two files, while another process may be compacting: an old snapshot and then the emptied journal would read as no
 * decisions since the snapshot, and the gate would pass a line the person keeps private. So the two are read
 * again if either changed meanwhile; after a few tries the decisions count as damaged for this read: everything waits.
 */
/**
 * Counters of the decision reads in this process: numbers only, in memory, never written or sent. `retried` counts reads
 * made again because a file changed meanwhile; `gaveUp` the reads that kept changing five times and so held everything back
 * for that one request (benchmark section 54: under constant saves by another process, a read then answers with nothing).
 * `damaged` counts every other damaged answer, by its fixed reason. Counting changes no answer.
 */
const decisionCounts = { loads: 0, retried: 0, gaveUp: 0, secondLookAnswered: 0, secondLookHeld: 0, secondLookMs: 0, secondLookMaxMs: 0, damaged: {} as Record<string, number> };
export function decisionReadStats(): { loads: number; retried: number; gaveUp: number; secondLookAnswered: number; secondLookHeld: number; secondLookMs: number; secondLookMaxMs: number; damaged: Record<string, number> } {
  return { ...decisionCounts, damaged: { ...decisionCounts.damaged } };
}
export function resetDecisionReadStats(): void { Object.assign(decisionCounts, { loads: 0, retried: 0, gaveUp: 0, secondLookAnswered: 0, secondLookHeld: 0, secondLookMs: 0, secondLookMaxMs: 0, damaged: {} }); }

const KEPT_CHANGING = 'it kept changing while being read';
const DECISIONS_BUSY = 'Shrugbit\'s sorting decisions are being saved by another Shrugbit process; try again';
/** Inside a save or prune of this process, which already holds the decisions lock (taking it again would wait on itself). */
let holdingDecisions = 0;
const underDecisionsLock = <R>(root: string | undefined, fn: () => R, busy = DECISIONS_BUSY): R =>
  withFileLock(`${sentinelPaths(root).state}.lock`, () => { holdingDecisions++; try { return fn(); } finally { holdingDecisions--; } }, busy);

function loadEntry(root?: string): Entry {
  decisionCounts.loads++;
  let e = loadEntryOnce(root);
  // Five looks all saw a save land (another process saving without a pause). Every save holds the decisions lock, so one
  // more look holding it reads files no save is changing: the person's latest decisions, applied by the same gate as any
  // read, never anything they withhold. If the lock cannot be had in its wait, or that look still sees changes, everything
  // stays held back for this read, as before (benchmark section 54).
  if (e.damaged === KEPT_CHANGING) decisionCounts.gaveUp++;
  if (e.damaged === KEPT_CHANGING && !holdingDecisions) {
    const t0 = performance.now();
    try { e = underDecisionsLock(root, () => loadEntryOnce(root)); } catch { /* stays held back */ }
    const ms = performance.now() - t0;
    decisionCounts.secondLookMs += ms; decisionCounts.secondLookMaxMs = Math.max(decisionCounts.secondLookMaxMs, ms);
    if (e.damaged === KEPT_CHANGING) decisionCounts.secondLookHeld++; else decisionCounts.secondLookAnswered++;
  }
  if (e.damaged && e.damaged !== KEPT_CHANGING) {
    const k = e.damaged.replace(/\(.*\)/, '(...)');
    decisionCounts.damaged[k] = (decisionCounts.damaged[k] ?? 0) + 1;
  }
  return e;
}

function loadEntryOnce(root?: string): Entry {
  const paths = sentinelPaths(root);
  const file = paths.state;
  for (let tries = 0; tries < 5; tries++) {
    if (tries) decisionCounts.retried++;
    const st = stat(file);
    const jt = stat(paths.journal);
    const mt = stat(paths.mark);
    const hit = cache.get(file);
    if (hit && hit.bytes === st.bytes && hit.mtime === st.mtime && hit.jbytes === jt.bytes && hit.jmtime === jt.mtime && hit.mbytes === mt.bytes && hit.mmtime === mt.mtime) return hit;
    const entry: Entry = { ...readEntry(root, paths, st, jt), mbytes: mt.bytes, mmtime: mt.mtime };
    const st2 = stat(file);
    const jt2 = stat(paths.journal);
    const mt2 = stat(paths.mark);
    if (st2.bytes === st.bytes && st2.mtime === st.mtime && jt2.bytes === jt.bytes && jt2.mtime === jt.mtime && mt2.bytes === mt.bytes && mt2.mtime === mt.mtime) { cache.set(file, entry); return entry; }
  }
  return { state: { v: 1, model: {}, user: {} }, bytes: -1, mtime: 0, jbytes: -1, jmtime: 0, mbytes: -1, mmtime: 0, version: ++counter, damaged: 'it kept changing while being read', seq: 0, torn: false, marked: false };
}

/**
 * Bytes that are not text, or a sealed file that does not open, are a file that cannot be read like any other. 
 * A locked vault, or a file the system will not hand over right now, still throws: neither says anything about the file, and this
 * answer is kept until the file changes.
 */
function readEntry(root: string | undefined, paths: ReturnType<typeof sentinelPaths>, st: { bytes: number; mtime: number }, jt: { bytes: number; mtime: number }): Omit<Entry, 'mbytes' | 'mmtime'> {
  try { return readFiles(root, paths, st, jt); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code !== 'damaged' && code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw e;
    return { state: { v: 1, model: {}, user: {} }, ...st, jbytes: jt.bytes, jmtime: jt.mtime, version: ++counter, damaged: 'it cannot be read', seq: 0, torn: false, marked: false };
  }
}

function readFiles(root: string | undefined, paths: ReturnType<typeof sentinelPaths>, st: { bytes: number; mtime: number }, jt: { bytes: number; mtime: number }): Omit<Entry, 'mbytes' | 'mmtime'> {
  const file = paths.state;
  let state: SentinelState = { v: 1, model: {}, user: {} };
  let damaged: string | null = null;
  let seq = 0;
  let torn = false;
  let marked = false;
  const raw = readTextIfExists(file);
  const home = ensureHome(root).root;
  if (raw !== null) {
    try {
      const j = JSON.parse(raw) as SentinelState & { seq?: number; journal?: boolean; marked?: boolean };
      if (j && j.v === 1 && j.model && typeof j.model === 'object' && j.user && typeof j.user === 'object') {
        const { seq: s, journal, marked: m, ...rest } = j;
        state = rest as SentinelState;
        seq = typeof s === 'number' ? s : 0;
        marked = m === true;
        // A snapshot written since the journal began says so: its journal gone is damage, not "nothing since".
        if (journal === true && jt.bytes < 0) damaged = 'its journal is missing';
        else if (jt.bytes >= 0) {
          const r = replay(paths.journal, state, seq);
          if (r.damaged) { damaged = r.damaged; state = { v: 1, model: {}, user: {} }; } else { seq = r.seq; torn = r.torn; }
        }
      } else damaged = `it is not a decisions file this version can read (version ${String((j as { v?: unknown } | null)?.v)})`;
    } catch { damaged = 'it cannot be read'; }
  } else if (jt.bytes > 0) {
    // A stop in the very first save left the journal without its snapshot: the journal alone is the whole record, from number 1.
    // Any other journal alone means its snapshot went missing (a whole snapshot comes first, as number 1).
    const r = replay(paths.journal, state, 0);
    if (r.damaged) damaged = 'it is missing'; else { seq = r.seq; torn = r.torn; }
  } else if (stat(paths.decisions).bytes > 0 || (vaultHeld(home, 'state') && readTextIfExists(paths.mark)?.trim() !== '0')) {
    // A decisions file that is gone is damaged too, not "nothing sorted yet": with it
    // deleted, the next sort re-filed what the person had locked, and 32 such lines reached apps. The chained decisions
    // log (written after every save) or the vault's own record says there were decisions. A mark still at 0 with an empty log
    // is a first save that stopped before its snapshot, when no decision had finished (an encrypted vault stopped
    // there read as damaged for good, and no backup could help, since there was nothing to back up).
    damaged = 'it is missing';
  }
  // How many saves this vault has made, written beside the decisions after each one. Decisions behind that number were lost, even though they read as a healthy file
  // (an emptied journal, or a clean empty file, read as "nothing decided", and a kept-private sentence in a note filed whole reached an app).
  if (!damaged) {
    let mark: string | null = null;
    try { mark = readTextIfExists(paths.mark); } catch { damaged = 'the record of how many decisions it holds cannot be read'; }
    if (mark !== null && !damaged) {
      const high = /^\d{1,15}$/.test(mark.trim()) ? Number(mark.trim()) : null;
      if (high === null) damaged = 'the record of how many decisions it holds cannot be read';
      else if (high > seq) damaged = `it holds fewer decisions than it recorded (${seq} of ${high})`;
    } else if (mark === null && !damaged) {
      // The mark gone too is the same loss, not a vault from before the mark (the journal emptied and the mark deleted, and a kept-private sentence reached an app). Three
      // witnesses: a snapshot says it has one, vault.json says so where there is one, and an empty file with no number beside a record of decisions is no new vault (so only a file from before then has none, and that one holds its decisions).
      const blank = raw !== null && seq === 0 && ![state.model, state.user, state.tag ?? {}].some(x => Object.keys(x).length);
      if (marked || vaultHeld(home, 'mark') || (blank && (vaultHeld(home, 'state') || stat(paths.decisions).bytes > 0))) damaged = 'the record of how many decisions it holds is missing';
    }
  }
  if (damaged) state = { v: 1, model: {}, user: {} };
  // A record of any other shape reads as taken back: the stricter.
  if (state.undone !== undefined) {
    const u = state.undone as unknown;
    state.undone = u && typeof u === 'object' && !Array.isArray(u) ? Object.fromEntries(Object.entries(u).map(([k, v]) => [k, Array.isArray(v) && v.every(x => typeof x === 'string' && (x === TAKEN_BACK || isSilo(x.split('/')[0]))) ? v as string[] : [TAKEN_BACK]])) : Object.fromEntries([...Object.keys(state.user), ...Object.keys(state.model)].map(k => [k, [TAKEN_BACK]]));
  }
  return { state, ...st, jbytes: jt.bytes, jmtime: jt.mtime, version: ++counter, damaged, seq, torn, marked };
}

/** Writes the number of saves beside the decisions. False when it could not: the next save tries again, and an older number never holds anything back. */
function writeMark(paths: ReturnType<typeof sentinelPaths>, home: string, seq: number): boolean {
  try { writeText(paths.mark, String(seq)); markVaultHeld(home, 'mark'); return true; } catch { return false; }
}

/** A damaged file is never
 * saved over; it waits to be restored (every decision is also in the chained decisions log).
 */
function save(root: string | undefined, state: SentinelState, touched?: Touched, check?: (now: SentinelState) => void): number {
  return underDecisionsLock(root, () => saveLocked(root, state, touched, check));
}

/**
 * A record in the chained decisions log from outside the sorter (the helper's runs and "forget"). The log says decisions were saved,
 * so a vault that has never saved any would read as damaged ("it is missing") from then on and refuse every save (forget
 * on such a vault did exactly that, seen after a restart). Such a vault saves its empty decisions first, under the decisions lock,
 * so the record never stands alone. A vault already damaged is left as it is.
 */
export function appendDecisionRecord(root: string | undefined, type: string, data: Record<string, unknown>, now = new Date()): void {
  const paths = sentinelPaths(root);
  underDecisionsLock(root, () => {
    // An empty journal alone is a first save that stopped part-way: the log record must not stand beside that either.
    if (stat(paths.state).bytes >= 0 || stat(paths.journal).bytes > 0) return;
    const e = loadEntry(root);
    if (!e.damaged) saveLocked(root, e.state);
  });
  appendChained(paths.decisions, type, data, now);
}

/** A decision another process saved meanwhile would have been written over: nothing was saved. */
export class DecisionChanged extends Error { constructor() { super('This sentence was decided in another Shrugbit window or by an app just now. Nothing was changed: look at it and try again.'); this.name = 'DecisionChanged'; } }

/**
 * One saver at a time (with two processes, a compaction lost 26 to 44 of 250 acknowledged answers, and equal
 * numbers would now read as damage). What the caller changed goes on top of what is there now: another process may have saved since.
 */
function saveLocked(root: string | undefined, callerState: SentinelState, touched?: Touched, check?: (now: SentinelState) => void): number {
  const paths = sentinelPaths(root);
  const file = paths.state;
  const before = cache.get(file);
  const now = loadEntry(root);
  const moved = !!touched && before !== now;
  let state = callerState;
  if (moved) {
    state = { ...now.state, model: { ...now.state.model }, user: { ...now.state.user }, ...(now.state.tag ? { tag: { ...now.state.tag } } : {}), ...(now.state.undone ? { undone: { ...now.state.undone } } : {}) };
    for (const k of touched!.m ?? []) { const v = callerState.model[k]; if (v) state.model[k] = v; else delete state.model[k]; }
    for (const k of touched!.u ?? []) { const v = callerState.user[k]; if (v) state.user[k] = v; else delete state.user[k]; }
    for (const k of touched!.t ?? []) { const v = callerState.tag?.[k]; state.tag ??= {}; if (v) state.tag[k] = v; else delete state.tag[k]; }
    for (const k of touched!.x ?? []) noteUndone(state, k, callerState.undone?.[k] ?? []);
  }
  if (now.damaged) throw new Error(`Shrugbit's sorting decisions are damaged (${now.damaged}). Nothing is shared, and nothing will be saved over them, until they are restored from a backup.`);
  check?.(now.state); // the decisions on disk, under the lock: throws to save nothing
  // Recorded before the save, never while only reading ("Check Shrugbit yourself" changes nothing): decisions written but not
  // recorded could later go missing unnoticed. An Iron Chest made before its own record (chest.ts) is recorded here too.
  const home = ensureHome(root).root;
  // The mark comes first, holding the number from before this save: it is behind the decisions if a stop follows, which is safe, and it exists before anything says it should.
  const hasMark = stat(paths.mark).bytes >= 0 || writeMark(paths, home, now.seq);
  markVaultHeld(home, 'state');
  recordChest(home);
  const seq = now.seq + 1;
  const jt = stat(paths.journal);
  let line: string | null = null;
  // No snapshot yet: this save writes one (a journal is only ever beside a snapshot). So does the first save of a vault whose snapshot names no mark, once.
  if (touched && jt.bytes >= 0 && !now.torn && stat(file).bytes >= 0 && now.marked) {
    const pick = <T>(keys: Iterable<string> | undefined, from: Record<string, T> | undefined) => {
      if (!keys) return undefined;
      const out: Record<string, T | null> = {};
      for (const k of keys) out[k] = from?.[k] ?? null;
      return Object.keys(out).length ? out : undefined;
    };
    const d: Delta = { s: seq, m: pick(touched.m, state.model), u: pick(touched.u, state.user), t: pick(touched.t, state.tag), x: pick(touched.x, state.undone) };
    line = JSON.stringify(d);
    if (jt.bytes + line.length > COMPACT_BYTES) line = null;
  }
  if (line !== null) appendLines(paths.journal, [line]);
  else {
    // A whole snapshot: the journal made first if it is not there (a snapshot that names a journal must find one), the
    // snapshot written whole or not at all, then the journal emptied. A stop in between leaves journal lines the snapshot
    // already holds (their numbers are not above its own), which are skipped.
    if (jt.bytes < 0) writeLines(paths.journal, []);
    writeText(file, JSON.stringify({ ...state, seq, journal: true, ...(hasMark ? { marked: true } : {}) }));
    writeLines(paths.journal, []);
  }
  // After the save, never before: a stop in between leaves this number behind the decisions, which is safe.
  writeMark(paths, home, seq);
  const st = stat(file);
  const jt2 = stat(paths.journal);
  const mt = stat(paths.mark);
  const entry: Entry = { state, ...st, jbytes: jt2.bytes, jmtime: jt2.mtime, mbytes: mt.bytes, mmtime: mt.mtime, version: ++counter, damaged: null, seq, torn: false, marked: line !== null || hasMark };
  cache.set(file, entry);
  return entry.version;
}

/**
 * The Iron Chest's record in vault.json (src/chest/chest.ts), written here when it is not yet whole: a chest made before
 * the record, or a vault just restored, is recorded as it is now (none, when there is no chest); a chest save that stopped
 * between its steps is completed. This is a write path (decisions are being saved), never a read, so "Check Shrugbit
 * yourself" changes nothing. A chest that cannot be read is left alone: it already stops sharing.
 */
function recordChest(home: string): void {
  let inMeta: ReturnType<typeof chestRecord>;
  let copy: ReturnType<typeof chestRecordCopy>;
  try { inMeta = chestRecord(home); copy = chestRecordCopy(home); } catch { return; }
  if (copy === 'unreadable') return;
  // Two copies that disagree stay as they are: the chest stops sharing until the person restores the right ones.
  if (inMeta && copy && !(inMeta.n === copy.n && inMeta.sha256 === copy.sha256) && !((inMeta.next !== undefined && inMeta.next === copy.sha256 && copy.n === inMeta.n + 1) || (copy.next !== undefined && copy.next === inMeta.sha256 && inMeta.n === copy.n + 1))) return;
  const base = inMeta ?? copy;
  if (inMeta && copy && inMeta.next === undefined && copy.next === undefined && inMeta.n === copy.n) return;
  const f = path.join(home, 'chest', 'chest.json');
  let raw: string | null = null;
  try { raw = fileInfo(f) ? readTextIfExists(f) : null; } catch { return; }
  const digest = raw === null ? null : createHash('sha256').update(raw, 'utf8').digest('hex');
  if (base) {
    // The newest of the two, or a save that stopped between its steps, finished: the chest on disk must be one of them.
    const newest = inMeta && copy ? (inMeta.n >= copy.n ? inMeta : copy) : base;
    if (newest.next !== undefined && digest === newest.next) writeChestRecord(home, { n: newest.n + 1, sha256: digest }, inMeta);
    else if (digest === newest.sha256) writeChestRecord(home, { n: newest.n, sha256: newest.sha256 }, inMeta);
    return;
  }
  let n = 0;
  if (raw !== null) {
    try { const j = JSON.parse(raw) as { v?: unknown; n?: unknown; items?: unknown }; if (j?.v !== 1 || !Array.isArray(j.items)) return; n = typeof j.n === 'number' && Number.isSafeInteger(j.n) ? j.n : 0; } catch { return; }
  }
  writeChestRecord(home, { n, sha256: digest }, inMeta);
}

const FLAG_RANK: Record<ModelFlag, number> = { ok: 0, junk: 1, injection: 2 };

/** Tighten-only merge of one model verdict into what is already known. */
export function mergeModel(prev: ModelDecision | undefined, next: ModelDecision, replaceEmbed = false): ModelDecision {
  const merged = mergeFiling(prev, next, replaceEmbed);
  const bucket = (d: ModelDecision) => `${d.silo}/${d.sub}`;
  // What it was filed under before stays on record, for the headings over it. The review's lock counts too, should it ever go.
  const locks = [prev?.adj, next.adj].flatMap(a => (a ? [`${a.silo}/${SUBS[a.silo][0]}`] : []));
  const was = [...new Set([...(prev?.was ?? []), ...(next.was ?? []), ...(prev ? [bucket(prev), bucket(next)] : []), ...locks])].filter(b => b !== bucket(merged));
  const { was: _old, ctx: _ctx, ...rest } = merged;
  // A lock found with the sentences before it is kept through every later merge, like the review's.
  const ctx = [...new Set([...(prev?.ctx ?? []), ...(next.ctx ?? [])])].filter(b => SILO_INFO[b.split('/')[0] as Silo]?.posture === 'locked');
  return { ...rest, ...(was.length ? { was } : {}), ...(ctx.length ? { ctx } : {}) };
}

/** Two records of one line from two places (a restore, a note back under another name): the stricter, `kept` on a tie, and a lock of either. */
function stricterModel(kept: ModelDecision | undefined, other: ModelDecision): ModelDecision {
  // A second opinion that opened a locked filing is never carried over from another record of the line: the next sweep asks again.
  const { second: _second, ...m } = mergeModel(kept, other);
  const lock = [kept?.adj, other.adj].find(a => a && SILO_INFO[a.silo].posture === 'locked');
  return lock && !(m.adj && SILO_INFO[m.adj.silo].posture === 'locked') ? { ...m, adj: lock } : m;
}

function mergeFiling(prev: ModelDecision | undefined, next: ModelDecision, replaceEmbed: boolean): ModelDecision {
  if (!prev) return next;
  // A lock the adjudicator added belongs to the sentence, not to one filing of it: it survives every later merge,
  // and it counts toward how strict the older decision is (a newer, looser filing never replaces a locked one).
  const lock = prev.adj && SILO_INFO[prev.adj.silo].posture === 'locked' ? { adj: prev.adj } : {};
  const prevRank = Math.max(siloRank(prev.silo), lock.adj ? siloRank(lock.adj.silo) : 0);
  // A re-sort after you create or delete a tag: the sorter's newer answer replaces its older one, as long as
  // the sentence does not get looser (a locked area stays locked). Your own decisions are never touched here.
  if (replaceEmbed && prev.model.startsWith('embed:') && next.model.startsWith('embed:') && siloRank(next.silo) >= prevRank) {
    return { ...next, flag: FLAG_RANK[next.flag] > FLAG_RANK[prev.flag] ? next.flag : prev.flag, ...lock };
  }
  const silo = siloRank(next.silo) > siloRank(prev.silo) ? next : prev;
  const flag = FLAG_RANK[next.flag] > FLAG_RANK[prev.flag] ? next.flag : prev.flag;
  const reviewed = prev.reviewed || next.reviewed ? true : undefined;
  const margin = prev.margin ?? next.margin;
  return { ...silo, flag, at: next.at, ...(margin !== undefined ? { margin } : {}), ...(reviewed ? { reviewed } : {}), ...lock };
}

export interface ModelItem { key: string; silo: Silo; sub: string; flag: ModelFlag; margin?: number; reviewed?: boolean; alts?: string[]; everyday?: string; /** A locked bucket found when the sentence was read with the sentences before it (control 292b). */ ctx?: string }

/** Record a batch of model verdicts for one note. Returns how many changed anything. */
export function recordModel(root: string | undefined, fileId: string, items: ModelItem[], meta: { model: string; prompt: string; replaceEmbed?: boolean }, now = new Date()): { changed: number; kept: number } {
  return recordModelMany(root, [{ fileId, items }], meta, now);
}

/**
 * The same for several notes at once: the sorting state is saved once and the log lock taken once for the whole batch,
 * with one log entry per note as before. Saving it once per note rewrote the whole state for every note (a sort of 300
 * notes wrote it 600 times and held Shrugbit up to 5 s without answering anyone). Each note is merged
 * against the state as it stood after the notes before it, exactly as one call per note would.
 */
export function recordModelMany(root: string | undefined, notes: Array<{ fileId: string; items: ModelItem[] }>, meta: { model: string; prompt: string; replaceEmbed?: boolean }, now = new Date()): { changed: number; kept: number } {
  const { state } = loadState(root);
  const next: SentinelState = { ...state, model: { ...state.model } };
  let changed = 0;
  let kept = 0;
  const entries: Array<{ type: string; data: unknown }> = [];
  for (const { fileId, items } of notes) {
    const start = new Map(items.map(it => [it.key, next.model[it.key]]));
    const logged: Array<{ key: string; bucket: string; flag: ModelFlag }> = [];
    for (const it of items) {
      if (!isSilo(it.silo)) continue;
      const sub = isSub(it.silo, it.sub) ? it.sub : SUBS[it.silo][SUBS[it.silo].length - 1];
      const d: ModelDecision = { silo: it.silo, sub, flag: it.flag, model: meta.model, prompt: meta.prompt, at: now.toISOString(), ...(it.margin !== undefined ? { margin: it.margin } : {}), ...(it.reviewed ? { reviewed: true } : {}), ...(it.alts?.length ? { alts: it.alts.slice(0, 3) } : {}), ...(it.ctx && isBucket(it.ctx) ? { ctx: [it.ctx] } : {}), ...(it.everyday && isBucket(it.everyday) && SILO_INFO[it.silo].posture === 'locked' && SILO_INFO[it.everyday.split('/')[0] as Silo].posture !== 'locked' ? { everyday: it.everyday } : {}) };
      const before = start.get(it.key);
      const merged = mergeModel(before, d, meta.replaceEmbed);
      if (before && before.silo === merged.silo && before.sub === merged.sub && before.flag === merged.flag && !!before.reviewed === !!merged.reviewed && before.margin === merged.margin && (before.was?.length ?? 0) === (merged.was?.length ?? 0) && (before.ctx?.length ?? 0) === (merged.ctx?.length ?? 0)) { kept++; continue; }
      next.model[it.key] = merged;
      changed++;
      logged.push({ key: it.key, bucket: `${merged.silo}/${merged.sub}`, flag: merged.flag });
    }
    if (logged.length) entries.push({ type: 'model', data: { file: fileId, model: meta.model, prompt: meta.prompt, items: logged } });
  }
  if (changed) {
    save(root, next, { m: entries.flatMap(e => (e.data as { items: Array<{ key: string }> }).items.map(i => i.key)) });
    appendChainedMany(sentinelPaths(root).decisions, entries, now);
  }
  return { changed, kept };
}

/**
 * The person's own decision about one sentence. `null` removes it, so automation applies again. `still` (the caretaker's changes and
 * their undo): asked about the decision on disk under the lock every process shares; unless it says yes, nothing is saved (DecisionChanged).
 */
export function recordUser(root: string | undefined, fileId: string, key: string, d: Omit<UserDecision, 'at'> | null, now = new Date(), still?: (current: UserDecision | null) => boolean): void {
  recordUserMany(root, [{ fileId, key, d }], now, still);
}

/**
 * Several of the person's decisions under one save of the state and one write of the log, in order, with the same log
 * entries as one call each. One call each rewrote the whole state per sentence: building a 12,811-sentence test vault
 * spent 790 of 1,226 s doing that, and a person's tag confirmed 30 sentences the same way.
 * Every decision is checked before any is saved: one unknown area or tag saves none.
 */
export function recordUserMany(root: string | undefined, items: Array<{ fileId: string; key: string; d: Omit<UserDecision, 'at'> | null }>, now = new Date(), still?: (current: UserDecision | null) => boolean): void {
  if (!items.length) return;
  for (const { d } of items) {
    if (d?.silo !== undefined && !isSilo(d.silo)) throw new Error('unknown silo');
    if (d?.silo && d.sub !== undefined && !isSub(d.silo, d.sub)) throw new Error('unknown bucket');
    if (d?.area !== undefined && !isSilo(d.area)) throw new Error('unknown silo');
    if (d?.tags !== undefined && (!Array.isArray(d.tags) || d.tags.length === 0 || d.tags.length > 8 || d.tags.some(t => typeof t !== 'string' || !/^[a-z0-9-]{1,60}$/.test(t)))) throw new Error('unknown tag');
  }
  const { state } = loadState(root);
  const next: SentinelState = { ...state, user: { ...state.user } };
  // A plain "keep this private" keeps the person's own filing of that line (area, tags): the hold used to erase it, and a heading
  // was then judged by the sorter's looser guess for the line (R4A-6). The decisions log says the same decision that is saved.
  items = items.map(i => {
    const was = i.d?.hold && !i.d.silo && !i.d.tags && !i.d.area && !i.d.release ? state.user[i.key] : undefined;
    return was && (was.silo || was.tags) ? { ...i, d: { ...(was.silo ? { silo: was.silo } : {}), ...(was.sub ? { sub: was.sub } : {}), ...(was.tags ? { tags: was.tags } : {}), ...i.d } } : i;
  });
  for (const { key, d } of items) {
    if (d === null) delete next.user[key];
    else next.user[key] = { ...(d.silo ? { silo: d.silo } : {}), ...(d.sub ? { sub: d.sub } : {}), ...(d.release ? { release: true } : {}), ...(d.hold ? { hold: true } : {}), ...(d.tags ? { tags: [...new Set(d.tags)] } : {}), ...(d.area ? { area: d.area } : {}), ...(d.rule === true && d.tags ? { rule: true as const } : {}), ...(d.bulk === true && d.silo && !d.tags ? { bulk: true as const } : {}), at: now.toISOString() };
  }
  const undone = items.map(i => i.key).filter(k => filed(state.user[k]) && !filed(next.user[k]));
  for (const k of undone) noteUndone(next, k, [TAKEN_BACK]);
  // Filing it again is the person's answer to what a restore did not keep.
  const answered = items.filter(i => filed(i.d) && !i.d?.hold && state.undone?.[i.key]?.some(b => b !== TAKEN_BACK)).map(i => i.key);
  for (const k of answered) {
    next.undone = { ...next.undone };
    if (next.undone[k].includes(TAKEN_BACK)) next.undone[k] = [TAKEN_BACK]; else delete next.undone[k];
  }
  const x = [...undone, ...answered];
  save(root, next, { u: items.map(i => i.key), ...(x.length ? { x } : {}) }, disk => {
    for (const { key } of items) {
      if (still && !still(disk.user[key] ?? null)) throw new DecisionChanged();
      // A hold saved by another process since this call read the decisions (a caretaker's, or the person's own) is never written over unseen.
      if (disk.user[key]?.hold && !state.user[key]?.hold && !next.user[key]?.hold) throw new DecisionChanged();
    }
  });
  appendChainedMany(sentinelPaths(root).decisions, items.map(({ fileId, key, d }) => ({ type: 'user', data: { file: fileId, key, decision: d } })), now);
}

/** A decision without its time, for comparing two. */
const sameChoice = (d: UserDecision | undefined): string => d ? JSON.stringify([d.silo ?? null, d.sub ?? null, !!d.release, !!d.hold, d.tags ? [...d.tags].sort() : null, d.area ?? null, !!d.rule, !!d.bulk]) : '';

/**
 * What was decided about a note's sentences, carried to the name it comes back under from the Trash. The person's
 * decisions, the sorter's verdicts (with any lock a second opinion added) and the tag verdicts all go with it. A name can
 * be reused: where a decision or tag verdict already under the new name differs from the note's own, the sentence is kept
 * private until the person files it again (an older note's looser filing took over). Returns how
 * many sentences carried a decision of the person's.
 */
export function carryDecisions(root: string | undefined, fromId: string, toId: string, texts: string[], now = new Date()): number {
  if (fromId === toId || !texts.length) return 0;
  const { state } = loadState(root);
  const next: SentinelState = { ...state, user: { ...state.user }, model: { ...state.model }, ...(state.tag ? { tag: { ...state.tag } } : {}), ...(state.undone ? { undone: { ...state.undone } } : {}) };
  const carried: string[] = [];
  const touched = { m: [] as string[], u: [] as string[], t: [] as string[], x: [] as string[] };
  let any = false;
  for (const t of new Set(texts)) {
    const a = spanKey(fromId, t);
    const b = spanKey(toId, t);
    const older = state.user[b];
    const olderTag = state.tag?.[b];
    if (state.user[a] && !older) { next.user[b] = state.user[a]; carried.push(b); touched.u.push(b); any = true; }
    // What is already under the new name was decided about another note: if it differs, nothing is taken from either.
    const differs = (!!older && sameChoice(older) !== sameChoice(state.user[a])) || (!!olderTag && JSON.stringify(olderTag) !== JSON.stringify(state.tag?.[a]));
    if (differs) {
      const { release: _release, ...own } = state.user[a] ?? older ?? { at: now.toISOString() };
      const held: UserDecision = { ...own, hold: true };
      if (JSON.stringify(held) !== JSON.stringify(next.user[b])) { next.user[b] = held; if (!carried.includes(b)) carried.push(b); touched.u.push(b); any = true; }
    }
    if (olderTag && next.tag && JSON.stringify(olderTag) !== JSON.stringify(state.tag?.[a])) {
      // A limit an earlier restore put on the name stays on the line ([] is the strictest: no tag).
      const cap = state.tag?.[a]?.cap ?? olderTag.cap;
      if (state.tag?.[a]) next.tag[b] = { ...state.tag[a], ...(cap ? { cap: [...cap] } : {}) };
      else if (cap) next.tag[b] = { tag: null, top: [], margin: 0, sig: RESTORE_CAP_SIG, at: now.toISOString(), cap: [...cap] };
      else delete next.tag[b];
      touched.t.push(b); any = true;
    }
    // Merged, never left out: the stricter area, a lock kept, and every area on record for the headings over it.
    if (state.model[a]) {
      const merged = stricterModel(next.model[b], state.model[a]);
      if (JSON.stringify(merged) !== JSON.stringify(next.model[b])) { next.model[b] = merged; touched.m.push(b); any = true; }
    }
    if (next.user[b] && state.user[a]?.hold && !next.user[b].hold) { next.user[b] = { ...next.user[b], hold: true }; if (!carried.includes(b)) carried.push(b); touched.u.push(b); any = true; }
    if (state.tag?.[a] && next.tag && !next.tag[b]) { next.tag[b] = state.tag[a]; touched.t.push(b); any = true; }
    if (state.undone?.[a] && noteUndone(next, b, state.undone[a])) { touched.x.push(b); any = true; }
  }
  if (!any) return 0;
  save(root, next, touched);
  appendChained(sentinelPaths(root).decisions, 'carried', { from: fromId, to: toId, user: carried.length }, now);
  return carried.length;
}

/**
 * A note's name can be used again, and decisions are kept by name and sentence. Both calls below only ever add
 * "keep this private" (the filing stays for the headings): nothing is moved, given back or removed, so no line is read that was not before.
 *
 * A new note: every decision already under its name for one of its sentences was about another note.
 */
export function holdEarlierDecisions(root: string | undefined, id: string, texts: string[], now = new Date()): number {
  const { state, damaged } = loadState(root);
  if (damaged) return 0; // nothing is shared while they are damaged
  const keys = [...new Set(texts)].map(t => spanKey(id, t)).filter(k => state.user[k]);
  return addHolds(root, state, id, keys, 'held-new-note', now);
}

/**
 * A note back from Trash, `fromId` its name when it went there and `id` the one it has now: a decision made or taken back under
 * `fromId` since then was about another note of that name. A log that cannot be read counts as one that says so for every line.
 */
export function holdLaterDecisions(root: string | undefined, fromId: string, id: string, texts: string[], since: string, now = new Date()): number {
  const { state, damaged } = loadState(root);
  if (damaged) return 0;
  const of = new Map([...new Set(texts)].map(t => [spanKey(fromId, t), spanKey(id, t)]));
  const later = new Set([...of.keys()].filter(k => state.user[k] && state.user[k].at > since));
  try {
    for (const l of readLines(sentinelPaths(root).decisions)) {
      if (!l.includes('"user"')) continue;
      let e: { ts?: unknown; type?: unknown; data?: { key?: unknown } };
      try { e = JSON.parse(l) as typeof e; } catch { continue; } // a line cut off by a crash
      if (e.type === 'user' && typeof e.ts === 'string' && e.ts > since && typeof e.data?.key === 'string' && of.has(e.data.key)) later.add(e.data.key);
    }
  } catch { for (const k of of.keys()) later.add(k); }
  return addHolds(root, state, id, [...later].map(k => of.get(k)!), 'held-put-back', now);
}

/**
 * Put back re-judges the person's filings: a line of a note back from Trash whose filing names a tag (`tags` or
 * `sub`) that `stale` says no longer means what it meant (deleted, or now in another area than the line was filed in), or that a
 * 'tag-area' change recorded since `since` (the moment it went to Trash) moved, is kept private until the person files it again.
 * A decisions log that cannot be read counts as one that names every tag. Returns how many lines were held.
 */
export function holdStaleTagFilings(root: string | undefined, id: string, texts: string[], since: string, stale: (tag: string, u: UserDecision) => boolean, now = new Date()): number {
  const { state, damaged } = loadState(root);
  if (damaged) return 0;
  const moved = new Set<string>();
  let all = false;
  try {
    for (const l of readLines(sentinelPaths(root).decisions)) {
      if (!l.includes('"tag-area"')) continue;
      let e: { ts?: unknown; type?: unknown; data?: { tag?: unknown; from?: unknown; to?: unknown } };
      try { e = JSON.parse(l) as typeof e; } catch { continue; }
      if (e.type === 'tag-area' && typeof e.ts === 'string' && (!since || e.ts > since) && typeof e.data?.tag === 'string' && e.data.from !== e.data.to) moved.add(e.data.tag);
    }
  } catch { all = true; }
  const keys = [...new Set(texts)].map(t => spanKey(id, t)).filter(k => {
    const u = state.user[k];
    if (!u || u.hold) return false;
    const named = [...(u.tags ?? []), ...(u.sub ? [u.sub] : [])];
    return named.some(t => all || moved.has(t) || stale(t, u));
  });
  return addHolds(root, state, id, keys, 'held-put-back-tag', now);
}

function addHolds(root: string | undefined, state: SentinelState, id: string, keys: string[], type: string, now: Date): number {
  const open = keys.filter(k => !state.user[k]?.hold);
  if (!open.length) return 0;
  const next: SentinelState = { ...state, user: { ...state.user } };
  for (const k of open) {
    const { release: _release, area: _area, ...own } = state.user[k] ?? { at: '' };
    next.user[k] = { ...own, hold: true, at: now.toISOString() };
  }
  // A decision another process saved since the read is never written over unseen: nothing is saved, and the caller's change is not made.
  save(root, next, { u: open }, disk => { for (const k of open) if (JSON.stringify(disk.user[k]) !== JSON.stringify(state.user[k])) throw new DecisionChanged(); });
  appendChained(sentinelPaths(root).decisions, type, { file: id, lines: open.length }, now);
  return open.length;
}

/**
 * The buckets a person's answer really gives a line, as decide reads it: the strictest areas among its tags, else its area. null: no
 * filing. 'stale': it names a tag that is gone.
 */
function realFiling(u: UserDecision | undefined, tags: Map<string, Tag>): string[] | 'stale' | null {
  if (u?.tags?.length) {
    const t = u.tags.map(id => tags.get(id));
    if (t.some(x => !x)) return 'stale';
    const all = [...(t as Tag[]).map(x => ({ silo: tagSilo(x), bucket: tagBucket(x) })), ...(u.silo && isSilo(u.silo) ? [{ silo: u.silo, bucket: `${u.silo}/${u.sub ?? SUBS[u.silo][0]}` }] : [])];
    const top = Math.max(...all.map(x => siloRank(x.silo)));
    return [...new Set(all.filter(x => siloRank(x.silo) === top).map(x => x.bucket))].sort();
  }
  return u?.silo && isSilo(u.silo) ? [`${u.silo}/${u.sub ?? SUBS[u.silo][0]}`] : null;
}

/**
 * A restore never loosens a decision made since the backup. The vault just restored takes, for every
 * sentence, the stricter of its own decision and the one in `current` (the vault the person uses now): a "keep private" in either
 * holds; a "share it after all" (release) or "looks right" stays only where both say so; the sorter's verdicts merge (the stricter
 * area, the stricter flag, a lock kept).
 * The person's filing, by area or by tags, is compared by the area it really gives in its own vault:
 * the stricter stays, and the other is kept on record for the headings over the line; two that cannot be ranked, or one that names a
 * deleted tag, are both dropped and the line is kept private until the person files it again; a filing taken back since is not
 * brought back. Returns how many sentences each part tightened.
 */
export function tightenDecisionsFrom(root: string | undefined, current: SentinelState, now = new Date(), currentTags?: Map<string, Tag>): { held: number; released: number; filed: number; model: number; unclear: number; takenBack: number; waiting: number } {
  const { state } = loadState(root);
  const next: SentinelState = { ...state, user: { ...state.user }, model: { ...state.model }, ...(state.tag ? { tag: { ...state.tag } } : {}), ...(state.undone ? { undone: { ...state.undone } } : {}) };
  const touched = { m: [] as string[], u: [] as string[], x: [] as string[] };
  const out = { held: 0, released: 0, filed: 0, model: 0, unclear: 0, takenBack: 0, waiting: 0 };
  const hereTags = tagLookup(root).byId;
  const nowTags = currentTags ?? hereTags;
  const rank = (bs: string[]) => Math.max(...bs.map(b => siloRank(b.split('/')[0] as Silo)));
  for (const [k, marks] of Object.entries(current.undone ?? {})) if (noteUndone(next, k, marks)) touched.x.push(k);
  for (const k of new Set([...Object.keys(state.user), ...Object.keys(current.user ?? {})])) {
    const b = state.user[k];
    const c = current.user?.[k];
    const d: UserDecision = { ...(b ?? {}), at: b?.at ?? now.toISOString() };
    let changed = false;
    const unfile = () => { delete d.silo; delete d.sub; delete d.tags; delete d.rule; delete d.bulk; changed = true; };
    const takeNow = () => { unfile(); if (c?.silo && isSilo(c.silo)) { d.silo = c.silo; if (c.sub && isSub(c.silo, c.sub)) d.sub = c.sub; } if (c?.tags?.length) d.tags = [...c.tags]; if (c?.rule === true && d.tags) d.rule = true; if (c?.bulk === true && d.silo && !d.tags) d.bulk = true; };
    // A tag made since the backup is not in the restored vault (its id stays retired): the line waits, and the report says that (R6F-1).
    const lost = () => !!d.tags?.some(id => !hereTags.has(id));
    const count = () => { if (lost()) out.waiting++; else out.filed++; };
    const record = (add: string[]) => { if (noteUndone(next, k, add)) touched.x.push(k); };
    if (c?.hold && !d.hold) { d.hold = true; out.held++; changed = true; }
    if (d.release && !c?.release) { delete d.release; out.released++; changed = true; }
    if (d.area && c?.area !== d.area) { delete d.area; changed = true; }
    const rb = realFiling(b, hereTags);
    const rc = realFiling(c, nowTags);
    if (rc === null) {
      if (rb !== null && current.undone?.[k]?.includes(TAKEN_BACK)) { unfile(); out.takenBack++; }
    } else if (rc !== 'stale' && rb === null) { takeNow(); count(); }
    else if (rc !== 'stale' && rb !== null && rb !== 'stale') {
      const same = rb.length === rc.length && rb.every(x => rc.includes(x));
      if (same) { if (JSON.stringify([b?.silo, b?.sub, b?.tags]) !== JSON.stringify([c?.silo, c?.sub, c?.tags])) { takeNow(); if (lost()) out.waiting++; } }
      else if (rank(rc) > rank(rb) || (rank(rc) === rank(rb) && rb.every(x => rc.includes(x)))) { takeNow(); record(rb); count(); }
      else if (rank(rb) > rank(rc) || rc.every(x => rb.includes(x))) record(rc);
      else { unfile(); record([TAKEN_BACK, ...rb, ...rc]); d.hold = true; out.unclear++; }
    } else { unfile(); record([TAKEN_BACK, ...(Array.isArray(rb) ? rb : []), ...(Array.isArray(rc) ? rc : [])]); d.hold = true; out.unclear++; }
    if (!changed) continue;
    if (!d.silo && !d.release && !d.hold && !d.tags && !d.area) delete next.user[k]; else next.user[k] = d;
    touched.u.push(k);
  }
  for (const [k, c] of Object.entries(current.model ?? {})) {
    if (!c || !isSilo(c.silo)) continue;
    const b = state.model[k];
    // On a tie between two areas of the same strictness the one in use now stays: an app that could not read the line does not now.
    const merged = b && isSilo(b.silo) ? stricterModel(c, b) : c;
    if (b && b.silo === merged.silo && b.sub === merged.sub && b.flag === merged.flag && (b.adj?.silo ?? null) === (merged.adj?.silo ?? null) && (b.was?.length ?? 0) === (merged.was?.length ?? 0)) continue;
    next.model[k] = merged;
    touched.m.push(k);
    out.model++;
  }
  if (!touched.u.length && !touched.m.length && !touched.x.length) return out;
  save(root, next, touched);
  appendChained(sentinelPaths(root).decisions, 'restore-tightened', { ...out }, now);
  return out;
}

/**
 * The restore's tag rule, written in one save (src/vault/restore-tags.ts): `hold` lines are kept private ("keep this private", their
 * filing kept); every line in `caps` gets its cap (a verdict record is made for a line with none, under RESTORE_CAP_SIG).
 */
export function applyRestoreTagRule(root: string | undefined, hold: string[], caps: Map<string, string[]>, now = new Date()): { held: number; capped: number } {
  if (!hold.length && !caps.size) return { held: 0, capped: 0 };
  const { state } = loadState(root);
  const next: SentinelState = { ...state, user: { ...state.user }, tag: { ...(state.tag ?? {}) } };
  const touched = { u: [] as string[], t: [] as string[] };
  let held = 0;
  for (const k of new Set(hold)) {
    if (next.user[k]?.hold) continue;
    next.user[k] = { ...(next.user[k] ?? {}), hold: true, at: now.toISOString() };
    touched.u.push(k);
    held++;
  }
  for (const [k, cap] of caps) {
    const v = next.tag![k];
    next.tag![k] = v ? { ...v, cap: [...new Set(cap)].sort() } : { tag: null, top: [], margin: 0, sig: RESTORE_CAP_SIG, at: now.toISOString(), cap: [...new Set(cap)].sort() };
    touched.t.push(k);
  }
  save(root, next, touched);
  appendChained(sentinelPaths(root).decisions, 'restore-tag-rule', { held, capped: caps.size }, now);
  return { held, capped: caps.size };
}

export interface TagItem { key: string; tag: string | null; top: string[]; margin: number; second?: number; pair?: PairRecord; ctxTop?: string[]; base?: TagDecision['base']; zq?: { none: boolean } }

/** A local model's label of one sentence (zero-question layer). */
export interface ZqLabel { pick: string; model: string; for: string; at: string }

/** Record a batch of tag verdicts for one note. Returns how many changed anything. */
export function recordTags(root: string | undefined, fileId: string, items: TagItem[], sig: string, now = new Date()): number {
  return recordTagsMany(root, [{ fileId, items }], sig, now);
}

/** The tagger's verdicts for several notes at once: one save, one log entry per note (see recordModelMany). */
/** The day-one evidence as stored: top three guesses only, a failed second model kept as exactly a failure. */
function baseOf(b: TagDecision['base']): TagDecision['base'] {
  if (b === undefined || b === 'day-one') return b;
  return { top: b.top.slice(0, 3), margin: b.margin, second: b.second, ...(b.pair ? { pair: 'failed' in b.pair ? { model: b.pair.model, failed: true as const } : { ...b.pair, top: b.pair.top.slice(0, 3) } } : {}) };
}

export function recordTagsMany(root: string | undefined, notes: Array<{ fileId: string; items: TagItem[] }>, sig: string, now = new Date()): number {
  const { state } = loadState(root);
  const tag = { ...(state.tag ?? {}) };
  const entries: Array<{ type: string; data: unknown }> = [];
  let n = 0;
  for (const { fileId, items } of notes) {
    const logged: Array<{ key: string; tag: string | null }> = [];
    for (const it of items) {
      const before = tag[it.key];
      if (before && before.sig === sig && before.tag === it.tag && before.margin === it.margin && before.second === it.second && JSON.stringify(before.pair) === JSON.stringify(it.pair) && JSON.stringify(before.ctxTop ?? []) === JSON.stringify((it.ctxTop ?? []).slice(0, 3)) && JSON.stringify(before.base) === JSON.stringify(baseOf(it.base)) && JSON.stringify(before.zq) === JSON.stringify(it.zq)) continue;
      tag[it.key] = { tag: it.tag, top: it.top.slice(0, 3), margin: it.margin, ...(it.ctxTop?.length ? { ctxTop: it.ctxTop.slice(0, 3) } : {}), ...(it.second !== undefined ? { second: it.second } : {}), ...(it.pair ? { pair: 'failed' in it.pair ? { model: it.pair.model, failed: true as const } : { ...it.pair, top: it.pair.top.slice(0, 3) } } : {}), sig, at: now.toISOString(), ...(before?.cap ? { cap: [...before.cap] } : {}), ...(it.base !== undefined ? { base: baseOf(it.base) } : {}), ...(it.zq ? { zq: { none: it.zq.none === false ? false : true } } : {}), ...(before?.zl ? { zl: { ...before.zl } } : {}), ...(before?.ntf ? { ntf: { ...before.ntf } } : {}) };
      logged.push({ key: it.key, tag: it.tag });
    }
    if (logged.length) entries.push({ type: 'tags', data: { file: fileId, sig, items: logged } });
    n += logged.length;
  }
  if (!n) return 0;
  save(root, { ...state, tag }, { t: entries.flatMap(e => (e.data as { items: Array<{ key: string }> }).items.map(i => i.key)) });
  appendChainedMany(sentinelPaths(root).decisions, entries, now);
  return n;
}

/**
 * Records the zero-question labeller's answers (sentinel/zero-question.ts) beside the tag layer's verdict of each sentence. A sentence with
 * no verdict, or whose verdict the person has since replaced with an answer, is skipped. The log keeps only which sentences were labelled.
 */
export function recordZqLabels(root: string | undefined, fileId: string, items: Array<{ key: string; label: ZqLabel }>, now = new Date()): number {
  const { state } = loadState(root);
  const tag = { ...(state.tag ?? {}) };
  const logged: string[] = [];
  for (const it of items) {
    const v = tag[it.key];
    if (!v || state.user[it.key]?.tags || state.user[it.key]?.silo) continue;
    tag[it.key] = { ...v, zl: { pick: it.label.pick, model: it.label.model, for: it.label.for, at: it.label.at } };
    logged.push(it.key);
  }
  if (!logged.length) return 0;
  save(root, { ...state, tag }, { t: logged });
  appendChained(sentinelPaths(root).decisions, 'zq-labels', { file: fileId, n: logged.length }, now);
  return logged.length;
}

/**
 * Removes the zero-question labels of every sentence not in `liveKeys` (a note deleted or moved to the trash, a sentence edited), or of
 * every sentence when `liveKeys` is null (the setting turned off). Only the labels go; the verdicts stay as they are.
 */
export function forgetZqLabels(root: string | undefined, liveKeys: ReadonlySet<string> | null, now = new Date()): number {
  const { state } = loadState(root);
  const gone = Object.entries(state.tag ?? {}).filter(([k, v]) => v.zl !== undefined && (liveKeys === null || !liveKeys.has(k))).map(([k]) => k);
  if (!gone.length) return 0;
  const tag = { ...(state.tag ?? {}) };
  for (const k of gone) { const { zl: _drop, ...rest } = tag[k]; tag[k] = rest; }
  save(root, { ...state, tag }, { t: gone });
  appendChained(sentinelPaths(root).decisions, 'zq-labels-forgotten', { n: gone.length }, now);
  return gone.length;
}

/**
 * Writes the "nothing to file" verdict (`mark`) or the person's bring-back (`back`) beside each line's tag verdict, and one entry
 * per note in the chained decisions log. A line with no verdict, one the person has answered, one already marked (for `mark`), and one not
 * marked or already back (for `back`) is skipped. Returns how many lines changed.
 */
export function recordNothingToFile(root: string | undefined, kind: 'mark' | 'back', items: Array<{ fileId: string; key: string }>, logType: string, now = new Date()): number {
  const at = now.toISOString();
  const byFile = new Map<string, string[]>();
  underDecisionsLock(root, () => {
    const { state } = loadState(root);
    const tag = { ...(state.tag ?? {}) };
    for (const it of items) {
      const v = tag[it.key];
      if (!v || state.user[it.key]?.tags?.length || state.user[it.key]?.silo) continue;
      if (kind === 'mark' ? v.ntf !== undefined : (!v.ntf || v.ntf.back !== undefined)) continue;
      tag[it.key] = { ...v, ntf: kind === 'mark' ? { at } : { at: v.ntf!.at, back: at } };
      if (!byFile.has(it.fileId)) byFile.set(it.fileId, []);
      byFile.get(it.fileId)!.push(it.key);
    }
    const keys = [...byFile.values()].flat();
    if (keys.length) saveLocked(root, { ...state, tag }, { t: keys });
  });
  if (!byFile.size) return 0;
  appendChainedMany(sentinelPaths(root).decisions, [...byFile].map(([file, keys]) => ({ type: logType, data: { file, keys } })), now);
  return [...byFile.values()].reduce((n, k) => n + k.length, 0);
}

/** Records the area adjudicator's answer on sentences whose area decision is still the one it judged. */
export function recordAreaAdjudication(root: string | undefined, fileId: string, items: Array<{ key: string; silo: Silo; judged: { silo: Silo; at: string } }>, model: string, now = new Date()): number {
  const { state } = loadState(root);
  const next: SentinelState = { ...state, model: { ...state.model } };
  const logged: Array<{ key: string; silo: Silo }> = [];
  for (const it of items) {
    const m = next.model[it.key];
    if (!m || m.silo !== it.judged.silo || m.at !== it.judged.at || !isSilo(it.silo)) continue;
    next.model[it.key] = { ...m, adj: { silo: it.silo, model, at: now.toISOString() } };
    const had = m.adj ? `${m.adj.silo}/${SUBS[m.adj.silo][0]}` : null;
    if (had && m.adj!.silo !== it.silo && !m.was?.includes(had)) next.model[it.key] = { ...next.model[it.key], was: [...(m.was ?? []), had] };
    logged.push({ key: it.key, silo: it.silo });
  }
  if (!logged.length) return 0;
  save(root, next, { m: logged.map(l => l.key) });
  appendChained(sentinelPaths(root).decisions, 'adjudicate-area', { file: fileId, model, items: logged }, now);
  return logged.length;
}

/** Records the second opinion on sentences whose locked filing is still the one it was asked about (second-opinion.ts). */
export function recordSecondOpinion(root: string | undefined, fileId: string, items: Array<{ key: string; of: string; at: string; subjects: string[]; to?: string }>, model: string, now = new Date()): number {
  const { state } = loadState(root);
  const next: SentinelState = { ...state, model: { ...state.model } };
  const logged: Array<{ key: string; of: string; subjects: string[]; to?: string }> = [];
  for (const it of items) {
    const m = next.model[it.key];
    if (!m || `${m.silo}/${m.sub}` !== it.of || m.at !== it.at || SILO_INFO[m.silo].posture !== 'locked') continue;
    // Opened only into an everyday bucket; an answer that names a subject, or has nowhere everyday to go, only records that it was asked.
    const to = !it.subjects.length && it.to && isBucket(it.to) && SILO_INFO[it.to.split('/')[0] as Silo].posture !== 'locked' ? it.to : undefined;
    next.model[it.key] = { ...m, second: { of: it.of, subjects: it.subjects.slice(0, 4), ...(to ? { to } : {}), model, at: now.toISOString() } };
    logged.push({ key: it.key, of: it.of, subjects: it.subjects.slice(0, 4), ...(to ? { to } : {}) });
  }
  if (!logged.length) return 0;
  save(root, next, { m: logged.map(l => l.key) });
  appendChained(sentinelPaths(root).decisions, 'second-opinion', { file: fileId, model, items: logged }, now);
  return logged.length;
}

/** Records the subject check's answers on sentences whose tag verdict still gives the tag that was asked about (control 292h). */
export function recordSubjectChecks(root: string | undefined, fileId: string, items: Array<{ key: string; of: string; mentions: string[] | null; own?: boolean | null }>, model: string, now = new Date()): number {
  const { state } = loadState(root);
  const tag = { ...(state.tag ?? {}) };
  const logged: Array<{ key: string; of: string; mentions: string[] | null }> = [];
  for (const it of items) {
    const v = tag[it.key];
    if (!v || !(v.tag === it.of || v.top[0] === it.of)) continue;
    tag[it.key] = { ...v, chk: { of: it.of, mentions: it.mentions ? it.mentions.slice(0, 6) : null, ...(it.own !== undefined ? { own: it.own } : {}), model, at: now.toISOString() } };
    logged.push({ key: it.key, of: it.of, mentions: it.mentions ? it.mentions.slice(0, 6) : null });
  }
  if (!logged.length) return 0;
  save(root, { ...state, tag }, { t: logged.map(l => l.key) });
  appendChained(sentinelPaths(root).decisions, 'subject-check', { file: fileId, model, items: logged.map(l => ({ key: l.key, of: l.of, n: l.mentions?.length ?? null })) }, now);
  return logged.length;
}

/** Records the adjudicator's settled tags on sentences whose tag verdict is still current (same signature). */
export function recordAdjudication(root: string | undefined, fileId: string, items: Array<{ key: string; tags: string[]; sig: string; raw?: { primary: string | null; also: string[] } }>, model: string, now = new Date()): number {
  const { state } = loadState(root);
  const tag = { ...(state.tag ?? {}) };
  const logged: Array<{ key: string; tags: string[] }> = [];
  for (const it of items) {
    const v = tag[it.key];
    if (!v || v.sig !== it.sig) continue;
    tag[it.key] = { ...v, adj: { tags: [...new Set(it.tags)].slice(0, 3), model, at: now.toISOString(), ...(it.raw ? { raw: it.raw } : {}) } };
    logged.push({ key: it.key, tags: it.tags });
  }
  if (!logged.length) return 0;
  save(root, { ...state, tag }, { t: logged.map(l => l.key) });
  appendChained(sentinelPaths(root).decisions, 'adjudicate', { file: fileId, model, items: logged }, now);
  return logged.length;
}

/** The whole-note setting changed while a sweep was reading: nothing of that read is stored. */
class WholeNoteStale extends Error {}

/** What the whole-note reader decided for one sentence (whole-note.ts): the tag it files it under, or null to leave it held. */
export interface WholeNoteItem { key: string; sig: string; h: string; nh: string; /** The setting's token the note was read under. */ g: string; tag: string | null; chk?: { mentions: string[] | null; own?: boolean | null };
  /** Rule S2: the verification question's answer for a release (stored in place of a subject-check answer). */
  r2?: { own: boolean; this_tag: boolean; other_tags: string[] };
  /** Rule S2, a line the tag layer itself delivers: the one tag the reader named for it, or null. Present only on such a line; `tag` is then null and nothing is filed. */
  one?: string | null;
  /** The reader's own single tag for the line and its protected flags (display only, TagDecision.wnNamed), with the tags version read under. */
  named?: { tag: string | null; prot: string[]; tv: string; /** Every reader answered and named no tag (whole-note.ts readerNamedNone). */ none?: true };
  /** Only `named` is stored for this line: it was not one the reader was asked to decide, and nothing else of its record changes. */
  nameOnly?: true;
  /** Rule RX decided this line (whole-note.ts rxFinish): stored as wn.rx. */
  rx?: true;
  /** Stored as wn.rel (see TagDecision.wn.rel). */
  rel?: true }

/**
 * Records the whole-note reader's decisions on sentences whose tag verdict is still current (same signature). A release is stored as the
 * adjudicator stores a settled tag (analyze.ts reads it in layerTagsRaw, so every hold after it still applies) together with the subject
 * check's answer for that tag (control 292h). A hold only marks the sentence as asked, and takes back a release this reader made earlier.
 * `current` is asked under the decisions lock, against the setting on disk, just before anything is written: when it says no (the person
 * turned the reader off, or on again, or changed it, since the read started) nothing is stored and 0 is returned. The forget that follows "off" takes the same lock, so whichever comes second, nothing of a read made under an older setting stays.
 */
export function recordWholeNote(root: string | undefined, fileId: string, items: WholeNoteItem[], model: string, now = new Date(), current?: () => boolean): number {
  if (current && !current()) return 0;
  const { state } = loadState(root);
  const tag = { ...(state.tag ?? {}) };
  const logged: Array<{ key: string; tag: string | null }> = [];
  for (const it of items) {
    let v = tag[it.key];
    if (!v || v.sig !== it.sig) continue;
    const at = now.toISOString();
    const named = it.named ? { wnNamed: { tag: typeof it.named.tag === 'string' ? it.named.tag : null, prot: it.named.prot.filter(p => typeof p === 'string').slice(0, 8), h: it.h, nh: it.nh, g: it.g, tv: it.named.tv, at, ...(it.named.none === true && typeof it.named.tag !== 'string' ? { none: true as const } : {}) } } : {};
    // A line the reader was not asked to decide: only its display-only record changes.
    if (it.nameOnly) { if (it.named) { tag[it.key] = { ...v, ...named }; logged.push({ key: it.key, tag: null }); } continue; }
    if (it.named) { v = { ...v, ...named }; tag[it.key] = v; }
    // Rule S2, a line the tag layer itself delivers: only the reader's one tag is kept beside the verdict; nothing is filed or taken from it.
    if (it.one !== undefined) { tag[it.key] = { ...v, wn: { h: it.h, nh: it.nh, g: it.g, at, one: typeof it.one === 'string' ? it.one : null, ...(it.rx === true ? { rx: true as const } : {}), ...(it.rel === true ? { rel: true as const } : {}) } }; logged.push({ key: it.key, tag: null }); continue; }
    // Rule S2, a release: the verification answer stands in place of the subject check, so no subject-check answer is kept with it.
    if (it.tag !== null && it.r2) { const { chk: _chk, ...rest } = v; tag[it.key] = { ...rest, adj: { tags: [it.tag], model, at }, wn: { h: it.h, nh: it.nh, g: it.g, at, r2: { own: it.r2.own, this_tag: it.r2.this_tag, other_tags: [...it.r2.other_tags].slice(0, 8) }, ...(it.rx === true ? { rx: true as const } : {}) } }; }
    else if (it.tag !== null) tag[it.key] = { ...v, adj: { tags: [it.tag], model, at }, chk: { of: it.tag, mentions: it.chk?.mentions ? it.chk.mentions.slice(0, 6) : null, ...(it.chk?.own !== undefined ? { own: it.chk.own } : {}), model, at }, wn: { h: it.h, nh: it.nh, g: it.g, at } };
    else { const { adj, chk, ...rest } = v; tag[it.key] = { ...(adj && adj.model === model ? { ...rest, ...(chk && chk.model !== model ? { chk } : {}) } : v), wn: { h: it.h, nh: it.nh, g: it.g, at } }; }
    logged.push({ key: it.key, tag: it.tag });
  }
  if (!logged.length) return 0;
  try {
    save(root, { ...state, tag }, { t: logged.map(l => l.key) }, () => { if (current && !current()) throw new WholeNoteStale(); });
  } catch (e) { if (e instanceof WholeNoteStale) return 0; throw e; }
  appendChained(sentinelPaths(root).decisions, 'whole-note', { file: fileId, model, items: logged }, now);
  return logged.length;
}

/**
 * Takes back everything the whole-note reader stored (its filings, their subject-check answers and its markers), for the person turning it
 * off: nothing of it can come back without a fresh read. Writes nothing when there is nothing of it.
 */
export function forgetWholeNote(root: string | undefined, model: string, now = new Date()): number {
  WHOLE_NOTE_FORGET.between?.();
  // Read and written under the one lock (as prune): a filing another process saved after this call began, and before it saves, is found and
  // taken back too. Reading first and saving later left such a filing stored after "off" (it could not be
  // delivered, as off means no filing is read, but it stayed at rest).
  const n = underDecisionsLock(root, () => {
    const { state } = loadState(root);
    const tag = { ...(state.tag ?? {}) };
    const keys: string[] = [];
    for (const [k, v] of Object.entries(tag)) {
      if (!v.wn && !v.wnNamed && v.adj?.model !== model) continue;
      const { wn: _wn, wnNamed: _named, adj, chk, ...rest } = v;
      tag[k] = { ...rest, ...(adj && adj.model !== model ? { adj } : {}), ...(chk && chk.model !== model ? { chk } : {}) };
      keys.push(k);
    }
    if (keys.length) saveLocked(root, { ...state, tag }, { t: keys });
    return keys.length;
  });
  if (!n) return 0;
  appendChained(sentinelPaths(root).decisions, 'whole-note-off', { items: n }, now);
  return n;
}

/** For tests only: called when a forget has begun and before it reads and saves (the window a filing of another process could fall into). */
export const WHOLE_NOTE_FORGET: { between: null | (() => void) } = { between: null };

/** Forget verdicts for sentences that no longer exist anywhere. */
export function prune(root: string | undefined, liveKeys: Set<string>): number {
  // Read and written under the one lock: nothing another process saves in between can be lost.
  return underDecisionsLock(root, () => {
    const { state } = loadState(root);
    const dead = [...Object.keys(state.model), ...Object.keys(state.user), ...Object.keys(state.tag ?? {}), ...Object.keys(state.undone ?? {})].filter(k => !liveKeys.has(k));
    if (!dead.length) return 0;
    const next: SentinelState = { v: 1, model: { ...state.model }, user: { ...state.user }, tag: { ...(state.tag ?? {}) }, ...(state.undone ? { undone: { ...state.undone } } : {}) };
    for (const k of dead) { delete next.undone?.[k]; delete next.model[k]; delete next.user[k]; delete next.tag![k]; }
    saveLocked(root, next);
    return new Set(dead).size;
  }, 'the log is busy in another Shrugbit process; try again');
}
