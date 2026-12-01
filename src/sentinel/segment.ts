/**
 * Split a note into the pieces the sentinel judges one by one: headings, list items, table rows,
 * code blocks and sentences. Every non-space character of the note belongs to exactly one piece,
 * so the token ledger always adds up to the whole note.
 */
import { countTokens } from './tokens.js';

export type Unit = 'heading' | 'item' | 'sentence' | 'code' | 'row' | 'rule';

export interface Segment {
  ord: number;
  start: number;
  end: number;
  text: string;
  unit: Unit;
  /** Headings above this piece, outermost first. A heading's own path excludes itself. */
  path: string[];
  level?: number;
  tokens: number;
}

export const ABBREV = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'e.g', 'i.e', 'approx', 'no', 'inc', 'ltd', 'co', 'corp',
  'dept', 'fig', 'al', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'mon', 'tue',
  'tues', 'wed', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun', 'a.m', 'p.m', 'u.s', 'u.k', 'u.s.a', 'mt', 'ave', 'blvd', 'rd',
  'min', 'max', 'hr', 'hrs', 'vol', 'pp', 'ca', 'cf', 'esp', 'est',
  // The languages Shrugbit reads: "kl. 8.00" (o'clock), "fx.", "z.B.", "bzw.", "env.", "aprox.", "Nr." (a second live test,
  // 2026-10-03, found "kl." cutting a Danish note into "8.00." and "16.00 fredag.").
  'kl', 'fx', 'dvs', 'evt', 'bl.a', 'mv', 'nr', 'tlf', 'f.eks', 'jf', 'z.b', 'bzw', 'usw', 'evtl', 'ggf', 'inkl', 'zzgl', 'd.h',
  'u.a', 'str', 'tel', 'sra', 'srta', 'dra', 'aprox', 'av', 'mme', 'mlle', 'env', 'bd', 'p.ex', 'sig', 'dott', 'ecc', 'p.es',
  'bijv', 'm.a.w', 'o.a',
  // Polish (a third live test, 2026-10-03: "ur. 19.05.2017", "kat. B", "ul. Wielicka", "6 r.ż. (2027)" came apart), Swedish,
  // Norwegian and more Danish.
  'ul', 'os', 'ur', 'zm', 'godz', 'tys', 'tzn', 'np', 'itd', 'itp', 'm.in', 'tj', 'ds', 'kat', 'mies', 'tydz', 'pon', 'wt', 'śr',
  'czw', 'pt', 'sob', 'niedz', 'odj', 'przyj', 'wych', 'św', 'ks', 'dot', 'proc', 'zob', 'r.ż', 'toal', 'nast', 'pkt', 'ew', 'prof',
  'dyr', 'mgr', 'inż', 'osv', 't.ex', 'resp', 'jfr', 'p.g.a', 'pga', 'm.fl', 'fr.o.m', 't.o.m', 'ang', 'iflg', 'mht', 'ift', 'vedr',
  'hhv', 'ekskl', 'tirs', 'ons', 'tors', 'fre', 'lør', 'søn',
]);
/** Words that are abbreviations only before a number: "ok. 30 min" (about), "Mo. 12.3.", while "It's ok. I go." and "I do." end. */
export const BEFORE_NUMBER = new Set(['ok', 'mo', 'di', 'mi', 'do', 'fr', 'sa', 'so', 'man', 'kr', 'r', 'l', 's', 'str', 'tel']);
export const MAX_PIECE_CHARS = 600;

const isSpace = (c: string) => /\s/.test(c);

/**
 * The whole word before the period at `i`, as /(?:^|[\s("'“‘])(\p{L}[\p{L}.]*)\.$/u finds it in text.slice(s, i + 1), lower
 * case: read back from the period over letters and periods, never past `s`. Running that pattern on the slice made a long
 * sentence cost its whole length again at every period, and in chat, where a period is often followed by lower case, a
 * sentence can run for a whole conversation: 200,000 characters took seconds (2026-10-09).
 */
function wordBefore(text: string, s: number, i: number): string {
  let r = i;
  while (r > s) {
    const lowHalf = r - 2 >= s && /[\uDC00-\uDFFF]/.test(text[r - 1]) && /[\uD800-\uDBFF]/.test(text[r - 2]);
    const width = lowHalf ? 2 : 1;
    if (!/^[\p{L}.]$/u.test(text.slice(r - width, r))) break;
    r -= width;
  }
  if (r === i || !/^\p{L}/u.test(text.slice(r, i)) || (r > s && !/[\s("'“‘]/u.test(text[r - 1]))) return '';
  return text.slice(r, i).toLowerCase();
}

/** Sentence ranges within `text`, as [start, end) with surrounding spaces trimmed. */
export function sentenceRanges(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const n = text.length;
  let s = 0;
  while (s < n && isSpace(text[s])) s++;
  let i = s;
  const close = (e: number) => {
    let end = e;
    while (end > s && isSpace(text[end - 1])) end--;
    if (end > s) out.push([s, end]);
  };
  while (i < n) {
    const ch = text[i];
    if ('.!?…'.includes(ch)) {
      let j = i + 1;
      while (j < n && '.!?…'.includes(text[j])) j++;
      while (j < n && `"'”’)]»`.includes(text[j])) j++;
      if (j >= n) break;
      if (!isSpace(text[j])) { i = j; continue; } // 3.5, e.g.x, a URL
      let k = j;
      while (k < n && isSpace(text[k])) k++;
      if (k >= n) break;
      const next = text[k];
      // A list marker at the start ("1.", "a)") is not a sentence of its own.
      // (`s` is never at a space, so a marker is at most four characters: only a short start is read.)
      if (i - s < 4 && /^\s*(?:\d{1,3}|[a-z])[.)]$/i.test(text.slice(s, i + 1))) { i = j; continue; }
      // "June!! (Ross's wee one)", "so?? try it": a "!" or "?" goes on into an aside or a word in lower case.
      if (ch !== '.' && (next === '(' || /\p{Ll}/u.test(next))) { i = j; continue; }
      if (ch === '.') {
        // The whole word before the period: "Dr." and "J." count, the M of "$212M." does not.
        // Letters of any alphabet: "św." (saint) and "śr." (Wednesday) are abbreviations too.
        const word = wordBefore(text, s, i);
        if (ABBREV.has(word)) { i = j; continue; }
        if (BEFORE_NUMBER.has(word) && /\d/.test(next)) { i = j; continue; }
        if (/^[a-z]$/i.test(word) && /[A-Z]/.test(next)) { i = j; continue; } // an initial, as in "J. Smith"
        if (/\p{Ll}/u.test(next)) { i = j; continue; }
      }
      close(j);
      s = k;
      i = k;
      continue;
    }
    if ('。！？।'.includes(ch)) {
      let j = i + 1;
      while (j < n && `"'”’)」』]`.includes(text[j])) j++;
      close(j);
      s = j;
      while (s < n && isSpace(text[s])) s++;
      i = s;
      continue;
    }
    i++;
  }
  if (s < n) close(n);
  // Very long runs (no punctuation) are cut at a space so no piece is too big to judge.
  const capped: Array<[number, number]> = [];
  for (const [a, b] of out) {
    let x = a;
    while (b - x > MAX_PIECE_CHARS) {
      let cut = text.lastIndexOf(' ', x + MAX_PIECE_CHARS);
      if (cut <= x) cut = x + MAX_PIECE_CHARS;
      let e = cut;
      while (e > x && isSpace(text[e - 1])) e--;
      capped.push([x, e]);
      x = cut;
      while (x < b && isSpace(text[x])) x++;
    }
    if (x < b) capped.push([x, b]);
  }
  return capped;
}

const SPACE = /\s/;
const LINE_END = /[\n\r\u2028\u2029]/;
/**
 * A "#" heading line, or null: exactly what /^(#{1,6})\s+(.+?)\s*#*\s*$/ answered (level, and the second group trimmed),
 * read in linear time. That pattern tried every place the words could end and read the closing run again from each, so a
 * heading of 100,000 "#" with a letter after them took 12.5 s (2026-11-26).
 */
function heading(t: string): { level: number; text: string } | null {
  let level = 0;
  while (level < 7 && t[level] === '#') level++;
  if (level < 1 || level > 6 || !SPACE.test(t[level] ?? '')) return null;
  let from = level + 1;
  while (from < t.length && SPACE.test(t[from])) from++;
  if (from === t.length) {
    // Nothing but space after the marks: the words are the last space character that is not a line end, if one is left.
    for (let q = t.length - 1; q > level; q--) if (!LINE_END.test(t[q])) return { level, text: '' };
    return null;
  }
  // The earliest place the rest is only space, a closing run of "#", and space.
  let end = t.length;
  while (end > 0 && SPACE.test(t[end - 1])) end--;
  while (end > 0 && t[end - 1] === '#') end--;
  while (end > 0 && SPACE.test(t[end - 1])) end--;
  const words = t.slice(from, Math.max(end, from + 1));
  return LINE_END.test(words) ? null : { level, text: words.trim() };
}
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const ROW = /^\s*\|/;
const ITEM = /^\s*(?:[-*+•]|\d{1,3}[.)]|\[[ xX]\])\s+/;
const FENCE = /^\s*(```|~~~)/;

export function segment(body: string): Segment[] {
  const lines: Array<{ text: string; off: number }> = [];
  let off = 0;
  for (const text of body.split('\n')) { lines.push({ text, off }); off += text.length + 1; }
  const out: Omit<Segment, 'ord' | 'tokens'>[] = [];
  const stack: Array<{ level: number; text: string }> = [];
  const path = () => stack.map(h => h.text);
  const lead = (t: string) => t.length - t.trimStart().length;
  const push = (start: number, end: number, unit: Unit, extra: Partial<Segment> = {}) => {
    if (end > start) out.push({ start, end, text: body.slice(start, end), unit, path: path(), ...extra });
  };
  const special = (t: string) => heading(t) !== null || RULE.test(t) || ROW.test(t) || ITEM.test(t) || FENCE.test(t);

  let i = 0;
  while (i < lines.length) {
    const { text, off: o } = lines[i];
    if (!text.trim()) { i++; continue; }
    const fence = FENCE.exec(text);
    if (fence) {
      let j = i + 1;
      while (j < lines.length && !lines[j].text.trimStart().startsWith(fence[1])) j++;
      const last = Math.min(j, lines.length - 1);
      push(o + lead(text), lines[last].off + lines[last].text.trimEnd().length, 'code');
      i = last + 1;
      continue;
    }
    const h = heading(text);
    if (h) {
      const { level } = h;
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      push(o + lead(text), o + text.trimEnd().length, 'heading', { level });
      stack.push({ level, text: h.text });
      i++;
      continue;
    }
    if (RULE.test(text)) { push(o + lead(text), o + text.trimEnd().length, 'rule'); i++; continue; }
    if (ROW.test(text)) { push(o + lead(text), o + text.trimEnd().length, 'row'); i++; continue; }
    if (ITEM.test(text)) {
      for (const [a, b] of sentenceRanges(text)) push(o + a, o + b, 'item');
      i++;
      continue;
    }
    // A run of ordinary lines. In notes, emails and clipped pages each line is usually its own
    // thought, so a line break is a boundary, except where a long line was wrapped mid-sentence
    // (it ends without punctuation and the next line starts in lower case).
    let j = i;
    while (
      j + 1 < lines.length && lines[j + 1].text.trim() && !special(lines[j + 1].text)
      && lines[j].text.trimEnd().length >= 60 && !/[.!?:;。！？।"”)]$/.test(lines[j].text.trimEnd()) && /^\s*\p{Ll}/u.test(lines[j + 1].text)
    ) j++;
    const pStart = o;
    const pEnd = lines[j].off + lines[j].text.length;
    const para = body.slice(pStart, pEnd);
    for (const [a, b] of sentenceRanges(para)) push(pStart + a, pStart + b, 'sentence');
    i = j + 1;
  }
  return out.map((s, ord) => ({ ...s, ord, tokens: countTokens(s.text) }));
}
