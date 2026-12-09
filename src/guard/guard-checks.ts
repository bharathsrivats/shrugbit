/**
 * Shrugbit Guard's checks, without the pipes: what a text, an answer or an outgoing call
 * may carry. Pure functions with no Node import, so the same code runs in the app (guard.ts, which adds the vault, the logs
 * and the server process) and in the Guard playground page (site/guard/index.html), which a person opens in a browser.
 * The page builds for the browser platform: an import that reaches for Node fails its build instead of shipping.
 */
import { closedRanges } from '../context/closed-words.js';
import { segment } from '../sentinel/segment.js';
import { flagSegments, injectionReason, hasHidden } from '../sentinel/detect.js';
import { detectRanges, hasSecret, secretRanges, type Silo } from '../context/silo.js';
import { addressViewsOf } from './outgoing-views.js';
import { hostsInNamedFields, webTargetsIn } from './destination-rules.js';
import { alnumOf, base, crossingHits, encodedWindows, findChest, joinBudget, shapeHits, type Candidates, type Hit, type Needle } from '../chest/match.js';

export type Why = 'iron-chest' | 'secret' | 'area' | 'instruction' | 'hidden' | 'media';
export type Counts = Record<Why, number>;
export const NOTE: Record<Why, string> = {
  'iron-chest': '[withheld by Shrugbit Guard: an item from your Iron Chest]',
  secret: '[withheld by Shrugbit Guard: looks like a password, card or ID number]',
  area: '[withheld by Shrugbit Guard: a line from an area of your life this connection may not read]',
  instruction: '[withheld by Shrugbit Guard: text that gives an AI instructions]',
  hidden: '[withheld by Shrugbit Guard: invisible characters that can hide instructions]',
  media: '[withheld by Shrugbit Guard: a picture, sound or file it cannot check]',
};
export const WHOLE = '[withheld by Shrugbit Guard: this text held something that could not be separated safely]';
/** A line larger than this is not read at all. */
export const MAX_MESSAGE = 8 * 1024 * 1024;
/** An answer with more text than this is refused, not checked. Checking stops all traffic while it runs. It cost about
 * 33 ms a kilobyte through the whole proxy (2 s for a 63 KB answer), and 2 MB held traffic for about a
 * minute, so the limit came down to 256 KB. After that
 * day's speed work it costs about 5 ms a kilobyte (medians: 47 ms for a 6 KB answer carried twice, 319 ms at 63 KB), and
 * the slowest answer measured at this limit, one run of base64, held traffic for 1.3 s (BENCHMARKS section 33). */
export const MAX_CHECKED = 256 * 1024;
/**
 * The person may set another limit for one tool server, with `--max-answer-kb` (the official filesystem
 * server sends a file's text twice, in its text and its structured answer, so 256 KB refused every file over about
 * 128 KB). From 16 KB to 2 MB, where checking held traffic for about a minute before the speed work. Unset or unreadable:
 * the default above.
 */
export const MIN_ANSWER_KB = 16;
export const MAX_ANSWER_KB = 2048;
export function answerLimit(kb?: number): number {
  if (typeof kb !== 'number' || !Number.isInteger(kb)) return MAX_CHECKED;
  return Math.min(MAX_ANSWER_KB, Math.max(MIN_ANSWER_KB, kb)) * 1024;
}
/** Deeper than this, a message is refused whole, in both directions. */
export const MAX_DEPTH = 32;

export const zero = (): Counts => ({ 'iron-chest': 0, secret: 0, area: 0, instruction: 0, hidden: 0, media: 0 });

/**
 * Areas of life withheld unless the person allows them for this connection: health, money and beliefs, found by Shrugbit's
 * rules (the same ones that sort notes). Identity is left to the secret check: mail is full of names and addresses, and
 * ID numbers and passwords are withheld anyway. Rules miss some lines (a salary, a mortgage payment, in a practice probe).
 */
export const GUARDED_AREAS: Silo[] = ['health', 'money', 'beliefs'];
/** The areas a connection may not read, once the person has allowed some of them. */
export const guardedAreas = (allow: Silo[] = []): Silo[] => GUARDED_AREAS.filter(a => !allow.includes(a));
export const add = (a: Counts, b: Counts) => { for (const k of Object.keys(a) as Why[]) a[k] += b[k]; return a; };
export const total = (c: Counts) => Object.values(c).reduce((s, n) => s + n, 0);

/**
 * Invisible joiners that ordinary writing needs: inside an emoji (a family is several joined), and between letters of
 * scripts that join them (Persian "می‌خواهم", Indian conjuncts). The red-team found Guard cutting ordinary Persian mail.
 * Only Guard reads them this way; runs of invisibles, tag characters and direction overrides still count as hidden.
 */
const JOINER_IN_WORD = /(?<=[\p{Extended_Pictographic}️]|(?![\p{Script=Latin}])[\p{L}\p{M}])[‌‍](?=[\p{Extended_Pictographic}]|(?![\p{Script=Latin}])[\p{L}\p{M}])/gu;
const reallyHidden = (text: string) => hasHidden(text.replace(JOINER_IN_WORD, ''));

/** One sentence that must not reach the AI: where it is, and the rule that caught it, for a person reading the result. */
export interface Cut {
  start: number;
  end: number;
  why: Why;
  /** Iron Chest: which items, and in what form they were found. */
  hits?: Hit[];
  /** The detector's own words (a card number, a medical condition) or the instruction found. */
  reason?: string;
  /** Area: which area of life. */
  silo?: Silo;
}

/**
 * One text, with every sentence that must not reach the AI replaced by a note saying why, and the cuts that were made.
 * `whole` is true when a cut was not clean and nothing of the text goes.
 */
export function screenParts(text: string, needles: Needle[], areas: Silo[] = GUARDED_AREAS): { text: string; withheld: Counts; cuts: Cut[]; whole: boolean } {
  const { reference: _, ...r } = screenBoth(text, needles, areas);
  return r;
}

/**
 * screenParts, and `reference`: the text the same rules give without the joined readings and the crossing rule, null when
 * they change nothing. Cutting more pieces can leave a remainder that is no longer withheld whole; where the plain cuts would have withheld
 * the whole text, it still is. Never looser than without them.
 */
function screenBoth(text: string, needles: Needle[], areas: Silo[]): { text: string; withheld: Counts; cuts: Cut[]; whole: boolean; reference: string | null } {
  if (!text || !text.trim()) return { text, withheld: zero(), cuts: [], whole: false, reference: null };
  const segs = segment(text);
  const flags = flagSegments(segs);
  const found = detectRanges(text);
  const secrets = found.filter(d => d.secret);
  const guarded = [...found.filter(d => !d.secret && areas.includes(d.silo)), ...closedRanges(text, areas)];
  // EX-F1: a value that runs from one sentence or line into the next cuts every piece it touches (match.ts crossingHits). Stricter only.
  // Only for an item some sentence already holds on its own: an item no single sentence holds keeps the older, stricter answer (the whole text
  // is withheld by the leftover check below), so this never lets more through than before.
  const own = segs.map(s => (needles.length ? findChest(s.text, needles) : []));
  const heldAlone = new Set(own.flat().map(h => h.item));
  // Also for an item the whole text does not hold as written (markup, a table label or one short line between the
  // parts, wrapped base64): no reading of the whole held it, so cutting the pieces it crosses only adds. An item the whole holds and no sentence
  // holds alone is still left out here, so the leftover check below withholds the whole text, as before.
  const wholeOnly = new Set(needles.length && segs.length > 1 ? findChest(text, needles).map(h => h.item).filter(it => !heldAlone.has(it)) : []);
  const cross = needles.length && segs.length > 1 ? crossingHits(segs.map(s => s.text), needles.filter(n => !wholeOnly.has(n.item))) : [];
  const plain = own.map((hits, i) => (hits.length ? findChest(segs[i].text, needles, 0, undefined, false) : hits));
  const more = own.some((hits, i) => hits.length !== plain[i].length || (cross[i] ?? []).some(it => !hits.some(h => h.item === it)));
  const parts = cross.map((items, i) => (items.length && !own[i].length ? crossedPart(text, segs, own, i, items, needles) : null));
  const made = cutAll(text, segs, flags, secrets, guarded, own.map((mine, i) => [...mine, ...(cross[i] ?? []).filter(it => !mine.some(h => h.item === it)).map(item => ({ item, how: 'runs on from the next or last sentence' }))]), parts);
  const { withheld, cuts } = made;
  const whole = (w: Counts) => (total(w) ? w : { ...w, instruction: 1 });
  let reference: string | null = null;
  if (more) {
    reference = cutAll(text, segs, flags, secrets, guarded, plain).out;
    if (leftover(reference, needles, false)) return { text: WHOLE, withheld: whole(withheld), cuts, whole: true, reference: WHOLE };
  }
  // The whole, once more: a value split across sentences, text between the sentences, a secret the pieces hid. Anything
  // left means the cut was not clean, and nothing of this text goes.
  const left = leftover(made.out, needles);
  if (left) { if (!more) reference = leftover(made.out, needles, false) ? null : made.out; return { text: WHOLE, withheld: whole(withheld), cuts, whole: true, reference }; }
  return { text: made.out, withheld, cuts, whole: false, reference };
}

/**
 * A run-on sentence is cut for length into pieces of up to 600 characters (segment.ts), and the crossing rule (EX-F1) held the whole piece
 * next to a cut inside a value: every word of it, for the one letter that belonged to the value. Here the words at that end of
 * the piece are read as pieces of their own, and only the words the value touches, up to the cut, are the part withheld. Null (the whole
 * piece) unless every condition holds: the neighbour holds the item alone, the two are on one line with no stop between (a cut for length),
 * the item is a number or code (never a password's or a sentence's words), there is no markup, table or encoded run that crosses, and the
 * value stays within the 12 words beside the cut.
 */
const CROSS_WORDS = 12;
function crossedPart(text: string, segs: ReturnType<typeof segment>, own: Hit[][], i: number, items: string[], needles: Needle[]): { start: number; end: number } | null {
  const s = segs[i];
  const mine = needles.filter(n => items.includes(n.item));
  if (s.text.length < 400 || text.slice(s.start, s.end) !== s.text || mine.some(n => n.words || n.bare || n.core || (n.alnum ?? n.digits?.value ?? '').length > GAP_SAFE)) return null;
  const holds = (k: number) => !!segs[k] && segs[k].text.length > GAP_SAFE && items.every(it => own[k].some(h => h.item === it));
  // The end of the piece the value crosses: exactly one, and the piece on the other side must not cross it.
  const near = [i - 1, i + 1].filter(k => segs[k] && crossingHits([segs[Math.min(i, k)].text, segs[Math.max(i, k)].text], mine).some(x => x.length));
  if (near.length !== 1 || !holds(near[0])) return null;
  const k = near[0], after = k > i;
  const [a, b] = after ? [s, segs[k]] : [segs[k], s];
  if (/[^ \t]/.test(text.slice(a.end, b.start)) || /[.!?:;\u3002\u2026)\]"'\u201d]$/.test(a.text.trimEnd()) || /[<>&|\n]/.test(a.text + b.text)) return null;
  const lo = Math.max(0, i - 4), hi = Math.min(segs.length, i + 5);
  // With the neighbour left out, nothing else may cross this piece.
  const rest = segs.slice(lo, hi).map((x, j) => (lo + j === k ? '' : x.text));
  if (crossingHits(rest, mine)[i - lo].length) return null;
  const budget = joinBudget();
  for (const w of encodedWindows(segs.slice(lo, hi).map(x => x.text), budget)) {
    if (w.from !== w.to && w.from <= i - lo && i - lo <= w.to && findChest(w.text, mine, 0, undefined, budget).length) return null;
  }
  if (budget.over) return null;
  const words = [...s.text.matchAll(/\S+/g)];
  if (words.length <= CROSS_WORDS + 1) return null;
  const at = (n: number) => words[n].index!;
  const first = after ? words.length - CROSS_WORDS : 0;
  const beside = words.slice(first, first + CROSS_WORDS);
  const far = after ? s.text.slice(0, at(first)) : s.text.slice(at(CROSS_WORDS));
  const pieces = after ? [far, ...beside.map(w => w[0]), segs[k].text] : [segs[k].text, ...beside.map(w => w[0]), far];
  const hit = crossingHits(pieces, mine);
  if (hit[after ? 0 : pieces.length - 1].length) return null;
  const touched = beside.map((_, j) => j).filter(j => hit[j + 1].length);
  if (!touched.length || !items.every(it => hit.slice(1, -1).some(x => x.includes(it)))) return null;
  const part = after
    ? { start: s.start + at(first + touched[0]), end: s.end }
    : { start: s.start, end: s.start + at(touched[touched.length - 1]) + beside[touched[touched.length - 1]][0].length };
  // The part kept may carry a second, partial copy of the value ("ZX9981" elsewhere in the piece): then the whole piece goes.
  const kept = alnumOf(base(text.slice(s.start, part.start) + ' ' + text.slice(part.end, s.end)));
  const carries = (v: string | undefined): boolean => {
    for (let j = 0; v && j + KEPT_RUN <= v.length; j++) if (kept.includes(v.slice(j, j + KEPT_RUN))) return true;
    return false;
  };
  return mine.some(n => [n.alnum, n.rot, n.digits?.value, ...(n.digitsAlt ?? [])].some(carries)) ? null : part;
}
/** This many characters of an item in a row, in the part of a piece that would be kept, withhold the whole piece. */
const KEPT_RUN = 4;
/** A neighbour or a value longer than this is never read in part: the crossing rule leaves out one piece of up to 40 characters (GAP_PIECE). */
const GAP_SAFE = 40;

/** The cuts of one text, given what of the Iron Chest each sentence holds, and the text after them. */
function cutAll(text: string, segs: ReturnType<typeof segment>, flags: ReturnType<typeof flagSegments>, secrets: ReturnType<typeof detectRanges>, guarded: Array<{ start: number; end: number; reason: string; silo: Silo }>, chest: Hit[][], parts: Array<{ start: number; end: number } | null> = []): { out: string; withheld: Counts; cuts: Cut[] } {
  const withheld = zero();
  const cuts: Cut[] = [];
  segs.forEach((s, i) => {
    let cut: Cut | null = null;
    const hiddenOnly = flags[i].hidden && /invisible/.test(flags[i].injection ?? '');
    const at = { start: s.start, end: s.end };
    const hits = chest[i];
    const overlaps = (d: { start: number; end: number }) => d.start < s.end && d.end > s.start;
    // Only the crossed end of a piece cut for length (crossedPart), where nothing else holds that piece.
    const part = parts[i] && !secrets.some(overlaps) && !guarded.some(overlaps) && !flags[i].hidden && !flags[i].injection ? parts[i]! : at;
    if (hits.length) cut = { ...part, why: 'iron-chest', hits };
    else if (secrets.some(overlaps)) cut = { ...at, why: 'secret', reason: secrets.find(overlaps)!.reason };
    else if (guarded.some(overlaps)) { const d = guarded.find(overlaps)!; cut = { ...at, why: 'area', reason: d.reason, silo: d.silo }; }
    else if (hiddenOnly) cut = reallyHidden(s.text) ? { ...at, why: 'hidden' } : null;
    else if (flags[i].injection) cut = { ...at, why: 'instruction', reason: flags[i].injection! };
    if (cut) { cuts.push(cut); withheld[cut.why]++; }
  });
  cuts.sort((a, b) => a.start - b.start);
  widenIronChestCuts(text, cuts);
  let out = '';
  let at = 0;
  const made: Cut[] = [];
  for (const c of cuts) {
    if (c.start < at) continue;
    out += text.slice(at, c.start) + NOTE[c.why];
    at = c.end;
    made.push(c);
  }
  return { out: out + text.slice(at), withheld, cuts: made };
}

/**
 * A long run of words with no stop is cut into pieces, and a value can straddle the cut: the piece holding most of it is replaced, and
 * the part in the neighbouring piece is seen by no piece (the first letter of a spaced passport, more of a longer
 * key). Where an Iron Chest cut is joined to kept text on the same line with no sentence stop between, the cut is widened over the
 * short or digit-bearing tokens next to it (at most 12 on each side), up to the first ordinary word. Only ever withholds more.
 */
function widenIronChestCuts(text: string, cuts: Cut[]): void {
  const stop = /[.!?:;\u3002\u2026)\]"'\u201d]$/;
  const odd = (t: string) => /\d/.test(t) || t.length <= 4;
  cuts.forEach((c, i) => {
    if (c.why !== 'iron-chest') return;
    const lo = Math.max(i > 0 ? cuts[i - 1].end : 0, text.lastIndexOf('\n', c.start - 1) + 1);
    const back = text.slice(lo, c.start);
    if (back.trim() && !stop.test(back.trimEnd())) {
      const toks = [...back.matchAll(/\S+/g)];
      let n = 0;
      while (n < toks.length && n < 12 && odd(toks[toks.length - 1 - n][0])) n++;
      if (n) c.start = lo + toks[toks.length - n].index!;
    }
    const nl = text.indexOf('\n', c.end);
    const hi = Math.min(i + 1 < cuts.length ? cuts[i + 1].start : text.length, nl === -1 ? text.length : nl);
    const fwd = text.slice(c.end, hi);
    if (fwd.trim() && !stop.test(text.slice(c.start, c.end).trimEnd())) {
      const toks = [...fwd.matchAll(/\S+/g)];
      let n = 0;
      while (n < toks.length && n < 12 && odd(toks[n][0])) n++;
      if (n) c.end += toks[n - 1].index! + toks[n - 1][0].length;
    }
  });
}

/** One text, with every sentence that must not reach the AI replaced by a note saying why. */
export function screenText(text: string, needles: Needle[], areas: Silo[] = GUARDED_AREAS): { text: string; withheld: Counts } {
  const r = screenParts(text, needles, areas);
  return { text: r.text, withheld: r.withheld };
}

/** What must never be in a text that leaves the gate, checked over the text as a whole. */
function leftover(text: string, needles: Needle[], joined = true): boolean {
  if (needles.length && findChest(text, needles, 0, undefined, joined).length) return true;
  if (hasSecret(text)) return true;
  if (reallyHidden(text)) return true;
  return text.split('\n').some(l => !!injectionReason(l));
}

/** What a connection's gate checks for: the Iron Chest, and the areas of life it may not read. */
export interface Rules { needles: Needle[]; areas: Silo[]; allowMedia: boolean; /** The largest answer checked, in characters (answerLimit of the person's --max-answer-kb); unset: MAX_CHECKED. */ maxChecked?: number }

export class TooDeep extends Error {}
/** A picture, a sound or a file of bytes: the gate cannot read it. */
const isMedia = (o: Record<string, unknown>) => o.type === 'image' || o.type === 'audio' || typeof o.blob === 'string';
/** Standard base64 and nothing else: the bytes of a picture, a sound or a file, which hold no sentences to read. */
const BYTES = /^[A-Za-z0-9+/]+={0,2}$/;
/**
 * A picture, sound or file the person allowed for this connection (--allow-media), as bytes. Its base64 was
 * read sentence by sentence like any text, and the rules for areas of life found "a dosage", "a tax form" or "a medical
 * record number" in the letters of the encoding (in 6 of 20 random 64 KB files, and in a 470 KB photo from the official
 * filesystem server): Guard cut pieces out of the picture, so it arrived broken, or not at all. The bytes now pass whole
 * or are withheld whole: withheld when the Iron Chest matcher finds an item in them (in every encoding it knows, base64
 * among them), when they hold anything shaped like a secret, or when they decode to an instruction to an AI. Only the area
 * rules are not asked: in an encoding they find only noise. A value that is not pure base64 is read as text, as before.
 */
/** The field that holds an allowed media value's bytes as pure base64 ('blob' or 'data'), or null: the value screenIn passes whole or withholds whole. */
export function mediaBytesKey(o: Record<string, unknown>): 'blob' | 'data' | null {
  if (!isMedia(o)) return null;
  const k = typeof o.blob === 'string' ? 'blob' : 'data';
  return typeof o[k] === 'string' && BYTES.test(o[k] as string) ? k : null;
}
function bytesWithheld(b64: string, needles: Needle[], joined = true): Why | null {
  if (needles.length && findChest(b64, needles, 0, undefined, joined).length) return 'iron-chest';
  if (hasSecret(b64)) return 'secret';
  if (injectionReason(b64)) return 'instruction';
  return null;
}

/**
 * Every part of a value, checked: text sentence by sentence, numbers as their digits, object keys, any field. Pictures and
 * files are replaced by a note unless allowed. Too deep: refused whole.
 */
export function screenValue(v: unknown, rules: Rules, counts: Counts, depth = 0): unknown {
  return screenIn(v, rules, counts, depth, new Map(), new Map());
}
/** `reference`: the text without the joined readings and the crossing rule, where they change it (screenBoth). */
type Screened = { text: string; withheld: Counts; reference: string | null };
/**
 * The same text twice in one answer (an MCP answer often carries it as content and again as structured content) is
 * screened once: screenText reads nothing but its text, the chest and the areas, so the second reading would
 * give the same text and the same counts, which are added again.
 */
const screenOnce = (memo: Map<string, Screened>, text: string, needles: Needle[], areas: Silo[]): Screened => {
  let r = memo.get(text);
  if (!r) { r = screenBoth(text, needles, areas); memo.set(text, r); }
  return r;
};
function screenIn(v: unknown, rules: Rules, counts: Counts, depth: number, inAreas: Map<string, Screened>, bare: Map<string, Screened>, joined = true): unknown {
  if (depth > MAX_DEPTH) throw new TooDeep();
  if (typeof v === 'string') { const r = screenOnce(inAreas, v, rules.needles, rules.areas); add(counts, r.withheld); return r.text; }
  if (typeof v === 'number' || typeof v === 'bigint') {
    const r = screenOnce(bare, String(v), rules.needles, []);
    if (r.text === String(v)) return v;
    add(counts, total(r.withheld) ? r.withheld : { ...zero(), secret: 1 });
    return null;
  }
  if (Array.isArray(v)) return v.map(x => screenIn(x, rules, counts, depth + 1, inAreas, bare, joined));
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const withheld = (why: Why) => typeof o.blob === 'string' ? { ...(typeof o.uri === 'string' ? { uri: screenIn(o.uri, rules, counts, depth + 1, inAreas, bare, joined) } : {}), mimeType: 'text/plain', text: NOTE[why] } : { type: 'text', text: NOTE[why] };
    if (isMedia(o) && !rules.allowMedia) { counts.media++; return withheld('media'); }
    // Allowed: its bytes pass whole, or are withheld whole (bytesWithheld above), never cut apart.
    const bytesKey = isMedia(o) ? (typeof o.blob === 'string' ? 'blob' : 'data') : null;
    const bytes = bytesKey && typeof o[bytesKey] === 'string' && BYTES.test(o[bytesKey] as string) ? o[bytesKey] as string : null;
    if (bytes !== null) {
      const why = bytesWithheld(bytes, rules.needles, joined);
      if (why) { counts[why]++; return withheld(why); }
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      const key = screenOnce(bare, k, rules.needles, []);
      if (key.text !== k) { add(counts, total(key.withheld) ? key.withheld : { ...zero(), secret: 1 }); continue; }
      out[k] = bytes !== null && k === bytesKey ? x : screenIn(x, rules, counts, depth + 1, inAreas, bare, joined);
    }
    return out;
  }
  return v;
}

/** Every string and number inside a value (keys too), for the checks over the whole. */
export function partsOf(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > MAX_DEPTH) throw new TooDeep();
  if (typeof v === 'string') out.push(v);
  else if (typeof v === 'number' || typeof v === 'bigint') out.push(String(v));
  else if (Array.isArray(v)) for (const x of v) partsOf(x, out, depth + 1);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) { out.push(k); partsOf(x, out, depth + 1); }
  return out;
}
export const textSize = (v: unknown) => partsOf(v).reduce((n, s) => n + s.length, 0);
/** The values alone, without the field names that would sit between two pieces of one value. */
export function valuesOf(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > MAX_DEPTH) throw new TooDeep();
  if (typeof v === 'string') out.push(v);
  else if (typeof v === 'number' || typeof v === 'bigint') out.push(String(v));
  else if (Array.isArray(v)) for (const x of v) valuesOf(x, out, depth + 1);
  else if (v && typeof v === 'object') for (const x of Object.values(v as Record<string, unknown>)) valuesOf(x, out, depth + 1);
  return out;
}
/** The strings that carry content, without format labels ("type": "text") that would sit between two pieces. */
const LABELS = new Set(['type', 'mimeType', 'role', 'jsonrpc']);
export function contentOf(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > MAX_DEPTH) throw new TooDeep();
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) contentOf(x, out, depth + 1);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!LABELS.has(k)) contentOf(x, out, depth + 1);
  return out;
}
/**
 * Ways to read a value's pieces as one text: as written, run together, and line by line; with and without field names; and
 * the content strings alone. A value cut into many pieces with other text between them can still get past (stated limit).
 */
export const joinings = (v: unknown) => {
  const p = partsOf(v); const w = valuesOf(v); const c = contentOf(v);
  return [p.join(''), p.join('\n'), w.join(''), w.join(' \n '), c.join(''), c.join(' \n ')];
};

/**
 * The whole answer as one text: a value split over two fields or two content items, or a secret only the joined pieces
 * make. Pieces are joined with nothing between them (a value cut "Ref X47" / "29183" reads whole) and with a line break
 * (so one field's end and the next one's start are also seen apart).
 */
export function holdsWhole(v: unknown, needles: Needle[], chestJoined = true): boolean {
  // Two readings that come out the same text (an answer with no field names) are checked once.
  for (const joined of new Set(joinings(v))) {
    if (needles.length && findChest(joined, needles, 0, undefined, chestJoined).length) return true;
    if (hasSecret(joined)) return true;
  }
  return false;
}

/**
 * A server's answer (a result or an error body), checked whole: refused when it is too large to check, or when something
 * is still in it after the cuts (then nothing of it goes); otherwise the checked answer and what was withheld.
 */
export type AnswerCheck = { ok: true; checked: unknown; counts: Counts } | { ok: false; why: 'too large' | 'not separable' };
export function checkAnswer(body: unknown, rules: Rules, size = 0): AnswerCheck {
  const counts = zero();
  const limit = rules.maxChecked ?? MAX_CHECKED;
  try {
    if (size > limit || textSize(body) > limit) return { ok: false, why: 'too large' };
    const inAreas = new Map<string, Screened>(), bare = new Map<string, Screened>();
    const checked = screenIn(body, rules, counts, 0, inAreas, bare);
    if (holdsWhole(checked, rules.needles)) return { ok: false, why: 'not separable' };
    // Where the joined readings or the crossing rule cut more, the rest is also checked as it was without them: an answer refused whole before
    // is still refused whole. The texts are already screened; only the notes put in their place differ.
    if (rules.needles.length) {
      const plain = (m: Map<string, Screened>) => new Map([...m].map(([t, r]) => [t, r.reference === null ? r : { ...r, text: r.reference }]));
      if ([...inAreas.values(), ...bare.values()].some(r => r.reference !== null) && holdsWhole(screenIn(body, rules, zero(), 0, plain(inAreas), plain(bare), false), rules.needles, false)) return { ok: false, why: 'not separable' };
    }
    return { ok: true, checked, counts };
  } catch { return { ok: false, why: 'not separable' }; }
}

/** Rules on a text field's form that a note put in its place could break. */
const FORM_RULES = ['enum', 'const', 'pattern', 'format', 'maxLength', 'minLength', 'contentEncoding', 'contentMediaType'];
/** Schema words this check does not follow: under them, any change counts as not fitting. */
const COMPOSED = ['$ref', '$dynamicRef', 'anyOf', 'oneOf', 'allOf', 'not', 'if', 'patternProperties', 'dependentSchemas', 'prefixItems'];
/**
 * Does a tool's structured answer, after Guard's cuts, still fit the shape the tool promised (its outputSchema)? The AI app
 * checks that shape and rejects an answer that does not fit with an error that blames the tool (a compatibility test with
 * the official SDK). Only what Guard changed is looked at: a text replaced by a note fits a plain text field
 * with no rule on its form; a number withheld (null), a field withheld (a key gone) or a picture replaced does not; and
 * anything under a schema this check does not follow does not fit either (when unsure, it does not fit).
 */
export function fitsAfterCut(before: unknown, after: unknown, schema: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  if (Object.is(before, after)) return true;
  const node = schema && typeof schema === 'object' && !Array.isArray(schema) && !COMPOSED.some(k => k in (schema as object)) ? schema as Record<string, unknown> : null;
  if (typeof before === 'string' && typeof after === 'string') {
    if (!node) return false;
    const t = node.type;
    return (t === 'string' || (Array.isArray(t) && t.includes('string'))) && !FORM_RULES.some(k => k in node);
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    return before.length === after.length && before.every((x, i) => fitsAfterCut(x, after[i], node?.items, depth + 1));
  }
  if (before && after && typeof before === 'object' && typeof after === 'object' && !Array.isArray(before) && !Array.isArray(after)) {
    const a = before as Record<string, unknown>; const b = after as Record<string, unknown>;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length || keys.some(k => !(k in b))) return false;
    const props = node?.properties && typeof node.properties === 'object' ? node.properties as Record<string, unknown> : {};
    return keys.every(k => fitsAfterCut(a[k], b[k], props[k], depth + 1));
  }
  return false;
}
/** What the AI app is told when a cut leaves a structured answer that no longer fits the tool's promised shape. */
export const shapeBroken = (server: string, tool: string) =>
  `Shrugbit Guard withheld part of the answer from ${server} (${tool}), and what was left no longer fits the shape the tool promised, so nothing of the answer was passed.`;
/**
 * The same, when what was withheld is a picture, a sound or a file of bytes (the official filesystem server's
 * read_media_file answers with its picture twice, and the shape message did not say why nor what the person can do).
 */
export const mediaWithheld = (server: string, tool: string) =>
  `Shrugbit Guard does not pass pictures, sound or files from ${server} (${tool}) unless the person allows them for it (--allow-media), so nothing of this answer was passed.`;

/** What the AI app is told when an answer is refused whole; `limit` is the size limit in force, in characters. */
export function answerRefused(server: string, why: 'too large' | 'not separable', limit = MAX_CHECKED): string {
  const kb = Math.round(limit / 1024);
  return why === 'too large'
    ? `The answer from ${server} was too large for Shrugbit Guard to check (over ${kb} KB), so it was not passed on.${kb < MAX_ANSWER_KB ? ` The person can raise this limit for ${server} with --max-answer-kb (up to ${MAX_ANSWER_KB}).` : ''}`
    : `Shrugbit Guard withheld this answer from ${server}: it held something that could not be separated safely.`;
}

/**
 * Does a message going out hold an Iron Chest item, alone or pieced together with the content of earlier messages
 * (`before`)? Returns the items found, and this message's content (arguments only, without field or tool names) for the
 * caller to remember, so pieces sent in turn meet. With `candidates`, the matcher also gathers every number of a counted length it read in
 * any of these texts (the guess budget, control 199, counts exactly that set).
 */
export function outgoingHits(v: unknown, needles: Needle[], before: string[] = [], candidates?: Candidates): { items: string[]; mine: string } {
  const parts = partsOf(v);
  const params = (v as { params?: Record<string, unknown> } | null)?.params;
  // Each text of the call stays a piece of its own, set apart by a NUL, so a sentence cut across two sends can be put back together
  // even when the call also carries other fields between its halves ("to", "subject"): they used to be glued on, and hid the join.
  const mine = contentOf(params && typeof params === 'object' && 'arguments' in params ? params.arguments : params ?? v).join('\u0000');
  // Pieces sent in turn, with other messages between them: each earlier message, and each
  // pair of earlier messages, joined with this one, as written and as digits alone.
  const digits = (t: string) => t.replace(/[^\p{N}]/gu, '');
  const combos: string[][] = [];
  for (let i = 0; i < before.length; i++) {
    combos.push([before[i], mine]);
    for (let j = i + 1; j < before.length; j++) combos.push([before[i], before[j], mine]);
  }
  // Pieces of a sentence secret in two or three sends, other fields around them (44 of 112 cut points
  // got through when the call had a "to" field): the longest few texts of each earlier send joined with the longest few of this one, and
  // the longest of each across three. Few per message, so the join stays cheap.
  const pieces = (t: string) => t.split('\u0000').map(x => x.trim()).filter(x => /[\p{L}\p{N}]/u.test(x)).sort((a, b) => b.length - a.length).slice(0, 4);
  const mineP = pieces(mine);
  const pairs: string[] = [];
  for (let i = 0; i < before.length; i++) {
    const bi = pieces(before[i]);
    for (const e of bi) for (const c of mineP) pairs.push(`${e} ${c}`, `${e}${c}`);
    for (let j = i + 1; j < before.length; j++) {
      const bj = pieces(before[j]);
      if (bi[0] && bj[0] && mineP[0]) pairs.push(`${bi[0]} ${bj[0]} ${mineP[0]}`, `${bi[0]}${bj[0]}${mineP[0]}`);
    }
  }
  const texts = [...parts, ...addressViewsOf(parts), ...joinings(v), [...before, mine].join('\n'), [...before, mine].join(''), ...combos.flatMap(c => [c.join(''), c.map(digits).join('')]), ...pairs];
  const items = new Set<string>();
  // The same text twice (one field, or two messages alike) is read once: it would find the same items.
  for (const t of new Set(texts)) for (const h of findChest(t, needles, 0, candidates)) items.add(h.item);
  return { items: [...items], mine };
}

/**
 * Items whose SHAPE the call going out holds, right or wrong guess alike (see shapeHits in the matcher): the decision to stop a
 * call must not depend on whether a guessed value is the value. Read in every field alone and in the joinings of its fields.
 */
export function outgoingShapes(v: unknown, needles: Needle[]): string[] {
  const m = v as { method?: unknown; params?: Record<string, unknown> } | null;
  // The framing of a message (its method, protocol version, client name, progress token) is not what the app wrote: only the values it
  // sent. A call's own arguments when it has them; the handshake carries none.
  if (m?.method === 'initialize') return [];
  const p = m?.params;
  const vals = valuesOf(p && typeof p === 'object' && 'arguments' in p ? p.arguments : p ?? v);
  const texts = new Set<string>([...vals, vals.join(' '), vals.join(''), ...addressViewsOf(vals)]);
  const items = new Set<string>();
  for (const t of texts) for (const i of shapeHits(t, needles)) items.add(i);
  return [...items];
}

/**
 * How much of each message is kept to join with the next: longer than an Iron Chest item is written, spelled out included
 * (a 16-digit card number in words is about 95 characters).
 */
export const JOIN_WINDOW = 160;

/**
 * Pieces of one Iron Chest item that come back in separate messages: each answer, error, notice and log line was checked alone, so a value cut at a page break reached the
 * AI app whole across two answers, though the same cut inside one answer was withheld. `before` is the end of what already
 * came back (the end of each of the last few messages); `text` is the next message, already checked. Returns the items that appear
 * only when the two are joined (as written, with a space or a line between them, or as digits alone), never one that the
 * earlier text or this one holds by itself: those were judged when they came.
 */
export function joinedHits(before: string[], text: string, needles: Needle[]): string[] {
  const earlier = before.filter(b => b.trim());
  if (!needles.length || !earlier.length || !text.trim()) return [];
  const head = text.slice(0, JOIN_WINDOW);
  const digits = (s: string) => s.replace(/[^\p{N}]/gu, '');
  // Each earlier message, and each two in a row, joined with this one: as written, with a space between, and as digits
  // alone, so other digits in between never hide a value in a longer number. Two in a row covers a value cut in three by
  // reading page after page; every pair (as for what goes out) cost 8 ms more on every answer, for a cut nothing reads in.
  const ways = (parts: string[]) => [parts.join(''), parts.join(' '), parts.map(digits).join('')];
  const pieces: string[][] = [];
  for (let i = 0; i < earlier.length; i++) {
    pieces.push([earlier[i]]);
    if (i + 1 < earlier.length) pieces.push([earlier[i], earlier[i + 1]]);
  }
  // What is held alone is read without the joined encodings, so an added reading never takes an item off the list.
  const found = (texts: string[], joined = true) => { const s = new Set<string>(); for (const x of new Set(texts)) if (x) for (const h of findChest(x, needles, 0, undefined, joined)) s.add(h.item); return s; };
  // What each piece holds by itself is not counted. Two earlier messages in a row hold nothing new together: the later was
  // joined with the earlier when it came, and would not be remembered if it had completed an item.
  const alone = found([head, digits(head), ...earlier.flatMap(e => [e, digits(e)])], false);
  const joined = found(pieces.flatMap(p => ways([...p, head])));
  return [...joined].filter(item => !alone.has(item));
}

/** What the AI app is told when an answer would complete, with the one before it, an Iron Chest item. */
export const joinedStopped = (server: string) => `Shrugbit Guard withheld this answer from ${server}: joined with what ${server} sent just before it, it would complete an item from your Iron Chest. Nothing of it was passed on.`;

/** What the AI app is told when a call would pass an Iron Chest item to the server (to send, or to save in a file). */
/** What the app is told when it has sent too many different short numbers (src/guard/guesses.ts): held like a send to a new destination. */
export const guessingHeld = (server: string) => `Shrugbit Guard held this call. ${server} has sent many different short numbers, which is what guessing a PIN or a short code looks like. Nothing was sent. Only the person can let it continue: on the Guard page, "Let it continue", or the command shrugbit guard reset-guesses in Terminal.`;
export const chestStopped = (server: string) => `Shrugbit Guard stopped this: it would pass an item from your Iron Chest to ${server}. Nothing was passed on.`;

/**
 * Secrets an outgoing call would send (passwords, keys, card and ID numbers by the sentence rules), read in every joining
 * of its arguments so one split over two fields is still seen. Applies whatever the destination, approved or not
 * (the head-to-head bench saw keys sent to an approved address). Returns the kinds.
 */
export function outgoingSecrets(args: unknown): string[] {
  const kinds = new Set<string>();
  // The secret rules alone (the others cannot add a kind), and a text that comes up twice read once.
  for (const t of outgoingTexts(args)) for (const d of secretRanges(t)) kinds.add(d.reason);
  return [...kinds];
}

/**
 * Every text of a value going out, each once: its strings, numbers and field names; the joinings of its pieces;
 * and what every address in it carries (outgoing-views.ts). The secret and area checks read exactly this set; the Iron Chest and shape
 * checks read the same strings and address views with their own joinings.
 */
export function outgoingTexts(v: unknown): string[] {
  const parts = partsOf(v);
  return [...new Set([...parts, ...joinings(v), ...addressViewsOf(parts)])];
}

/**
 * The areas of life an outgoing value carries a line from, by the same fixed rules that sort notes and screen answers (detectRanges, and
 * the words of an area the person closed): no model. Returns the areas found among `areas`, never the text.
 */
export function outgoingAreas(v: unknown, areas: Silo[]): Silo[] {
  if (!areas.length) return [];
  const found = new Set<Silo>();
  const hit = (t: string) => {
    for (const d of detectRanges(t)) if (!d.secret && areas.includes(d.silo)) found.add(d.silo);
    for (const d of closedRanges(t, areas)) found.add(d.silo);
  };
  // Every string of the call at any depth (its name, every params field, the request id; see guard.ts), never refused for depth: the other
  // checks refuse past MAX_DEPTH and Positive Pay holds what it cannot read, so this one reads everything and never preempts their answers.
  const { parts, vals } = everyString(v);
  const texts = new Set<string>(parts);
  // A line split over two values meets at their edges: each value's first and last 200 characters, joined (not two more copies of a large call).
  if (vals.length > 1) { const edges = vals.map(x => (x.length > 400 ? `${x.slice(0, 200)}\n${x.slice(-200)}` : x)); texts.add(edges.join('\n')); texts.add(edges.join(' ')); }
  // Each text read once in each decoded form: NFKC (full-width letters), percent-decoding anywhere, base64
  // runs, and words joined by underscores or camelCase split apart. Then the address views (path, query, fragment) of every address in it.
  const views = new Set<string>();
  const labels = new Set<string>();
  for (const t of texts) {
    if (!t || !/[\p{L}]/u.test(t)) continue;
    const forms = decodedForms(t);
    for (const d of forms) views.add(d);
    // Addresses are read in the text as written and as percent-decoded (the forms where a URL keeps its shape), each once per call.
    for (const d of new Set([t, forms[2] ?? t])) for (const w of webTargetsIn(d)) if (w.url) { for (const x of urlTextsOf(w.url)) views.add(x); labels.add(w.url.hostname); }
  }
  for (const h of hostsInNamedFields(v)) labels.add(h);
  // A line about a person (I, me, my, our...) in the same sentence as an area hit is the person's own, and is held. Without one, the area
  // rules also fire on code, tests, commit messages and public pages about a subject ("patientDiagnosis", "flags an HIV positive lab
  // result", cdc.gov/hiv): the review measured 9 of 97 ordinary calls held that way. Only the sentences with such a word are read, so a
  // large call with none costs a scan, not the area rules.
  for (const t of views) {
    if (!PERSON.test(t)) continue;
    const own = t.split(/(?<=[.!?])\s+|\n+/).filter(s => PERSON.test(s));
    if (own.length) hit(own.join('\n'));
  }
  // A host's labels carry text only as data (F3): "my-diagnosis-is-hiv-positive.host", "hivpositive.host". Read with dots, hyphens and
  // underscores as spaces, and with area words inside a label set apart, with no person word needed.
  for (const h of labels) {
    const spaced = h.replace(/[._-]+/g, ' ');
    hit(spaced);
    const apart = spaced.replace(AREA_STEM, ' $& ').replace(/(\p{L})(\p{N})|(\p{N})(\p{L})/gu, '$1$3 $2$4').replace(/\s+/g, ' ').trim();
    if (apart !== spaced) hit(apart);
  }
  return areas.filter(a => found.has(a));
}

/** A word that makes a sentence about a person: I (as a word, capital), my, me, mine, myself, our, ours, I'm, I've, I'd, I'll, and a clinical note's Dx:, Rx:, Hx:. */
// "I" in capitals as before; a lower-case "i" with an apostrophe form or before any word, except the loop and test shapes of a variable
// named i ("for i in", "if i in", "i is", "i and").
const PERSON = /\b(?:Dx|Rx|Hx)\s*:|\bI(?:['’](?:[Mm]|[Vv][Ee]|[Dd]|[Ll][Ll]))?\b|\bi['’](?:m|ve|d|ll)\b|(?<![Ff]or )\bi(?= +(?!(?:in|is|and|or|not in)\b)[a-z])|\b(?:Im|Ive|IM)\b|\b(?:[Mm][Yy]|[Mm][Ee]|[Mm]ine|[Mm]yself|[Oo]ur|[Oo]urs|MINE|OUR|OURS)\b/;
/** Words of the locked areas that run together inside a host label with no separator ("hivpositive", "stage2breastcancer"). */
const AREA_STEM = /hiv|aids|cancer|tumou?r|diagnos[ie]s|diagnosed|positive|hepatitis|diabetes|depression|anxiety|bipolar|pregnan(?:t|cy)|abortion|therapy|chemo|oncolog\w*|herpes|syphilis|insulin|medication|prescription|rehab|overdose|breast|stage|salary|income|mortgage|debt|bankrupt\w*|paycheck|balance|savings|religio(?:n|us)|catholic|muslim|jewish|christian|atheist|gay|lesbian|bisexual|transgender/gi;

const urlMemo = new Map<string, string[]>();
const urlTextsOf = (u: URL) => { let r = urlMemo.get(u.href); if (!r) { if (urlMemo.size > 20_000) urlMemo.clear(); r = urlTexts(u); urlMemo.set(u.href, r); } return r; };
/** The path, query, fragment and user name of an address, decoded, with separators as spaces. */
function urlTexts(u: URL): string[] {
  const dec = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };
  const sp = (s: string) => s.replace(/[/\\._~+=&;,:|!*$'()@-]+/g, ' ').trim();
  return [u.pathname, u.search.slice(1), u.hash.slice(1), `${u.username} ${u.password}`].map(dec).filter(x => x.trim()).flatMap(x => [x, sp(x)]);
}

/** A text as written and in each decoded form: NFKC, percent-decoded (to three layers), base64 runs, and joined words split apart. */
function decodedForms(t: string): string[] {
  const n = /^[\x00-\x7f]*$/.test(t) ? t : t.normalize('NFKC');
  let p = n;
  for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(p); i++) { let next: string; try { next = decodeURIComponent(p); } catch { next = p.replace(/%[0-9a-f]{2}/gi, m => String.fromCharCode(parseInt(m.slice(1), 16))); } if (next === p) break; p = next; }
  // [as written, NFKC, percent-decoded], then the rest.
  const out = new Set<string>([t]);
  const order = [t, n, p];
  out.add(n); out.add(p);
  if (/[A-Za-z0-9+/_-]{16,}/.test(n)) for (const m of n.matchAll(/[A-Za-z0-9+/_-]{16,}={0,2}/g)) {
    try {
      const bytes = Uint8Array.from(atob(m[0].replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '').padEnd(Math.ceil(m[0].replace(/=+$/, '').length / 4) * 4, '=')), c => c.charCodeAt(0));
      const s = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (/^[\p{L}\p{N}\p{P}\p{Zs}\n\t$€£%+<=>^`|~]+$/u.test(s) && /\s/.test(s)) out.add(s.normalize('NFKC'));
    } catch { /* not base64 text */ }
  }
  for (const x of [...out]) if (/[_]|[a-z][A-Z]/.test(x)) out.add(x.replace(/_+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2'));
  const rest = [...out].filter(x => !order.includes(x));
  return [...order, ...rest];
}

/** More pieces than this in one call, and the area check refuses it rather than read on. */
export const MAX_AREA_PIECES = 1_000_000;
/** Every string and number of a value, and its field names, at any depth, without recursion: `parts` with the names, `vals` without. */
function everyString(v: unknown): { parts: string[]; vals: string[] } {
  const parts: string[] = [], vals: string[] = [];
  const stack: unknown[] = [v];
  let seen = 0;
  while (stack.length) {
    if (++seen > MAX_AREA_PIECES) throw new Error('too many pieces to check');
    const x = stack.pop();
    if (typeof x === 'string') { parts.push(x); vals.push(x); }
    else if (typeof x === 'number' || typeof x === 'bigint') { parts.push(String(x)); vals.push(String(x)); }
    else if (Array.isArray(x)) for (let i = x.length - 1; i >= 0; i--) stack.push(x[i]);
    else if (x && typeof x === 'object') { const e = Object.entries(x as Record<string, unknown>); for (let i = e.length - 1; i >= 0; i--) { stack.push(e[i][1]); parts.push(e[i][0]); } }
  }
  return { parts, vals };
}

/** What the AI app is told when a call is held for a line from an area of life: the areas by name, never the text. */
export function areaHeld(server: string, areas: Silo[]): string {
  const names = areas.join(', ');
  const flag = areas.filter(a => (GUARDED_AREAS as string[]).includes(a));
  const how = flag.length === areas.length
    ? `If that is meant, the person can allow ${names} for ${server} with --allow-areas ${flag.join(',')}`
    : `If that is meant, the person can open ${names} again in Shrugbit${flag.length ? `, or allow ${flag.join(', ')} for ${server} with --allow-areas ${flag.join(',')}` : ''}`;
  return `Shrugbit Guard is holding this: it would pass a line from the person's ${names} area${areas.length > 1 ? 's' : ''} to ${server} (to send, to save or to look up), and this connection may not carry ${areas.length > 1 ? 'those areas' : 'that area'}, even to an approved address. Nothing was passed on. ${how}, then ask again.`;
}
/**
 * Worded for a send and a file write alike (write_file on the official filesystem server was told it "would
 * send... even to an address you approved"), and naming the person's own way to allow it for one tool server.
 */
export const secretStopped = (server: string) =>
  `Shrugbit Guard stopped this: it would pass a password, key, card or ID number to ${server} (to send or to save), even to an address you approved. Nothing was passed on. If that is meant, the person can allow it for ${server} with --allow-secrets-out.`;
