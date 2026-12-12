/**
 * Caretaker: the person may point their own private agent (a model on this Mac, or one on a server they
 * rent) at Shrugbit to help sort notes to the person's own preferences. The owner's design: a layer of separation between the app and
 * the agent. This file is that layer.
 *
 * What it guarantees:
 * - Off by default, behind its own switch. A missing, damaged, linked or unreadable switch file is off (fail closed).
 * - A caretaker is a connection made only from the owner's page (re-proof like any new app key). It is an answers-only connection
 * (mode 'answers'), so every existing note-reading door (search, fetch, get_context, resources) already refuses it; it gets only the
 * four caretaker tools, and no other connection gets them.
 * - It lists, and takes a decision on, only a sentence that passes every check an ordinary read makes (spanGate, with the closed areas),
 * except one: it is still waiting to be sorted and nothing else holds it. A sentence held for any other reason
 * (said to be kept between us, kept private, a secret, an instruction, "not sure", placed by the model alone) is not listed. Sorting
 * decisions or closed areas that cannot be read: nothing is listed and every decision is refused. Never a locked area, whatever the
 * connection file says; never a sentence the person already decided or confirmed.
 * - It may only make things stricter. Applied directly: "keep this private" (hold), which also ends any "share it after all"
 * (release), the same order as the restore's stricter-of-two rule (src/sentinel/state.ts, tightenDecisionsFrom: a hold in either
 * holds; a release stays only where both say so), and "make this note private" (the one share level no connection can ever read,
 * src/sentinel/policy.ts fileGate). Everything else (another area, tags, sharing after all, any other share level) is only kept as a
 * suggestion that waits for the person; nothing in a suggestion is applied by code.
 * - Every applied change is kept with what it replaced, so the person can undo it. When the list is full, new decisions are refused
 * until the person reviews it: an undo record is never pushed out.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { homePaths, writePrivate } from '../home.js';
import { fileInfo, physicalPath, readText, readTextIfExists, writeText } from '../secure/vault-fs.js';
import { LOCKED_SILOS, SILO_INFO, isSilo, type Silo } from '../context/silo.js';
import { DecisionChanged, loadState, type UserDecision } from '../sentinel/state.js';
import { OneAnswerRefused, recordAnswers } from '../sentinel/one-answer.js';
import { withFileLock } from '../sentinel/chain.js';
import { lockedInRecord } from '../sentinel/hint-hold.js';
import { fileGate, spanGate } from '../sentinel/policy.js';
import type { FileAnalysis, SpanView } from '../sentinel/analyze.js';
import { snapshotVault } from '../understand/retrieve.js';
import { chestHits } from '../chest/chest.js';
import { vaultCode } from '../secure/vault-secret.js';
import { listContext, updateItem } from '../context/vault.js';
import { checkProfileText } from '../profile/gate.js';
import { secretIn } from '../profile/privacy.js';
import { closedView } from '../context/closed.js';
import { createGrant, endedOnThisComputer, grantActive, GRANTABLE, loadGrants, type Grant } from './grants.js';
import type { Share } from '../context/doc.js';

/** The words next to the switch and on the card. */
export const CARETAKER_LABEL = 'Caretaker (experimental): let your own private agent help sort your notes; off unless you turn it on';
export const CARETAKER_WARNING = 'A caretaker reads the sentences it is allowed to sort: the words of those sentences, their area and tag guesses, and the sorting preferences you write here. If the agent runs on a cloud AI company\'s service, everything it reads is sent to that company. It never sees Iron Chest values, secrets, private notes or areas you did not tick. It can only make things more private by itself; anything else waits for you.';

const SWITCH = 'caretaker.json';
const PREFS = 'caretaker-preferences.txt';
const RECORD = 'caretaker-record.json';
const MAX_PREFS = 4000;
const MAX_LIST = 25;
export const MAX_KEPT = 500;

const at = (root: string | undefined, f: string) => path.join(homePaths(root).root, f);

const isLink = (f: string): boolean => {
  try { const st = fs.lstatSync(f); return st.isSymbolicLink() || st.nlink > 1; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
};
/** The only content that reads as on: exactly what setCaretaker(true) writes, nothing more, less or twice. */
const ON = /^\{"on":true,"at":"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"\}\n$/;

/** Whether the switch says on: a real file (no link, sealed or plain) holding exactly what Shrugbit writes. Anything else, an error included, is off. */
export function caretakerOn(root?: string): boolean {
  try {
    const f = at(root, SWITCH);
    if (isLink(f) || isLink(physicalPath(f))) return false;
    const raw = readTextIfExists(f);
    return raw !== null && ON.test(raw);
  } catch { return false; }
}

/** Saves the person's choice. Anything not exactly true is off. */
export function setCaretaker(on: boolean, root?: string): void {
  writePrivate(at(root, SWITCH), `${JSON.stringify({ on: on === true, at: new Date().toISOString() })}\n`);
}

export const isCaretaker = (g: Pick<Grant, 'caretaker'>): boolean => g.caretaker === true;

/** Preferences are read by the agent, so they are screened like Profile notes: no Iron Chest value, no secret, nothing that loosens a protection. */
function checkPreferences(text: string, root?: string): void {
  checkProfileText(text, root);
  if (text.split('\n').some(l => secretIn(l)) || secretIn(text)) throw new Error('your sorting preferences hold something that looks like a password, key or card number, so they were not saved');
}

/** The person's sorting preferences, as they wrote them. Empty when none, unreadable, or no longer passing the screen (a value put in the Iron Chest since). */
export function readPreferences(root?: string): string {
  try {
    const text = (readTextIfExists(at(root, PREFS)) ?? '').slice(0, MAX_PREFS);
    if (text) checkPreferences(text, root);
    return text;
  } catch { return ''; }
}
export function writePreferences(text: string, root?: string): void {
  const clean = String(text ?? '').replace(/\r\n?/g, '\n');
  if (clean.length > MAX_PREFS) throw new Error(`your sorting preferences are longer than ${MAX_PREFS} characters; nothing was saved`);
  if (clean) checkPreferences(clean, root);
  writeText(at(root, PREFS), clean);
}

export interface CaretakerChange {
  id: string; at: string; grantId: string; vendor: string;
  what: 'hold' | 'note-private';
  fileId: string; key?: string;
  /** What it replaced: the person's decision for the sentence (null = none), or the note's share level. */
  before: Omit<UserDecision, 'at'> | null | Share;
  after: Omit<UserDecision, 'at'> | Share;
  undone?: string;
  /** The person looked at it and keeps it: the only other way it may leave a full list. */
  kept?: string;
  /** note-private: the note's file as the caretaker left it. Anything written to it since refuses the undo. */
  mark?: string;
}
export interface CaretakerSuggestion {
  id: string; at: string; grantId: string; vendor: string;
  fileId: string; key: string;
  change: { kind: 'area'; area: Silo } | { kind: 'tags'; tags: string[] } | { kind: 'share-after-all' } | { kind: 'share-level'; share: string };
  done?: string;
}
interface Record_ { changes: CaretakerChange[]; suggestions: CaretakerSuggestion[] }

/** The caretaker's record. Unreadable means a damaged record: thrown, so nothing is applied without a way to undo it. */
export function readRecord(root?: string): Record_ {
  const raw = readTextIfExists(at(root, RECORD));
  if (raw === null) return { changes: [], suggestions: [] };
  const v = JSON.parse(raw) as Partial<Record_>;
  if (!v || !Array.isArray(v.changes) || !Array.isArray(v.suggestions)) throw new Error('the caretaker record cannot be read');
  return { changes: v.changes, suggestions: v.suggestions };
}
function saveRecord(r: Record_, root?: string): void {
  writeText(at(root, RECORD), JSON.stringify(r));
}
/** One writer at a time, across processes: two decisions at once never lose one another's undo record. */
const locked = <R>(root: string | undefined, fn: () => R): R =>
  withFileLock(`${at(root, RECORD)}.lock`, fn, 'the caretaker record is busy in another Shrugbit process; try again');

/** Makes room by dropping the oldest entry the person is finished with; false when there is none (full until reviewed). */
function room<T>(list: T[], finished: (x: T) => boolean): boolean {
  while (list.length >= MAX_KEPT) {
    const i = list.findIndex(finished);
    if (i < 0) return false;
    list.splice(i, 1);
  }
  return true;
}
export const RECORD_FULL = 'the list of caretaker changes is full; nothing more is taken until the person reviews it';

export interface CaretakerInput { vendor: string; shares?: Share[]; silos?: Silo[]; days?: number | null }

/**
 * Narrowest useful default: public notes, the open everyday areas, and Other (where a sentence nobody has sorted yet sits; without it
 * a caretaker has nothing to sort). A sentence a detector ties to any other area is still never listed (listable).
 */
export const CARETAKER_DEFAULT_SILOS: Silo[] = [...(Object.keys(SILO_INFO) as Silo[]).filter(s => SILO_INFO[s].posture === 'open'), 'other'];

/** A caretaker connection, from the owner's page only (the server route takes the owner's re-proof). Refused while the switch is off. */
export function createCaretaker(input: CaretakerInput, root?: string): { grant: Grant; token: string } {
  if (!caretakerOn(root)) throw new Error('Turn on Caretaker (experimental) first.');
  const shares = input.shares?.length ? [...new Set(input.shares)] : ['public' as Share];
  if (shares.some(s => !GRANTABLE.includes(s))) throw new Error('a caretaker may read public and/or personal notes only');
  const silos = input.silos?.length ? [...new Set(input.silos)] : [...CARETAKER_DEFAULT_SILOS];
  if (silos.some(s => !isSilo(s) || SILO_INFO[s].posture === 'locked')) throw new Error('a caretaker never reads a locked area (identity, health, money, beliefs)');
  return createGrant({ vendor: input.vendor, kinds: ['note'], shares, silos, days: input.days === undefined ? 30 : input.days, mode: 'answers', preset: 'caretaker', caretaker: true }, root);
}

/**
 * The grant as the reading rules see it: its own scope, reading, minus what the person closed and every locked area, whatever the
 * connection file says. Tags stay, so they can only narrow. Null when the closed areas cannot be read: then nothing is readable.
 */
function readingView(g: Grant, root?: string): Grant | null {
  try {
    const v = closedView(root);
    if (v.damaged) return null;
    const closed = [...new Set([...(g.scope.closed ?? []), ...v.areas.map(a => a.silo)])];
    const silos = (g.scope.silos ?? []).filter(s => isSilo(s) && !LOCKED_SILOS.includes(s) && !closed.includes(s));
    return { ...g, mode: 'read', leases: undefined, scope: { ...g.scope, silos, closed } };
  } catch { return null; }
}

/** The one reason for waiting a caretaker may look past: nobody has sorted it, and no other hold applies (sentinel/analyze.ts decide tests this one last). */
const UNSORTED = 'waiting for the local AI to sort it; not shared until then';

/** May this caretaker see this sentence? Fail closed on anything unexpected. */
function listable(g: Grant, a: FileAnalysis, s: SpanView, root?: string, decidedToo = false, unsureToo = false, tagGuessToo = false): boolean {
  if (fileGate(g, a.file, true) !== null) return false;
  if (s.secret || s.hidden || s.injection || s.state === 'secret' || s.state === 'quarantined' || s.state === 'dropped') return false;
  // Anything the person said about the line, "Looks right" included, or the whole note's area: theirs, not the caretaker's.
  // (`decidedToo`: asked only by the helper for a neighbouring sentence it shows its local model as context; never to list or sort one.)
  if (!decidedToo && (s.user || a.file.siloBy === 'user')) return false;
  if (decidedToo && (s.user?.hold || s.junk)) return false;
  // `unsureToo`: asked only by the helper (connect/helper.ts), for a sentence that waits because the area sorter was unsure and whose
  // every guess is an everyday area (everydayUnsure). A caretaker connection never asks, so it never lists one.
  // `tagGuessToo`: asked only by the helper with the locked-areas switch on, for a sentence that waits only because the tag layer's first guess
  // is a tag in a locked area (control 292f); a caretaker connection never lists one.
  if (s.state === 'pending' ? (s.tagGuessHeld ? !tagGuessToo : s.areaUnsure ? !(unsureToo && everydayUnsure(s)) : s.why !== UNSORTED) : s.state !== 'shareable') return false;
  // Every other check an ordinary read makes: areas, closed areas, tags, buckets, lanes, model-placed.
  if (spanGate(g, { ...s, state: 'shareable' }) !== null) return false;
  // A pending sentence has passed no area rule yet: every area it touches and every area the sorter thought of must be the grant's.
  const allowed = g.scope.silos ?? [];
  const alts = (s.model?.alts ?? []).map(x => x.split('/')[0]);
  if (![s.silo, ...s.silos, ...s.detections.map(d => d.silo), ...alts].every(x => isSilo(x) && allowed.includes(x as Silo))) return false;
  try { if (chestHits(s.text, root).length) return false; } catch { return false; }
  return true;
}

/**
 * A sentence that waits only because the area sorter was unsure of its filing, with no sign of a locked area anywhere in what the
 * sorter stored: the filing itself, each of its nearest guesses, what it found reading the sentence with the sentences before it, a
 * reviewing model's answer, a locked filing it left (a second opinion, an earlier sort), a fixed rule, the follow-on rule. Any locked
 * area among them, or anything that cannot be read: no. Fail closed.
 */
export function everydayUnsure(s: SpanView): boolean {
  try {
    const m = s.model;
    if (s.state !== 'pending' || !s.areaUnsure || !m || !m.model.startsWith('embed:') || s.user || s.secret || s.hidden || s.injection || s.junk) return false;
    // The one test of "a locked area anywhere in the sorter's record" (sentinel/hint-hold.ts), never a copy that can drift.
    return !lockedInRecord(s);
  } catch { return false; }
}

const needsSorting = (s: SpanView): boolean => s.state === 'pending' || s.areaUnsure || s.byModelOnly || s.tags === null || (s.tags?.length ?? 0) === 0;

/** The id the agent sees for a sentence: keyed with the vault's secret, so it cannot be used to confirm a guessed note and line. */
const opaque = (g: Grant, key: string, root?: string) => `s_${vaultCode(root, 'caretaker-sentence', `${g.id}\u0000${key}`).slice(0, 20)}`;
const opaqueNote = (g: Grant, fileId: string, root?: string) => `n_${vaultCode(root, 'caretaker-note', `${g.id}\u0000${fileId}`).slice(0, 20)}`;

interface Found { a: FileAnalysis; s: SpanView }
/** Every sentence this caretaker may sort, or null when the sorting decisions or the closed areas cannot be read (nothing then). */
function listableAll(g: Grant, root?: string): Found[] | null {
  try { if (loadState(root).damaged) return null; } catch { return null; }
  const view = readingView(g, root);
  if (!view) return null;
  const out: Found[] = [];
  for (const a of snapshotVault(root).analyses) for (const s of a.spans) if (s.unit !== 'heading' && listable(view, a, s, root)) out.push({ a, s });
  return out;
}

/**
 * For the helper (connect/helper.ts), which runs a model on this computer over the same sentences a caretaker may sort: every sentence
 * that waits and passes the checks above for this scope, each with the sentences of its own note that may be shown beside it as
 * context (they pass the same checks, except that the person may already have filed them). Null when the sorting decisions or the
 * closed areas cannot be read: nothing then.
 */
export function sortableWithContext(g: Grant, root?: string, unsureToo = false, tagGuessToo = false): Array<{ a: FileAnalysis; s: SpanView; before: SpanView | null; after: SpanView | null }> | null {
  try { if (loadState(root).damaged) return null; } catch { return null; }
  const view = readingView(g, root);
  if (!view) return null;
  const out: Array<{ a: FileAnalysis; s: SpanView; before: SpanView | null; after: SpanView | null }> = [];
  for (const a of snapshotVault(root).analyses) {
    const body = a.spans.filter(s => s.unit !== 'heading');
    body.forEach((s, i) => {
      if (!needsSorting(s) || !listable(view, a, s, root, false, unsureToo, tagGuessToo)) return;
      const near = (x: SpanView | undefined) => (x && listable(view, a, x, root, true) ? x : null);
      out.push({ a, s, before: near(body[i - 1]), after: near(body[i + 1]) });
    });
  }
  return out;
}

export interface ListedSentence { id: string; note: string; text: string; area: string; area_unsure: boolean; area_guesses: string[]; tag_guesses: string[]; tags: string[] | null }

/** Tool (a): sentences that need sorting, only ones this grant may read. */
export function caretakerList(g: Grant, root?: string, offset = 0): { sentences: ListedSentence[]; next_offset: number | null; spans: SpanView[]; fileIds: string[] } {
  const found = listableAll(g, root);
  if (!found) throw new Error('your sorting decisions or closed areas cannot be read, so nothing is listed');
  const all = found.filter(x => needsSorting(x.s));
  const page = all.slice(offset, offset + MAX_LIST);
  return {
    sentences: page.map(({ a, s }) => ({ id: opaque(g, s.key, root), note: opaqueNote(g, a.file.id, root), text: s.text, area: s.silo, area_unsure: !!s.areaUnsure || s.state === 'pending', area_guesses: (s.model?.alts ?? []).slice(0, 3), tag_guesses: s.tagTop.slice(0, 3), tags: s.tags })),
    next_offset: offset + MAX_LIST < all.length ? offset + MAX_LIST : null,
    spans: page.map(x => x.s),
    fileIds: [...new Set(page.map(x => x.a.file.id))],
  };
}

export type CaretakerOutcome = { applied: true; change: CaretakerChange } | { applied: false; suggestion: CaretakerSuggestion } | { applied: false; refused: string } | { applied: false; unchanged: string };

const strip = (u: UserDecision | null): Omit<UserDecision, 'at'> | null => { if (!u) return null; const { at: _a, ...rest } = u; void _a; return rest; };

/**
 * Tool (c): a sorting decision. Applied only when stricter (see the file's header); anything else becomes a suggestion that waits.
 * `change` is the agent's own words: { keep_private: true } | { note_private: true } | { area } | { tags } | { share_after_all: true } | { share_level }.
 */
export function caretakerDecide(g: Grant, id: string, change: Record<string, unknown>, root?: string, now = new Date()): CaretakerOutcome {
  if (Object.keys(change).length === 1 && change.share_level === 'private') change = { note_private: true };
  return locked(root, () => decideNow(g, id, change, root, now));
}
function decideNow(g: Grant, id: string, change: Record<string, unknown>, root: string | undefined, now: Date): CaretakerOutcome {
  if (!caretakerOn(root)) return { applied: false, refused: 'the caretaker is switched off' };
  const all = listableAll(g, root);
  if (!all) return { applied: false, refused: 'your sorting decisions or closed areas cannot be read' };
  const found = all.find(x => opaque(g, x.s.key, root) === id);
  if (!found) return { applied: false, refused: 'not a sentence this caretaker may sort' };
  const { a, s } = found;
  const keys = Object.keys(change).filter(k => change[k] !== undefined);
  if (keys.length !== 1) return { applied: false, refused: 'name exactly one change' };
  const base = { id: `c_${randomBytes(6).toString('hex')}`, at: now.toISOString(), grantId: g.id, vendor: g.vendor, fileId: a.file.id };
  const record = readRecord(root);
  // Stricter, applied: keep this sentence private (state.ts tightenDecisionsFrom: a hold in either holds; a release only where both say so).
  if (keys[0] === 'keep_private' && change.keep_private === true) {
    const before = strip(s.user);
    const after: Omit<UserDecision, 'at'> = { ...(before ?? {}), hold: true };
    delete after.release;
    const c: CaretakerChange = { ...base, what: 'hold', key: s.key, before, after };
    // Read the person's decision again, just before it is replaced (R4A-3): one saved since the vault was read is not overwritten.
    let now2: ReturnType<typeof loadState>;
    try { now2 = loadState(root); } catch { return { applied: false, refused: 'your sorting decisions cannot be read' }; }
    if (now2.damaged || JSON.stringify(strip(now2.state.user[s.key] ?? null)) !== JSON.stringify(before)) return { applied: false, refused: 'the person changed this sentence just now; nothing was changed' };
    const was: Record_ = { changes: [...record.changes], suggestions: record.suggestions };
    if (!room(record.changes, x => !!x.undone || !!x.kept)) return { applied: false, refused: RECORD_FULL };
    record.changes.push(c);
    saveRecord(record, root);
    // And once more under the decisions file's own lock: a decision saved between the look above and this save stands.
    try { recordAnswers(root, [{ fileId: a.file.id, key: s.key, d: after }], { refuse: 'all', now, still: cur => JSON.stringify(strip(cur)) === JSON.stringify(before) }); } catch (e) {
      if (!(e instanceof DecisionChanged)) throw e;
      saveRecord(was, root);
      return { applied: false, refused: 'the person changed this sentence just now; nothing was changed' };
    }
    return { applied: true, change: c };
  }
  // Stricter, applied: the whole note to private, which no connection ever reads (policy.ts fileGate). Only from a level the person set.
  if (keys[0] === 'note_private' && change.note_private === true) {
    if (!a.file.shareExplicit) return { applied: false, refused: 'that note has no sharing level set by you' };
    const c: CaretakerChange = { ...base, what: 'note-private', before: a.file.share, after: 'private' };
    if (!room(record.changes, x => !!x.undone || !!x.kept)) return { applied: false, refused: RECORD_FULL };
    record.changes.push(c);
    saveRecord(record, root);
    updateItem(a.file.id, { share: 'private' }, root);
    const mark = noteMark(a.file.id, root);
    if (mark) { c.mark = mark; saveRecord(record, root); }
    return { applied: true, change: c };
  }
  // Everything else waits for the person. Another area is not applied even when its posture ranks stricter (siloRank): a sentence
  // moved to another area can reach a connection or lane that reads only that area, so for some app it is looser.
  let suggestion: CaretakerSuggestion['change'] | null = null;
  if (keys[0] === 'area' && typeof change.area === 'string' && isSilo(change.area)) suggestion = { kind: 'area', area: change.area };
  else if (keys[0] === 'tags' && Array.isArray(change.tags) && change.tags.length > 0 && change.tags.length <= 8 && change.tags.every(t => typeof t === 'string' && /^[a-z0-9-]{1,60}$/.test(t))) suggestion = { kind: 'tags', tags: [...new Set(change.tags as string[])] };
  else if (keys[0] === 'share_after_all' && change.share_after_all === true) suggestion = { kind: 'share-after-all' };
  else if (keys[0] === 'share_level' && typeof change.share_level === 'string' && /^[a-z]{1,12}$/.test(change.share_level)) suggestion = { kind: 'share-level', share: change.share_level };
  if (!suggestion) return { applied: false, refused: 'unknown change' };
  const sug: CaretakerSuggestion = { ...base, key: s.key, change: suggestion };
  // The same suggestion again is one row: the open one stands, and one the person already answered is not asked again.
  const same = record.suggestions.find(x => x.grantId === g.id && x.fileId === a.file.id && x.key === s.key && JSON.stringify(x.change) === JSON.stringify(suggestion));
  if (same) return same.done ? { applied: false, unchanged: 'the person already answered this suggestion' } : { applied: false, suggestion: same };
  if (!room(record.suggestions, x => !!x.done)) return { applied: false, refused: RECORD_FULL };
  record.suggestions.push(sug);
  saveRecord(record, root);
  return { applied: false, suggestion: sug };
}

/** The note's file as it is now: its content and when it was last written. Null when it cannot be read. */
function noteMark(fileId: string, root?: string): string | null {
  try {
    const f = listContext(root).find(x => x.id === fileId);
    if (!f) return null;
    const full = path.join(homePaths(root).context, f.file);
    const info = fileInfo(full);
    return info ? createHash('sha256').update(`${info.mtimeMs}\u0000${readText(full)}`).digest('hex') : null;
  } catch { return null; }
}

type Answer = { ok: true } | { ok: false; why: string };

/** The person's Undo: only while the sentence or note is still exactly as the caretaker left it, untouched by the person since. */
export function undoCaretakerChange(id: string, root?: string, now = new Date()): Answer {
  return locked(root, () => undoNow(id, root, now));
}
function undoNow(id: string, root: string | undefined, now: Date): Answer {
  const record = readRecord(root);
  const c = record.changes.find(x => x.id === id);
  if (!c) return { ok: false, why: 'no such caretaker change' };
  if (c.undone) return { ok: false, why: 'already undone' };
  if (loadState(root).damaged) return { ok: false, why: 'your sorting decisions cannot be read; nothing was undone' };
  const a = snapshotVault(root).analyses.find(x => x.file.id === c.fileId);
  if (!a) return { ok: false, why: 'that note is no longer there' };
  if (c.what === 'hold') {
    const s = a.spans.find(x => x.key === c.key);
    // The same decision made again by the person has another time: theirs stands.
    if (!s || !s.user || s.user.at !== c.at || JSON.stringify(strip(s.user)) !== JSON.stringify(c.after)) return { ok: false, why: 'you changed this sentence since; nothing was undone' };
    try { recordAnswers(root, [{ fileId: c.fileId, key: c.key!, d: c.before as Omit<UserDecision, 'at'> | null }], { refuse: 'all', now, still: cur => cur?.at === c.at && JSON.stringify(strip(cur)) === JSON.stringify(c.after) }); } catch (e) {
      if (e instanceof DecisionChanged) return { ok: false, why: 'you changed this sentence since; nothing was undone' };
      // The way back would file a sentence whose words appear again in the note with a copy that may be private.
      if (e instanceof OneAnswerRefused) return { ok: false, why: `${e.message.replace(/ Nothing was filed\.$/, '')} Nothing was undone.` };
      throw e;
    }
  } else {
    if (a.file.share !== 'private' || !c.mark || noteMark(c.fileId, root) !== c.mark) return { ok: false, why: 'you changed this note since; nothing was undone' };
    updateItem(c.fileId, { share: c.before as Share }, root);
  }
  c.undone = now.toISOString();
  saveRecord(record, root);
  return { ok: true };
}

/** The person has looked at an applied change and keeps it: it stays as it is, and may leave the list when the list is full. */
export function keepCaretakerChange(id: string, root?: string, now = new Date()): Answer {
  return locked(root, () => {
    const record = readRecord(root);
    const c = record.changes.find(x => x.id === id && !x.undone);
    if (!c) return { ok: false as const, why: 'no such applied change' };
    c.kept = now.toISOString();
    saveRecord(record, root);
    return { ok: true as const };
  });
}

/** The caretaker's connection, while it may still act: switch on, not revoked, ended, paused or expired. */
function liveCaretaker(grantId: string, root?: string): Grant | null {
  try {
    if (!caretakerOn(root)) return null;
    const g = loadGrants(root).find(x => x.id === grantId);
    return g && isCaretaker(g) && grantActive(g) && !endedOnThisComputer(g) ? g : null;
  } catch { return null; }
}

/** Text for a terminal: no control, direction-changing or invisible character can rewrite the line the person decides on. */
const forScreen = (t: string): string => t.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');

export interface WaitingSuggestion { id: string; code: string | null; text: string | null; now: string; change: string; blocked: string | null }

/** What accepting one suggestion means, in words, and the code that says the person saw exactly this. No code: it cannot be accepted now. */
function describe(x: CaretakerSuggestion, root?: string): WaitingSuggestion {
  const c = x.change;
  const label = (s: Silo) => SILO_INFO[s]?.label ?? s;
  const change = c.kind === 'area' ? `move it to ${label(c.area)} (${c.area}) as your own decision: apps you allowed that area may read it, and it replaces the area Shrugbit found`
    : c.kind === 'tags' ? `give it the tags ${c.tags.join(', ')} as your own decision: they decide its area, and apps you allowed those tags or that area may read it`
      : c.kind === 'share-after-all' ? 'share it after all: an app you allowed its area may read it'
        : `set the whole note's sharing level to ${c.share}`;
  const out: WaitingSuggestion = { id: x.id, code: null, text: null, now: 'that sentence is no longer there', change: forScreen(change), blocked: 'that sentence is no longer there' };
  const a = snapshotVault(root).analyses.find(y => y.file.id === x.fileId);
  const s = a?.spans.find(y => y.key === x.key);
  if (!a || !s) return out;
  let secret = true;
  try { secret = s.secret || s.state === 'secret' || chestHits(s.text, root).length > 0; } catch { /* unreadable chest: treated as held */ }
  out.text = secret ? null : forScreen(s.text);
  out.now = secret ? 'it holds something kept secret' : forScreen(`${s.silos.map(y => `${label(y)} (${y})`).join(' and ')}, ${s.state}: ${s.why}; note shared as ${a.file.share}`);
  const g = liveCaretaker(x.grantId, root);
  if (secret) out.blocked = 'it holds something kept secret';
  else if (!g) out.blocked = 'the caretaker is switched off, revoked, paused or ended';
  else if (c.kind === 'share-level') out.blocked = 'change the note\'s sharing level on the note itself';
  else if (!listableAll(g, root)?.some(y => y.a.file.id === x.fileId && y.s.key === x.key)) out.blocked = 'it is held for another reason now, or you decided it since; decide it on the Review page';
  else {
    out.blocked = null;
    out.code = createHash('sha256').update(JSON.stringify([x.id, s.text, c, out.now, out.change])).digest('hex').slice(0, 8);
  }
  return out;
}

/** The waiting suggestions as the person must see them before answering. */
export function waitingSuggestions(root?: string): WaitingSuggestion[] {
  return readRecord(root).suggestions.filter(x => !x.done).map(x => describe(x, root));
}

/** Everything `shrugbit caretaker changes` prints. */
export function caretakerChangesText(root?: string): string {
  const r = readRecord(root);
  const out: string[] = [];
  const analyses = snapshotVault(root).analyses;
  for (const c of r.changes) {
    const a = analyses.find(x => x.file.id === c.fileId);
    const s = c.key ? a?.spans.find(x => x.key === c.key) : undefined;
    out.push(`${c.id}  ${c.undone ? 'undone' : c.kept ? 'kept' : 'applied'}  by ${forScreen(c.vendor)}  ${c.at}`);
    out.push(c.what === 'hold' ? `  kept this sentence private: ${s && !s.secret ? `"${forScreen(s.text)}"` : '(not shown: secret or no longer there)'}` : `  made the note private (it was ${forScreen(String(c.before))}): ${a && !a.titleHeld ? `"${forScreen(a.file.title)}"` : '(title not shown)'}`);
  }
  for (const x of r.suggestions) {
    if (x.done) { out.push(`${x.id}  answered  suggest ${x.change.kind}  by ${forScreen(x.vendor)}  ${x.at}`); continue; }
    const w = describe(x, root);
    out.push(`${w.id}  waiting  by ${forScreen(x.vendor)}  ${x.at}`, `  sentence: ${w.text === null ? '(not shown)' : `"${w.text}"`}`, `  now: ${w.now}`, `  accepting would: ${w.change}`,
      w.code ? `  to accept: shrugbit caretaker accept ${w.id} ${w.code}` : `  cannot be accepted: ${w.blocked}`);
  }
  if (!out.length) out.push('No caretaker changes or suggestions.');
  return out.join('\n');
}

/** The person's answer to a suggestion: dismissed, or applied as the person's own decision (only the person loosens), with the code they were shown. */
export function answerSuggestion(id: string, apply: boolean, root?: string, now = new Date(), code = ''): Answer {
  return locked(root, () => answerNow(id, apply, root, now, code));
}
function answerNow(id: string, apply: boolean, root: string | undefined, now: Date, code: string): Answer {
  const record = readRecord(root);
  const s = record.suggestions.find(x => x.id === id);
  if (!s || s.done) return { ok: false, why: 'no such open suggestion' };
  if (apply) {
    const w = describe(s, root);
    if (w.blocked !== null || w.code === null) return { ok: false, why: `${w.blocked ?? 'not available'}; nothing was changed` };
    if (code !== w.code) return { ok: false, why: 'run "shrugbit caretaker changes" first and accept with the id and the code it shows; nothing was changed' };
    const span = snapshotVault(root).analyses.find(x => x.file.id === s.fileId)?.spans.find(x => x.key === s.key);
    if (!span) return { ok: false, why: 'that sentence is no longer there' };
    const before = strip(span.user) ?? {};
    if (s.change.kind === 'share-level') return { ok: false, why: 'change the note\'s sharing level on the note itself' };
    if (!['area', 'tags', 'share-after-all'].includes(s.change.kind)) return { ok: false, why: 'this version of Shrugbit does not know that kind of suggestion; nothing was changed' };
    const still = (cur: UserDecision | null) => JSON.stringify(strip(cur) ?? {}) === JSON.stringify(before);
    try {
      const d = s.change.kind === 'area' ? { ...before, silo: s.change.area, sub: undefined } : s.change.kind === 'tags' ? { ...before, tags: s.change.tags } : { ...before, release: true as const };
      recordAnswers(root, [{ fileId: s.fileId, key: s.key, d }], { refuse: 'all', now, still });
    } catch (e) {
      if (e instanceof DecisionChanged) return { ok: false, why: 'this sentence was changed just now; nothing was changed' };
      // One answer would also file a copy of the same sentence that may be private.
      if (e instanceof OneAnswerRefused) return { ok: false, why: `${e.message.replace(/ Nothing was filed\.$/, '')} Nothing was changed.` };
      throw e;
    }
  }
  s.done = now.toISOString();
  saveRecord(record, root);
  return { ok: true };
}
