/**
 * The Iron Chest: what the person says must never leave, in their own words ("SSN: 123-45-6789", "my diagnosis",
 * "I'm seeing a divorce lawyer"). The guarantee is deterministic, not statistical:
 *  - the chest is stored only in an encrypted vault, and no code path sends its contents to an app, a model or an export;
 *  - every sentence anywhere in the vault that contains a chest item, in any form the tripwire recognises (match.ts), is
 *    held back like a password: never delivered, never sent to a model, never indexed for search;
 *  - every response an app receives, every export and every request to a demand board is checked once more before it
 *    leaves; a match withholds the whole response and is logged as an incident;
 *  - the only use of a chest value is a yes-or-no question answered with a zero-knowledge proof, which the person allows,
 *    and which has a per-item budget (proofs.ts). (A price per question sat beside the limit until 2026-10-27; a chest file
 *    that still carries one loads, and the field is ignored.)
 * Only text that came from the person is checked on the way out. Text an app wrote itself (its own note) is returned to it
 * as written: checking it would tell the app whether a guess was right.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { ensureHome } from '../home.js';
import { chestRecord, chestRecordCopy, chestRecordCopyInfo, fileInfo, onLock, readTextIfExists, vaultStatus, writeChestRecord, writeText, VaultError, type ChestRecord } from '../secure/vault-fs.js';
import { appendChained, withFileLock } from '../sentinel/chain.js';
import { sentinelPaths } from '../sentinel/state.js';
import { FUNCTION_WORDS } from '../understand/vouch.js';
import { forgetChestQuestions } from '../verify/holder.js';
import { findChest, needleFor, withoutPieces, type ChestKind, type Hit, type Needle } from './match.js';

/** A record that could not be written is said out loud (standard error, never the protocol's output), with nothing from the Chest in it. */
const unrecorded = (): void => { try { process.stderr.write('Shrugbit: an Iron Chest record could not be written to the egress log. The block itself stands.\n'); } catch { /* no terminal */ } };

/** The `where` labels of guardModelInput whose text an app writes or steers: checked without pieces, so a stop never answers a guess. */
const STEERED_BY_AN_APP: ReadonlySet<string> = new Set(['question']);

export const CHEST_REASON = 'an item in your Iron Chest';
export const CHEST_KINDS: ChestKind[] = ['id', 'account', 'number', 'money', 'date', 'phone', 'email', 'address', 'password', 'text'];

export interface ChestAsk {
  /** The name apps see for this question ("annual income"). Never the private label. */
  name: string;
  /** Distinct questions about this item answered in any 30 days. */
  limit: number;
}

export interface ChestItem { id: string; label: string; kind: ChestKind; value: string; created: string; ask?: ChestAsk; /** Question names it had before (2026-11-28, audit V-1b): deleting it scrubs questions asked under any of them. */ askedAs?: string[] }

interface Stored { v: 1; /** How many times it was saved (2026-10-27); absent in a chest saved before. */ n?: number; items: ChestItem[] }

const file = (root?: string) => path.join(ensureHome(root).root, 'chest', 'chest.json');

export class ChestBlocked extends Error {
  constructor() { super('withheld: this would have included something from the Iron Chest'); }
}

const memo = new Map<string, { size: number; mtimeMs: number; record: string; items: ChestItem[]; needles: Needle[]; broken: number }>();

/**
 * The chest as Shrugbit last saved it is recorded in vault.json, outside the chest's own folder (2026-10-27): a change counter
 * and the SHA-256 of the chest's content (src/secure/vault-fs.ts, VaultMeta.chest). A chest file that does not match the
 * record stops sharing, with a plain reason: missing (a deletion, a sync conflict, the folder lost), older (a copy put back
 * from before an item was added), emptied (a valid sealed chest from a time it held nothing), newer, or there when none
 * was saved. Before, a missing chest read as an empty one: with it deleted under a running server, a salary and a
 * diagnosis reached apps after the next sort (scripts/stress/chaos.ts); and any older sealed copy was taken as the chest
 * (tests/verify-2026-10-27/chest-fail-closed.test.ts). Reading writes nothing ("Check Shrugbit yourself" changes nothing): a
 * vault with no record yet (made before it, or just restored) is read as it is and recorded at the next write, a change
 * to the chest or a save of the sorting decisions (src/sentinel/state.ts). A second copy of the record lives in the sorter's
 * folder (sentinel/chest-record.json): the two must agree, so vault.json put back from an older copy together with the
 * chest is caught too. Put back all three, consistently, and nothing on this computer can tell them from the past.
 */
/** Whether two records describe the same saved chest (one may be a step behind in a save that stopped half-way). */
/** The Iron Chest cannot be read, so nothing is shared. Apps get a plain refusal that says nothing about what the chest holds; the reason goes in the person's ledger. */
export class ChestUnavailable extends Error { constructor(m: string) { super(m); this.name = 'ChestUnavailable'; } }

export function sameChest(a: ChestRecord, b: ChestRecord): boolean {
  if (a.n === b.n && a.sha256 === b.sha256) return true;
  return (a.next !== undefined && a.next === b.sha256 && b.n === a.n + 1) || (b.next !== undefined && b.next === a.sha256 && a.n === b.n + 1);
}
/** The record to check the chest against: the two copies when both exist and agree, either alone; throws when they cannot be used. */
export function recordOfChest(root: string): ChestRecord | null {
  const inMeta = chestRecord(root);
  const copy = chestRecordCopy(root);
  if (copy === 'unreadable') throw new ChestUnavailable('the record of the Iron Chest cannot be read; nothing is shared until it is restored from a backup');
  if (inMeta && copy && !sameChest(inMeta, copy)) throw new ChestUnavailable('the two records of the Iron Chest disagree (one was put back from an older copy); nothing is shared until the right ones are restored from a backup');
  return inMeta ?? copy;
}
export const chestDigest = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** Why a chest file does not match the record, in words; null when it does. */
function mismatch(raw: string, n: number | undefined, rec: ChestRecord): string | null {
  const h = chestDigest(raw);
  if (h === rec.sha256 || (rec.next !== undefined && h === rec.next)) return null;
  const why = rec.sha256 === null ? 'there is an Iron Chest file this vault never saved'
    : typeof n === 'number' && n < rec.n ? 'the Iron Chest file is an older copy than the one last saved'
      : typeof n === 'number' && n > rec.n ? 'the Iron Chest file is newer than the one last saved'
        : 'the Iron Chest file is not the one last saved';
  return `${why}; nothing is shared until the right one is restored from a backup`;
}

/**
 * No chest file: a chest never made, or one that cannot be reached (2026-10-27, conformance S10-1: an unreadable chest
 * folder read as an empty chest, and every value was shared again). The folder must be missing or readable, and the
 * vault's record must not say a chest was saved.
 */
function checkNoChest(f: string, root?: string): void {
  const dir = path.dirname(f);
  try {
    if (!fs.lstatSync(dir).isDirectory()) throw Object.assign(new Error('not a folder'), { code: 'ENOTDIR' });
    fs.readdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new ChestUnavailable('the Iron Chest folder cannot be read; nothing is shared until it is repaired');
  }
  const recorded = recordOfChest(ensureHome(root).root);
  if (recorded && recorded.sha256 !== null) throw new ChestUnavailable('the Iron Chest file is missing; nothing is shared until it is restored from a backup');
}
const hooked = new Set<string>();

function load(root?: string): { items: ChestItem[]; needles: Needle[]; broken: number; version: string } {
  const f = file(root);
  const r = ensureHome(root).root;
  const info = fileInfo(f);
  const size = info?.size ?? -1;
  const mtimeMs = info?.mtimeMs ?? -1;
  const recorded = recordOfChest(r);
  const copyInfo = chestRecordCopyInfo(r);
  const record = `${JSON.stringify(recorded)}|${copyInfo?.size ?? -1}:${copyInfo?.mtimeMs ?? -1}`;
  const hit = memo.get(f);
  if (hit && hit.size === size && hit.mtimeMs === mtimeMs && hit.record === record) return { items: hit.items, needles: hit.needles, broken: hit.broken, version: `${size}:${mtimeMs}` };
  let items: ChestItem[] = [];
  if (!info) checkNoChest(f, root);
  else {
    let raw: string | null;
    // A chest sealed by another vault (another key) cannot be opened: refused in words like a damaged one (audit 2026-11-19, IC-5,
    // R7), not "Internal error". A locked vault stays a locked vault.
    try { raw = readTextIfExists(f); } catch (e) {
      if (e instanceof VaultError && e.code === 'locked') throw e;
      throw new ChestUnavailable('the Iron Chest file cannot be opened (sealed by another vault, damaged, or not readable); nothing is shared until the right one is restored from a backup');
    }
    let j: Stored | null;
    try {
      j = JSON.parse(raw ?? 'null') as Stored | null;
      if (!j || j.v !== 1 || !Array.isArray(j.items)) throw new Error('bad');
      items = j.items;
    } catch {
      // A chest that cannot be read must not become an empty chest: that would silently lift every protection.
      throw new ChestUnavailable('the Iron Chest file is damaged; nothing is shared until it is repaired');
    }
    const wrong = recorded ? mismatch(raw ?? '', j.n, recorded) : null;
    // Refused in words, as a missing chest is (audit 2026-11-19, IC-5: apps got "Internal error"). The reasons name no item and no value.
    if (wrong) throw new ChestUnavailable(wrong);
  }
  // An item the matcher cannot read (damaged, or saved under older rules) is counted, not skipped (2026-10-27, conformance
  // S10-1: it was skipped in silence and its value shared). The person still sees and can remove it; matching refuses.
  const needles: Needle[] = [];
  let broken = 0;
  for (const it of items) { try { needles.push(needleFor(it)); } catch { broken++; } }
  memo.set(f, { size, mtimeMs, record, items, needles, broken });
  if (!hooked.has(r)) { hooked.add(r); onLock(r, () => memo.delete(f)); }
  return { items, needles, broken, version: `${size}:${mtimeMs}` };
}

/**
 * Save the chest in three steps, each whole or not at all, so a stop at any moment leaves a chest that matches its record:
 * the record first names the content about to be written (beside the one in place), then the chest is written, then the
 * record names it alone. The counter goes up by one with every save.
 */
function save(root: string | undefined, items: ChestItem[]): void {
  const r = ensureHome(root).root;
  const f = file(root);
  const inFile = () => { const raw = fileInfo(f) ? readTextIfExists(f) : null; return raw === null ? null : chestDigest(raw); };
  let recorded = recordOfChest(r);
  // A save that stopped after writing the chest, before its last step, left the record naming that content as `next`. If the
  // chest in place is that content, it is the chest: this save starts from it, so a stop after this save's first step still
  // leaves a record that names the chest in place. Starting from the record's older value made the next read refuse a chest
  // this vault had written (scripts/crash-test.ts --points --depth 6, 2026-11-15; tests/chest-crash-resave.test.ts).
  if (recorded?.next !== undefined) recorded = inFile() === recorded.next ? { n: recorded.n + 1, sha256: recorded.next } : { n: recorded.n, sha256: recorded.sha256 };
  const n = (recorded?.n ?? 0) + 1;
  const text = JSON.stringify({ v: 1, n, items } satisfies Stored);
  const digest = chestDigest(text);
  const inPlace = recorded ? recorded.sha256 : inFile();
  writeChestRecord(r, { n: recorded?.n ?? 0, sha256: inPlace, next: digest });
  writeText(f, text);
  writeChestRecord(r, { n, sha256: digest });
  memo.delete(f);
}

/**
 * Every change to the chest is read, changed and written under one lock every Shrugbit process honours (audit 2026-11-19, IC-9): two
 * processes adding at once each read the same chest and the second save dropped the first one's item, which had been reported saved,
 * so its value was shared again. The grants file has had the same lock since control 188.
 */
const heldChest = new Set<string>();
function changing<R>(root: string | undefined, fn: () => R): R {
  const f = file(root);
  if (heldChest.has(f)) return fn();
  heldChest.add(f);
  try { return withFileLock(`${f}.lock`, fn, 'the Iron Chest is busy in another Shrugbit process; nothing was changed, try again'); } finally { heldChest.delete(f); }
}

/** Changes whenever the chest changes: part of every analysis cache key. */
export function chestVersion(root?: string): string { return load(root).version; }
export function chestNeedles(root?: string): Needle[] {
  const c = load(root);
  if (c.broken) throw new Error(`${c.broken === 1 ? 'an item' : `${c.broken} items`} in the Iron Chest can no longer be checked; nothing is shared until ${c.broken === 1 ? 'it is' : 'they are'} removed and added again`);
  return c.needles;
}

/** The person's own view. Values stay on this computer; the page masks them until asked. */
export function listChest(root?: string): ChestItem[] { return load(root).items; }

function requireSealed(root?: string): void {
  if (!vaultStatus(ensureHome(root).root).encrypted) throw new Error('the Iron Chest opens only on an encrypted vault: turn on encryption first (Vault tab)');
}

/** Only amounts, numbers, years and plain text can answer yes-or-no questions; IDs, passwords, emails, phones and addresses never. */
export const ASKABLE: ChestKind[] = ['money', 'number', 'date', 'text'];

/**
 * A password or text whose spaced-out and hyphenated forms are not recognised: under 8 letters and digits, and not mostly digits
 * (match.ts keeps no separator-free form of it). 'password': the page refuses it. 'short': anything else ("Type 2", "lupus", a PIN of
 * digits only): kept, since refusing it would protect it less, and the page says what is not caught.
 */
export function shortInChest(kind: ChestKind, value: string): 'password' | 'short' | null {
  if (kind !== 'password' && kind !== 'text') return null;
  const n = needleFor({ id: 'c_000000000000', kind, value: value.trim() });
  if (n.alnum || n.digits) return null;
  return kind === 'password' && /[^\p{N}\s.-]/u.test(value.trim()) ? 'password' : 'short';
}

export function addChestItem(input: { label: string; kind: ChestKind; value: string; ask?: ChestAsk | null }, root?: string): ChestItem {
  requireSealed(root);
  if (input.ask && !ASKABLE.includes(input.kind)) throw new Error('only amounts, numbers, dates and plain text can answer questions');
  const label = input.label.replace(/\s+/g, ' ').trim();
  const value = input.value.trim();
  if (!label || label.length > 60) throw new Error('a label is 1 to 60 characters');
  if (!value || value.length > 300) throw new Error('a value is 1 to 300 characters');
  if (!CHEST_KINDS.includes(input.kind)) throw new Error('unknown kind');
  const item: ChestItem = { id: `c_${randomBytes(6).toString('hex')}`, label, kind: input.kind, value, created: new Date().toISOString(), ...(input.ask ? { ask: checkAsk(input.ask) } : {}) };
  needleFor(item); // throws a plain message when the value cannot be protected by matching
  // Question and linking words may reach a model standing alone (understand/vouch.ts), so a value made only of them could not be kept from one.
  const words = value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length && words.every(w => FUNCTION_WORDS.has(w))) throw new Error('a value made only of everyday words ("is", "the", "when") cannot be kept from a model: add a word that names something');
  return changing(root, () => {
    const { items } = load(root);
    if (items.length >= 200) throw new Error('the chest holds at most 200 items');
    save(root, [...items, item]);
    return item;
  });
}

function checkAsk(a: ChestAsk): ChestAsk {
  const name = a.name.replace(/\s+/g, ' ').trim();
  if (!name || name.length > 40) throw new Error('the question name is 1 to 40 characters');
  if (!Number.isInteger(a.limit) || a.limit < 1 || a.limit > 12) throw new Error('allow 1 to 12 questions a month');
  return { name, limit: a.limit };
}

/** Change whether and how apps may ask yes-or-no questions about an item. null: never. */
export function setChestAsk(id: string, ask: ChestAsk | null, root?: string): ChestItem {
  requireSealed(root);
  return changing(root, () => setAskNow(id, ask, root));
}
function setAskNow(id: string, ask: ChestAsk | null, root?: string): ChestItem {
  const { items } = load(root);
  const it = items.find(x => x.id === id);
  if (!it) throw new Error('no such item');
  if (ask && !ASKABLE.includes(it.kind)) throw new Error('only amounts, numbers, dates and plain text can answer questions');
  // A name it is leaving is remembered, so a later delete still finds the questions asked under it (audit V-1b).
  const was = (x: ChestItem): Pick<ChestItem, 'askedAs'> => {
    const old = x.ask?.name;
    if (!old || (ask && checkAsk(ask).name === old) || x.askedAs?.includes(old)) return x.askedAs ? { askedAs: x.askedAs } : {};
    return { askedAs: [...(x.askedAs ?? []), old] };
  };
  const next = items.map(x => (x.id === id ? (ask ? { ...x, ...was(x), ask: checkAsk(ask) } : (({ ask: _drop, ...rest }) => ({ ...rest, ...was(x) }))(x)) : x)) as ChestItem[];
  if (ask) {
    const clash = next.find(x => x.id !== id && x.ask?.name.toLowerCase() === checkAsk(ask).name.toLowerCase());
    if (clash) throw new Error('another item already uses that question name');
  }
  save(root, next);
  return next.find(x => x.id === id)!;
}

export function deleteChestItem(id: string, root?: string): boolean {
  return changing(root, () => {
    const { items } = load(root);
    const gone = items.find(x => x.id === id);
    if (!gone) return false;
    // What the wallet recorded about its questions goes first (2026-11-28, audit GA3-1): if that cannot be done, the item stays
    // and the person is told, rather than a deleted value living on in the proof history.
    try { forgetChestQuestions(root, id, [...(gone.askedAs ?? []), ...(gone.ask ? [gone.ask.name] : [])]); } catch (e) {
      // Still fails closed (audit cov2 V-3), now in plain words: a busy wallet says so itself; anything else is a damaged file.
      if (/busy/.test((e as Error).message)) throw e;
      throw new Error('This item was not deleted and stays in your Iron Chest: Shrugbit could not clean its questions out of the Verify wallet file, which looks damaged or unreadable. Restore the wallet from a backup, then delete the item again.');
    }
    save(root, items.filter(x => x.id !== id));
    return true;
  });
}

/** Items a text contains. Empty when the chest is empty. */
export function chestHits(text: string, root?: string): Hit[] {
  const needles = chestNeedles(root);
  return needles.length ? findChest(text, needles) : [];
}

/** How deep the last check reads; anything deeper is refused whole, since it cannot be read (rule 2). */
const DEEPEST = 12;
class TooDeep extends Error {}
/**
 * Every string inside a value (object, array, string), for checking what is about to leave; and, in `more`, every object key and every
 * number written as text (audit 2026-11-19, IC-7: a value used as a key, or kept as a JSON number, was not read, and anything deeper than
 * twelve levels was dropped in silence). Throws TooDeep past DEEPEST levels.
 */
function strings(v: unknown, out: string[] = [], depth = 0, more: string[] = []): string[] {
  if (depth > DEEPEST) throw new TooDeep();
  if (typeof v === 'string') out.push(v);
  else if (typeof v === 'number' || typeof v === 'bigint') more.push(String(v));
  else if (Array.isArray(v)) for (const x of v) strings(x, out, depth + 1, more);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) { more.push(k); strings(x, out, depth + 1, more); }
  return out;
}

/** What a stop records: where, which items (ids, never values) and how they were found. */
export interface ChestBlockRecord { where: string; items: string[]; how: string[] }

/**
 * The last check before something leaves. Checks every string, and all of them joined (a value split between two
 * fields). On a match: logs an incident (which surface, which item id, never the value) and throws ChestBlocked.
 * `appText` is text the receiving app wrote itself; it is removed before checking, so the check cannot confirm a guess.
 * Pass only whole texts that stand alone in `value`, never lines or pieces: each occurrence is cut out of every string,
 * so a short one ("4096") blinds the check to a value around it. Shrugbit's own replies no longer pass any (2026-10-10):
 * the app's note is left out by composing the reply without it.
 *
 * `recordAs`: where the stop is written, instead of the egress chain. Every stop is written somewhere; only the owner's rehearsal
 * (connect/mcp.ts) passes one, to write it as a line of its own in the access log, since nothing was about to leave.
 */
export function guardEgress(value: unknown, where: string, root?: string, appText: string[] = [], opts: { recordAs?: (block: ChestBlockRecord) => void } = {}): void {
  const write = (b: ChestBlockRecord) => { if (opts.recordAs) opts.recordAs(b); else appendChained(sentinelPaths(root).egress, 'chest-block', b); };
  const needles = chestNeedles(root);
  if (!needles.length) return;
  const more: string[] = [];
  let parts: string[];
  try { parts = strings(value, [], 0, more); } catch (e) {
    if (!(e instanceof TooDeep)) throw e;
    try { write({ where, items: [], how: ['nested too deep to check'] }); } catch { unrecorded(); }
    throw new ChestBlocked();
  }
  const cut = (p: string) => appText.reduce((acc, t) => (t ? acc.split(t).join(' ') : acc), p);
  if (appText.length) { parts = parts.map(cut); more.splice(0, more.length, ...more.map(cut)); }
  const hits = new Map<string, Hit>();
  // The strings, each alone and all joined as before; then the keys and numbers, each alone and joined on their own, so the join of the
  // strings (a value split between two fields) is the same as it was.
  const keys = [...new Set(more)]; // a reply repeats the same few keys (text, type, id) many times: each is checked once
  const extra = keys.length ? [...keys, keys.join(' \n ')] : [];
  for (const p of [...parts, parts.join(' \n '), ...extra]) for (const h of findChest(p, needles)) hits.set(h.item, h);
  if (!hits.size) return;
  try { write({ where, items: [...hits.keys()], how: [...new Set([...hits.values()].map(h => h.how))] }); } catch { unrecorded(); }
  throw new ChestBlocked();
}

/**
 * The last check before text goes to a language or embedding model, even one on this computer: a model's inputs can end up
 * in its logs, its caches and, on a hosted server, in someone else's memory. Each text is checked on its own (a batch of
 * unrelated sentences joined could fake a match). Upstream, held sentences, titles and headings never get here; a hit means
 * something upstream missed one, so the call is stopped and logged.
 */
export function guardModelInput(texts: string[], where: string, root?: string): void {
  // A question is text an app writes itself. Checked with the pieces of control 215, a question holding a right piece of a
  // number was answered "not in my notes" and one holding a wrong piece was answered normally, so an app could walk a card
  // number one digit at a time by appending guesses to a question it knew was answered (independent review, 2026-11-18:
  // 12 of 16 digits in 109 questions). So a question is checked for whole items only, as before control 215 and as Guard
  // does (withoutPieces): guessing a whole item is hopeless, and nothing the vault holds is released by this check either way.
  const needles = STEERED_BY_AN_APP.has(where) ? withoutPieces(chestNeedles(root)) : chestNeedles(root);
  if (!needles.length) return;
  const items = new Set<string>();
  const how = new Set<string>();
  for (const t of texts) for (const h of findChest(t, needles)) { items.add(h.item); how.add(h.how); }
  if (!items.size) return;
  try { appendChained(sentinelPaths(root).egress, 'chest-block', { where: `model ${where}`, items: [...items], how: [...how] }); } catch { unrecorded(); }
  throw new ChestBlocked();
}

/**
 * The items whose text may go to a model: any whose text holds a chest item is left out, and one incident is logged for the
 * call. Upstream, held sentences never get here; this keeps one missed sentence from failing a whole batch or index build
 * (the rest go ahead) while the missed one stays unsent, and unshared.
 */
export function withoutChest<T>(items: T[], text: (t: T) => string, where: string, root?: string): T[] {
  const needles = chestNeedles(root);
  if (!needles.length) return items;
  const keep: T[] = [];
  const ids = new Set<string>();
  const how = new Set<string>();
  for (const it of items) {
    const hits = findChest(text(it), needles);
    if (!hits.length) { keep.push(it); continue; }
    for (const h of hits) { ids.add(h.item); how.add(h.how); }
  }
  if (ids.size) { try { appendChained(sentinelPaths(root).egress, 'chest-block', { where: `model ${where}`, items: [...ids], how: [...how], dropped: items.length - keep.length }); } catch { unrecorded(); } }
  return keep;
}

/**
 * Design E (ASK-ORACLE-P1, 2026-11-26): an app's question is never compared with the Iron Chest on its request path. The person still learns
 * that one held an item: every app question is queued here as typed (in memory only, never on disk, the same question from the same app
 * once) and checked well after its reply has gone. The check never holds up a request for long and does the same work whatever it finds
 * (referee, 2026-11-26: 200 queued copies of a right guess stalled the process about 200 ms, a wrong guess about 25 ms):
 * - copies of one question from one app asked within ASKED_JOIN_MS (20 s) of the first are checked once; a repeat asked later is
 *   queued and checked again;
 * - each question is checked in its own turn of the event loop (setImmediate), so a request waits behind at most one check;
 * - one record is written per batch, found or not, of the same shape: how many questions were checked and, for each that held an item,
 *   which app asked and which items (ids, never a value, never the question). Nothing the app can see changes: no stop, no pause, no reply.
 * A chest that cannot be read is recorded as such.
 */
// Each queued question: how many of its replies are still being made (`waiting`), and when the last of them was sent or abandoned.
type AskedEntry = { id: string; key: string; root: string | undefined; asker: string; text: string; waiting: number; repliedAt: number; askedAt: number; ceilingAt: number; checked?: boolean };
const askedQueue = new Map<string, AskedEntry>();
/** The entry a repeat of the same question (same vault, app and words) may still join, by those three. */
const askedOpen = new Map<string, AskedEntry>();
let askedSeq = 0;
const ASKED_MAX = 256;
/** Take a question off the queue (checked, flushed or dropped); a repeat of it then starts a new entry. */
function dropAsked(q: AskedEntry): void {
  askedQueue.delete(q.id);
  if (askedOpen.get(q.key) === q) askedOpen.delete(q.key);
}
/** How long after a question's reply has been sent (or abandoned) the question is checked (ms). */
export const ASKED_SETTLE_MS = 20_000;
/**
 * A question whose reply is still not reported this long after it was asked is checked anyway (2026-11-26, referee of 4657847: a reply that
 * never settled left its question unchecked for as long as the process lived). The ask's whole budget plus the delay: by then its reply is
 * abandoned, and the ask path refuses to send a reply for a question already checked (noteAppQuestion's returned function says so).
 */
export const ASKED_CEILING_MS = 40_000 + ASKED_SETTLE_MS;
/**
 * A repeat of a queued question joins it only within this long of the first time it was asked (askedAt); after that the repeat starts its
 * own entry with its own clock (2026-11-26, audit C of 9e56139: each repeat raised the shared ceiling and, asked again before the delay ran
 * out, kept the shared reply count above zero, so a question repeated every few seconds was never checked). Every entry is therefore checked
 * by askedAt + ASKED_JOIN_MS + the largest ceiling a joiner passed, and still never while one of its replies can be sent.
 */
export const ASKED_JOIN_MS = ASKED_SETTLE_MS;
let askedTimer: ReturnType<typeof setTimeout> | null = null;
let askedTimerAt = Infinity;
/** Arm the timer for the earliest question whose reply has gone; questions still waiting for their reply arm it when it goes. */
function armAsked(): void {
  let due = Infinity;
  for (const q of askedQueue.values()) {
    const at = q.waiting === 0 ? Math.min(q.repliedAt + ASKED_SETTLE_MS, q.ceilingAt) : q.ceilingAt;
    if (at < due) due = at;
  }
  if (due === Infinity || (askedTimer && askedTimerAt <= due)) return;
  if (askedTimer) clearTimeout(askedTimer);
  askedTimerAt = due;
  askedTimer = setTimeout(() => { askedTimer = null; askedTimerAt = Infinity; void settleAppQuestions(Date.now() - ASKED_SETTLE_MS, Date.now()).finally(armAsked); }, Math.max(0, due - Date.now()));
  askedTimer.unref?.();
}
/**
 * Queue an app's question for the after-reply check. Returns the function the caller runs once the reply has been sent or abandoned (a
 * `finally`, so errors, a locked vault and a client that went away count too): the question is checked no sooner than ASKED_SETTLE_MS after
 * that (2026-11-26, referee of 3df1207: the delay ran from the question, so a reply slower than 20 s let the check read the question before
 * the reply went). The same question asked again within ASKED_JOIN_MS of its first asking waits for every one of its replies; asked later, it
 * starts its own entry, so repeating a question never postpones its check for ever. Calling the returned function more than once does nothing.
 */
export function noteAppQuestion(root: string | undefined, asker: string, text: string, ceilingMs = ASKED_CEILING_MS): () => boolean {
  const t = text.slice(0, 2000);
  const key = `${root ?? ''}\u0000${asker}\u0000${t}`;
  let q = askedOpen.get(key);
  if (q && (q.checked || askedQueue.get(q.id) !== q || Date.now() - q.askedAt >= ASKED_JOIN_MS)) q = undefined;
  if (!q) {
    if (askedQueue.size >= ASKED_MAX) makeRoom();
    q = { id: String(++askedSeq), key, root, asker, text: t, waiting: 0, repliedAt: 0, askedAt: Date.now(), ceilingAt: 0 };
    askedQueue.set(q.id, q);
    askedOpen.set(key, q);
  }
  // A part of a split ask passes the whole ask's ceiling (its parts' budgets plus the delay), so no part is checked before the combined reply.
  q.ceilingAt = Math.max(q.ceilingAt, Date.now() + ceilingMs);
  q.waiting++;
  const entry = q;
  hookFlush(root);
  armAsked();
  let once = false;
  /** Run when the reply has been sent or abandoned. True when the question was already checked by the ceiling: then send no reply. */
  return () => {
    if (once) return entry.checked === true;
    once = true;
    entry.waiting = Math.max(0, entry.waiting - 1);
    if (entry.waiting === 0) { entry.repliedAt = Date.now(); if (askedQueue.get(entry.id) === entry) armAsked(); }
    return entry.checked === true;
  };
}
/**
 * The queue is full (2026-11-26, referee of 4657847: the oldest question was dropped with no record). Questions whose replies have gone are
 * checked now, in the usual slices, off the request path; the queue may hold up to twice its size meanwhile. Past that, with nothing that can
 * be checked yet, the oldest question is dropped and the person's record says how many went unchecked.
 */
let overflowSettle = false;
function makeRoom(): void {
  if ([...askedQueue.values()].some(q => q.waiting === 0)) {
    if (!overflowSettle) { overflowSettle = true; setImmediate(() => { overflowSettle = false; void settleAppQuestions(Infinity); }); }
    if (askedQueue.size < 2 * ASKED_MAX) return;
  }
  const q = askedQueue.values().next().value!;
  dropAsked(q);
  try { appendChained(sentinelPaths(q.root).egress, 'chest-question', { where: 'app questions, checked after their replies', checked: 0, found: [], unchecked: 1, why: 'the queue was full' }); } catch { unrecorded(); }
}
const turn = () => new Promise<void>(r => setImmediate(r));
/**
 * Each question's check takes one fixed slice of time, whatever it finds (2026-11-26, referee of aaa16b0: equal comparisons, yet a right guess
 * still took 0.70 of a wrong one's time, since matching stops at its first hit). The check runs, then the slice is waited out with timers, so the
 * server serves other requests in between and nothing is blocked for the difference. A check longer than the slice takes whole slices.
 */
export const CHECK_SLICE_MS = 10;
/**
 * The check's own work holds the event loop for a whole number of these (2026-11-27, T3 of a working note kept outside this repository,
 * lever 5): a request that arrives during a check waits for that work, and a right guess's work was shorter (matching stops at its first
 * hit), measured AUC 0.472 [0.451, 0.493] on 500 pairs. The work is padded by spinning to the next multiple, so the wait is the same for a
 * right and a wrong guess, and the slice's timers then start from the same point. Measured work is about 0.5 ms; a longer one takes whole
 * multiples, as for the slice.
 */
export const CHECK_CPU_MS = 2;
export async function checkInSlice<T>(work: () => T): Promise<T> {
  const t0 = performance.now();
  const out = work();
  const busyTo = t0 + Math.max(1, Math.ceil((performance.now() - t0) / CHECK_CPU_MS)) * CHECK_CPU_MS;
  while (performance.now() < busyTo) { /* the same wait whatever the check found */ }
  const end = t0 + Math.max(1, Math.ceil((performance.now() - t0) / CHECK_SLICE_MS)) * CHECK_SLICE_MS;
  for (let left = end - performance.now(); left > 0; left = end - performance.now()) {
    await new Promise<void>(r => (left > 1.5 ? setTimeout(r, Math.floor(left - 1)) : setImmediate(r)));
  }
  return out;
}
type AskedQ = { root: string | undefined; asker: string; text: string };
// The batch being checked now: what is left of it, and what it has found so far (flushAppQuestions writes both at once on exit or lock).
let running: { left: AskedQ[]; byRoot: Map<string | undefined, Array<{ asker: string; items: string[] }>>; checked: Map<string | undefined, number>; done: boolean } | null = null;
const itemsIn = (q: AskedQ): string[] => { try { return [...new Set(findChest(q.text, chestNeedles(q.root)).map(h => h.item))]; } catch { return ['(the Iron Chest could not be read)']; } };
function tally(r: NonNullable<typeof running>, q: AskedQ, items: string[]): void {
  r.checked.set(q.root, (r.checked.get(q.root) ?? 0) + 1);
  const l = r.byRoot.get(q.root) ?? [];
  if (items.length) l.push({ asker: q.asker, items });
  r.byRoot.set(q.root, l);
}
function writeRecords(r: NonNullable<typeof running>, only?: (root: string | undefined) => boolean): number {
  let n = 0;
  for (const [root, found] of r.byRoot) {
    if (only && !only(root)) continue;
    n += found.length;
    try { appendChained(sentinelPaths(root).egress, 'chest-question', { where: 'app questions, checked after their replies', checked: r.checked.get(root) ?? 0, found }); } catch { unrecorded(); }
    r.byRoot.delete(root); r.checked.delete(root);
  }
  return n;
}
/**
 * Check every question still queued or still in the running batch at once, without the time slice, and write the record now (2026-11-26,
 * referee of 6569c26: a process that ended during the padded batch, or during the 20 s wait, lost every finding). Called on exit, SIGINT,
 * SIGTERM, SIGHUP, the app closing stdin, and the vault locking (with `root`: only that vault's questions, while its key is still held).
 * Synchronous, so it finishes inside an exit handler. Not covered: SIGKILL and power loss.
 */
export function flushAppQuestions(root?: string): number {
  const r = running && !running.done ? running : { left: [], byRoot: new Map(), checked: new Map(), done: false };
  const mine = (q: AskedQ) => root === undefined || q.root === root;
  const take = r.left.filter(mine);
  r.left = r.left.filter(q => !mine(q));
  for (const q of [...askedQueue.values()]) if (mine(q)) { q.checked = true; take.push(q); dropAsked(q); }
  if (!askedQueue.size && askedTimer) { clearTimeout(askedTimer); askedTimer = null; askedTimerAt = Infinity; }
  for (const q of take) tally(r, q, itemsIn(q));
  return writeRecords(r, root === undefined ? undefined : x => x === root);
}
let exitHooked = false;
const hookedRoots = new Set<string>();
function hookFlush(root: string | undefined): void {
  if (root !== undefined && !hookedRoots.has(path.resolve(root))) { hookedRoots.add(path.resolve(root)); onLock(root, () => { flushAppQuestions(root); }); }
  if (exitHooked) return;
  exitHooked = true;
  process.on('exit', () => { flushAppQuestions(); });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.once(sig, () => { flushAppQuestions(); if (process.listenerCount(sig) === 0) process.kill(process.pid, sig); });
  }
  try { process.stdin.once('end', () => { flushAppQuestions(); }); process.stdin.once('close', () => { flushAppQuestions(); }); } catch { /* no stdin */ }
}

/**
 * Check and record the queued questions whose replies have gone: the timer passes `repliedBefore` (the reply sent at least ASKED_SETTLE_MS
 * ago); tests call it directly, which takes every question whose reply has gone. A question still waiting for its reply is never taken here
 * (only an exit or a lock flush takes it). Resolves to how many held an item.
 */
export async function settleAppQuestions(repliedBefore = Infinity, ceilingBy = -Infinity): Promise<number> {
  const batch: AskedQ[] = [];
  for (const q of [...askedQueue.values()]) {
    if ((q.waiting === 0 && q.repliedAt <= repliedBefore) || q.ceilingAt <= ceilingBy) { q.checked = true; batch.push(q); dropAsked(q); }
  }
  if (!batch.length) return 0;
  const r = { left: batch, byRoot: new Map(), checked: new Map(), done: false };
  running = r;
  try {
    while (r.left.length) {
      const q = r.left.shift()!;
      // Checked and counted in one synchronous step, so a flush during the slice's wait finds it counted.
      await checkInSlice(() => tally(r, q, itemsIn(q)));
    }
    let n = 0;
    for (const root of [...r.byRoot.keys()]) { await turn(); n += writeRecords(r, x => x === root); }
    return n;
  } finally { r.done = true; if (running === r) running = null; }
}

/** For text the person adds (a tag example, a wish, a profile description): refuse chest values with a plain reason. */
export function refuseChest(text: string, what: string, root?: string): void {
  if (chestHits(text, root).length) throw new Error(`${what} contains something from your Iron Chest, so it was not saved`);
}

/** A reasonable kind from the value and its label, for "let Shrugbit guess". */
export function guessKind(label: string, value: string): ChestKind {
  const l = label.toLowerCase();
  const v = value.trim();
  const digits = v.replace(/\D/g, '');
  if (/@/.test(v)) return 'email';
  if (/pass(word|phrase|code)|\bpin\b|secret word|wifi|login/.test(l)) return 'password';
  if (/(salary|income|pay|balance|net worth|debt|loan|rent|\$|€|£|usd|amount)/.test(l) || /^[$€£]/.test(v)) return 'money';
  if (/(birth|dob|born|date|anniversary)/.test(l)) return 'date';
  if (/(phone|mobile|cell)/.test(l)) return 'phone';
  if (/(address|street|home|apt)/.test(l) && /\d/.test(v)) return 'address';
  if (/(account|card|iban|routing|bank)/.test(l) && digits.length >= 6) return 'account';
  if (/(ssn|social|passport|licen[cs]e|national id|tax id|aadhaar|\bid\b|number)/.test(l) && digits.length >= 4) return 'id';
  if (digits.length >= 6 && digits.length / Math.max(1, v.replace(/\s/g, '').length) > 0.6) return 'id';
  return 'text';
}

/** A value shown as dots with its length hidden: nothing about it is on screen until the person asks. */
export const maskValue = () => '\u2022'.repeat(8);

