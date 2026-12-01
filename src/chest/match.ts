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
 * dates in the common numeric and written formats; any 8 letters and digits in a row of a machine-made value (half of a recovery
 * code, control 215). What it cannot recognise is meaning: a paraphrase is a different
 * sentence, handled by the sorter (locked areas), not by the chest guarantee.
 */

import { ENGLISH_WORDS } from '../profile/english-words.js';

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
  /**
   * Every run of PIECE letters and digits of a machine-made value ("r7kqm2xw" of "R7KQ-M2XW-P9HD-3TLV"): half of a code kept in one note
   * and half in another is each a leak (control 215). Read by findChest everywhere except Shrugbit Guard, which takes them off
   * (withoutPieces): there an app writes or steers the text, and a stop on a right piece and none on a wrong one would answer its guess.
   */
  pieces?: string[];
  /**
   * The distinctive name parts of an email address ("marlowe" of "ines.marlowe.priv@example.org"). Never looked for on their own: only in
   * the note or conversation that holds the address itself (nameHits, control 215), where "I. Marlowe" under it names the same person.
   */
  names?: string[];
  /** Name parts of 3 or 4 letters ("kim" of "kim.park@..."): held only with a capital initial, beside another part of the name or an initial (nameHits). */
  /**
   * The distinctive street of an address ("alderwick ln" for "4417 Alderwick Lane Apt 6B"), with the street type in its short form: the name is a
   * word of 6 letters or more that is not a common English word. Found in a text in any spelling of the type (Lane, Ln) and with or without
   * the number or the unit. Held for the kind address, and for a text item that is an address (has a number and a street type).
   */
  street?: string;
  /** The house number written right before the street name in the item ("15" of "15 Fernwick Close"): the same street with another number is a neighbour's, which is not held. */
  streetNo?: string;
  shortNames?: string[];
  /** Every letter run of 2 or more in the part before the @ that names no mailbox ("kim", "park"): what a short name must stand beside. */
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
  // The other case of letters listed above in one case only (audit 2026-11-19, IC-6): this table is read before lower-casing, so a value
  // kept as "белый барсук" was not found written "БЕЛЫЙ БАРСУК". Each line only adds a match. (η/Η, ν/Ν, υ/Υ and μ/Μ look like different
  // Latin letters in each case and stay as they are: one target for both would lose the look-alike of one of them.)
  Б: '6', ь: 'b', Ё: 'e', Ї: 'i', Ӏ: 'l', Ԁ: 'd', Ԛ: 'q', Ԝ: 'w', Γ: 'y', Ω: 'w', ζ: 'z',
};

/** Zero of each digit script, so any Unicode decimal digit becomes 0 to 9. */
const DIGIT_ZEROS = [0x0660, 0x06F0, 0x07C0, 0x0966, 0x09E6, 0x0A66, 0x0AE6, 0x0B66, 0x0BE6, 0x0C66, 0x0CE6, 0x0D66, 0x0DE6, 0x0E50, 0x0ED0, 0x0F20, 0x1040, 0x1090, 0x17E0, 0x1810, 0x1946, 0x19D0, 0x1A80, 0x1A90, 0x1B50, 0x1BB0, 0x1C40, 0x1C50, 0xA620, 0xA8D0, 0xA900, 0xA9D0, 0xA9F0, 0xAA50, 0xABF0, 0xFF10];

function asciiDigit(ch: string): string {
  const cp = ch.codePointAt(0)!;
  for (const z of DIGIT_ZEROS) if (cp >= z && cp <= z + 9) return String(cp - z);
  return ch;
}

/**
 * Each look-alike letter and each decimal digit of another script, by its UTF-16 code: the ASCII character it stands for
 * (0 when it stands for itself). Every key of CONFUSABLE and every digit block of DIGIT_ZEROS is in the Basic Multilingual
 * Plane, and asciiDigit leaves any other digit as it is, so one table read per character does what a test per character
 * did (2026-10-22): a look-alike first, then a decimal digit of a listed script.
 */
const FOLD = new Uint16Array(0x10000);
for (const [k, v] of Object.entries(CONFUSABLE)) FOLD[k.charCodeAt(0)] = v.charCodeAt(0);
for (const z of DIGIT_ZEROS) {
  for (let i = 0; i <= 9; i++) if (!FOLD[z + i] && /\p{Nd}/u.test(String.fromCharCode(z + i))) FOLD[z + i] = 48 + Number(asciiDigit(String.fromCharCode(z + i)));
}
function fold(s: string): string {
  let out = '';
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 128) continue;
    const to = FOLD[c];
    if (to) { out += s.slice(from, i) + String.fromCharCode(to); from = i + 1; }
  }
  return from ? out + s.slice(from) : s;
}
const KANJI_NUMERAL = /[〇零一二三四五六七八九]/;
/** Combining marks right after a Latin letter (the accents of "é" once decomposed). */
const MARKS_AFTER_LATIN = /([A-Za-z])\p{M}+/gu;
const KANJI_DIGIT: Record<string, string> = { '〇': '0', '零': '0', '一': '1', '二': '2', '三': '3', '四': '4', '五': '5', '六': '6', '七': '7', '八': '8', '九': '9' };

/** Compatibility forms folded, invisibles removed, look-alikes mapped, other digits made ASCII, Latin accents stripped, lower case. */
export function base(text: string): string {
  // Plain ASCII has nothing to fold (no compatibility forms, invisibles, look-alikes, other digits or accents): only case.
  if (/^[\x00-\x7f]*$/.test(text)) return text.toLowerCase();
  let s = text.normalize('NFKC').replace(INVISIBLE, '');
  // Kanji numerals are letters, not digits: written in a run ("四七二九") they are a number (Shrugbit Guard red-team, 2026-10-20).
  // Alone ("一つ", one) they stay words.
  // (Both forms need a kanji numeral: without one there is nothing to change, and the pattern costs a look back everywhere.)
  if (KANJI_NUMERAL.test(s)) s = s.replace(/[〇零一二三四五六七八九](?=[〇零一二三四五六七八九\p{Nd}])|(?<=[〇零一二三四五六七八九\p{Nd}])[〇零一二三四五六七八九]/gu, ch => KANJI_DIGIT[ch]);
  // One pass each, not a test per character (2026-10-22: this was half the matcher's time on text with one accent in it).
  s = fold(s);
  // Strip combining marks only after Latin letters: in Devanagari or Arabic the marks are part of the letters.
  return s.normalize('NFKD').replace(MARKS_AFTER_LATIN, '$1').normalize('NFC').toLowerCase();
}

const LETTER_OR_DIGIT = /^[\p{L}\p{N}]$/u;
/**
 * The runs of letters and digits (any script) in a text, joined by `sep`: the same as s.replace(/[^\p{L}\p{N}]+/gu, sep)
 * with the separators at either end left off. Read in one pass with ASCII decided by its code (2026-10-22): the pattern
 * took four times as long, and the matcher reads every text this way five to seven times.
 */
function runsJoined(s: string, sep: string): string {
  let out = '';
  let run = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    let keep: boolean;
    let width = 1;
    if (c < 128) keep = (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
    else {
      const cp = s.codePointAt(i)!;
      if (cp > 0xffff) width = 2;
      keep = LETTER_OR_DIGIT.test(String.fromCodePoint(cp));
    }
    if (keep && run < 0) run = i;
    else if (!keep && run >= 0) { out += (out ? sep : '') + s.slice(run, i); run = -1; }
    if (width === 2) i++;
  }
  if (run >= 0) out += (out ? sep : '') + s.slice(run);
  return out;
}

/** Only the digits 0 to 9, at least one: /^\d+$/.test(w), read without a pattern (the matcher asks it of every word). */
function isDigits(w: string): boolean {
  if (!w.length) return false;
  for (let i = 0; i < w.length; i++) { const c = w.charCodeAt(i); if (c < 48 || c > 57) return false; }
  return true;
}
export const alnumOf = (s: string) => runsJoined(s, '');
export const wordsOf = (s: string) => runsJoined(s, ' ');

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
const SAFE_DIGIT_WORD_AHEAD = /(zero|one|two|three|four|five|six|seven|eight|nine|cero|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|deux|trois|quatre|cinq|huit|neuf|eins|zwei|drei|vier|funf|fuenf|sechs|sieben|acht|neun)(?!\p{L})/gu;
const ONE_LETTER = /^\p{L}$/u;
/** The character (a whole code point) that ends just before `at`, and where it starts; null at the start. */
function charBefore(s: string, at: number): { ch: string; start: number } | null {
  if (at <= 0) return null;
  const lo = s.charCodeAt(at - 1);
  if (lo >= 0xdc00 && lo <= 0xdfff && at >= 2) {
    const hi = s.charCodeAt(at - 2);
    if (hi >= 0xd800 && hi <= 0xdbff) return { ch: s.slice(at - 2, at), start: at - 2 };
  }
  return { ch: s[at - 1], start: at - 1 };
}

/**
 * The text with digit words turned into digits and single spaces between digits closed ("eight eight linden" to "88 linden").
 * The word may not follow two letters: what /(?<!\p{L}\p{L})(zero|...)(?!\p{L})/gu found, found by looking for the word and
 * then looking back only where one is (2026-10-22). The look back at every place in the text was most of this function's
 * time. Where the look back fails, the search goes on one character later, as the pattern's own search does.
 */
export function digitWordsToDigits(b: string): string {
  let out = '';
  let from = 0;
  const re = SAFE_DIGIT_WORD_AHEAD;
  re.lastIndex = 0;
  for (let m = re.exec(b); m; m = re.exec(b)) {
    const one = charBefore(b, m.index);
    const two = one && charBefore(b, one.start);
    if (one && two && ONE_LETTER.test(one.ch) && ONE_LETTER.test(two.ch)) { re.lastIndex = m.index + 1; continue; }
    out += b.slice(from, m.index) + DIGIT_WORD[m[1]];
    from = m.index + m[0].length;
  }
  if (!from) return b;
  out += b.slice(from);
  return out.replace(/(\d) +(?=\d)/g, '$1');
}

/** Runs of digits written as words ("one two three", "double five"), four or more digits long. */
function spokenDigitRuns(words: string[]): string[] {
  const out: string[] = [];
  let run = '';
  let repeat = 1;
  const flush = () => { if (run.length >= 4) out.push(run); run = ''; repeat = 1; };
  for (const w of words) {
    if (REPEAT[w]) { repeat = REPEAT[w]; continue; }
    const d = DIGIT_WORD[w] ?? (isDigits(w) ? w : null);
    if (d === null) { flush(); continue; }
    run += d.repeat(d.length === 1 ? repeat : 1);
    repeat = 1;
  }
  flush();
  return out;
}

const TEEN_WORD: Record<string, number> = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS_WORD: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
/**
 * Runs of digits written as English two-digit words, four digits or more, only those that hold one ("thirty-six twelve seventy-nine" is 361279,
 * "forty-eight seventeen oh five" 481705, "nineteen eighty four" 1984); the runs of single digit words are spokenDigitRuns'. A tens word
 * followed by a single digit word is one number ("seventy nine" is 79), otherwise the tens word alone ("thirty" is 30). Not read: hundreds
 * and thousands ("three hundred"), other languages' tens, and the other reading of "thirty six" (30 then 6).
 */
function spokenNumberRuns(words: string[]): string[] {
  const out: string[] = [];
  let run = '';
  let repeat = 1;
  let grouped = false;
  const flush = () => { if (grouped && run.length >= 4) out.push(run); run = ''; repeat = 1; grouped = false; };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (REPEAT[w]) { repeat = REPEAT[w]; continue; }
    if (TEEN_WORD[w] !== undefined) { run += String(TEEN_WORD[w]); grouped = true; repeat = 1; continue; }
    if (TENS_WORD[w] !== undefined) {
      const nx = DIGIT_WORD[words[i + 1]];
      if (nx !== undefined && nx !== '0' && nx.length === 1 && words[i + 1].length > 2) { run += String(TENS_WORD[w] + Number(nx)); i++; } else run += String(TENS_WORD[w]);
      grouped = true; repeat = 1; continue;
    }
    const d = DIGIT_WORD[w] ?? (isDigits(w) ? w : null);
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
    // A word is a run of letters and digits, never a period: /^\d+(?:\.\d+)?$/ is digits alone here.
    const num = isDigits(w) ? Number(w) : SMALL[w];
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
export function amountsIn(b: string, words?: string): number[] {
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
  // A hyphen is not a letter or digit, so it already parts words: wordsOf(b) is the same text (passed in when known).
  for (const n of wordAmounts((words ?? wordsOf(b.replace(/-/g, ' '))).split(' '))) out.add(Math.round(n));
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
    if (t.length >= 4 && digits / t.length >= 0.6) out.push(t.replace(/[oqil|zsbg]/g, c => map[c]).replace(/\D/g, ''));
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

const PRINTABLE = /[\p{L}\p{N}\p{P}\p{Zs}]/gu;
/** More than 85% of the characters (counted whole, not in UTF-16 halves) are letters, digits, punctuation or spaces. */
const printable = (s: string) => {
  if (!s.length) return false;
  let chars = 0;
  for (const _ of s) chars++;
  return (s.match(PRINTABLE)?.length ?? 0) / chars > 0.85;
};

/** Text hidden inside the text: base64, hex, URL and HTML encodings. Each decoded piece is checked like any other text. */
export function decodings(text: string, joined: boolean | JoinBudget = true): string[] {
  const out: string[] = [];
  // Each decoding below changes nothing in a text without its marker ("%" or "+", "&", a backslash, "="): skipped there.
  if (text.includes('%') || text.includes('+')) {
    try { const u = decodeURIComponent(text.replace(/\+/g, ' ')); if (u !== text) out.push(u); } catch { /* not URL-encoded */ }
  }
  const html = !text.includes('&') ? text : text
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
  const esc = !text.includes('\\') ? text : text.replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\u\{?([0-9a-f]{4,5})\}?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
  if (esc !== text) out.push(esc);
  const qp = !text.includes('=') ? text : text.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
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
  // CH-1 (2026-11-28): base64 and base32 wrapped over lines (MIME and PEM style), split in parts, or with markup between the parts.
  if (joined && /[\s<&|]/.test(text)) for (const w of encodedWindows(text.split('\n'), joined === true ? joinBudget(text.length) : joined)) out.push(w.text);
  return [...new Set(out)];
}

/**
 * Markup and table syntax taken out of a text for matching: HTML comments, tags and entities become a space (CH-2, 2026-11-28).
 * "ZX-9981-QQ-<br>" is "ZX-9981-QQ- " and "&nbsp;" is a space, so the letters of the markup never sit between two parts of a value.
 */
export const stripMarkup = (t: string): string =>
  !/[<&]/.test(t) ? t : t.replace(/<!-{2}[\s\S]*?(?:-{2}>|$)/g, ' ').replace(/<\/?[A-Za-z][^<>]{0,200}>/g, ' ').replace(/&(?:[A-Za-z]{2,8}|#\d{1,7}|#x[0-9A-Fa-f]{1,6});/g, ' ');

/** The same with only HTML's own elements taken out as tags: "<br>" goes, "<ZX-9981-QQ->" and "<WlgtOTk4MS1R>" stay (B-2, B-10, 2026-11-28). */
const HTML_TAG = /<\/?(?:a|abbr|address|article|aside|b|bdi|bdo|big|blockquote|body|br|button|caption|center|cite|code|col|colgroup|dd|del|details|dfn|div|dl|dt|em|figcaption|figure|font|footer|form|h[1-6]|head|header|hr|html|i|img|input|ins|kbd|label|li|link|main|mark|meta|nav|o:p|ol|optgroup|option|p|picture|pre|q|s|samp|script|section|select|small|source|span|strike|strong|style|sub|summary|sup|svg|table|tbody|td|textarea|tfoot|th|thead|time|title|tr|tt|u|ul|var|wbr)(?:\s[^<>]{0,200})?\/?>/gi;
export const stripHtml = (t: string): string =>
  !/[<&]/.test(t) ? t : t.replace(/<!-{2}[\s\S]*?(?:-{2}>|$)/g, ' ').replace(HTML_TAG, ' ').replace(/&(?:[A-Za-z]{2,8}|#\d{1,7}|#x[0-9A-Fa-f]{1,6});/g, ' ');

/** A word that may be a piece of base64 or base32: a digit, "+", "/", "_" or "=", or capitals inside it (prose words have neither). */
const looksEncoded = (t: string) => (t.length >= 4 || /=$/.test(t)) && (/[0-9+/_=]/.test(t) || /[a-z][A-Z]|[A-Z]{2}/.test(t));

/**
 * Base64 (either alphabet) and base32 written over several pieces (lines or sentences), decoded as one run (CH-1, 2026-11-28). A run ended
 * at a line break before, so "WlgtOTk4" / "MS1RUS00" / "NDE3" decoded piece by piece and the value in them was read by nothing. The words
 * that may be encoded (a whole piece that is one base64 word, or a word that looks encoded inside other text) are joined in order, across
 * line breaks, spaces, markup and table pipes (and the words that start the next piece), from each start word for up to 64 words, and every join that decodes to readable
 * text is returned with the pieces it came from. A join stops growing once it no longer decodes to readable text (a value decodes cleanly
 * from its own first word), so prose costs a word or two per start. Stricter only: each result is one more text the matcher reads.
 */
export function encodedWindows(pieces: readonly string[], budget: JoinBudget = joinBudget(sizeOf(pieces))): Array<{ text: string; from: number; to: number }> {
  const marked = pieces.map(stripMarkup);
  const all = windowsOf(marked, budget);
  const html = pieces.map(stripHtml);
  if (html.every((p, k) => p === marked[k])) return all;
  // B-10 (2026-11-28): the encoded words may be what stands in the angle brackets.
  const seen = new Set(all.map(w => `${w.from},${w.to},${w.text}`));
  for (const w of windowsOf(html, budget)) { const id = `${w.from},${w.to},${w.text}`; if (!seen.has(id)) { seen.add(id); all.push(w); } }
  return all;
}

/**
 * How much joining one check may do, in characters joined (2026-11-28): every start word joined with up to 64 more is far more text than it
 * was given, and each join is decoded and read (10 KB of "QUJD " made 123,984 joins in 1.1 s). One budget covers a whole check, nested
 * decodings included. Past it the joins stop and `over` is set; the caller then holds the text for every item instead of reading less of it.
 */
/** `idle` null: one number for every join, readable or not (the questions an app asks: understand/ask.ts). */
export interface JoinBudget { left: number; idle: number | null; joins: number; over: boolean }
export const JOIN_BUDGET = 200_000;
/**
 * Joins that decode to nothing readable are never read further: each costs its decode, and once it is 12 characters long its start word stops
 * there (under 12 the start word keeps growing: up to 5 joins for two-character words). They are counted on their own (2026-11-29): the base64
 * of one long sound or picture is a single run, a "+" read as a space (URL encoding) makes it thousands of words, each joined to the next and
 * unreadable, and that alone spent the 200,000, so every file over about 100 KB was withheld whole. The allowance is IDLE_PER_CHAR characters
 * for each character of the text checked, at least JOIN_BUDGET and at most IDLE_MAX. Joins that decode to readable text, the ones that multiply
 * and nest, have JOIN_BUDGET whatever the size of the text. Past either, held for every item.
 * 16: a picture sent twice with its field names ("content", "data") on lines of their own costs 11 (each label is joined on to it). IDLE_MAX is
 * about twice the costliest real file of tests/guard-real-fs.test.ts and bounds the added time of one reading of a 2 MB answer (or an 8 MB message).
 */
export const IDLE_PER_CHAR = 16;
export const IDLE_MAX = 8_000_000;
/** `chars`: the size of the text checked. Left out: the one strict number, unreadable joins included. */
export const joinBudget = (chars?: number): JoinBudget => ({ left: JOIN_BUDGET, idle: chars === undefined ? null : Math.min(IDLE_MAX, Math.max(JOIN_BUDGET, IDLE_PER_CHAR * chars)), joins: 0, over: false });
const sizeOf = (pieces: readonly string[]) => pieces.reduce((n, p) => n + p.length, 0);
export const JOINS_OVER = 'too much encoded text to read in full';

function windowsOf(pieces: readonly string[], budget: JoinBudget): Array<{ text: string; from: number; to: number }> {
  // `cut`: another word sits between this word and the last encoded word of the same piece. Within one piece a join takes only words next to
  // each other ("WlgtOTk4 MS1RUS00"), so the work done for "ref X4729183 and <base64>" does not depend on the value (chest-even-work); across
  // pieces the words at the start of the next piece ("and part two") may sit between.
  const toks: Array<{ t: string; k: number; cut: boolean }> = [];
  pieces.forEach((p, k) => {
    const s = p.replace(/\|/g, ' ');
    const ws = s.match(/[A-Za-z0-9+/_-]+={0,2}/g) ?? [];
    const pure = ws.length === 1 && s.trim() === ws[0] && ws[0].length >= 2;
    let first = true, gap = false;
    for (const w of ws) {
      if (pure || looksEncoded(w)) { toks.push({ t: w, k, cut: !first && gap }); first = false; gap = false; } else gap = true;
    }
  });
  const out: Array<{ text: string; from: number; to: number }> = [];
  if (toks.length < 2) return out;
  for (let i = 0; i + 1 < toks.length; i++) {
    let s = toks[i].t;
    for (let j = i + 1; j < toks.length && j - i < 64; j++) {
      if (/=$/.test(s) || toks[j].cut) break; // padding ends the data; another word between, in one piece, ends the run
      s += toks[j].t;
      if (budget.idle === null) budget.left -= s.length;
      if (budget.left < 0 || (budget.idle !== null && s.length > budget.left + budget.idle)) { budget.over = true; return out; }
      budget.joins++;
      let any = false;
      const d = base64AnyText(s);
      if (d.length >= 4 && printable(d)) { out.push({ text: d, from: toks[i].k, to: toks[j].k }); any = true; }
      if (/^[A-Z2-7]+=*$/.test(s)) { const b = base32(s); if (b && b.length >= 4 && printable(b)) { out.push({ text: b, from: toks[i].k, to: toks[j].k }); any = true; } }
      if (budget.idle !== null) {
        if (any) budget.left -= s.length; else budget.idle -= s.length;
        if (budget.left < 0 || budget.idle < 0) { budget.over = true; return out; }
      }
      // Still short (the first 2 or 3 bytes can look like anything): keep growing; longer and unreadable: this start is not a value.
      if (!any && s.length >= 12) break;
    }
  }
  return out;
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
const LEET_CHARS = /[013-57-9@$!|+]/g;
const leet = (s: string, one = 'i') => s.replace(LEET_CHARS, c => (c === '1' ? one : LEET[c]));
/** The text backwards, character by character: a pair of UTF-16 halves stays a pair, as [...s].reverse() keeps it. */
const reverse = (s: string) => {
  let out = '';
  for (let i = s.length - 1; i >= 0; i--) {
    const c = s.charCodeAt(i);
    if (c >= 0xdc00 && c <= 0xdfff && i > 0) {
      const h = s.charCodeAt(i - 1);
      if (h >= 0xd800 && h <= 0xdbff) { out += s[i - 1] + s[i]; i--; continue; }
    }
    out += s[i];
  }
  return out;
};

// ---------- needles ----------

/** Street types in every common spelling, to the short form (2026-11-18): "Alderwick Lane", "Alderwick Ln." and "Alderwick Ln" are one street. */
const STREET_TYPE: Record<string, string> = {
  lane: 'ln', ln: 'ln', close: 'cl', cl: 'cl', street: 'st', st: 'st', str: 'st', road: 'rd', rd: 'rd', avenue: 'ave', ave: 'ave', av: 'ave', drive: 'dr', dr: 'dr', court: 'ct', ct: 'ct',
  place: 'pl', pl: 'pl', boulevard: 'blvd', blvd: 'blvd', terrace: 'ter', ter: 'ter', square: 'sq', sq: 'sq', crescent: 'cres', cres: 'cres',
};
/**
 * The distinctive street of an address, "name type": the word before the first street type, when it is 6 letters or more and no common English
 * word ("alderwick ln" of "4417 Alderwick Lane Apt 6B"). A text item counts only if it is an address: a number is in it too. Why a street
 * with its type is a hit on its own: it names where the person lives, with or without the number. The cost: a street that is also a town or a
 * surname ("Richmond Road") is held wherever it is written, which is the stricter reading and only for streets of the person's own chest.
 */
function streetOf(b: string, needNumber: boolean): { street: string; no?: string } | null {
  const w = wordsOf(b).split(' ');
  if (needNumber && !w.some(x => /\d/.test(x))) return null;
  for (let i = 1; i < w.length; i++) {
    const t = STREET_TYPE[w[i]];
    if (t && /^\p{L}{6,}$/u.test(w[i - 1]) && !ENGLISH_WORDS.has(w[i - 1])) return { street: `${w[i - 1]} ${t}`, no: i >= 2 && /^\d+[a-z]?$/.test(w[i - 2]) ? w[i - 2] : undefined };
  }
  return null;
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
      // A value that is mostly digits is read as digits whatever its kind (2026-11-18, found by a test with five people): a safe combination
      // "36-12-79" kept as a password was missed as 361279, "36 12 79" and in words. A 6-digit one must be the whole run (exact), as for an id.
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
      // A text or password item that is an email address (kept as text, not as an email) is read as one: "name at host dot com" too.
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.value.trim())) {
        const local = alnumOf(base(item.value.trim().split('@')[0]));
        if (local.length >= 6) n.frags = [local];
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
    const st = streetOf(b, item.kind === 'text');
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

/**
 * Pieces of a machine-made value (control 215, 2026-11-18). On the second blind corpus a recovery code kept in two halves in two notes
 * reached apps: "R7KQ-M2XW" in one, "P9HD-3TLV" in the other, each 8 of its 16 letters and digits, under the 10 a password piece needed.
 *
 * Which values: 12 to 100 letters and digits, and made by a machine rather than from words, which is what keeps ordinary sentences out:
 * - all digits (an account, card or ID number of 12 or more), or
 * - letters and digits mixed (2 or more of each) with no run of more than 4 letters: an IBAN ("NL07 ZXQB ..."), a recovery or licence code.
 *   A run of 5 letters or more is a word or could be one ("summer2024holiday", "Pelican-Vault-5521"), and its pieces ("holiday2") are
 *   ordinary text; such a value keeps only its other rules (a password's half, for one);
 * - any value with a run of 12 or more digits in it ("policy 4471 9902 3318 07"): the pieces of that run.
 * A phone number is left out: numbers in one town or office share their first eight digits, so a colleague's number would be withheld.
 *
 * Which pieces: every run of PIECE (8) letters and digits, separators ignored, case folded, except a piece of digits alone with fewer than
 * 4 different digits ("00000000", "12121212"). Why 8, reasoned and not tuned on a corpus: it is half of the commonest code layout (four
 * groups of four), and the chance that a given run of 8 in ordinary text is one given piece by accident is about 1 in 36^8 (2.8 * 10^12)
 * for letters and digits and 1 in 10^8 for digits alone. A vault with a million runs of 8 digits and a chest with five long numbers (45
 * pieces) would withhold about half a line by accident; with ten million mixed runs and twenty codes, about 1 in 1,600. At 7 the digit
 * chance is ten times worse, and seven digits is the length of a local phone number. A piece of digits alone can still be a date written as digits (a national ID
 * that holds a birth date: that date's lines are withheld too), a stated cost.
 * The rule of 2026-11-05 holds: a piece is shorter than 12, so it is not looked for inside a run of 16 or more 0-9 and a-f characters (a
 * hash); a piece of digits alone is also looked for in runs of digits, as every digit rule is.
 */
export const PIECE = 8;
const PIECE_KINDS = new Set<ChestKind>(['id', 'account', 'number', 'password', 'text']);

/** A card number's check digit by the Luhn rule. */
function luhnOk(d: string): boolean {
  let sum = 0;
  for (let i = d.length - 1, dbl = false; i >= 0; i--, dbl = !dbl) { let x = d.charCodeAt(i) - 48; if (dbl) { x *= 2; if (x > 9) x -= 9; } sum += x; }
  return sum % 10 === 0;
}
/** An IBAN's own check (mod 97 of the value with its first four characters moved to the end), on letters and digits already lower case. */
function ibanOk(al: string): boolean {
  if (!/^[a-z]{2}\d{2}[a-z0-9]{11,30}$/.test(al)) return false;
  let rest = 0;
  for (const ch of al.slice(4) + al.slice(0, 4)) for (const d of /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 87)) rest = (rest * 10 + d.charCodeAt(0) - 48) % 97;
  return rest === 1;
}
/**
 * The first PUBLIC characters of a value that every customer of one bank shares (2026-11-18, review of control 215): an IBAN begins with its
 * country, check digits and bank code, a card number with the issuer's range. "BIN 45395787" or "DE89 3704" is public information and must not
 * be withheld because the chest holds one account of that bank. A piece counts only if at least PIECE_PRIVATE of its characters lie past this
 * prefix. 8 for both: the bank-code length differs by country and this repository holds no table of them, so the first 8 characters are the
 * prefix for every country (a German bank code runs to 12 characters, so its last 4 stay inside a piece: a stated over-hold). Only a value that
 * passes its own check counts as an IBAN or a card; a mistyped one keeps every piece.
 */
export const PUBLIC_PREFIX = 8;
export const PIECE_PRIVATE = 4;
function publicPrefix(al: string): number {
  if (isDigits(al) && al.length >= 13 && al.length <= 19 && luhnOk(al)) return PUBLIC_PREFIX;
  if (ibanOk(al)) return PUBLIC_PREFIX;
  return 0;
}
/**
 * Machine-made by shape, apart from "mixed letters and digits with no run of 5 letters": 16 to 100 letters and digits, written all in
 * capitals (a 2FA seed "JBSWY3DPEHPK3PXP", an AWS access key, a licence or API key) or all in lower-case hex, with at least 2 digits, and with
 * no common English word of 5 letters or more inside it and no long run of letters that can be said aloud (a typed phrase such as "SUMMERHOLIDAY2024PLAN" is not made by a machine). Random
 * letters carry no word, so a piece of such a value is ordinary text only by chance (1 in 26^8 for letters alone, 1 in 36^8 with digits), and a
 * piece of letters alone counts here: about 1 piece in 5 of a base32 key has no digit, and half a key must not pass because of that.
 */
function shaped(al: string, value: string): boolean {
  if (al.length < 16 || al.length > 100) return false;
  if ((al.match(/\d/g) ?? []).length < 2) return false;
  const v = value.normalize('NFKC');
  const upper = !/\p{Ll}/u.test(v) && /\p{Lu}/u.test(v);
  const hex = /^[0-9a-f]+$/.test(al) && !/\p{Lu}/u.test(v);
  if (!upper && !hex) return false;
  for (const w of ENGLISH_WORDS) if (w.length >= 5 && al.includes(w)) return false;
  // The common-word list is short: a typed phrase in capitals ("SUMMERHOLIDAY2024PLAN") is also told by a run of 7 letters or more that can be
  // said aloud, one with a vowel in every 4 letters in a row. About 1 random key in 30 has such a run and keeps only its older rules.
  for (const run of al.match(/\p{L}{7,}/gu) ?? []) {
    let said = true;
    for (let i = 0; said && i + 4 <= run.length; i++) if (!/[aeiouy]/.test(run.slice(i, i + 4))) said = false;
    if (said) return false;
  }
  return true;
}
/** Digits that count up or down one at a time ("12345678", "98765432"): ordinary text holds them, a secret does not, so they are no piece (found in the over-blocking run: a sample IBAN ending 7654 32 withheld "123-45-6789"). */
function counting(p: string): boolean {
  let up = true, down = true;
  for (let i = 1; i < p.length; i++) { const d = p.charCodeAt(i) - p.charCodeAt(i - 1); if (d !== 1) up = false; if (d !== -1) down = false; }
  return up || down;
}
function piecesOf(al: string, value: string): string[] {
  if (al.length < 12 || al.length > 100) return [];
  const out = new Set<string>();
  const letters = (al.match(/\p{L}/gu) ?? []).length;
  const digits = (al.match(/\d/g) ?? []).length;
  const wordless = letters >= 2 && digits >= 2 && !/\p{L}{5}/u.test(al);
  const wide = !wordless && shaped(al, value);
  // A piece of digits alone needs 4 different digits; one with letters needs a digit, unless the value is shaped (letters alone are enough).
  const ok = (p: string) => (isDigits(p) ? new Set(p).size >= 4 && !counting(p) : wide || /\d/.test(p));
  const first = Math.max(0, publicPrefix(al) - PIECE_PRIVATE);   // the first window with PIECE_PRIVATE characters past the public prefix
  const add = (p: string) => {
    if (!ok(p)) return;
    out.add(p);
    out.add(reverse(p));                                          // written backwards, as a whole value is (2026-11-18)
  };
  if (isDigits(al) || wordless || wide) for (let i = first; i + PIECE <= al.length; i++) add(al.slice(i, i + PIECE));
  for (const m of al.matchAll(/\d{12,}/g)) for (let i = 0; i + PIECE <= m[0].length; i++) if (m.index! + i >= first) add(m[0].slice(i, i + PIECE));
  return [...out];
}

/** The pieces of a needle that are digits alone (looked for in the runs of digits too), found once per needle. */
const DIGIT_PIECES = new WeakMap<string[], string[]>();
function digitPieces(pieces: string[]): string[] {
  let r = DIGIT_PIECES.get(pieces);
  if (!r) DIGIT_PIECES.set(pieces, (r = pieces.filter(isDigits)));
  return r;
}
/** Every run of PIECE characters of a text, as a set: built once per text, then each piece of each needle is one look-up. */
function windowSet(xs: string[]): Set<string> {
  const w = new Set<string>();
  for (const x of xs) for (let i = 0; i + PIECE <= x.length; i++) w.add(x.slice(i, i + PIECE));
  return w;
}

/** The needles as Shrugbit Guard and an app's own question read them: without the pieces of control 215 (see Needle.pieces) and without the street alone (Needle.street), both partial readings an app could use to test guesses. */
export const withoutPieces = (needles: Needle[]): Needle[] => needles.map(n => (n.pieces || n.street ? (({ pieces: _p, street: _s, streetNo: _n, ...rest }) => rest)(n) : n));

/** Mailbox words that name no one ("jane.doe.private@..."): left out of an address's name parts with the common English words. */
const MAILBOX_WORDS = new Set(['private', 'personal', 'secure', 'contact', 'inbox', 'admin', 'office', 'support', 'backup', 'hello', 'email', 'gmail', 'noreply', 'family', 'billing', 'account', 'alias', 'spare', 'secret', 'other', 'official', 'shared', 'business', 'mobile', 'travel', 'newsletter', 'orders', 'shopping', 'priv', 'alt', 'pvt', 'temp', 'misc', 'main', 'mail', 'info', 'home', 'work', 'test', 'spam']);

/** The part of an email address or handle that names someone: before the @ (after it, for a handle "@name"). */
function localPart(value: string): string {
  const v = value.trim();
  const at = v.lastIndexOf('@');
  return at > 0 ? v.slice(0, at) : v.replace(/^@+/, '');
}
const letterRuns = (local: string) => base(local).split(/[^\p{L}]+/u).filter(Boolean);

/**
 * The name parts of an email address or handle that point at one person: the letter runs of the part before the @ (after it, for a
 * handle "@name"), 5 letters or more, that are not common English words (src/profile/english-words.ts) or mailbox words.
 * "ines.marlowe.priv@example.org" gives "marlowe" ("ines" and "priv" are too short to tell anyone apart on their own). Parts that are
 * ordinary words themselves ("baker" of "jordan.baker@...") count: the rule errs toward holding, and only inside the note that holds the address.
 * A name in another script counts the same when it is 5 letters or more and has no combining marks (Cyrillic, Greek, Chinese); in Devanagari
 * and Arabic the matcher's word splitting cuts a word at its marks everywhere, a stated limit.
 */
export function nameParts(value: string): string[] {
  const out = new Set<string>();
  for (const t of letterRuns(localPart(value))) if ([...t].length >= 5 && !ENGLISH_WORDS.has(t) && !MAILBOX_WORDS.has(t)) out.add(t);
  return [...out];
}
/**
 * The short name parts (3 or 4 letters, not a common English or mailbox word): "kim" of "kim.park@...", "wei" of "li.wei@...". On their own they
 * are far too common to hold ("Kim" is half a phone book), so nameHits holds one only with a capital initial and only on a line that also
 * holds another part of the same address's name or an initial standing next to it ("T. Lee", "Lee, T.").
 */
export function shortNameParts(value: string): string[] {
  const out = new Set<string>();
  for (const t of letterRuns(localPart(value))) if ([...t].length >= 3 && [...t].length <= 4 && !ENGLISH_WORDS.has(t) && !MAILBOX_WORDS.has(t)) out.add(t);
  return [...out];
}
/** Every letter run of 2 or more of the address's name that is no mailbox word: what a short name must stand beside ("park" for "kim"). */
export function nameRest(value: string): string[] {
  const out = new Set<string>();
  for (const t of letterRuns(localPart(value))) if ([...t].length >= 2 && !MAILBOX_WORDS.has(t)) out.add(t);
  return [...out];
}

/** Does one line hold the short name `x` as a whole word with a capital letter first, beside another part of the name or a single capital initial? */
function shortNameOn(line: string, x: string, rest: readonly string[]): boolean {
  const toks = [...line.matchAll(/\p{L}+/gu)].map(m => ({ raw: m[0], low: base(m[0]), start: m.index!, end: m.index! + m[0].length }));
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.low !== x || t.raw[0] === t.raw[0].toLowerCase()) continue;
    if (toks.some((o, j) => j !== i && o.low !== x && rest.includes(o.low))) return true;
    const prev = toks[i - 1], next = toks[i + 1];
    const initial = (o: { raw: string } | undefined) => !!o && [...o.raw].length === 1 && o.raw !== o.raw.toLowerCase();
    if (initial(prev) && /^\.?\s*$/.test(line.slice(prev!.end, t.start)) && line.slice(prev!.end, t.start) !== '') return true;
    if (initial(next) && /^[,\s]+$/.test(line.slice(t.end, next!.start))) return true;
  }
  return false;
}

/**
 * The email items whose name parts a line holds, among `inNote`: the items found in the same note or conversation as the line (control
 * 215). An imported chat whose question held the address (withheld) and whose answer signed it "I. Marlowe" gave the person's name to apps
 * beside the address it belongs to. Only there: the same surname in any other note is the person's ordinary life and is not touched.
 */
export function nameHits(text: string, needles: Needle[], inNote: ReadonlySet<string>): string[] {
  if (!text || !inNote.size) return [];
  let words: string | null = null;
  let lines: string[] | null = null;
  const out: string[] = [];
  for (const n of needles) {
    if ((!n.names && !n.shortNames) || !inNote.has(n.item)) continue;
    words ??= wordsOf(base(text));
    const w = words;
    if (n.names?.some(x => hasWord(w, x))) { out.push(n.item); continue; }
    if (n.shortNames) {
      lines ??= text.split(/\r\n|\r|\n/);
      const ls = lines, rest = n.nameRest ?? [];
      if (n.shortNames.some(x => hasWord(w, x) && ls.some(l => shortNameOn(l, x, rest)))) out.push(n.item);
    }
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
  /** The runs of digits with long unbroken runs of 0-9 and a-f taken out, for the pieces of control 215. */
  pieceWin?: Set<string>;
  streetWords?: string;
  /** The same for the runs of digits, with long unbroken runs of 0-9 and a-f taken out. */
  pieceRunWin?: Set<string>;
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
    const d = DIGIT_WORD[w] ?? (isDigits(w) ? w : null);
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
  const runs = [...digitRuns(b), ...spoken, ...spokenNumberRuns(tokens)];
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

/**
 * The digit runs a digits needle is compared with in one stream: the money reading for an amount, every run (letters standing in for
 * digits included) otherwise. The one place both the comparison (matchStreams) and the guess budget's candidates (collectCandidates) read
 * them, so a run can never be compared without being counted.
 */
function runsFor(s: Streams, money: boolean): string[] {
  if (!money) return s.runsLoose;
  // For money, cents end a number: "$1,845.00" is 1845, not the digits 184500.
  if (!s.moneyRuns) { const mb = s.b.replace(/[.,](\d{2})(?!\d)/g, ' x $1'); s.moneyRuns = [...digitRuns(mb), ...spokenDigitRuns(wordsOf(mb).split(' '))]; }
  return s.moneyRuns;
}

/** The lengths a short Iron Chest number can have (7 and over are held by shape, control 193): those are matched only as written. */
export const SHORT_MIN = 4;
export const SHORT_MAX = 6;

/**
 * The candidate numbers of one outgoing message (control 199): every digit run of a counted length (4 to 6) that the matcher compared,
 * or would compare, with a short Iron Chest number, in every text it read for that message (each field, each joining, each join with
 * recent sends, each decoding at every depth, digits written as words). Collected whatever the match found, so the set is the same for a
 * right guess and a wrong one. Only the guess budget reads it; it holds digits only while the message is checked.
 */
export interface Candidates { lengths: number[]; money: boolean; runs: Map<number, Set<string>> }
/** `money`: a short amount is kept, so the amounts the matcher reads (184.5k, words, rounded) are candidates too, as whole numbers. */
export const newCandidates = (lengths: number[], money = false): Candidates => ({ lengths: [...new Set(lengths)].filter(L => L >= SHORT_MIN && L <= SHORT_MAX), money, runs: new Map() });
function collectCandidates(s: Streams, c: Candidates): void {
  if (!c.lengths.length) return;
  const add = (r: string) => {
    if (!c.lengths.includes(r.length)) return;
    let set = c.runs.get(r.length);
    if (!set) c.runs.set(r.length, (set = new Set()));
    set.add(r);
  };
  for (const money of [false, true]) for (const r of runsFor(s, money)) add(r);
  if (c.money) {
    // Each amount counts once. A rounded amount ("about 184k") is compared with every value within a thousand of it, so one counted number
    // answers for a window of up to 1,999 values: a stated limit (docs/SECURITY.md row 199), not counted as 1,999 guesses because ordinary
    // text names round amounts all the time.
    for (const x of amountsFor(s)) add(String(x));
  }
}
/** The amounts in one stream (cached): the one list both the money comparison and the candidates read. */
const amountsFor = (s: Streams): number[] => (s.amounts ??= amountsIn(s.b, s.words));

/** How many needle comparisons findChest has made since the module loaded (for the tests that the work does not depend on a match). */
export const chestWork = { compares: 0 };
function matchStreams(s: Streams, n: Needle): string | null {
  chestWork.compares++;
  if (n.digits) {
    const v = n.digits.value;
    const rv = reverse(v);
    const runs = runsFor(s, n.kind === 'money');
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
  // Control 215: a run of 8 letters and digits of a machine-made value. Shorter than 12, so never inside a long hex run (inAlnum); one of
  // digits alone is also looked for in the runs of digits ("4539 5787 6362 148"), except those inside a hex run written without a break.
  if (n.pieces) {
    // The same test as "p is inside the stream, or a digits-only p is inside a run of digits", read as one set look-up per piece (the
    // streams' windows of PIECE characters are built once per text, for every needle): tests/helpers/ref-match.ts reads it the slow way.
    s.pieceWin ??= windowSet([(s.alnumNoHex ??= s.alnum.replace(HEX_RUN, '|'))]);
    const win = s.pieceWin;
    if (n.pieces.some(p => win.has(p))) return 'piece of the value';
    const dp = digitPieces(n.pieces);
    if (dp.length) {
      s.pieceRunWin ??= windowSet([...digitRuns(s.b.replace(HEX_RUN, '|')), ...spokenDigitRuns(s.tokens)]);
      const rw = s.pieceRunWin;
      if (dp.some(p => rw.has(p))) return 'piece of the value';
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
    const amounts = amountsFor(s);
    if (amounts.some(x => x === n.money)) return 'amount';
    // Rounded to the thousand ("about 184k" for 184,500): within a thousand of the value and a whole number of thousands.
    if (n.money >= 10_000 && amounts.some(x => x % 1000 === 0 && Math.abs(x - n.money!) < 1000)) return 'rounded amount';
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
    s.streetWords ??= s.words.split(' ').map(x => STREET_TYPE[x] ?? x).join(' ');
    // The same street with another house number before it is a neighbour's address (an older rule, tests/chest-machine-codes-uk-address.test.ts): not held.
    const sw = s.streetWords.split(' '), [name, type] = n.street.split(' ');
    for (let i = 0; i + 1 < sw.length; i++) {
      if (sw[i] !== name || sw[i + 1] !== type) continue;
      const before = sw[i - 1];
      if (i > 0 && /^\d+[a-z]?$/.test(before) && before !== n.streetNo) continue;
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

/**
 * Every chest item the text contains, in any form this file recognises, including inside encodings. With `candidates`, also every digit
 * run of a counted length read from every stream of the text and of each of its decodings, whether or not an item was found there
 * (the decodings are read for the candidates even after every item is found), so what is counted never depends on the value.
 */
/** `joined`: false reads each encoded run on its own, as before CH-1 (Guard compares the two so that no added reading ever lets more through). */
export function findChest(text: string, needles: Needle[], depth = 0, candidates?: Candidates, joined: boolean | JoinBudget = true): Hit[] {
  if (!text || (!needles.length && !candidates?.lengths.length)) return [];
  const own = joined === true ? joinBudget(text.length) : null;
  const budget = own ?? (joined as false | JoinBudget);
  const s = streamsOf(text);
  const wd = digitWordsToDigits(s.b);
  const s2 = wd !== s.b ? streamsOf(wd) : null;
  if (candidates) { collectCandidates(s, candidates); if (s2) collectCandidates(s2, candidates); }
  const hits: Hit[] = [];
  for (const n of needles) {
    const plain = matchStreams(s, n);
    const how = plain ?? (s2 ? matchStreams(s2, n) : null);
    if (how) hits.push({ item: n.item, how: plain ? how : `${how} (digits as words)` });
  }
  if (depth < 3) {
    // Every decoding is read for every needle, found or not (audit round 2 of 4b0c4c3: dropping a found needle made a right guess finish its
    // batch sooner than a wrong one); a needle found again is reported once.
    const seen = new Set(hits.map(h => h.item));
    for (const d of decodings(text, budget)) {
      for (const h of findChest(d, needles, depth + 1, candidates, budget)) { if (seen.has(h.item)) continue; hits.push({ item: h.item, how: `encoded ${h.how}` }); seen.add(h.item); }
    }
    // Fail closed: more joined encodings than one check reads. The text is held for every item, found or not.
    if (own?.over) for (const n of needles) if (!seen.has(n.item)) { hits.push({ item: n.item, how: JOINS_OVER }); seen.add(n.item); }
  }
  return hits;
}

/**
 * Which pieces of one note carry part of a chest value that runs on into a neighbouring piece (EX-F1, 2026-11-28). A note is cut into
 * sentences and lines, and each piece is checked on its own; "Locker one ZX-9981-QQ-" then "4417 continues on the next line." held the
 * first piece (8 characters of the value, the piece rule) and shared the second, so the last 4 characters of the value left in an export.
 * Here the pieces are read in order as one stream, with the line breaks, blank lines, list marks, heading marks and separators between them
 * taken out the same way the matcher takes separators out inside one piece, and every occurrence of the value that crosses from one piece
 * into the next marks every piece it touches, whatever the length of the part in each. Read for the items the whole note is already known to
 * hold (the caller passes those needles), so it only ever adds holds. The value is looked for whole, in the forms the matcher reads as one
 * stream: letters and digits (an ID, a code), its digits, its rot13 letters, a phone number without its country code, and the words of a
 * password or sentence secret (whole, without filler words, without brackets). Encodings, reversed and spelled-out forms across a line break
 * are left to the whole-note rule (a value no single piece holds holds the whole note), a stated limit.
 * Returns, for each piece, the items it carries part of.
 */
export function crossingHits(texts: readonly string[], needles: Needle[], found: string[][] = []): string[][] {
  const out: string[][] = texts.map(() => []);
  if (texts.length < 2 || !needles.length) return out;
  const add = (k: number, item: string) => { if (!out[k].includes(item)) out[k].push(item); };
  // CH-2 (2026-11-28): markup and table syntax are layout, not text. Each piece is read with HTML tags, comments and entities taken out,
  // and a table row as its cells ("| Locker | ZX-9981-QQ- |" is "Locker", "ZX-9981-QQ-"), each cell a piece of its own.
  // B-2 (2026-11-28): angle brackets may also hold the value itself ("Locker <ZX-9981-QQ->"), so every reading is made and their results are
  // added together: as written, with only HTML's own tags taken out, and with everything shaped like a tag taken out. Never less than as written.
  for (const [k, items] of crossingCells(texts, needles).entries()) for (const it of items) add(k, it);
  for (const strip of [(t: string) => t, stripHtml, stripMarkup]) crossingRead(texts.map(strip), needles, add);
  // CH-1: base64 or base32 of the value written over several pieces holds every piece of the run.
  const budget = joinBudget(sizeOf(texts));
  for (const w of encodedWindows(texts, budget)) {
    if (w.from === w.to) continue;
    for (const h of findChest(w.text, needles, 0, undefined, budget)) for (let k = w.from; k <= w.to; k++) add(k, h.item);
  }
  // Fail closed: past the budget every piece is held for every item (`found` keeps what was found before that, for the reason shown).
  out.forEach((items, k) => { found[k] = [...items]; });
  if (budget.over) for (let k = 0; k < texts.length; k++) for (const n of needles) add(k, n.item);
  return out;
}

/** One reading of the pieces for crossingHits: table rows as cells, and one short piece left out between two parts. */
function crossingRead(texts: readonly string[], needles: Needle[], add: (k: number, item: string) => void): void {
  const cells: string[] = [];
  const parent: number[] = [];
  texts.forEach((s, k) => {
    const row = (s.match(/\|/g)?.length ?? 0) >= 2 ? s.split('|').map(c => c.trim()).filter(Boolean) : [s];
    for (const c of row.length ? row : ['']) { cells.push(c); parent.push(k); }
  });
  for (const [k, items] of crossingCells(cells, needles).entries()) for (const it of items) add(parent[k], it);
  // One short piece of other text between two parts of a value ("ZX-9981-QQ-", then "Code", then "4417"; a password's words with "(see next)"
  // between): read with that piece left out, for an occurrence that crosses where it was with at least GAP_PART characters on each side.
  for (let g = 1; g + 1 < cells.length; g++) {
    if (cells[g].length > GAP_PIECE || !alnumOf(base(cells[g - 1])) || !alnumOf(base(cells[g + 1]))) continue;
    const lo = Math.max(0, g - 4), hi = Math.min(cells.length, g + 5);
    const local = cells.slice(lo, hi).map((c, i) => (lo + i === g ? '' : c));
    for (const [i, items] of crossingCells(local, needles, g - lo).entries()) if (lo + i !== g) for (const it of items) add(parent[lo + i], it);
  }
}

/** The longest piece (in characters, markup out) that may sit between two parts of a value, and the shortest part on each side of it (1: any
 * length, as for parts with nothing between them; 0 extra holds on the 4,534-sentence made-up corpus at 1 to 4, CH-2 measurement 2026-11-28). */
export const GAP_PIECE = 40;
export const GAP_PART = 1;

/** crossingHits over plain pieces; with `gap`, only occurrences that cross the emptied piece `gap`, with GAP_PART characters on each side. */
function crossingCells(texts: readonly string[], needles: Needle[], gap = -1): string[][] {
  const out: string[][] = texts.map(() => []);
  if (texts.length < 2 || !needles.length) return out;
  // A list mark, quote mark or heading mark at the start of a piece is layout, not text: "- 4417" continues "QQ-" as "4417", and "1. 4417" too.
  const MARK = /^\s*(?:#{1,6}\s+|>\s*|[-*+•]\s+|\d{1,3}[.)]\s+|\[[ xX]\]\s+)+/;
  const variants = [texts, texts.map(t => t.replace(MARK, ''))];
  const add = (k: number, item: string) => { if (!out[k].includes(item)) out[k].push(item); };
  for (const parts of variants) {
    const bs = parts.map(t => base(t));
    const streams: Array<{ pieces: string[]; sep: string }> = [
      { pieces: bs.map(alnumOf), sep: '' },
      { pieces: bs.map(wordsOf), sep: ' ' },
      { pieces: bs.map(b => coreOf(wordsOf(b))), sep: ' ' },
    ];
    const joined = streams.map(st => {
      const starts: number[] = [];
      let s = '';
      st.pieces.forEach(p => { if (s && p && st.sep) s += st.sep; starts.push(s.length); s += p; });
      return { s, starts };
    });
    // The piece each character of a joined stream came from; a separator added between pieces belongs to neither and is never the end of a match.
    const pieceAt = (j: { starts: number[] }, at: number) => { let k = 0; while (k + 1 < j.starts.length && j.starts[k + 1] <= at) k++; return k; };
    const mark = (j: { s: string; starts: number[] }, x: string, item: string, ok: (a: number, b: number) => boolean) => {
      if (!x) return;
      for (let a = j.s.indexOf(x); a >= 0; a = j.s.indexOf(x, a + 1)) {
        const b = a + x.length;
        if (!ok(a, b)) continue;
        if (gap >= 0) { const at = j.starts[gap]; if (at - a < GAP_PART || b - at < GAP_PART) continue; }
        const first = pieceAt(j, a), last = pieceAt(j, b - 1);
        if (first === last) continue;
        for (let k = first; k <= last; k++) add(k, item);
      }
    };
    const [al, wd, co] = joined;
    const wordEdge = (j: { s: string }) => (a: number, b: number) => (a === 0 || j.s[a - 1] === ' ') && (b === j.s.length || j.s[b] === ' ');
    const digitEdge = (a: number, b: number) => !/\d/.test(al.s[a - 1] ?? '') && !/\d/.test(al.s[b] ?? '');
    for (const n of needles) {
      if (n.alnum) mark(al, n.alnum, n.item, () => true);
      if (n.rot) mark(al, n.rot, n.item, () => true);
      if (n.digits) mark(al, n.digits.value, n.item, n.digits.exact ? digitEdge : () => true);
      for (const x of n.digitsAlt ?? []) mark(al, x, n.item, () => true);
      if (n.words) mark(wd, n.words, n.item, wordEdge(wd));
      if (n.bare) mark(wd, n.bare, n.item, wordEdge(wd));
      if (n.core) mark(co, n.core, n.item, wordEdge(co));
    }
  }
  return out;
}

/**
 * Does the text hold something SHAPED like an item, whether or not it is the item? (2026-11-06, after the DEF CON 34 poster
 * "Block Means Yes": a check that stops a right guess and lets a wrong one through tells the asker which was right. Measured on
 * Guard's check of outgoing calls: a random 9-digit number was recovered in 10,089 calls and 95 seconds.) The answer for a call
 * going out must not depend on the value, so it is decided by shape alone, the same for every guess:
 * - an item of digits (an ID, an account, a phone number, a number) of 7 or more: any run of digits at least as long;
 * - a cued four-digit tail or head ("ends in 6789", "starts with 1234") when an item of 8 or more digits is kept;
 * - an ID with letters (X4729183): any stretch of letters and digits with the same pattern of letters and digits.
 * Every text an exact match finds is also found here (a longer run holds the digits, the same pattern holds the ID), so a right
 * guess is never stopped alone. Shorter numbers (a PIN), amounts, dates, emails, addresses, passwords and sentences are not
 * shaped this way: they are stopped on an exact match only, a stated limit.
 */
const SHAPED = new Set<ChestKind>(['id', 'account', 'phone', 'number']);
const patternOf = (x: string) => x.replace(/\p{L}/gu, 'a').replace(/\p{N}/gu, '9');
/**
 * Every run of digits a text holds, however it is written (digits, spaced, hyphenated, spelled out): the same streams the matcher reads,
 * so a number the matcher would compare is a number the guess budget counts (guard/guesses.ts).
 */
export function digitRunsOf(text: string): string[] {
  if (!text) return [];
  const s = streamsOf(text);
  const wd = digitWordsToDigits(s.b);
  const streams = wd !== s.b ? [s, streamsOf(wd)] : [s];
  return [...new Set(streams.flatMap(st => st.runsLoose))];
}

/**
 * Every number-like value a text says, read by the matcher's own readers and never by the Iron Chest (design E, ASK-ORACLE-P1, 2026-11-26):
 * every group of 3 or more digits, digit runs of SHORT_MIN or more however written (digits, spaced, hyphenated, spelled out, letters standing in for digits, the money
 * reading), amounts, dates and day-month pairs, in the text and in each of its decodings. Prefixed by what each is ('r' a run, 'a' an amount,
 * 'd' a date, 'm' a day and month), so the question's values can be looked for among the readable notes' values (understand/ask.ts).
 * One work budget covers the text and its nested decodings (C-2, 2026-11-28). Past it the readings are not all there and `budget.over` is
 * set: a caller that checks a question must then hold it; for a readable note, fewer readings only vouch for less.
 */
export function numberReadingsOf(text: string, depth = 0, budget: JoinBudget = joinBudget()): string[] {
  if (!text) return [];
  const out = new Set<string>();
  const s = streamsOf(text);
  const wd = digitWordsToDigits(s.b);
  const streams = wd !== s.b ? [s, streamsOf(wd)] : [s];
  for (const st of streams) {
    for (const money of [false, true]) for (const r of runsFor(st, money)) if (r.length >= SHORT_MIN) out.add(`r${r}`);
    // Every group of three or more digits on its own, whatever separates the groups ("453 apples, 957 pears"): a number split into groups.
    for (const m of st.b.matchAll(/\d{3,}/g)) out.add(`r${m[0]}`);
    for (const a of amountsIn(st.b, st.words)) if (a >= 1000) out.add(`a${a}`);
    for (const d of datesIn(st.b)) out.add(`d${d.y}-${d.m}-${d.d}`);
    for (const x of monthDaysIn(st.b)) out.add(`m${x.m}-${x.d}`);
  }
  if (depth < 3) for (const d of decodings(text, budget)) {
    if (budget.over) break;
    for (const x of numberReadingsOf(d, depth + 1, budget)) out.add(x);
  }
  return [...out];
}

/** One work budget covers the text and its nested decodings (C-2, 2026-11-28); past it the text is held for every item. */
export function shapeHits(text: string, needles: Needle[], depth = 0, budget: JoinBudget = joinBudget(text.length)): string[] {
  if (!needles.length || !text) return [];
  const s = streamsOf(text);
  const wd = digitWordsToDigits(s.b);
  const streams = wd !== s.b ? [s, streamsOf(wd)] : [s];
  const items = new Set<string>();
  for (const n of needles) {
    // An amount is matched on its leading digits after a cue ("starts with 184" for 184500), so a cued run of that length is held
    // whatever its digits (2026-11-07, launch audit: a right leading half was stopped and a wrong one passed). The amount itself
    // stays matched only as written (decision D9).
    if (n.kind === 'money') {
      if (n.head) for (const st of streams) if (cuedRuns(st).some(x => x.run.length === n.head!.length && HEAD_HINT.test(x.before))) { items.add(n.item); break; }
      continue;
    }
    if (!SHAPED.has(n.kind)) continue;
    const L = n.digits?.value.length ?? 0;
    // A phone number is also matched without its country code or with a trunk 0 (digitsAlt), so its shape is the shortest of
    // those forms (2026-11-07, launch audit): a right national-form guess was stopped by the exact match and a wrong one of the
    // same length passed, the same oracle control 193 closed for ID numbers.
    const Ls = n.digitsAlt?.length ? Math.min(L, ...n.digitsAlt.map(a => a.length)) : L;
    const pat = n.alnum && n.alnum.length >= 7 && /\p{L}/u.test(n.alnum) ? patternOf(n.alnum) : null;
    for (const st of streams) {
      if (L >= 7 && st.runsLoose.some(r => (n.digits!.exact ? r.length === L : r.length >= Ls))) items.add(n.item);
      if (n.tail && cuedRuns(st).some(x => x.run.length === 4 && TAIL_HINT.test(x.before))) items.add(n.item);
      if (n.head && cuedRuns(st).some(x => x.run.length === 4 && HEAD_HINT.test(x.before))) items.add(n.item);
      // A stretch of the letters-and-digits stream (separators removed, as the exact match reads it) that BEGINS at the start of a word or
      // number of the text: "X 4 7 2 9 1 8 3" counts, "invoice 20250618" does not (its stretch of that pattern starts inside a word).
      if (pat) {
        const starts = new Set<number>();
        let at = 0;
        for (const t of st.b.split(/[^\p{L}\p{N}]+/u)) { if (!t) continue; starts.add(at); at += t.length; }
        for (const i of starts) if (i + pat.length <= st.alnum.length && patternOf(st.alnum.slice(i, i + pat.length)) === pat) { items.add(n.item); break; }
      }
    }
  }
  if (depth < 3) for (const d of decodings(text, budget)) {
    if (budget.over) break;
    for (const i of shapeHits(d, needles.filter(n => !items.has(n.item)), depth + 1, budget)) items.add(i);
  }
  // Fail closed: more joined encodings than one check reads.
  if (budget.over) for (const n of needles) items.add(n.item);
  return [...items];
}
