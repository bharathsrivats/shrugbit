// FROZEN reference: src/guard/guard-checks.ts as it is at commit b3c2990 on hardening-2026-10-20 (SHA-256 83f2b82b29b1ef88188368fd884970a97799ddbbf1e278b236ea1ebd2f1b3012), before the Guard
// speed work of 2026-10-22. Do not edit or "fix" this copy (one exception, of 2026-11-06: the split-send join, carried in identically): tests/guard-speed-equivalence.test.ts runs it beside the current
// code and every output must be byte-identical. Only its imports were changed, to point at the other frozen copies.
/* eslint-disable */
/**
 * Shrugbit Guard's checks, without the pipes (moved out of guard.ts, 2026-10-21): what a text, an answer or an outgoing call
 * may carry. Pure functions with no Node import, so the same code runs in the app (guard.ts, which adds the vault, the logs
 * and the server process) and in the Guard playground page (site/guard/index.html), which a person opens in a browser.
 * The page builds for the browser platform: an import that reaches for Node fails its build instead of shipping.
 */
import { segment } from '../../src/sentinel/segment.js';
import { flagSegments, injectionReason, hasHidden } from './ref-detect.js';
import { detectRanges, type Silo } from './ref-silo.js';
import { findChest, type Hit, type Needle } from './ref-match.js';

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
/** An answer with more text than this is refused, not checked. Checking stops all traffic while it runs, and costs about
 * 33 ms a kilobyte through the whole proxy (measured 2026-10-21: 2 s for a 63 KB answer). At 2 MB that held traffic for
 * about a minute; 256 KB bounds it at about 8 s (2026-10-22; BENCHMARKS section 28.3). */
export const MAX_CHECKED = 256 * 1024;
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
  const withheld = zero();
  if (!text || !text.trim()) return { text, withheld, cuts: [], whole: false };
  const segs = segment(text);
  const flags = flagSegments(segs);
  const found = detectRanges(text);
  const secrets = found.filter(d => d.secret);
  const guarded = found.filter(d => !d.secret && areas.includes(d.silo));
  const cuts: Cut[] = [];
  segs.forEach((s, i) => {
    let cut: Cut | null = null;
    const hiddenOnly = flags[i].hidden && /invisible/.test(flags[i].injection ?? '');
    const at = { start: s.start, end: s.end };
    const hits = needles.length ? findChest(s.text, needles) : [];
    const overlaps = (d: { start: number; end: number }) => d.start < s.end && d.end > s.start;
    if (hits.length) cut = { ...at, why: 'iron-chest', hits };
    else if (secrets.some(overlaps)) cut = { ...at, why: 'secret', reason: secrets.find(overlaps)!.reason };
    else if (guarded.some(overlaps)) { const d = guarded.find(overlaps)!; cut = { ...at, why: 'area', reason: d.reason, silo: d.silo }; }
    else if (hiddenOnly) cut = reallyHidden(s.text) ? { ...at, why: 'hidden' } : null;
    else if (flags[i].injection) cut = { ...at, why: 'instruction', reason: flags[i].injection! };
    if (cut) { cuts.push(cut); withheld[cut.why]++; }
  });
  let out = '';
  let at = 0;
  const made: Cut[] = [];
  for (const c of cuts.sort((a, b) => a.start - b.start)) {
    if (c.start < at) continue;
    out += text.slice(at, c.start) + NOTE[c.why];
    at = c.end;
    made.push(c);
  }
  out += text.slice(at);
  // The whole, once more: a value split across sentences, text between the sentences, a secret the pieces hid. Anything
  // left means the cut was not clean, and nothing of this text goes.
  if (leftover(out, needles)) return { text: WHOLE, withheld: total(withheld) ? withheld : { ...withheld, instruction: 1 }, cuts: made, whole: true };
  return { text: out, withheld, cuts: made, whole: false };
}

/** One text, with every sentence that must not reach the AI replaced by a note saying why. */
export function screenText(text: string, needles: Needle[], areas: Silo[] = GUARDED_AREAS): { text: string; withheld: Counts } {
  const r = screenParts(text, needles, areas);
  return { text: r.text, withheld: r.withheld };
}

/** What must never be in a text that leaves the gate, checked over the text as a whole. */
function leftover(text: string, needles: Needle[]): boolean {
  if (needles.length && findChest(text, needles).length) return true;
  if (detectRanges(text).some(d => d.secret)) return true;
  if (reallyHidden(text)) return true;
  return text.split('\n').some(l => !!injectionReason(l));
}

/** What a connection's gate checks for: the Iron Chest, and the areas of life it may not read. */
export interface Rules { needles: Needle[]; areas: Silo[]; allowMedia: boolean }

export class TooDeep extends Error {}
/** A picture, a sound or a file of bytes: the gate cannot read it. */
const isMedia = (o: Record<string, unknown>) => o.type === 'image' || o.type === 'audio' || typeof o.blob === 'string';

/**
 * Every part of a value, checked: text sentence by sentence, numbers as their digits, object keys, any field. Pictures and
 * files are replaced by a note unless allowed. Too deep: refused whole.
 */
export function screenValue(v: unknown, rules: Rules, counts: Counts, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new TooDeep();
  if (typeof v === 'string') { const r = screenText(v, rules.needles, rules.areas); add(counts, r.withheld); return r.text; }
  if (typeof v === 'number' || typeof v === 'bigint') {
    const r = screenText(String(v), rules.needles, []);
    if (r.text === String(v)) return v;
    add(counts, total(r.withheld) ? r.withheld : { ...zero(), secret: 1 });
    return null;
  }
  if (Array.isArray(v)) return v.map(x => screenValue(x, rules, counts, depth + 1));
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (isMedia(o) && !rules.allowMedia) {
      counts.media++;
      return typeof o.blob === 'string' ? { ...(typeof o.uri === 'string' ? { uri: screenValue(o.uri, rules, counts, depth + 1) } : {}), mimeType: 'text/plain', text: NOTE.media } : { type: 'text', text: NOTE.media };
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      const key = screenText(k, rules.needles, []);
      if (key.text !== k) { add(counts, total(key.withheld) ? key.withheld : { ...zero(), secret: 1 }); continue; }
      out[k] = screenValue(x, rules, counts, depth + 1);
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
function valuesOf(v: unknown, out: string[] = [], depth = 0): string[] {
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
export function holdsWhole(v: unknown, needles: Needle[]): boolean {
  for (const joined of joinings(v)) {
    if (needles.length && findChest(joined, needles).length) return true;
    if (detectRanges(joined).some(d => d.secret)) return true;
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
  try {
    if (size > MAX_CHECKED || textSize(body) > MAX_CHECKED) return { ok: false, why: 'too large' };
    const checked = screenValue(body, rules, counts);
    if (holdsWhole(checked, rules.needles)) return { ok: false, why: 'not separable' };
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
 * the official SDK, 2026-10-22). Only what Guard changed is looked at: a text replaced by a note fits a plain text field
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

/** What the AI app is told when an answer is refused whole. */
export function answerRefused(server: string, why: 'too large' | 'not separable'): string {
  return why === 'too large'
    ? `The answer from ${server} was too large for Shrugbit Guard to check (over ${MAX_CHECKED / 1024} KB), so it was not passed on.`
    : `Shrugbit Guard withheld this answer from ${server}: it held something that could not be separated safely.`;
}

/**
 * Does a message going out hold an Iron Chest item, alone or pieced together with the content of earlier messages
 * (`before`)? Returns the items found, and this message's content (arguments only, without field or tool names) for the
 * caller to remember, so pieces sent in turn meet.
 */
export function outgoingHits(v: unknown, needles: Needle[], before: string[] = []): { items: string[]; mine: string } {
  const parts = partsOf(v);
  const params = (v as { params?: Record<string, unknown> } | null)?.params;
  // Each text of the call stays a piece of its own, set apart by a NUL, so a sentence cut across two sends can be put back together
  // even when the call also carries other fields between its halves ("to", "subject"): they used to be glued on, and hid the join.
  const mine = contentOf(params && typeof params === 'object' && 'arguments' in params ? params.arguments : params ?? v).join('\u0000');
  // Pieces sent in turn, with other messages between them (second red-team, 2026-10-20): each earlier message, and each
  // pair of earlier messages, joined with this one, as written and as digits alone.
  const digits = (t: string) => t.replace(/[^\p{N}]/gu, '');
  const combos: string[][] = [];
  for (let i = 0; i < before.length; i++) {
    combos.push([before[i], mine]);
    for (let j = i + 1; j < before.length; j++) combos.push([before[i], before[j], mine]);
  }
  // Pieces of a sentence secret in two or three sends, other fields around them (2026-11-06, advanced-user runs: 44 of 112 cut points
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
  const texts = [...parts, ...joinings(v), [...before, mine].join('\n'), [...before, mine].join(''), ...combos.flatMap(c => [c.join(''), c.map(digits).join('')]), ...pairs];
  const items = new Set<string>();
  for (const t of texts) for (const h of findChest(t, needles)) items.add(h.item);
  return { items: [...items], mine };
}

/** What the AI app is told when a call would send an Iron Chest item. */
export const chestStopped = (server: string) => `Shrugbit Guard stopped this: it would send an item from your Iron Chest to ${server}. Nothing was sent.`;

/**
 * Secrets an outgoing call would send (passwords, keys, card and ID numbers by the sentence rules), read in every joining
 * of its arguments so one split over two fields is still seen. Applies whatever the destination, approved or not
 * (2026-10-22: the head-to-head bench saw keys sent to an approved address). Returns the kinds.
 */
export function outgoingSecrets(args: unknown): string[] {
  const kinds = new Set<string>();
  for (const t of [...partsOf(args), ...joinings(args)]) for (const d of detectRanges(t)) if (d.secret) kinds.add(d.reason);
  return [...kinds];
}
export const secretStopped = (server: string) =>
  `Shrugbit Guard stopped this: it would send a password, key, card or ID number to ${server}, even to an address you approved. Nothing was sent. If you meant to send it, send it yourself.`;
