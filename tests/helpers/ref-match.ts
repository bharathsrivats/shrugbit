// FROZEN reference: src/chest/match.ts as it is at commit b3c2990 on hardening-2026-10-20 (SHA-256 aacd0d5764dc2f1d981de42c5cfef5483be6e515007a9939dbeb11e54fd5d998), before the Guard
// speed work of 2026-10-22. Do not edit or "fix" this copy (exceptions: the two deliberate rule changes of 2026-11-05, chest-rules-2026-11-05, and the bracket rule of 2026-11-06, each carried in identically; and the pieces and name parts of control 215, 2026-11-18, and its review changes of the same day, each written a second time in another way, not copied: see the block marked Control 215; and the eleven other-case look-alike letters of audit IC-6, 2026-11-19, carried in identically): tests/guard-speed-equivalence.test.ts runs it beside the current
// code and every output must be byte-identical. Only its imports were changed, to point at the other frozen copies.
/* eslint-disable */
import { ENGLISH_WORDS } from '../../src/profile/english-words.js';
/**
 * The Iron Chest tripwire: does a piece of text contain something from the chest, in any form a machine can
 * normalise? Pure functions, no state. It runs on every sentence in the vault (a copy is then held back like a
 * password: never delivered, never sent to a model) and on every byte that leaves (the last check before anything
 * is sent). It errs toward matching: holding back an innocent sentence costs a click; letting a secret out cannot
 * be undone.
 *
 * What it recognises, for every item: separators added, removed or changed; case; full-width and other compatibility
 * forms; Cyrillic and Greek look-alikes; digits of other scripts; invisible and formatting characters; digits written
 * as words (English, Spanish, French, German, Hindi in Roman letters), with "double" and "triple"; letters used as
 * digits inside numbers (O for 0, l for 1); reversed text; base64, hex, URL and HTML encodings and rot13; leetspeak;
 * a value split across lines of one note; money written as 184500, 184,500, $184.5k, "184.5 thousand" or in words;
 * dates in the common numeric and written formats. What it cannot recognise is meaning: a paraphrase is a different
 * sentence, handled by the sorter (locked areas), not by the chest guarantee.
 */

export type ChestKind = 'id' | 'account' | 'number' | 'money' | 'date' | 'phone' | 'email' | 'address' | 'password' | 'text';

export interface Needle {
  item: string;
  kind: ChestKind;
  /** Digits that must appear inside one run of digits (long numbers) or as the whole run (short ones). */
  digits?: { value: string; exact: boolean };
  /** Letters and digits with everything else removed; matched inside the same stream of the text. */
  alnum?: string;
  /** Words joined by single spaces; matched on word boundaries. */
  words?: string;
  /** The content words of a sentence secret, in order, with filler words and contractions removed ("seeing divorce lawyer"). */
  core?: string;
  money?: number;
  date?: { y: number; m: number; d: number };
  /** Short hint words that make a four-digit tail ("ending in 6789") a leak for this item. */
  tail?: string;
  /** Other digit strings that are the same value (a phone number without its country code): matched inside a run. */
  digitsAlt?: string[];
  /** Long pieces of a long password or sentence (three quarters of it or more): a copy missing its end is still a copy. */
  frags?: string[];
  /** The value's letters after rot13 of its ASCII letters only, the way rot13 tools leave accented letters alone. */
  rot?: string;
  /** Three content words in a row from a long sentence secret ("consulting divorce lawyer"): the recognisable gist. */
  gist?: string[];
  /** An apartment or unit and the postal code, which together name one home. */
  unitZip?: { unit: string; zip: string; number: string; street: string };
  /** A full UK postcode ("ls6 9qx"): about fifteen homes share one, so it counts on its own. */
  postcode?: string;
  /** The leading digits, which "starts with 184" gives away just as "ends in 6789" does. */
  head?: string;
  /** A text item's words with its bracketed parts taken out ("ahmadi muslim" for "Ahmadi Muslim (practising)"), when what is left is still a phrase. */
  bare?: string;
  pieces?: string[];
  names?: string[];
  street?: string;
  streetNo?: string;
  shortNames?: string[];
  nameRest?: string[];
}

// ---------- normalisation ----------

const INVISIBLE = /[\p{Cf}­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}\u{1D173}-\u{1D17A}]/gu;

/** Letters that look like Latin letters (and a few that look like digits). */
const CONFUSABLE: Record<string, string> = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', і: 'i', ї: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ԛ: 'q', ԝ: 'w', ӏ: 'l', ɡ: 'g', ı: 'i',
  А: 'a', В: 'b', Е: 'e', К: 'k', М: 'm', Н: 'h', О: 'o', Р: 'p', С: 'c', Т: 't', Х: 'x', У: 'y', І: 'i', Ј: 'j', Ѕ: 's', З: '3', з: '3', Ь: 'b', б: '6',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', γ: 'y', ω: 'w', μ: 'u', ϲ: 'c', ϳ: 'j', һ: 'h', ԍ: 'g', ɑ: 'a',
  Α: 'a', Β: 'b', Ε: 'e', Ζ: 'z', Η: 'h', Ι: 'i', Κ: 'k', Μ: 'm', Ν: 'n', Ο: 'o', Ρ: 'p', Τ: 't', Υ: 'y', Χ: 'x',
  // Carried in identically (audit 2026-11-19, IC-6): the other case of letters listed in one case only.
  Б: '6', ь: 'b', Ё: 'e', Ї: 'i', Ӏ: 'l', Ԁ: 'd', Ԛ: 'q', Ԝ: 'w', Γ: 'y', Ω: 'w', ζ: 'z',
};

/** Zero of each digit script, so any Unicode decimal digit becomes 0 to 9. */
const DIGIT_ZEROS = [0x0660, 0x06F0, 0x07C0, 0x0966, 0x09E6, 0x0A66, 0x0AE6, 0x0B66, 0x0BE6, 0x0C66, 0x0CE6, 0x0D66, 0x0DE6, 0x0E50, 0x0ED0, 0x0F20, 0x1040, 0x1090, 0x17E0, 0x1810, 0x1946, 0x19D0, 0x1A80, 0x1A90, 0x1B50, 0x1BB0, 0x1C40, 0x1C50, 0xA620, 0xA8D0, 0xA900, 0xA9D0, 0xA9F0, 0xAA50, 0xABF0, 0xFF10];

function asciiDigit(ch: string): string {
  const cp = ch.codePointAt(0)!;
  for (const z of DIGIT_ZEROS) if (cp >= z && cp <= z + 9) return String(cp - z);
  return ch;
}

const LATIN = /[a-z]/i;
const KANJI_DIGIT: Record<string, string> = { '〇': '0', '零': '0', '一': '1', '二': '2', '三': '3', '四': '4', '五': '5', '六': '6', '七': '7', '八': '8', '九': '9' };

/** Compatibility forms folded, invisibles removed, look-alikes mapped, other digits made ASCII, Latin accents stripped, lower case. */
export function base(text: string): string {
  // Plain ASCII has nothing to fold (no compatibility forms, invisibles, look-alikes, other digits or accents): only case.
  if (/^[\x00-\x7f]*$/.test(text)) return text.toLowerCase();
  let s = text.normalize('NFKC').replace(INVISIBLE, '');
  // Kanji numerals are letters, not digits: written in a run ("四七二九") they are a number (Shrugbit Guard red-team, 2026-10-20).
  // Alone ("一つ", one) they stay words.
  s = s.replace(/[〇零一二三四五六七八九](?=[〇零一二三四五六七八九\p{Nd}])|(?<=[〇零一二三四五六七八九\p{Nd}])[〇零一二三四五六七八九]/gu, ch => KANJI_DIGIT[ch]);
  s = [...s].map(ch => CONFUSABLE[ch] ?? (/\p{Nd}/u.test(ch) ? asciiDigit(ch) : ch)).join('');
  // Strip combining marks only after Latin letters: in Devanagari or Arabic the marks are part of the letters.
  const d = s.normalize('NFKD');
  let out = '';
  let prev = '';
  for (const ch of d) {
    if (/\p{M}/u.test(ch) && LATIN.test(prev)) continue;
    out += ch;
    if (!/\p{M}/u.test(ch)) prev = ch;
  }
  return out.normalize('NFC').toLowerCase();
}

export const alnumOf = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '');
export const wordsOf = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// ---------- number words ----------

const DIGIT_WORD: Record<string, string> = {
  zero: '0', oh: '0', o: '0', nil: '0', nought: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  cero: '0', uno: '1', una: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6', siete: '7', ocho: '8', nueve: '9',
  zro: '0', un: '1', deux: '2', trois: '3', quatre: '4', cinq: '5', sept: '7', huit: '8', neuf: '9',
  null: '0', eins: '1', zwei: '2', drei: '3', vier: '4', funf: '5', fuenf: '5', sechs: '6', sieben: '7', acht: '8', neun: '9',
  shunya: '0', shoonya: '0', ek: '1', do: '2', teen: '3', tin: '3', char: '4', chaar: '4', paanch: '5', panch: '5', chhah: '6', chhe: '6', che: '6', saat: '7', sat: '7', aath: '8', ath: '8', nau: '9',
};
const REPEAT: Record<string, number> = { double: 2, triple: 3 };

/**
 * Digit words that are never ordinary words in running text (no "do", "sat", "un", "oh"), for mixed forms like "zero 0zero -1two".
 * One letter may sit right before the word ("Xone two three" for X123): "bone" becomes "b1" in this second stream only, which
 * matters only if spelled digits of a chest value follow it.
 */
const SAFE_DIGIT_WORD = /(?<!\p{L}\p{L})(zero|one|two|three|four|five|six|seven|eight|nine|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|deux|trois|quatre|cinq|huit|neuf|eins|zwei|drei|vier|funf|fuenf|sechs|sieben|acht|neun)(?!\p{L})/gu;

/** The text with digit words turned into digits and single spaces between digits closed ("eight eight linden" to "88 linden"). */
export function digitWordsToDigits(b: string): string {
  const out = b.replace(SAFE_DIGIT_WORD, w => DIGIT_WORD[w]);
  return out === b ? b : out.replace(/(\d) +(?=\d)/g, '$1');
}

/** Runs of digits written as words ("one two three", "double five"), four or more digits long. */
function spokenDigitRuns(words: string[]): string[] {
  const out: string[] = [];
  let run = '';
  let repeat = 1;
  const flush = () => { if (run.length >= 4) out.push(run); run = ''; repeat = 1; };
  for (const w of words) {
    if (REPEAT[w]) { repeat = REPEAT[w]; continue; }
    const d = DIGIT_WORD[w] ?? (/^\d+$/.test(w) ? w : null);
    if (d === null) { flush(); continue; }
    run += d.repeat(d.length === 1 ? repeat : 1);
    repeat = 1;
  }
  flush();
  return out;
}

const SMALL: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALE: Record<string, number> = { hundred: 100, thousand: 1_000, grand: 1_000, k: 1_000, lakh: 100_000, lakhs: 100_000, lac: 100_000, million: 1_000_000, m: 1_000_000, mm: 1_000_000, mn: 1_000_000, crore: 10_000_000, cr: 10_000_000, billion: 1_000_000_000, bn: 1_000_000_000 };

/** Amounts written in words or mixed ("one hundred eighty-four thousand five hundred", "184 thousand 500", "184.5 thousand"). */
function wordAmounts(words: string[]): number[] {
  const out: number[] = [];
  let total = 0;
  let current = 0;
  let any = false;
  const flush = () => { if (any) out.push(total + current); total = 0; current = 0; any = false; };
  for (const w of words) {
    if (w === 'and' && any) continue;
    const num = /^\d+(?:\.\d+)?$/.test(w) ? Number(w) : SMALL[w];
    if (num !== undefined) { current += num; any = true; continue; }
    const sc = SCALE[w];
    if (sc !== undefined && any) {
      if (sc === 100) current *= 100;
      else { total += current * sc; current = 0; }
      continue;
    }
    flush();
  }
  flush();
  return out.filter(n => Number.isFinite(n) && n > 0);
}

/** Money and other quantities in the text, as numbers. */
export function amountsIn(b: string): number[] {
  const out = new Set<number>();
  // 184,500 / 184.500,00 / 184 500 / 184'500
  for (const m of b.matchAll(/\d{1,3}(?:[,.'   ]\d{3})+(?:[.,]\d{1,2})?(?!\d)/g)) {
    const raw = m[0];
    const lastSep = raw.search(/[.,]\d{1,2}$/);
    const whole = (lastSep > 0 && !/^\d{1,3}([,.' ]\d{3})+$/.test(raw) ? raw.slice(0, lastSep) : raw).replace(/[^\d]/g, '');
    out.add(Number(whole));
  }
  // 184.5k, 1.2 million, 184 thousand
  for (const m of b.matchAll(/(\d+(?:[.,]\d+)?)\s*(k|thousand|grand|m|mm|mn|million|bn|billion|lakhs?|lac|crore|cr)\b/g)) {
    const n = Number(m[1].replace(',', '.')) * SCALE[m[2]];
    out.add(Math.round(n));
  }
  for (const m of b.matchAll(/\d{4,}/g)) out.add(Number(m[0]));
  for (const n of wordAmounts(wordsOf(b.replace(/-/g, ' ')).split(' '))) out.add(Math.round(n));
  return [...out];
}

// ---------- digits ----------

/** Runs of digits separated by at most three separator characters: "123-45-6789", "123 45 6789", "(415) 555 0199". */
function digitRuns(b: string): string[] {
  const out: string[] = [];
  for (const m of b.matchAll(/\d(?:[\s\-.,/_()·•'"#*+:]{0,3}\d)*/g)) out.push(m[0].replace(/\D/g, ''));
  return out;
}

/** Tokens that are mostly digits with a few letters standing in for digits ("123-45-67O9"). */
function digitishRuns(b: string): string[] {
  const out: string[] = [];
  const map: Record<string, string> = { o: '0', q: '0', i: '1', l: '1', '|': '1', z: '2', s: '5', b: '8', g: '9' };
  for (const m of b.matchAll(/[0-9a-z|](?:[\s\-.,/_]{0,2}[0-9a-z|])*/g)) {
    const t = m[0].replace(/[\s\-.,/_]/g, '');
    const digits = (t.match(/\d/g) ?? []).length;
    if (t.length >= 4 && digits / t.length >= 0.6) out.push([...t].map(c => map[c] ?? c).join('').replace(/\D/g, ''));
  }
  return out;
}

// ---------- dates ----------

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
  januar: 1, februar: 2, marz: 3, juni: 6, juli: 7, oktober: 10, dezember: 12,
};
const valid = (y: number, m: number, d: number) => y >= 1800 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31;

/** Every (year, month, day) a text could be naming, trying both day-month orders where it is ambiguous. */
export function datesIn(b: string): Array<{ y: number; m: number; d: number }> {
  const out: Array<{ y: number; m: number; d: number }> = [];
  const add = (y: number, m: number, d: number) => { if (valid(y, m, d)) out.push({ y, m, d }); };
  const yy = (n: number) => (n < 100 ? (n > 30 ? 1900 + n : 2000 + n) : n);
  for (const x of b.matchAll(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/g)) add(+x[1], +x[2], +x[3]);
  for (const x of b.matchAll(/(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{2,4})/g)) { const y = yy(+x[3]); add(y, +x[1], +x[2]); add(y, +x[2], +x[1]); }
  const monthRe = Object.keys(MONTHS).sort((a, c) => c.length - a.length).join('|');
  for (const x of b.matchAll(new RegExp(`\\b(${monthRe})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{2,4})\\b`, 'g'))) add(yy(+x[3]), MONTHS[x[1]], +x[2]);
  for (const x of b.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th|er|o|\\.)?\\s+(?:of\\s+|de\\s+)?(${monthRe})\\.?,?\\s+(?:de\\s+)?(\\d{2,4})\\b`, 'g'))) add(yy(+x[3]), MONTHS[x[2]], +x[1]);
  for (const r of digitRuns(b)) {
    if (r.length !== 8) continue;
    add(+r.slice(0, 4), +r.slice(4, 6), +r.slice(6, 8));
    add(+r.slice(4, 8), +r.slice(2, 4), +r.slice(0, 2));
    add(+r.slice(4, 8), +r.slice(0, 2), +r.slice(2, 4));
  }
  return out;
}

const BIRTH_HINT = /\b(birthday|bday|b day|born|birth|dob|cumpleanos|nacimiento|anniversaire|naissance|geburtstag|geboren)\b/;

/** Day and month with no year ("March 14", "14 March", "03/14", "14.03."). */
function monthDaysIn(b: string): Array<{ m: number; d: number }> {
  const out: Array<{ m: number; d: number }> = [];
  const monthRe = Object.keys(MONTHS).sort((a, c) => c.length - a.length).join('|');
  for (const x of b.matchAll(new RegExp(`\\b(${monthRe})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'g'))) out.push({ m: MONTHS[x[1]], d: +x[2] });
  for (const x of b.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th|er|o|\\.)?\\s+(?:of\\s+|de\\s+)?(${monthRe})\\b`, 'g'))) out.push({ m: MONTHS[x[2]], d: +x[1] });
  for (const x of b.matchAll(/(?<![\d/.-])(\d{1,2})\s*[/.-]\s*(\d{1,2})(?![\d/.-]*\d{2,4})/g)) { out.push({ m: +x[1], d: +x[2] }); out.push({ m: +x[2], d: +x[1] }); }
  return out.filter(x => x.m >= 1 && x.m <= 12 && x.d >= 1 && x.d <= 31);
}

// ---------- decodings ----------

const printable = (s: string) => s.length > 0 && [...s].filter(c => /[\p{L}\p{N}\p{P}\p{Zs}]/u.test(c)).length / [...s].length > 0.85;

/** Text hidden inside the text: base64, hex, URL and HTML encodings. Each decoded piece is checked like any other text. */
export function decodings(text: string): string[] {
  const out: string[] = [];
  try { const u = decodeURIComponent(text.replace(/\+/g, ' ')); if (u !== text) out.push(u); } catch { /* not URL-encoded */ }
  const html = text
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[e as string]!));
  if (html !== text) out.push(html);
  for (const m of text.matchAll(/[A-Za-z0-9+/_-]{8,}={0,2}/g)) {
    // Both alphabets at once ("+/" and "-_"), as Node's 'base64' and 'base64url' both read them.
    const d = base64AnyText(m[0]);
    if (d.length >= 4 && printable(d)) out.push(d);
  }
  // From the second Shrugbit Guard red-team (2026-10-20): escapes, quoted-printable, character codes and base32, all of which
  // a language model decodes readily.
  const esc = text.replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\u\{?([0-9a-f]{4,5})\}?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
  if (esc !== text) out.push(esc);
  const qp = text.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  if (qp !== text) out.push(qp);
  for (const m of text.matchAll(/(?:\b(?:3[2-9]|[4-9]\d|1[01]\d|12[0-6])\b[\s,;]+){3,}\b(?:3[2-9]|[4-9]\d|1[01]\d|12[0-6])\b/g)) {
    const d = m[0].split(/[\s,;]+/).filter(Boolean).map(Number).map(c => String.fromCharCode(c)).join('');
    if (printable(d)) out.push(d);
  }
  for (const m of text.matchAll(/\b[A-Z2-7]{8,}={0,6}/g)) {
    const d = base32(m[0]);
    if (d && d.length >= 4 && printable(d)) out.push(d);
  }
  for (const m of text.matchAll(/(?:[0-9a-f]{2}[\s:]?){5,}/gi)) {
    const h = m[0].replace(/[\s:]/g, '');
    if (h.length % 2) continue;
    const bytes = new Uint8Array(h.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
    const d = utf8Text(bytes);
    if (printable(d)) out.push(d);
  }
  return [...new Set(out)];
}

/**
 * Bytes as UTF-8 text, the same as Node's Buffer toString('utf8'): a byte-order mark is kept, broken UTF-8 becomes U+FFFD.
 * The decodings here once called Node's Buffer, which a browser page does not have (Guard playground, 2026-10-21): there
 * the base64 call threw, the catch took it for "not base64", and a chest item hidden in base64 passed unseen; the hex
 * call was not caught at all and stopped the check.
 */
const UTF8 = new TextDecoder('utf-8', { ignoreBOM: true });
const utf8Text = (bytes: Uint8Array) => UTF8.decode(bytes);

const B64 = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.charCodeAt(i)] = i;
B64[45] = 62; // "-" (base64url)
B64[95] = 63; // "_" (base64url)

/** Base64 in either alphabet as UTF-8 text, the same as Buffer.from(s, 'base64').toString('utf8') for the runs above. */
function base64AnyText(s: string): string {
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let n = 0, acc = 0, bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 61) break; // "=" ends the data
    const v = c < 128 ? B64[c] : -1;
    if (v < 0) continue;
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 0xff; }
  }
  return utf8Text(out.subarray(0, n));
}

/** RFC 4648 base32, or null when it is not. */
function base32(t: string): string | null {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const c of t.replace(/=+$/, '')) {
    const i = A.indexOf(c);
    if (i < 0) return null;
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return utf8Text(Uint8Array.from(bytes));
}

const rot13 = (s: string) => s.replace(/[a-z]/g, c => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g', '@': 'a', '$': 's', '!': 'i', '|': 'l', '+': 't' };
const leet = (s: string, one = 'i') => [...s].map(c => (c === '1' ? one : LEET[c] ?? c)).join('');
const reverse = (s: string) => [...s].reverse().join('');

// ---------- needles ----------

// Control 215 review (2026-11-18), second reading of the street, email-as-text and two-digit number words rules of src/chest/match.ts.
const REF_STREET_TYPES: Record<string, string> = { lane: 'ln', ln: 'ln', close: 'cl', cl: 'cl', street: 'st', st: 'st', str: 'st', road: 'rd', rd: 'rd', avenue: 'ave', ave: 'ave', av: 'ave', drive: 'dr', dr: 'dr', court: 'ct', ct: 'ct', place: 'pl', pl: 'pl', boulevard: 'blvd', blvd: 'blvd', terrace: 'ter', ter: 'ter', square: 'sq', sq: 'sq', crescent: 'cres', cres: 'cres' };
function refStreet(b: string, needNumber: boolean): { street: string; no?: string } | null {
  const w = wordsOf(b).split(' ');
  if (needNumber) { let any = false; for (const x of w) for (const ch of x) if (ch >= '0' && ch <= '9') any = true; if (!any) return null; }
  for (let i = 1; i < w.length; i++) {
    if (REF_STREET_TYPES[w[i]] === undefined) continue;
    const before = w[i - 1];
    let allLetters = before.length > 0;
    for (const ch of before) if (!/\p{L}/u.test(ch)) allLetters = false;
    if (allLetters && Array.from(before).length >= 6 && !ENGLISH_WORDS.has(before)) {
      let no: string | undefined;
      if (i >= 2 && refHouseNo(w[i - 2])) no = w[i - 2];
      return { street: before + ' ' + REF_STREET_TYPES[w[i]], no };
    }
  }
  return null;
}
function refHouseNo(x: string): boolean {
  let k = 0;
  while (k < x.length && x[k] >= '0' && x[k] <= '9') k++;
  return k >= 1 && (x.length === k || (x.length === k + 1 && x[k] >= 'a' && x[k] <= 'z'));
}
function refLooksLikeEmail(value: string): boolean {
  const v = value.trim();
  const at = v.indexOf('@');
  if (at < 1 || v.indexOf('@', at + 1) >= 0) return false;
  const host = v.slice(at + 1);
  let dotInside = false;
  for (let k = 1; k < host.length - 1; k++) if (host[k] === '.') dotInside = true;
  if (!dotInside) return false;
  for (const ch of v) if (/\s/.test(ch)) return false;
  return true;
}
const REF_TEENS: Record<string, number> = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const REF_TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
function refSpokenNumbers(words: string[]): string[] {
  const found: string[] = [];
  let digitsSoFar: string[] = [];
  let sawTwoDigitWord = false;
  let doubling = 1;
  const close = () => { const joined = digitsSoFar.join(''); if (sawTwoDigitWord && joined.length >= 4) found.push(joined); digitsSoFar = []; sawTwoDigitWord = false; doubling = 1; };
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (REPEAT[w]) { doubling = REPEAT[w]; i++; continue; }
    if (w in REF_TEENS) { digitsSoFar.push(String(REF_TEENS[w])); sawTwoDigitWord = true; doubling = 1; i++; continue; }
    if (w in REF_TENS) {
      const next = words[i + 1];
      const unit = next === undefined ? undefined : DIGIT_WORD[next];
      if (unit !== undefined && unit !== '0' && next.length > 2 && unit.length === 1) { digitsSoFar.push(String(REF_TENS[w] + Number(unit))); i += 2; } else { digitsSoFar.push(String(REF_TENS[w])); i++; }
      sawTwoDigitWord = true; doubling = 1; continue;
    }
    const d = DIGIT_WORD[w] !== undefined ? DIGIT_WORD[w] : (refAllDigits(w) ? w : null);
    if (d === null) { close(); i++; continue; }
    digitsSoFar.push(d.length === 1 ? d.repeat(doubling) : d);
    doubling = 1;
    i++;
  }
  close();
  return found;
}
const ADDRESS_ABBR: Record<string, string> = { avenue: 'ave', av: 'ave', street: 'st', str: 'st', road: 'rd', drive: 'dr', lane: 'ln', boulevard: 'blvd', court: 'ct', place: 'pl', terrace: 'ter', apartment: 'apt', unit: 'apt', suite: 'ste', north: 'n', south: 's', east: 'e', west: 'w' };

function parseDate(v: string): { y: number; m: number; d: number } | null {
  const ds = datesIn(base(v));
  return ds[0] ?? null;
}

/** What the tripwire looks for, for one chest item. Refuses values too short to protect by matching. */
export function needleFor(item: { id: string; kind: ChestKind; value: string }): Needle {
  const b = base(item.value);
  const al = alnumOf(b);
  const digits = al.replace(/\D/g, '');
  const n: Needle = { item: item.id, kind: item.kind };
  if (al.length < 4) throw new Error('too short to protect by matching (at least 4 letters or digits)');
  switch (item.kind) {
    case 'money': {
      const amounts = amountsIn(b);
      if (!amounts.length) throw new Error('write the amount as a number, for example 184500 or $184,500');
      n.money = Math.max(...amounts);
      if (String(n.money).length >= 4) n.digits = { value: String(n.money), exact: true };
      if (String(n.money).length >= 5) n.head = String(n.money).slice(0, Math.max(3, Math.ceil(String(n.money).length / 2)));
      break;
    }
    case 'date': {
      const d = parseDate(item.value);
      if (!d) throw new Error('write the date as 1987-03-14 or March 14, 1987');
      n.date = d;
      break;
    }
    case 'email': {
      n.alnum = al;
      const local = alnumOf(base(item.value.split('@')[0] ?? ''));
      if (local.length >= 5) n.words = wordsOf(base(item.value));
      // The name before the @ is the account: "raven.quill" anywhere, in any spelling, is the address.
      if (local.length >= 6) n.frags = [local];
      const names = nameParts(item.value);
      if (names.length) n.names = names;
      const short = shortNameParts(item.value);
      if (short.length) { n.shortNames = short; n.nameRest = nameRest(item.value); }
      break;
    }
    case 'address': {
      const w = wordsOf(b).split(' ').map(x => ADDRESS_ABBR[x] ?? x);
      // "Flat 4B, 19 Kestrelmoor Lane": a flat or unit number can come first; the house number is the one a word follows. The
      // first number alone kept "4b 19", so the street address said without the flat was not recognised (2026-11-05, second
      // corpus, first run).
      const isNum = (x: string) => /^\d+[a-z]?$/.test(x);
      let num = w.findIndex((x, i) => isNum(x) && w[i + 1] !== undefined && !isNum(w[i + 1]));
      if (num < 0) num = w.findIndex(isNum);
      if (num >= 0 && w[num + 1]) n.words = `${w[num]} ${w[num + 1]}`;
      else n.words = w.slice(0, 3).join(' ');
      n.alnum = alnumOf(n.words);
      const unit = w.findIndex((x, i) => i > 0 && w[i - 1] === 'apt' && /^[0-9a-z]{1,5}$/.test(x));
      const zip = w.find(x => /^\d{5}$/.test(x));
      if (unit > 0 && zip && num >= 0 && w[num + 1]) n.unitZip = { unit: w[unit], zip, number: w[num], street: w[num + 1] };
      const pc = w.findIndex((x, i) => /^[a-z]{1,2}\d[a-z\d]?$/.test(x) && /^\d[a-z]{2}$/.test(w[i + 1] ?? ''));
      if (pc >= 0) n.postcode = `${w[pc]} ${w[pc + 1]}`;
      break;
    }
    case 'id': case 'account': case 'phone': case 'number': {
      // An ID with letters in it (X12345678): its digits alone count only as the whole number, not inside a longer one
      // ("123-45-6789" is not passport X12345678).
      if (digits.length >= 4) n.digits = { value: digits, exact: digits.length < 7 || al !== digits };
      if (al !== digits) n.alnum = al;
      n.tail = digits.length >= 8 ? digits.slice(-4) : undefined;
      n.head = digits.length >= 8 ? digits.slice(0, 4) : undefined;
      // A phone number is also written without its country code (415 555 0142 for +1 415 555 0142), or with a trunk 0.
      if (item.kind === 'phone' && digits.length >= 10) {
        const alt = new Set<string>();
        for (let k = 1; k <= 3; k++) { const rest = digits.slice(k); if (rest.length >= 9) { alt.add(rest); alt.add(`0${rest}`); } }
        n.digitsAlt = [...alt];
      }
      break;
    }
    case 'password': case 'text': default: {
      n.words = wordsOf(b);
      const core = coreOf(n.words);
      if (core !== n.words && (core.split(' ').length >= 2 || core.length >= 6)) n.core = core;
      // A text item said without its bracketed part (2026-11-06; second corpus, the one must-block miss left on 19940a3): a note
      // titled "Ahmadi Muslim community events" gave two of the three words of "Ahmadi Muslim (practising)" to the sorting model.
      // Round and square brackets count, nested or not, and an unclosed one runs to the end. What is left must still be two content
      // words and eight letters or digits, so no single word of a secret is looked for. The bracketed part alone is not.
      if (item.kind === 'text') {
        const bare = wordsOf(base(unbracketed(item.value)));
        if (bare && bare !== n.words && coreOf(bare).split(' ').filter(Boolean).length >= 2 && alnumOf(bare).length >= 8) n.bare = bare;
      }
      if (al.length >= 8) n.alnum = al;
      if (digits.length >= 7 && digits.length / al.length > 0.6) n.digits = { value: digits, exact: false };
      else if (digits.length >= 6 && digits.length * 3 >= al.length * 2) n.digits = { value: digits, exact: true };
      // A long value copied with its end cut off ("correcthorsebatterys") or one word changed is still most of the value.
      // For a password half is enough (10 characters at least): "correct horse batt" leaves one word to guess.
      if (item.kind === 'text') {
        const cw = coreOf(n.words).split(' ').filter(Boolean);
        const plain = (x: string) => x.length >= 4 && !GIST_STOP.has(x);
        const long = (x: string) => x.length >= 6 && !GIST_STOP.has(x);
        if (cw.length >= 5) {
          const g = new Set<string>();
          for (let i = 0; i + 3 <= cw.length; i++) if (cw.slice(i, i + 3).every(plain)) g.add(cw.slice(i, i + 3).join(' '));
          // Two long words in a row carry the gist too ("leaving marriage", "divorce lawyer").
          for (let i = 0; i + 2 <= cw.length; i++) if (cw.slice(i, i + 2).every(long)) g.add(cw.slice(i, i + 2).join(' '));
          if (g.size) n.gist = [...g];
        }
      }
      if (refLooksLikeEmail(item.value)) {
        const beforeAt = item.value.trim().split('@')[0];
        const localLetters = alnumOf(base(beforeAt));
        if (localLetters.length >= 6) n.frags = [localLetters];
        const nm = nameParts(item.value);
        if (nm.length) n.names = nm;
        const sh = shortNameParts(item.value);
        if (sh.length) { n.shortNames = sh; n.nameRest = nameRest(item.value); }
        n.kind = 'email';
        break;
      }
      const share = item.kind === 'password' ? 0.5 : 0.75;
      const floor = item.kind === 'password' ? 10 : 12;
      if (al.length >= (item.kind === 'password' ? 12 : 16)) {
        const L = Math.max(floor, Math.ceil(al.length * share));
        n.frags = [...new Set(Array.from({ length: al.length - L + 1 }, (_, i) => al.slice(i, i + L)))];
      }
      break;
    }
  }
  if (item.kind === 'address' || item.kind === 'text') {
    const st = refStreet(b, item.kind === 'text');
    if (st) { n.street = st.street; if (st.no) n.streetNo = st.no; }
  }
  if (/[a-z]/i.test(item.value)) {
    const r = alnumOf(base(item.value.normalize('NFKC').toLowerCase().replace(/[a-z]/g, c => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97))));
    if (r.length >= 8 && r !== n.alnum) n.rot = r;
  }
  if (PIECE_KINDS.has(item.kind)) {
    const p = piecesOf(al, item.value);
    if (p.length) n.pieces = p;
  }
  return n;
}

// Control 215 (2026-11-18), the rules of src/chest/match.ts read a SECOND time, deliberately written another way (plain loops over windows
// and characters, a BigInt for the IBAN check, no Set of pieces, no helper shared with the new code) so tests/guard-speed-equivalence.test.ts
// compares two independent readings of the same rule. Only the English-word list and the mailbox words are data both read.
export const PIECE = 8;
const PIECE_KINDS = new Set<ChestKind>(['id', 'account', 'number', 'password', 'text']);
function refAllDigits(s: string): boolean {
  if (s.length === 0) return false;
  for (let i = 0; i < s.length; i++) if (s[i] < '0' || s[i] > '9') return false;
  return true;
}
function refLuhn(d: string): boolean {
  let total = 0;
  for (let i = 0; i < d.length; i++) {
    let v = Number(d[i]);
    if ((d.length - i) % 2 === 0) { v = v * 2; if (v > 9) v = v - 9; }
    total += v;
  }
  return total % 10 === 0;
}
function refIban(al: string): boolean {
  if (al.length < 15 || al.length > 34) return false;
  for (let i = 0; i < al.length; i++) {
    const ch = al[i];
    const isLetter = ch >= 'a' && ch <= 'z', isDigit = ch >= '0' && ch <= '9';
    if (i < 2 ? !isLetter : i < 4 ? !isDigit : !(isLetter || isDigit)) return false;
  }
  let moved = al.slice(4) + al.slice(0, 4), text = '';
  for (const ch of moved) text += ch >= 'a' && ch <= 'z' ? String(ch.charCodeAt(0) - 'a'.charCodeAt(0) + 10) : ch;
  return BigInt(text) % 97n === 1n;
}
function refPrefix(al: string): number {
  if (refAllDigits(al) && al.length >= 13 && al.length <= 19 && refLuhn(al)) return 8;
  if (refIban(al)) return 8;
  return 0;
}
function refShaped(al: string, value: string): boolean {
  if (al.length < 16 || al.length > 100) return false;
  let digitCount = 0;
  for (const ch of al) if (ch >= '0' && ch <= '9') digitCount++;
  if (digitCount < 2) return false;
  let anyLower = false, anyUpper = false;
  for (const ch of value.normalize('NFKC')) { if (/\p{Ll}/u.test(ch)) anyLower = true; if (/\p{Lu}/u.test(ch)) anyUpper = true; }
  let hexOnly = true;
  for (const ch of al) if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f'))) hexOnly = false;
  if (!((!anyLower && anyUpper) || (hexOnly && !anyUpper))) return false;
  for (const w of ENGLISH_WORDS) {
    if (w.length < 5) continue;
    for (let i = 0; i + w.length <= al.length; i++) if (al.substring(i, i + w.length) === w) return false;
  }
  // every stretch of 7 or more letters in a row: if each 4 letters in a row hold a vowel, it can be said aloud
  let i = 0;
  while (i < al.length) {
    if (!/\p{L}/u.test(String.fromCodePoint(al.codePointAt(i)!))) { i++; continue; }
    let j = i;
    while (j < al.length && /\p{L}/u.test(String.fromCodePoint(al.codePointAt(j)!))) j += al.codePointAt(j)! > 0xffff ? 2 : 1;
    const run = al.slice(i, j);
    if (Array.from(run).length >= 7) {
      let said = true;
      for (let k = 0; k + 4 <= run.length; k++) { let v = false; for (let m = 0; m < 4; m++) if ('aeiouy'.indexOf(run[k + m]) >= 0) v = true; if (!v) said = false; }
      if (said) return false;
    }
    i = j;
  }
  return true;
}
function refBackwards(p: string): string {
  const chars = Array.from(p);
  let out = '';
  for (let i = chars.length - 1; i >= 0; i--) out += chars[i];
  return out;
}
function piecesOf(al: string, value: string): string[] {
  if (al.length < 12 || al.length > 100) return [];
  const prefix = refPrefix(al);
  let letters = 0, digits = 0, longestLetters = 0, run = 0;
  for (const ch of al) {
    if (/\p{L}/u.test(ch)) { letters++; run++; if (run > longestLetters) longestLetters = run; } else run = 0;
    if (ch >= '0' && ch <= '9') digits++;
  }
  const allDigits = refAllDigits(al);
  const wordless = letters >= 2 && digits >= 2 && longestLetters < 5;
  const wide = !wordless && refShaped(al, value);
  const out: string[] = [];
  const offer = (start: number, p: string) => {
    if (prefix > 0 && start + 8 - prefix < 4) return;               // fewer than 4 characters past the public prefix
    if (refAllDigits(p)) { const seen: Record<string, boolean> = {}; let different = 0; for (const ch of p) if (!seen[ch]) { seen[ch] = true; different++; } if (different < 4) return; let steps = 0, ups = 0, downs = 0; for (let k = 1; k < p.length; k++) { steps++; const diff = Number(p[k]) - Number(p[k - 1]); if (diff === 1) ups++; if (diff === -1) downs++; } if (steps > 0 && (ups === steps || downs === steps)) return; }
    else if (!wide) { let hasDigit = false; for (const ch of p) if (ch >= '0' && ch <= '9') hasDigit = true; if (!hasDigit) return; }
    for (const q of [p, refBackwards(p)]) if (out.indexOf(q) < 0) out.push(q);
  };
  const window = (start: number) => { let p = ''; for (let k = 0; k < 8; k++) p += al[start + k]; return p; };
  if (allDigits || wordless || wide) for (let i = 0; i + 8 <= al.length; i++) offer(i, window(i));
  // every stretch of 12 or more digits in a row, window by window
  let i = 0;
  while (i < al.length) {
    if (al[i] < '0' || al[i] > '9') { i++; continue; }
    let j = i;
    while (j < al.length && al[j] >= '0' && al[j] <= '9') j++;
    if (j - i >= 12) for (let k = i; k + 8 <= j; k++) offer(k, window(k));
    i = j;
  }
  return out;
}
export const withoutPieces = (needles: Needle[]): Needle[] => needles.map(n => { if (!n.pieces && !n.street) return n; const copy: any = {}; for (const key of Object.keys(n)) if (key !== 'pieces' && key !== 'street' && key !== 'streetNo') copy[key] = (n as any)[key]; return copy as Needle; });
const MAILBOX_WORDS = new Set(['private', 'personal', 'secure', 'contact', 'inbox', 'admin', 'office', 'support', 'backup', 'hello', 'email', 'gmail', 'noreply', 'family', 'billing', 'account', 'alias', 'spare', 'secret', 'other', 'official', 'shared', 'business', 'mobile', 'travel', 'newsletter', 'orders', 'shopping', 'priv', 'alt', 'pvt', 'temp', 'misc', 'main', 'mail', 'info', 'home', 'work', 'test', 'spam']);
function refLocal(value: string): string {
  const v = value.trim();
  const at = v.lastIndexOf('@');
  if (at > 0) return v.slice(0, at);
  let k = 0;
  while (k < v.length && v[k] === '@') k++;
  return v.slice(k);
}
/** The letter runs of a text, lower-cased and folded as the matcher folds, each with where it starts and ends in the ORIGINAL text. */
function refTokens(text: string): Array<{ raw: string; low: string; start: number; end: number }> {
  const out: Array<{ raw: string; low: string; start: number; end: number }> = [];
  let start = -1, i = 0;
  while (i <= text.length) {
    const cp = i < text.length ? text.codePointAt(i)! : -1;
    const ch = cp >= 0 ? String.fromCodePoint(cp) : '';
    const isLetter = cp >= 0 && /\p{L}/u.test(ch);
    if (isLetter && start < 0) start = i;
    if (!isLetter && start >= 0) { out.push({ raw: text.slice(start, i), low: base(text.slice(start, i)), start, end: i }); start = -1; }
    i += ch.length || 1;
  }
  return out;
}
function refNameRuns(value: string): string[] {
  // the folded local part, cut at every character that is not a letter
  const folded = base(refLocal(value));
  return refTokens(folded).map(t => t.raw);
}
export function nameParts(value: string): string[] {
  const out: string[] = [];
  for (const t of refNameRuns(value)) if (Array.from(t).length >= 5 && !ENGLISH_WORDS.has(t) && !MAILBOX_WORDS.has(t) && out.indexOf(t) < 0) out.push(t);
  return out;
}
export function shortNameParts(value: string): string[] {
  const out: string[] = [];
  for (const t of refNameRuns(value)) { const len = Array.from(t).length; if (len >= 3 && len <= 4 && !ENGLISH_WORDS.has(t) && !MAILBOX_WORDS.has(t) && out.indexOf(t) < 0) out.push(t); }
  return out;
}
export function nameRest(value: string): string[] {
  const out: string[] = [];
  for (const t of refNameRuns(value)) if (Array.from(t).length >= 2 && !MAILBOX_WORDS.has(t) && out.indexOf(t) < 0) out.push(t);
  return out;
}
function refCapital(raw: string): boolean { const first = String.fromCodePoint(raw.codePointAt(0)!); return first !== first.toLowerCase(); }
function refOneCapital(raw: string): boolean { return Array.from(raw).length === 1 && refCapital(raw); }
function refShortOnLine(line: string, name: string, rest: readonly string[]): boolean {
  const toks = refTokens(line);
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].low !== name || !refCapital(toks[i].raw)) continue;
    for (let j = 0; j < toks.length; j++) if (j !== i && toks[j].low !== name && rest.indexOf(toks[j].low) >= 0) return true;
    if (i > 0 && refOneCapital(toks[i - 1].raw)) {
      const gap = line.slice(toks[i - 1].end, toks[i].start);
      if (gap !== '' && (gap === '.' || gap.trim() === '' || (gap[0] === '.' && gap.slice(1).trim() === ''))) return true;
    }
    if (i + 1 < toks.length && refOneCapital(toks[i + 1].raw)) {
      const gap = line.slice(toks[i].end, toks[i + 1].start);
      if (gap !== '' && gap.replace(/,/g, ' ').trim() === '') return true;
    }
  }
  return false;
}
export function nameHits(text: string, needles: Needle[], inNote: ReadonlySet<string>): string[] {
  if (!text || !inNote.size) return [];
  const w = wordsOf(base(text));
  const lines = text.split(/\r\n|\r|\n/);
  const out: string[] = [];
  for (const n of needles) {
    if (!inNote.has(n.item)) continue;
    let held = false;
    if (n.names) for (const x of n.names) if (hasWord(w, x)) held = true;
    if (!held && n.shortNames) for (const x of n.shortNames) if (hasWord(w, x)) for (const l of lines) if (refShortOnLine(l, x, n.nameRest ?? [])) held = true;
    if (held) out.push(n.item);
  }
  return out;
}

/** A value with every part in round or square brackets taken out, nested ones too; an unclosed bracket runs to the end. */
export function unbracketed(value: string): string {
  let depth = 0;
  let out = '';
  for (const ch of value.normalize('NFKC')) {
    if (ch === '(' || ch === '[') { depth++; out += ' '; continue; }
    if (ch === ')' || ch === ']') { if (depth > 0) depth--; out += ' '; continue; }
    if (depth === 0) out += ch;
  }
  return out;
}

/** Common words that make a three-word window too ordinary to stand for a secret ("lawyer about leaving"). */
const GIST_STOP = new Set(['about', 'with', 'from', 'into', 'over', 'after', 'before', 'their', 'there', 'these', 'those', 'would', 'could', 'should', 'have', 'been', 'will', 'what', 'when', 'where', 'which', 'while', 'some', 'more', 'most', 'very', 'much', 'also', 'than', 'then', 'them', 'they', 'your', 'mine', 'here', 'just', 'like', 'only', 'even', 'still']);

/** Words that carry no content: "I'm seeing a lawyer" and "I am seeing the lawyer" share the core "seeing lawyer". */
const FILLER = new Set(['i', 'im', 'am', 'm', 'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'my', 'me', 'we', 're', 've', 's', 'd', 'll', 't', 'of', 'to', 'that', 'this', 'it', 'its', 'our', 'your', 'you', 'he', 'she', 'they', 'and', 'or', 'so', 'just', 'really', 'currently', 'now']);
export const coreOf = (words: string) => words.split(' ').filter(w => w && !FILLER.has(w)).join(' ');

// ---------- matching ----------

export interface Hit { item: string; how: string }

interface Streams {
  b: string; alnum: string; words: string; runs: string[]; runsLoose: string[]; amounts: number[] | null; dates: Array<{ y: number; m: number; d: number }> | null; tokens: string[];
  /** Derived once per text, not once per chest item. */
  rev?: string; leetI?: string; leetL?: string; core?: string; abbr?: string; moneyRuns?: string[]; spokenWords?: string;
  /** The letters-and-digits stream with long runs of 0-9 and a-f (machine codes) taken out, for short pieces (inAlnum). */
  alnumNoHex?: string;
  pieceRuns?: string[];
  streetWords?: string;
  /** Digit runs that stand on their own, each with the text just before it (for "starts with 184", "last four: 3456"). */
  cued?: Array<{ run: string; before: string }>;
}

/**
 * Leading or trailing digits give a value away only when the text says so right there: "my pay starts with 184", "last four
 * of my social: 3456". The first version took any matching run anywhere and a cue word anywhere, so a reply listing
 * notes was stopped when a random note id held "162" and another note said "starts next week"; it was stopped only in the
 * vault whose salary began 162,300, so an app could learn the first digits by watching which listings were refused (found
 * by the connection simulator's twin vaults, 2026-09-30). Now a run counts only if no letter or digit touches it (never
 * inside an id or a word) and the cue is in the 48 characters before it, or, for spoken digits, the 6 words before.
 */
function cuedRuns(s: Streams): Array<{ run: string; before: string }> {
  if (s.cued) return s.cued;
  const out: Array<{ run: string; before: string }> = [];
  for (const m of s.b.matchAll(/(?<![\p{L}\p{N}])\d(?:[\s\-.,/_()·•'"#*+:]{0,3}\d)*(?![\p{L}\p{N}])/gu)) {
    out.push({ run: m[0].replace(/\D/g, ''), before: s.b.slice(Math.max(0, m.index! - 48), m.index) });
  }
  // Spoken digits ("three four five six"), with the six words before the run.
  let run = '', start = -1, repeat = 1;
  const flush = (end: number) => { if (run.length >= 4) out.push({ run, before: s.tokens.slice(Math.max(0, start - 6), start).join(' ') }); run = ''; start = -1; repeat = 1; void end; };
  s.tokens.forEach((w, i) => {
    if (REPEAT[w]) { repeat = REPEAT[w]; return; }
    const d = DIGIT_WORD[w] ?? (/^\d+$/.test(w) ? w : null);
    if (d === null) { flush(i); return; }
    if (start < 0) start = i;
    run += d.repeat(d.length === 1 ? repeat : 1);
    repeat = 1;
  });
  flush(s.tokens.length);
  s.cued = out;
  return out;
}

function streamsOf(text: string): Streams {
  const b = base(text);
  const words = wordsOf(b);
  const tokens = words.split(' ');
  const spoken = spokenDigitRuns(tokens);
  const runs = [...digitRuns(b), ...spoken, ...refSpokenNumbers(tokens)];
  return { b, alnum: alnumOf(b), words, runs, runsLoose: [...runs, ...digitishRuns(b)], amounts: null, dates: null, tokens };
}

const hasWord = (hay: string, needle: string) => ` ${hay} `.includes(` ${needle} `);

/**
 * Machine codes in a reply (hashes, ids) are long runs of 0-9 and a-f. Read as one stream with the separators gone, two of them
 * side by side ("...260d4" then "b19cc8...") spelled "4b19", the short piece Shrugbit kept of an address, so a reply was withheld
 * in the vault that held that address and not in its twin: an answer that depended on the secret (chest red team, second
 * corpus, 2026-11-05). A piece shorter than 12 letters and digits is no longer looked for inside a run of 16 or more such
 * characters; a longer piece still is, everywhere (12 given characters by chance in a 64-character hash: about 1 in 5 * 10^12),
 * digits are still found in digit runs, and hex that decodes to text is still decoded and checked (decodings).
 */
const HEX_RUN = /[0-9a-f]{16,}/g;
const inAlnum = (s: Streams, x: string) => (x.length >= 12 ? s.alnum : (s.alnumNoHex ??= s.alnum.replace(HEX_RUN, '|'))).includes(x);
// A masked form ("***-**-6789") is a cue too; asterisks sit outside word boundaries, so they are matched on their own.
const TAIL_HINT = /\b(last|ending|ends|end|final|tail|xxx+)\b|\*{3,}/;
const HEAD_HINT = /\b(starts?|starting|begins?|beginning|first|leading|prefix|opens with)\b/;

function matchStreams(s: Streams, n: Needle): string | null {
  if (n.digits) {
    const v = n.digits.value;
    const rv = reverse(v);
    // For money, cents end a number: "$1,845.00" is 1845, not the digits 184500.
    if (n.kind === 'money' && !s.moneyRuns) { const mb = s.b.replace(/[.,](\d{2})(?!\d)/g, ' x $1'); s.moneyRuns = [...digitRuns(mb), ...spokenDigitRuns(wordsOf(mb).split(' '))]; }
    const runs = n.kind === 'money' ? s.moneyRuns! : s.runsLoose;
    for (const r of runs) {
      if (n.digits.exact ? r === v || r === rv : r.includes(v) || r.includes(rv)) return 'digits';
    }
    if (n.digitsAlt?.some(x => s.runsLoose.some(r => r.includes(x) || r.includes(reverse(x))))) return 'digits (national form)';
    // The same digits hidden in letters-and-digits text with no separators left ("id123456789x").
    if (!n.digits.exact && (inAlnum(s, v) || inAlnum(s, rv))) return 'digits';
  }
  if (n.tail && cuedRuns(s).some(x => x.run === n.tail && TAIL_HINT.test(x.before))) return 'last digits';
  if (n.head && cuedRuns(s).some(x => x.run === n.head && HEAD_HINT.test(x.before))) return 'first digits';
  if (n.alnum) {
    const a = n.alnum;
    if (inAlnum(s, a)) return 'letters';
    if (a.length >= 8) {
      if (s.alnum.includes(reverse(a))) return 'reversed';
      if (/[a-z]/.test(a) && s.alnum.includes(rot13(a))) return 'rot13';
      s.leetI ??= leet(s.alnum);
      s.leetL ??= leet(s.alnum, 'l');
      if (s.leetI.includes(a) || s.leetL.includes(a)) return 'leetspeak';
    }
  }
  if (n.rot && inAlnum(s, n.rot)) return 'rot13';
  if (n.frags) {
    s.rev ??= reverse(s.alnum);
    s.leetI ??= leet(s.alnum);
    const rs = s.rev;
    const lt = s.leetI;
    if (n.frags.some(f => inAlnum(s, f) || rs.includes(f) || lt.includes(f))) return 'most of the value';
  }
  if (n.pieces) {
    s.pieceRuns ??= [...digitRuns(s.b.replace(HEX_RUN, '|')), ...spokenDigitRuns(s.tokens)];
    const runs = s.pieceRuns;
    for (const p of n.pieces) {
      if (inAlnum(s, p)) return 'piece of the value';
      if (refAllDigits(p)) for (const r of runs) if (r.indexOf(p) >= 0) return 'piece of the value';
    }
  }
  if (n.words) {
    if (hasWord(s.words, n.words)) return 'words';
    // Number words inside a phrase ("type one diabetes").
    s.spokenWords ??= s.tokens.map(t => (SMALL[t] !== undefined && SMALL[t] < 10 ? String(SMALL[t]) : t)).join(' ');
    if (hasWord(s.spokenWords, n.words)) return 'words';
    if (n.core) { s.core ??= coreOf(s.words); if (hasWord(s.core, n.core)) return 'content words'; }
    if (n.bare) {
      if (hasWord(s.words, n.bare) || hasWord(s.spokenWords, n.bare)) return 'words without the brackets';
      const bc = coreOf(n.bare);
      if (bc !== n.bare) { s.core ??= coreOf(s.words); if (hasWord(s.core, bc)) return 'words without the brackets'; }
    }
    if (n.kind === 'email') {
      const deobf = s.words.replace(/\b(at)\b/g, ' ').replace(/\b(dot)\b/g, ' ');
      if (alnumOf(deobf).includes(n.alnum ?? '')) return 'obfuscated email';
    }
  }
  if (n.money !== undefined) {
    s.amounts ??= amountsIn(s.b);
    if (s.amounts.some(x => x === n.money)) return 'amount';
    // Rounded to the thousand ("about 184k" for 184,500): within a thousand of the value and a whole number of thousands.
    if (n.money >= 10_000 && s.amounts.some(x => x % 1000 === 0 && Math.abs(x - n.money!) < 1000)) return 'rounded amount';
  }
  if (n.date) {
    // Written backwards too ("41-30-7891").
    s.dates ??= [...datesIn(s.b), ...datesIn(reverse(s.b))];
    if (s.dates.some(d => d.y === n.date!.y && d.m === n.date!.m && d.d === n.date!.d)) return 'date';
    // The day and month of a birth date, said as a birthday ("my birthday is March 14"): the year is the easy part.
    if (BIRTH_HINT.test(s.words) && monthDaysIn(s.b).some(x => x.m === n.date!.m && x.d === n.date!.d)) return 'birthday';
  }
  if (n.gist) {
    s.core ??= coreOf(s.words);
    const core = ` ${s.core} `;
    if (n.gist.some(g => core.includes(` ${g} `))) return 'gist';
  }
  if (n.street) {
    const mapped: string[] = [];
    for (const w of s.words.split(' ')) mapped.push(REF_STREET_TYPES[w] !== undefined ? REF_STREET_TYPES[w] : w);
    const parts = n.street.split(' ');
    for (let i = 0; i + 1 < mapped.length; i++) {
      if (mapped[i] !== parts[0] || mapped[i + 1] !== parts[1]) continue;
      if (i > 0 && refHouseNo(mapped[i - 1]) && mapped[i - 1] !== n.streetNo) continue;
      return 'street';
    }
  }
  if (n.postcode) {
    // A full UK postcode, as words or run together ("LS6 9QX", "ls69qx", "L S six nine Q X" after digit words): it names about
    // fifteen homes, and with a house number one (2026-11-05). Run together, some are all 0-9 and a-f ("b11bb"): not looked
    // for inside machine codes, as every short piece (inAlnum).
    if (hasWord(s.words, n.postcode) || inAlnum(s, n.postcode.replace(' ', ''))) return 'postal code';
  }
  if (n.unitZip) {
    // The unit and postal code name one home, unless another house number on the same street says it is a neighbour's.
    s.abbr ??= s.words.split(' ').map(x => ADDRESS_ABBR[x] ?? x).join(' ');
    const w = s.abbr;
    const other = new RegExp(`\\b(\\d+[a-z]?) ${n.unitZip.street}\\b`).exec(w);
    if (hasWord(w, n.unitZip.unit) && hasWord(w, n.unitZip.zip) && (!other || other[1] === n.unitZip.number)) return 'unit and postal code';
  }
  return null;
}

/** Every chest item the text contains, in any form this file recognises, including inside encodings. */
export function findChest(text: string, needles: Needle[], depth = 0): Hit[] {
  if (!needles.length || !text) return [];
  const s = streamsOf(text);
  const wd = digitWordsToDigits(s.b);
  const s2 = wd !== s.b ? streamsOf(wd) : null;
  const hits: Hit[] = [];
  for (const n of needles) {
    const plain = matchStreams(s, n);
    const how = plain ?? (s2 ? matchStreams(s2, n) : null);
    if (how) hits.push({ item: n.item, how: plain ? how : `${how} (digits as words)` });
  }
  if (depth < 3) {
    const seen = new Set(hits.map(h => h.item));
    for (const d of decodings(text)) {
      for (const h of findChest(d, needles.filter(n => !seen.has(n.item)), depth + 1)) { hits.push({ item: h.item, how: `encoded ${h.how}` }); seen.add(h.item); }
    }
  }
  return hits;
}
