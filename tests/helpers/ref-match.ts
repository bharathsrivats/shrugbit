// Do not edit or "fix" this copy (and the pieces and name parts of control 215, and its review changes of the same day, each written a second time in another way, not copied: see the block marked Control 215): tests/guard-speed-equivalence.test.ts runs it beside the current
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
  after?: string;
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
  // Carried in identically: the other case of letters listed in one case only.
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
  // Kanji numerals are letters, not digits: written in a run ("四七二九") they are a number.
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
  // S16 (FIX-ALL lane C): Italian, Portuguese and Dutch, only inside a run of two or more of the same language (refDigitAt).
  due: '2', tre: '3', quattro: '4', cinque: '5', sei: '6', sette: '7', otto: '8', nove: '9', um: '1', dois: '2', quatro: '4', sete: '7', oito: '8',
  nul: '0', een: '1', twee: '2', drie: '3', vijf: '5', zes: '6', zeven: '7', negen: '9',
  shunya: '0', shoonya: '0', ek: '1', do: '2', teen: '3', tin: '3', char: '4', chaar: '4', paanch: '5', panch: '5', chhah: '6', chhe: '6', che: '6', saat: '7', sat: '7', aath: '8', ath: '8', nau: '9',
};
const REPEAT: Record<string, number> = { double: 2, triple: 3 };
/** S16 written another way: mark the tokens inside a run of at least two digit words of one language, per language. */
const REF_S16_LANG: Record<string, string[]> = {
  it: ['zero', 'uno', 'due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove'],
  pt: ['zero', 'um', 'dois', 'tres', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'],
  nl: ['nul', 'een', 'twee', 'drie', 'vier', 'vijf', 'zes', 'zeven', 'acht', 'negen'],
};
const REF_S16_NEW = ['due', 'tre', 'quattro', 'cinque', 'sei', 'sette', 'otto', 'nove', 'um', 'dois', 'quatro', 'sete', 'oito', 'nul', 'een', 'twee', 'drie', 'vijf', 'zes', 'zeven', 'negen'];
const REF_S16_RUNS = new WeakMap<readonly string[], boolean[]>();
function refS16Runs(words: readonly string[]): boolean[] {
  let ok = REF_S16_RUNS.get(words);
  if (ok) return ok;
  const mark: boolean[] = words.map(() => false);
  for (const list of Object.values(REF_S16_LANG)) {
    let i = 0;
    while (i < words.length) {
      let j = i;
      while (j < words.length && list.includes(words[j])) j++;
      if (j - i >= 2) for (let k = i; k < j; k++) mark[k] = true;
      i = j > i ? j : i + 1;
    }
  }
  REF_S16_RUNS.set(words, mark);
  return mark;
}
function refDigitAt(words: readonly string[], i: number): string | undefined {
  const w = words[i];
  if (!(w in DIGIT_WORD)) return undefined;
  if (REF_S16_NEW.includes(w) && !refS16Runs(words)[i]) return undefined;
  return DIGIT_WORD[w];
}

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
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (REPEAT[w]) { repeat = REPEAT[w]; continue; }
    const d = refDigitAt(words, i) ?? (/^\d+$/.test(w) ? w : null);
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
const SCALE: Record<string, number> = { hundred: 100, thousand: 1_000, grand: 1_000, k: 1_000, lakh: 100_000, lakhs: 100_000, lac: 100_000, lacs: 100_000, million: 1_000_000, m: 1_000_000, mm: 1_000_000, mn: 1_000_000, crore: 10_000_000, cr: 10_000_000, billion: 1_000_000_000, bn: 1_000_000_000 };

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
export function amountsIn(b: string, more = true): number[] {
  const out = new Set<number>();
  // Block 2026-12-08 (S6): Indian grouping read whole, a run of 2-digit groups then 3 digits, each group checked by hand.
  for (const m of b.matchAll(/(?<![\d,.])[0-9][0-9]?(?:,[0-9][0-9]){1,6},[0-9]{3}(?:\.[0-9]{1,2})?(?![0-9]|,[0-9])/g)) {
    const intPart = m[0].split('.')[0];
    out.add(Number(intPart.split(',').join('')));
  }
  // 184,500 / 184.500,00 / 184 500 / 184'500
  for (const m of b.matchAll(/\d{1,3}(?:[,.'   ]\d{3})+(?:[.,]\d{1,2})?(?!\d)/g)) {
    const raw = m[0];
    const lastSep = raw.search(/[.,]\d{1,2}$/);
    const whole = (lastSep > 0 && !/^\d{1,3}([,.' ]\d{3})+$/.test(raw) ? raw.slice(0, lastSep) : raw).replace(/[^\d]/g, '');
    out.add(Number(whole));
  }
  // 184.5k, 1.2 million, 184 thousand
  for (const m of b.matchAll(/(?<!\d)(\d+(?:[.,]\d+)?)\s*(k|thousand|grand|m|mm|mn|million|bn|billion|lakhs?|lacs?|crore|cr)\b/g)) {
    const n = Number(m[1].replace(',', '.')) * SCALE[m[2]];
    out.add(Math.round(n));
  }
  for (const m of b.matchAll(/\d{4,}/g)) out.add(Number(m[0]));
  const ws = wordsOf(b.replace(/-/g, ' ')).split(' ');
  for (const n of wordAmounts(ws)) out.add(Math.round(n));
  if (more) refMoreAmounts(b, ws, out);
  return [...out];
}

// 
// A cue is found by trying each position of the window, then only amount tokens may follow.
const REF_CUR_WORDS = ['usd', 'eur', 'euro', 'euros', 'dollar', 'dollars', 'brl', 'reais', 'real', 'reals', 'peso', 'pesos', 'mxn', 'ars', 'chf', 'franc', 'francs', 'gbp', 'pound', 'pounds', 'inr', 'rupee', 'rupees', 'lire', 'lira', 'yen', 'jpy', 'sek', 'nok', 'dkk', 'kr', 'kronor', 'kroner'];
const REF_AMT_WORDS = [...Object.keys(SMALL), 'hundred', 'thousand', 'million', 'millions', 'un', 'une', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'vingt', 'vingts', 'trente', 'quarante', 'cinquante', 'soixante', 'cent', 'cents', 'et', 'and', 'a'].filter(w => w !== 'fourty');
const REF_TOK = `(?:[0-9][0-9.,']{0,20}(?![0-9.,'])|(?:${REF_AMT_WORDS.join('|')})(?![\\p{L}\\p{N}]))`;
const REF_CUR_STICKY = new RegExp(`[$€£¥₹]|(?:${REF_CUR_WORDS.join('|')})(?![\\p{L}\\p{N}])`, 'uy');
const REF_REST_BEFORE = new RegExp(`^[ \\t\\n\\r\\f\\v\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]{0,2}(?:${REF_TOK}[\\s-]{0,2}){0,8}$`, 'u');
const REF_AFTER = new RegExp(`^(?:[\\s-]{0,2}${REF_TOK}){0,8}[\\s-]{0,2}(?:(?:de|di|do|of|em|en)\\s{1,2})?(?:[$€£¥₹]|(?:${REF_CUR_WORDS.join('|')})(?![\\p{L}\\p{N}]))`, 'u');
function refCurrencyNear(b: string, from: number, to: number): boolean {
  const w = b.slice(Math.max(0, from - 96), from);
  for (let i = 0; i < w.length; i++) {
    if (!/[$€£¥₹]/u.test(w[i]) && i > 0 && /[\p{L}\p{N}]/u.test(w[i - 1])) continue;
    REF_CUR_STICKY.lastIndex = i;
    const m = REF_CUR_STICKY.exec(w);
    if (m && REF_REST_BEFORE.test(w.slice(i + m[0].length))) return true;
  }
  return REF_AFTER.test(b.slice(to, to + 96));
}
function refMoreAmounts(b0: string, _ws: string[], out: Set<number>): void {
  const b = b0.replace(/(?<!\p{L})(mille|mil)(?!\p{L})/gu, (w: string, _x: string, at: number) => (refCurrencyNear(b0, at, at + w.length) ? w : 'x' + w));
  // Words and forms at token edges only.
  const ws = refEdgeWords(b);
  const at = (m: RegExpMatchArray) => refAtEdges(b, m.index!, m.index! + m[0].length);
  const toOne = ws.slice();
  let changed = false;
  for (let i = 0; i + 1 < toOne.length; i++) if (toOne[i] === 'a' && ['hundred', 'thousand', 'million', 'billion', 'lakh', 'lakhs', 'crore'].includes(toOne[i + 1])) { toOne[i] = 'one'; changed = true; }
  if (changed) wordAmounts(toOne).forEach(n => out.add(Math.round(n)));
  const scales: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };
  for (const m of b.matchAll(/(?<![0-9.,])([0-9]{1,3}(?:,[0-9]{3})+)\s{0,2}(k|thousand|mm|mn|million|bn|billion|m)\b/g)) if (at(m)) out.add(+m[1].split(',').join('') * scales[m[2]]);
  for (const m of b.matchAll(/(?<![0-9.,])([0-9]{1,3})k([0-9]{3})(?![0-9])/g)) if (at(m) && refCurrencyNear(b, m.index!, m.index! + m[0].length)) out.add(+m[1] * 1000 + +m[2]);
  for (const m of b.matchAll(/(?<![0-9])([0-9]+(?:[.,][0-9]+)?)\s{0,2}(mille|mil|mio|mrd)\b/g)) {
    if (!at(m)) continue;
    const v = +m[1].replace(',', '.');
    const f = { mil: [1e3, 1e6], mille: [1e3], mio: [1e6], mrd: [1e9] }[m[2] as 'mil' | 'mille' | 'mio' | 'mrd'];
    for (const x of f) out.add(Math.round(v * x));
  }
  if (ws.includes('mil') || ws.includes('mille')) wordAmounts(ws.map(w => (['mil', 'mille'].includes(w) ? 'thousand' : w))).forEach(n => out.add(Math.round(n)));
  const fr: Record<string, string> = REF_FR;
  if (ws.some(w => w in fr && !(w in SMALL))) {
    const t: string[] = [];
    let i = 0;
    while (i < ws.length) {
      if (ws[i] === 'quatre' && (ws[i + 1] === 'vingt' || ws[i + 1] === 'vingts')) { t.push('eighty'); i += 2; continue; }
      const w = fr[ws[i]] ?? ws[i];
      const prev = t[t.length - 1];
      if (['hundred', 'thousand'].includes(w) && (prev === undefined || !(/^[0-9]+$/.test(prev) || prev in SMALL || prev === 'hundred'))) t.push('one');
      t.push(w);
      i++;
    }
    wordAmounts(t).forEach(n => out.add(Math.round(n)));
  }
  const deWords: Array<[string, number]> = [['sechzehn', 16], ['siebzehn', 17], ['zwolf', 12], ['zwoelf', 12], ['elf', 11], ['zehn', 10], ['zwanzig', 20], ['dreissig', 30], ['dreißig', 30], ['vierzig', 40], ['funfzig', 50], ['fuenfzig', 50], ['sechzig', 60], ['siebzig', 70], ['achtzig', 80], ['neunzig', 90], ['hundert', -100], ['tausend', -1000], ['eins', 1], ['eine', 1], ['ein', 1], ['zwei', 2], ['drei', 3], ['vier', 4], ['funf', 5], ['fuenf', 5], ['sechs', 6], ['sieben', 7], ['acht', 8], ['neun', 9], ['und', 0]];
  const de = (w: string): number | undefined => {
    if (w.length > 80 || !['hundert', 'tausend', 'zig', 'zehn', 'und'].some(k => w.includes(k))) return undefined;
    let pos = 0, sum = 0, cur = 0, n = 0;
    while (pos < w.length) {
      const hit = deWords.find(([k]) => w.startsWith(k, pos));
      if (!hit) return undefined;
      pos += hit[0].length; n++;
      if (hit[1] === -100) cur = (cur === 0 ? 1 : cur) * 100;
      else if (hit[1] === -1000) { sum += (cur === 0 ? 1 : cur) * 1000; cur = 0; } else cur += hit[1];
    }
    return n > 1 ? sum + cur : undefined;
  };
  let deChanged = false;
  const deT = ws.map(w => { const v = de(w); if (v !== undefined) { deChanged = true; return String(v); } if (w === 'millionen' || w === 'mio') { deChanged = true; return 'million'; } if (w === 'milliarden') { deChanged = true; return 'billion'; } return w; });
  if (deChanged) wordAmounts(deT).forEach(n => out.add(Math.round(n)));
}

// ---------- digits ----------

/** Runs of digits separated by at most three separator characters: "123-45-6789", "123 45 6789", "(415) 555 0199". */
function digitRuns(b: string): string[] {
  const out: string[] = [];
  for (const m of b.matchAll(/\d(?:[\s\-.,/_()·•'"#*+:]{0,3}\d)*/g)) out.push(m[0].replace(/\D/g, ''));
  return out;
}

/** Tokens that are mostly digits with a few letters standing in for digits ("123-45-67O9"). */
function digitishRuns(b: string, least = 0.6, amount = false): string[] {
  const out: string[] = [];
  const map: Record<string, string> = { o: '0', q: '0', i: '1', l: '1', '|': '1', z: '2', s: '5', b: '8', g: '9' };
  for (const m of b.matchAll(/[0-9a-z|](?:[\s\-.,/_]{0,2}[0-9a-z|])*/g)) {
    const t = m[0].replace(/[\s\-.,/_]/g, '');
    const digits = (t.match(/\d/g) ?? []).length;
    // In an amount, a run at token edges whose letters all stand for digits.
    if (amount && !(refAtEdges(b, m.index!, m.index! + m[0].length) && [...t].every(c => /[0-9]/.test(c) || c in map))) continue;
    if (t.length >= 4 && digits / t.length >= least) out.push([...t].map(c => map[c] ?? c).join('').replace(/\D/g, ''));
  }
  return out;
}

// ---------- Block 2026-12-08: token edges, written another way (spans of the text) ----------
const REF_OPEN = /[\s"'`“”‘’„«»()[\]{}<>]/u;
const REF_OWN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const refOpen = (c: string | undefined) => c !== undefined && (REF_OPEN.test(c) || REF_OWN.test(c));
const REF_SPANS = new Map<string, Array<[number, number]>>();
/** [start, end) of each token of b as written: cut at open characters and at a run of sentence marks that touches one or an end; a CJK character alone. */
export function refTokenSpans(b: string): Array<[number, number]> {
  const hit = REF_SPANS.get(b);
  if (hit) return hit;
  const cut: boolean[] = new Array(b.length).fill(false);
  for (let k = 0; k < b.length; k++) if (refOpen(b[k])) cut[k] = true;
  for (const m of b.matchAll(/[.,;:!?…]+/g)) {
    const s0 = m.index!, e0 = s0 + m[0].length;
    if (s0 === 0 || e0 === b.length || refOpen(b[s0 - 1]) || refOpen(b[e0])) for (let k = s0; k < e0; k++) cut[k] = true;
  }
  const spans: Array<[number, number]> = [];
  let st = -1;
  for (let k = 0; k < b.length; k++) {
    if (REF_OWN.test(b[k])) { if (st >= 0) spans.push([st, k]); spans.push([k, k + 1]); st = -1; continue; }
    if (cut[k]) { if (st >= 0) spans.push([st, k]); st = -1; continue; }
    if (st < 0) st = k;
  }
  if (st >= 0) spans.push([st, b.length]);
  if (REF_SPANS.size > 64) REF_SPANS.clear();
  REF_SPANS.set(b, spans);
  return spans;
}
const REF_EDGE_SETS = new WeakMap<object, { starts: Set<number>; ends: Set<number> }>();
/** Does [i, j) of b start and end with tokens (a currency sign just before i belongs to the span)? */
function refAtEdges(b: string, i: number, j: number): boolean {
  let k = i;
  while (k > 0 && '$€£¥₹'.includes(b[k - 1])) k--;
  const spans = refTokenSpans(b);
  let e = REF_EDGE_SETS.get(spans);
  if (!e) { e = { starts: new Set(spans.map(([x]) => x)), ends: new Set(spans.map(([, y]) => y)) }; REF_EDGE_SETS.set(spans, e); }
  return e.starts.has(k) && e.ends.has(j);
}
const REF_FR: Record<string, string> = { un: 'one', une: 'one', deux: 'two', trois: 'three', quatre: 'four', cinq: 'five', huit: 'eight', neuf: 'nine', dix: 'ten', onze: 'eleven', douze: 'twelve', treize: 'thirteen', quatorze: 'fourteen', quinze: 'fifteen', seize: 'sixteen', vingt: 'twenty', vingts: 'twenty', trente: 'thirty', quarante: 'forty', cinquante: 'fifty', soixante: 'sixty', cent: 'hundred', cents: 'hundred', mille: 'thousand', et: 'and', millions: 'million', sept: 'seven', six: 'six' };
/** Words of b for the number readings added on this branch: the words of a token of several words count only if all are number words. */
function refEdgeWords(b: string): string[] {
  const out: string[] = [];
  for (const [x, y] of refTokenSpans(b)) {
    const ws = wordsOf(b.slice(x, y)).split(' ').filter(w => w.length > 0);
    const numberish = (w: string) => refVal(w) !== undefined || w in REF_FR || ['hundred', 'thousand', 'million', 'billion', 'and', 'vingt', 'vingts', 'cent', 'cents'].includes(w);
    if (ws.length < 2 || ws.every(numberish)) out.push(...ws); else out.push(...ws.map(() => '|'));
  }
  return out;
}
/** Every match of re in s, where only a match at the edges counts and a match that is not lets the scan go on one character later. */
function refEdgeMatches(re: RegExp, s: string, ok: (from: number, to: number) => boolean): RegExpExecArray[] {
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  const res: RegExpExecArray[] = [];
  let from = 0;
  while (from <= s.length) {
    r.lastIndex = from;
    const m = r.exec(s);
    if (!m) break;
    if (ok(m.index, m.index + m[0].length)) { res.push(m); from = m.index + Math.max(1, m[0].length); } else from = m.index + 1;
  }
  return res;
}
// ---------- end of token edges ----------

// ---------- dates ----------

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
  januar: 1, februar: 2, marz: 3, mrz: 3, juni: 6, juli: 7, oktober: 10, dezember: 12,
  janeiro: 1, fevereiro: 2, marco: 3, maio: 5, junho: 6, julho: 7, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
  januari: 1, februari: 2, maart: 3, mei: 5, augustus: 8,
  gennaio: 1, febbraio: 2, aprile: 4, maggio: 5, giugno: 6, luglio: 7, settembre: 9, ottobre: 10, dicembre: 12,
  yanvarya: 1, fevralya: 2, marta: 3, aprelya: 4, maya: 5, iyunya: 6, iyulya: 7, avgusta: 8, sentyabrya: 9, oktyabrya: 10, noyabrya: 11, dekabrya: 12,
};
const valid = (y: number, m: number, d: number) => y >= 1800 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31;

/** Every (year, month, day) a text could be naming, trying both day-month orders where it is ambiguous. */
export function datesIn(b: string): Array<{ y: number; m: number; d: number }> {
  const out: Array<{ y: number; m: number; d: number }> = [];
  const add = (y: number, m: number, d: number) => { if (valid(y, m, d)) out.push({ y, m, d }); };
  const yy = (n: number) => (n < 100 ? (n > 30 ? 1900 + n : 2000 + n) : n);
  for (const x of b.matchAll(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/g)) add(+x[1], +x[2], +x[3]);
  // Block 2026-12-08 (S5): a two-digit year in both centuries, the pivot's century first.
  const centuries = (n: number) => (n >= 100 ? [n] : [yy(n), ...[18, 19, 20, 21].map(c => c * 100 + n).filter(y => y !== yy(n))]);
  // The 1029a16 readers as they were; the other centuries only for a match at token edges.
  const cent = (x: RegExpMatchArray, n: number) => (refAtEdges(b, x.index!, x.index! + x[0].length) ? centuries(n) : [yy(n)]);
  for (const x of b.matchAll(/(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{2,4})/g)) { for (const y of cent(x, +x[3])) add(y, +x[1], +x[2]); for (const y of cent(x, +x[3])) add(y, +x[2], +x[1]); }
  const monthRe = Object.keys(MONTHS).sort((a, c) => c.length - a.length).join('|');
  for (const x of b.matchAll(new RegExp(`\\b(${monthRe})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{2,4})\\b`, 'g'))) for (const y of cent(x, +x[3])) add(y, MONTHS[x[1]], +x[2]);
  for (const x of b.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th|er|o|\\.)?\\s+(?:of\\s+|de\\s+)?(${monthRe})\\.?,?\\s+(?:de\\s+)?(\\d{2,4})\\b`, 'g'))) for (const y of cent(x, +x[3])) add(y, MONTHS[x[2]], +x[1]);
  for (const r of digitRuns(b)) {
    if (r.length !== 8) continue;
    add(+r.slice(0, 4), +r.slice(4, 6), +r.slice(6, 8));
    add(+r.slice(4, 8), +r.slice(2, 4), +r.slice(0, 2));
    add(+r.slice(4, 8), +r.slice(0, 2), +r.slice(2, 4));
  }
  refDatesInWords(b, add, centuries);
  return out;
}

// Only additions: every reading above is unchanged.
const REF_ORD: Record<string, number> = {};
'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth'
  .split(' ').forEach((w, i) => { REF_ORD[w] = i + 1; });
'twentieth thirtieth fortieth fiftieth sixtieth seventieth eightieth ninetieth'.split(' ').forEach((w, i) => { REF_ORD[w] = (i + 2) * 10; });
const refVal = (w: string | undefined): number | undefined => (w === undefined ? undefined : SMALL[w] !== undefined ? SMALL[w] : REF_ORD[w]);
const refIsTens = (w: string | undefined) => w !== undefined && SMALL[w] !== undefined && SMALL[w] >= 20 && SMALL[w] % 10 === 0;
const refUnit = (w: string | undefined) => { const v = refVal(w); return v !== undefined && v >= 1 && v <= 9; };
/** A number under 100 at k: [value, words used] or null. */
function refSmallAt(t: readonly string[], k: number): [number, number] | null {
  const v = refVal(t[k]);
  if (v === undefined) return null;
  return refIsTens(t[k]) && refUnit(t[k + 1]) ? [v + refVal(t[k + 1])!, 2] : [v, 1];
}
export function refNumbersRead(t: readonly string[], joiner: string, used?: number[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < t.length) {
    const m = /^(\d{1,4})(?:st|nd|rd|th)$/.exec(t[i]);
    if (m) { out.push(m[1]); used?.push(1); i += 1; continue; }
    if (refVal(t[i]) === undefined) { out.push(t[i]); used?.push(1); i += 1; continue; }
    const parts: string[] = [];
    let c = i;
    let tensOpen = false;
    while (c < t.length && c - i < 16) {
      const w = t[c];
      const v = refVal(w);
      const last = parts.length ? +parts[parts.length - 1] : -1;
      if (v !== undefined) {
        if (tensOpen && v >= 1 && v <= 9) { parts[parts.length - 1] = String(last + v); tensOpen = false; }
        else { parts.push(String(v)); tensOpen = refIsTens(w); }
        c += 1;
      } else if ((w === 'hundred' && last >= 1 && last <= 99) || (w === 'thousand' && last >= 1 && last <= 999)) {
        let sum = last * (w === 'hundred' ? 100 : 1000);
        c += 1;
        if (t[c] === 'and' && refSmallAt(t, c + 1)) c += 1;
        let r = refSmallAt(t, c);
        if (w === 'thousand' && r && r[0] <= 9 && t[c + r[1]] === 'hundred') {
          sum += r[0] * 100;
          c += r[1] + 1;
          if (t[c] === 'and' && refSmallAt(t, c + 1)) c += 1;
          r = refSmallAt(t, c);
        }
        if (r) { sum += r[0]; c += r[1]; }
        parts[parts.length - 1] = String(sum);
        tensOpen = false;
      } else if (w === 'oh' && last >= 10 && SMALL[t[c + 1]] !== undefined && refUnit(t[c + 1])) {
        parts.push('0' + SMALL[t[c + 1]]);
        c += 2;
        tensOpen = false;
      } else break;
    }
    out.push(parts.join(joiner));
    used?.push(c - i);
    i = c;
  }
  return out;
}
const refNumberWords = (words: string) => refNumbersRead(words.split(' '), '').join(' ');
/** Words of the text, cut again where ASCII digits meet letters (not in "17th"), numbers in words read, a spoken phrase joined by "~". */
function refDateWords(b: string, raw = false): string {
  const tokens: string[] = [];
  for (const w of wordsOf(b).split(' ')) {
    if (!/[0-9]/.test(w) || /^[0-9]+$/.test(w) || /^[0-9]{1,4}(?:st|nd|rd|th)$/.test(w)) { tokens.push(w); continue; }
    let cur = '';
    let prevKind = '';
    for (const ch of w) {
      const kind = /[0-9]/.test(ch) ? 'd' : /\p{L}/u.test(ch) ? 'l' : 'o';
      if (cur && ((prevKind === 'd' && kind === 'l') || (prevKind === 'l' && kind === 'd'))) { tokens.push(cur); cur = ''; }
      cur += ch;
      prevKind = kind;
    }
    tokens.push(cur);
  }
  return raw ? tokens.join(' ') : refNumbersRead(tokens, '~').join(' ');
}
/** refDateWords per token as written, with a test that a match of the result starts at the first word of a token and ends at the last. */
function refDateWordsEdged(b: string): { dw: string; ok: (from: number, to: number) => boolean } {
  const tokens: string[] = [], tok: number[] = [];
  refTokenSpans(b).forEach(([x, y], ti) => {
    for (const w of refDateWords(b.slice(x, y), true).split(' ')) if (w) { tokens.push(w); tok.push(ti); }
  });
  const used: number[] = [];
  const out = refNumbersRead(tokens, '~', used);
  const first: number[] = [], last: number[] = [];
  let at = 0;
  for (const u of used) { first.push(at); at += u; last.push(at - 1); }
  const dw = out.join(' ');
  const wordAt: number[] = [];
  let w = 0;
  for (let k = 0; k <= dw.length; k++) { wordAt.push(w); if (dw[k] === ' ') w++; }
  const ok = (from: number, to: number) => {
    const fi = first[wordAt[from]], li = last[wordAt[Math.max(from, to - 1)]];
    return (fi === 0 || tok[fi - 1] !== tok[fi]) && (li === tokens.length - 1 || tok[li + 1] !== tok[li]);
  };
  return { dw, ok };
}
const REF_MON = Object.keys(MONTHS).sort((a, c) => c.length - a.length).join('|');
const REF_Y = '(\\d{4}|\\d{2}~\\d{2}|\\d{2})';
const refYear = (y: string) => +y.split('~').join('');
function refDatesInWords(b: string, add: (y: number, m: number, d: number) => void, centuries: (n: number) => number[]): void {
  // Block 2026-12-08 (S18, lane C): Cyrillic month names come folded by base; each folded spelling is read as its Latin one.
  let latin = b;
  ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'].forEach((w, i) => { latin = latin.replaceAll(base(w), ['yanvarya', 'fevralya', 'marta', 'aprelya', 'maya', 'iyunya', 'iyulya', 'avgusta', 'sentyabrya', 'oktyabrya', 'noyabrya', 'dekabrya'][i]); });
  const { dw, ok } = refDateWordsEdged(latin);
  const all = (re: RegExp) => refEdgeMatches(re, dw, ok);
  for (const x of all(new RegExp(`(?<![\\p{L}\\p{N}~])(${REF_MON}) (?:the )?(\\d{1,2})[ ~](?:in |of )?${REF_Y}(?![\\p{N}~])`, 'gu'))) for (const y of centuries(refYear(x[3]))) add(y, MONTHS[x[1]], +x[2]);
  for (const x of all(new RegExp(`(?<![\\p{N}~])(\\d{1,2}) (?:de |of |day of )?(${REF_MON}) (?:in |de |of )?${REF_Y}(?![\\p{N}~])`, 'gu'))) for (const y of centuries(refYear(x[3]))) add(y, MONTHS[x[2]], +x[1]);
  for (const x of all(new RegExp(`(?<![\\p{N}~])(\\d{4}|\\d{2}~\\d{2}) (${REF_MON}) (?:the )?(\\d{1,2})(?![\\p{N}~])`, 'gu'))) add(refYear(x[1]), MONTHS[x[2]], +x[3]);
  // Block 2026-12-08 (S4): year, day, month.
  for (const x of all(new RegExp(`(?<![\\p{N}~])(\\d{4}|\\d{2}~\\d{2}) (?:the )?(\\d{1,2}) (?:of |day of )?(${REF_MON})(?![\\p{L}\\p{N}])`, 'gu'))) add(refYear(x[1]), MONTHS[x[3]], +x[2]);
  for (const x of all(/(?<![\p{N}~])(\d{1,2})~(\d{1,2})~(\d{4}|\d{2}~\d{2})(?![\p{N}~])/gu)) { add(refYear(x[3]), +x[2], +x[1]); add(refYear(x[3]), +x[1], +x[2]); }
  // Block 2026-12-08 (S3, S4): three numbers with only separators between them, the Korean year and month marks allowed.
  for (const x of all(/(?<![\p{N}~])(\d{4}|\d{2}) (?:년 )?(\d{1,2}) (?:월 )?(\d{1,2})(?![\p{N}~])/gu)) for (const y of centuries(+x[1])) add(y, +x[2], +x[3]);
  // Block 2026-12-08 (A1, S3, from the sweep rerun): a month name with the day and year run together, then lone words of 6 or 8 digits.
  for (const x of all(new RegExp(`(?<![\\p{L}\\p{N}~])(${REF_MON}) ([0-9]{1,2})([0-9]{4})(?![\\p{N}~])`, 'gu'))) add(+x[3], MONTHS[x[1]], +x[2]);
  let wpos = 0;
  for (const w of dw.split(' ')) {
    const whole = ok(wpos, wpos + w.length);
    wpos += w.length + 1;
    if (!/^[0-9]+$/.test(w) || !whole) continue;
    const two = (k: number) => +w.slice(k, k + 2);
    if (w.length === 6) {
      for (const y of centuries(two(4))) add(y, two(2), two(0));
      for (const y of centuries(two(4))) add(y, two(0), two(2));
      for (const y of centuries(two(0))) add(y, two(2), two(4));
    } else if (w.length === 8) {
      add(+w.slice(0, 4), two(4), two(6));
      add(+w.slice(4), two(2), two(0));
      add(+w.slice(4), two(0), two(2));
    }
  }
  for (const x of all(/(?<![\p{N}~])(\d{1,2}) (\d{1,2}) (\d{4}|\d{2})(?![\p{N}~])/gu)) { for (const y of centuries(+x[3])) add(y, +x[2], +x[1]); for (const y of centuries(+x[3])) add(y, +x[1], +x[2]); }
  // Block 2026-12-08 (S18, lane C): Roman months, Han numerals with 十, Japanese eras.
  const roman = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];
  const toks = dw.split(' ');
  const tokAt: number[] = [];
  toks.reduce((p, t) => { tokAt.push(p); return p + t.length + 1; }, 0);
  for (let i = 0; i + 2 < toks.length; i++) {
    const m = roman.indexOf(toks[i + 1]) + 1;
    if (!m || !ok(tokAt[i], tokAt[i + 2] + toks[i + 2].length)) continue;
    const [p, q] = [toks[i], toks[i + 2]];
    if (/^[0-9]{1,2}$/.test(p) && /^[0-9]{4}$/.test(q)) add(+q, m, +p);
    if (/^[0-9]{4}$/.test(p) && /^[0-9]{1,2}$/.test(q)) add(+p, m, +q);
  }
  const hanN = (x: string): number => {
    if (x === '元') return 1;
    const v = [...x].map(c => (c === '十' ? '十' : /[0-9]/.test(c) ? c : KANJI_DIGIT[c]));
    const k = v.indexOf('十');
    if (k < 0) return +v.join('');
    return (k === 0 ? 1 : +v[0]) * 10 + (k === v.length - 1 ? 0 : +v[k + 1]);
  };
  const hb = latin;
  const hAll = (re: RegExp) => refEdgeMatches(re, hb, (i, j) => refAtEdges(hb, i, j));
  for (const x of hAll(/([〇零一二三四五六七八九0-9]{4})\s{0,2}年\s{0,2}([〇零一二三四五六七八九十0-9]{1,3})\s{0,2}月\s{0,2}([〇零一二三四五六七八九十0-9]{1,3})/gu)) add(hanN(x[1]), hanN(x[2]), hanN(x[3]));
  for (const x of hAll(/(令和|平成|昭和)\s{0,2}(元|[〇零一二三四五六七八九十0-9]{1,3})\s{0,2}年\s{0,2}([〇零一二三四五六七八九十0-9]{1,3})\s{0,2}月\s{0,2}([〇零一二三四五六七八九十0-9]{1,3})/gu)) add({ '令和': 2018, '平成': 1988, '昭和': 1925 }[x[1]]! + hanN(x[2]), hanN(x[3]), hanN(x[4]));
}
function refMonthDaysInWords(b: string, out: Array<{ m: number; d: number }>): void {
  const { dw, ok } = refDateWordsEdged(b);
  for (const x of refEdgeMatches(new RegExp(`(?<![\\p{L}\\p{N}~])(${REF_MON}) (?:the )?(\\d{1,2})(?![\\p{N}~])`, 'gu'), dw, ok)) out.push({ m: MONTHS[x[1]], d: +x[2] });
  for (const x of refEdgeMatches(new RegExp(`(?<![\\p{N}~])(\\d{1,2}) (?:de |of |day of )?(${REF_MON})(?![\\p{L}\\p{N}])`, 'gu'), dw, ok)) out.push({ m: MONTHS[x[2]], d: +x[1] });
}
/** A text or password item of 8 letters and digits or more, read with numbers in words as digits, when that reading has a digit. */
const REF_NUMBER_WORDS = new WeakMap<object, { words: string; core?: string } | null>();
function refNumberWordsOf(n: Needle): { words: string; core?: string } | null {
  if (REF_NUMBER_WORDS.has(n)) return REF_NUMBER_WORDS.get(n)!;
  let r: { words: string; core?: string } | null = null;
  if ((n.kind === 'text' || n.kind === 'password') && n.words && alnumOf(n.words).length >= 8) {
    const words = refNumberWords(n.words);
    if (/[0-9]/.test(words)) {
      const core = coreOf(words);
      r = { words, core: core !== words && (core.split(' ').length >= 2 || core.length >= 6) ? core : undefined };
    }
  }
  REF_NUMBER_WORDS.set(n, r);
  return r;
}
// ---------- end of Block 2026-12-08 (A1 to A3) ----------

const BIRTH_HINT = /\b(birthday|bday|b day|born|birth|dob|cumpleanos|nacimiento|anniversaire|naissance|geburtstag|geboren)\b/;

/** Day and month with no year ("March 14", "14 March", "03/14", "14.03."). */
function monthDaysIn(b: string): Array<{ m: number; d: number }> {
  const out: Array<{ m: number; d: number }> = [];
  const monthRe = Object.keys(MONTHS).sort((a, c) => c.length - a.length).join('|');
  for (const x of b.matchAll(new RegExp(`\\b(${monthRe})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'g'))) out.push({ m: MONTHS[x[1]], d: +x[2] });
  for (const x of b.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th|er|o|\\.)?\\s+(?:of\\s+|de\\s+)?(${monthRe})\\b`, 'g'))) out.push({ m: MONTHS[x[2]], d: +x[1] });
  for (const x of b.matchAll(/(?<![\d/.-])(\d{1,2})\s*[/.-]\s*(\d{1,2})(?![\d/.-]*\d{2,4})/g)) { out.push({ m: +x[1], d: +x[2] }); out.push({ m: +x[2], d: +x[1] }); }
  refMonthDaysInWords(b, out);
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
  // From the second Shrugbit Guard red-team: escapes, quoted-printable, character codes and base32, all of which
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
 * The decodings here once called Node's Buffer, which a browser page does not have: there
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

// Control 215 review, second reading of the street, email-as-text and two-digit number words rules of src/chest/match.ts.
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
      const unit = next === undefined ? undefined : refDigitAt(words, i + 1);
      if (unit !== undefined && unit !== '0' && next.length > 2 && unit.length === 1) { digitsSoFar.push(String(REF_TENS[w] + Number(unit))); i += 2; } else { digitsSoFar.push(String(REF_TENS[w])); i++; }
      sawTwoDigitWord = true; doubling = 1; continue;
    }
    const dw = refDigitAt(words, i);
    const d = dw !== undefined ? dw : (refAllDigits(w) ? w : null);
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
      let amounts = amountsIn(b, false);
      if (!amounts.length) amounts = amountsIn(b);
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
      // first number alone kept "4b 19", so the street address said without the flat was not recognised.
      const isNum = (x: string) => /^\d+[a-z]?$/.test(x);
      let num = w.findIndex((x, i) => isNum(x) && w[i + 1] !== undefined && !isNum(w[i + 1]));
      if (num < 0) num = w.findIndex(isNum);
      if (num >= 0 && w[num + 1]) n.words = `${w[num]} ${w[num + 1]}`;
      else n.words = w.slice(0, 3).join(' ');
      // Block 2026-12-08 (S9): the street, its type and the number, when a street type follows the street name.
      if (num >= 0 && w[num + 1] && w[num + 2] !== undefined && REF_STREET_TYPES[w[num + 2]] !== undefined) n.after = [w[num + 1], w[num + 2], w[num]].join(' ');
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
      // A text item said without its bracketed part: a note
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

// Control 215, the rules of src/chest/match.ts read a SECOND time, deliberately written another way (plain loops over windows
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
  cued?: Array<{ run: string; before: string; far?: string }>;
  cued1029?: Array<{ run: string; before: string }>;
}

/**
 * Leading or trailing digits give a value away only when the text says so right there: "my pay starts with 184", "last four
 * of my social: 3456". The first version took any matching run anywhere and a cue word anywhere, so a reply listing
 * notes was stopped when a random note id held "162" and another note said "starts next week"; it was stopped only in the
 * vault whose salary began 162,300, so an app could learn the first digits by watching which listings were refused (found
 * by the connection simulator's twin vaults). Now a run counts only if no letter or digit touches it (never
 * inside an id or a word) and the cue is in the 48 characters before it, or, for spoken digits, the 6 words before.
 */
function cuedRuns(s: Streams): Array<{ run: string; before: string; far?: string }> {
  if (s.cued) return s.cued;
  const out: Array<{ run: string; before: string; far?: string }> = [];
  // Block 2026-12-08: the count of a hint, with up to three separators before it, becomes blanks of the
  // same length ("last-4: 3345"), so windows are measured on the text as written; digits after x's are one more run with the x's kept.
  let t = s.b;
  for (const w of ['last', 'first', 'final', 'ending', 'ends', 'tail', 'starts', 'start', 'starting', 'begins', 'begin', 'leading']) {
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${w}([^\\p{L}\\p{N}]{0,3})(4|four)(digit|digits)?(?![\\p{L}\\p{N}])`, 'gu'), (_m, sep: string, c: string, dg?: string) => w + ' '.repeat(sep.length + c.length + (dg ?? '').length));
  }
  const RUN = /(?<![\p{L}\p{N}])\d(?:[\s\-.,/_()·•'"#*+:]{0,3}\d)*(?![\p{L}\p{N}])/gu;
  const push = (run: string, i: number) => out.push({ run: run.replace(/\D/g, ''), before: t.slice(Math.max(0, i - 48), i), far: t.slice(Math.max(0, i - 96), i) });
  // These cues never read digits across a comma; the runs are taken on a copy with every comma blanked to NUL.
  const tc = t.replace(/,/g, '\u0000');
  for (const m of tc.matchAll(RUN)) push(m[0], m.index!);
  for (let i = 0; i < tc.length; i++) {
    if (tc[i] !== 'x' || (i > 0 && /[\p{L}\p{N}]/u.test(tc[i - 1]))) continue;
    let j = i;
    while (j < tc.length && tc[j] === 'x' && j - i < 48) j++;
    if (j < tc.length && /\d/.test(tc[j]) && j - i <= 48) {
      const tail = new RegExp(RUN.source.replace('(?<![\\p{L}\\p{N}])', ''), 'uy');
      tail.lastIndex = j;
      const m = tail.exec(tc);
      if (m) push(m[0], j);
    }
    i = j - 1;
  }
  // Spoken digits ("three four five six"), with the six words before the run.
  let run = '', start = -1, repeat = 1;
  const flush = (end: number) => { if (run.length >= 4) out.push({ run, before: s.tokens.slice(Math.max(0, start - 6), start).join(' ') }); run = ''; start = -1; repeat = 1; void end; };
  s.tokens.forEach((w, i) => {
    if (REPEAT[w]) { repeat = REPEAT[w]; return; }
    const d = refDigitAt(s.tokens, i) ?? (/^\d+$/.test(w) ? w : null);
    if (d === null) { flush(i); return; }
    if (start < 0) start = i;
    run += d.repeat(d.length === 1 ? repeat : 1);
    repeat = 1;
  });
  flush(s.tokens.length);
  s.cued = out;
  return out;
}

// Block 2026-12-08 (S14, lane C): numbers in words, whole parts of decimals, hex and canonical Roman numerals, as digit runs.
function refOtherNumbers(b: string): string[] {
  const res: string[] = [];
  // Each reading at token edges.
  const wordsOnly = refEdgeWords(b).map(t => (/^[0-9]+$/.test(t) ? '|' : t));
  for (const n of wordAmounts(wordsOnly)) if (n >= 1000 && n % 1 === 0) res.push(`${n}`);
  for (const m of b.matchAll(/(?<![0-9.,])([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)\.[0-9]{1,4}(?![0-9.,])/g)) if (refAtEdges(b, m.index!, m.index! + m[0].length)) res.push(m[1].split(',').join(''));
  for (const m of b.matchAll(/(?<![\p{L}\p{N}])0x([0-9a-f]{2,8})(?![\p{L}\p{N}])/gu)) if (refAtEdges(b, m.index!, m.index! + m[0].length)) res.push(`${Number('0x' + m[1])}`);
  const romans: Array<[string, number]> = [['cm', 900], ['cd', 400], ['xc', 90], ['xl', 40], ['ix', 9], ['iv', 4], ['m', 1000], ['d', 500], ['c', 100], ['l', 50], ['x', 10], ['v', 5], ['i', 1]];
  for (const t of refTokenSpans(b).map(([x, y]) => b.slice(x, y))) {
    if (t.length < 5 || t.length > 16 || !/^[mdclxvi]+$/.test(t)) continue;
    let rest = t, v = 0;
    while (rest) { const p = romans.find(([k]) => rest.startsWith(k))!; v += p[1]; rest = rest.slice(p[0].length); }
    // Canonical only: written back the standard way (with up to four M), it must be the same letters.
    let back = 'm'.repeat(Math.floor(v / 1000)), r = v % 1000;
    for (const [k, n] of [...romans].filter(([k]) => k !== 'm').sort((p, q) => q[1] - p[1])) while (r >= n) { back += k; r -= n; }
    if (back === t && v < 5000) res.push(`${v}`);
  }
  return res;
}

function streamsOf(text: string): Streams {
  const b = base(text);
  const words = wordsOf(b);
  const tokens = words.split(' ');
  const spoken = spokenDigitRuns(tokens);
  const runs = [...digitRuns(b), ...spoken, ...refSpokenNumbers(tokens), ...refOtherNumbers(b)];
  return { b, alnum: alnumOf(b), words, runs, runsLoose: [...runs, ...digitishRuns(b)], amounts: null, dates: null, tokens };
}

const hasWord = (hay: string, needle: string) => ` ${hay} `.includes(` ${needle} `);

/**
 * Machine codes in a reply (hashes, ids) are long runs of 0-9 and a-f. Read as one stream with the separators gone, two of them
 * side by side ("...260d4" then "b19cc8...") spelled "4b19", the short piece Shrugbit kept of an address, so a reply was withheld
 * in the vault that held that address and not in its twin: an answer that depended on the secret. A piece shorter than 12 letters and digits is no longer looked for inside a run of 16 or more such
 * characters; a longer piece still is, everywhere (12 given characters by chance in a 64-character hash: about 1 in 5 * 10^12),
 * digits are still found in digit runs, and hex that decodes to text is still decoded and checked (decodings).
 */
const HEX_RUN = /[0-9a-f]{16,}/g;
const inAlnum = (s: Streams, x: string) => (x.length >= 12 ? s.alnum : (s.alnumNoHex ??= s.alnum.replace(HEX_RUN, '|'))).includes(x);
// A masked form ("***-**-6789") is a cue too; asterisks sit outside word boundaries, so they are matched on their own.
const TAIL_HINT = /\b(last|ending|ends|end|final|tail|xxx+)\b|\*{3,}/;
const HEAD_HINT = /\b(starts?|starting|begins?|beginning|first|leading|prefix|opens with)\b/;
// Block 2026-12-08 (S2): a mask right before the digits, and a hint naming the digits up to 96 characters away (the spoken runs use their words).
const refMaskEnd = (x: string) => /(?:[∙▪○⋯×•●∗◦…*·]{1,48}|##{1,47}|\.\.\.{1,46}|(?:^|[^\p{L}\p{N}])xx{1,47})[\s\-./]{0,2}$/u.test(x);
const refTail = (x: { before: string; far?: string }) => TAIL_HINT.test(x.before) || refMaskEnd(x.before) || /\b(last|final|ending)\s{1,3}((4|four)\s{1,2})?(digits?|numbers?)\b/.test(x.far ?? x.before);
const refHead = (x: { before: string; far?: string }) => HEAD_HINT.test(x.before) || /\b(first|leading|starting)\s{1,3}((4|four)\s{1,2})?(digits?|numbers?)\b/.test(x.far ?? x.before);

/** The cued runs of 1029a16 as they were: digits joined across commas on the text as written, with 1029a16's hints. */
function refCued1029(s: Streams): Array<{ run: string; before: string }> {
  if (!s.cued1029) {
    s.cued1029 = [];
    for (const m of s.b.matchAll(/(?<![\p{L}\p{N}])\d(?:[\s\-.,/_()·•'"#*+:]{0,3}\d)*(?![\p{L}\p{N}])/gu)) s.cued1029.push({ run: m[0].replace(/\D/g, ''), before: s.b.slice(Math.max(0, m.index - 48), m.index) });
  }
  return s.cued1029;
}
function matchStreams(s: Streams, n: Needle): string | null {
  if (n.digits) {
    const v = n.digits.value;
    const rv = reverse(v);
    // For money, cents end a number: "$1,845.00" is 1845, not the digits 184500.
    if (n.kind === 'money' && !s.moneyRuns) { const mb = s.b.replace(/[.,](\d{2})(?!\d)/g, ' x $1'); s.moneyRuns = [...digitRuns(mb), ...spokenDigitRuns(wordsOf(mb).split(' ')), ...digitishRuns(mb, 0.5, true)]; } // Block 2026-12-08 (S7)
    const runs = n.kind === 'money' ? s.moneyRuns! : s.runsLoose;
    for (const r of runs) {
      if (n.digits.exact ? r === v || r === rv : r.includes(v) || r.includes(rv)) return 'digits';
    }
    if (n.digitsAlt?.some(x => s.runsLoose.some(r => r.includes(x) || r.includes(reverse(x))))) return 'digits (national form)';
    // The same digits hidden in letters-and-digits text with no separators left.
    if (!n.digits.exact && (inAlnum(s, v) || inAlnum(s, rv))) return 'digits';
  }
  if (n.tail && (cuedRuns(s).some(x => x.run === n.tail && refTail(x)) || refCued1029(s).some(x => x.run === n.tail && TAIL_HINT.test(x.before)))) return 'last digits';
  if (n.head && (cuedRuns(s).some(x => x.run === n.head && refHead(x)) || refCued1029(s).some(x => x.run === n.head && HEAD_HINT.test(x.before)))) return 'first digits';
  if (n.alnum) {
    const a = n.alnum;
    if (inAlnum(s, a)) return 'letters';
    if (a.length >= 8) {
      if (s.alnum.includes(reverse(a))) return 'reversed';
      if (/[a-z]/.test(a) && s.alnum.includes(rot13(a))) return 'rot13';
      s.leetI ??= leet(s.alnum);
      s.leetL ??= leet(s.alnum, 'l');
      if (s.leetI.includes(a) || s.leetL.includes(a)) return 'leetspeak';
      // Block 2026-12-08 (S11): the value's own digits read as letters too, for a value with a digit and 5 letters or more.
      let letters = 0;
      for (const ch of a) if (/\p{L}/u.test(ch)) letters++;
      // A run of whole tokens as written whose letters and digits, read as letters, are the value's, that
      // is not the value itself and has a letter.
      if (/[0-9]/.test(a) && letters >= 5) {
        const toks = refTokenSpans(s.b).map(([x, y]) => alnumOf(s.b.slice(x, y))).filter(t => t.length > 0);
        for (let i = 0; i < toks.length; i++) {
          let run = '';
          for (let j = i; j < toks.length && run.length < a.length; j++) {
            run += toks[j];
            if (run.length === a.length && run !== a && /\p{L}/u.test(run) && (leet(run) === leet(a) || leet(run, 'l') === leet(a, 'l'))) return 'leetspeak';
          }
        }
      }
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
    {
      const nw = refNumberWordsOf(n);
      if (nw) {
        const tw = refNumberWords(s.words);
        if (hasWord(tw, nw.words)) return 'words (numbers either way)';
        if (nw.core && hasWord(coreOf(tw), nw.core)) return 'content words (numbers either way)';
      }
    }
    if (n.kind === 'email') {
      const deobf = s.words.replace(/\b(at)\b/g, ' ').replace(/\b(dot)\b/g, ' ');
      if (alnumOf(deobf).includes(n.alnum ?? '')) return 'obfuscated email';
    }
  }
  // Block 2026-12-08 (S8): every email item, with plus tags dropped and the words "at" and "dot" removed, read word by word.
  if (n.kind === 'email' && n.alnum) {
    const untagged = s.b.replace(/\+[\p{L}\p{N}._-]{1,64}(?=@|[\s[(~-]{1,3}at(?![\p{L}\p{N}]))/gu, '');
    const kept = wordsOf(untagged).split(' ').filter(w => w !== 'at' && w !== 'dot');
    if (kept.join('').includes(n.alnum)) return 'obfuscated email';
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
    // fifteen homes, and with a house number one. Run together, some are all 0-9 and a-f ("b11bb"): not looked
    // for inside machine codes, as every short piece (inAlnum).
    if (hasWord(s.words, n.postcode) || inAlnum(s, n.postcode.replace(' ', ''))) return 'postal code';
  }
  // Block 2026-12-08 (S9): the house number in words, and the number after the street.
  if (n.kind === 'address' && n.words) {
    const abbr = s.words.split(' ').map(x => (ADDRESS_ABBR[x] === undefined ? x : ADDRESS_ABBR[x])).join(' ');
    const spoken = refNumberWords(abbr);
    if (hasWord(spoken, refNumberWords(n.words))) return 'address (number in words)';
    if (n.after !== undefined && (hasWord(abbr, n.after) || hasWord(spoken, refNumberWords(n.after)))) return 'address (number after the street)';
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
  // Block 2026-12-08 (S12): the text with comments, then tags, cut out and nothing put back, read as a third stream.
  let bare = text;
  if (bare.indexOf('<') >= 0) {
    bare = bare.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
    bare = bare.replace(/<\/?[A-Za-z][^<>]{0,200}>/g, '');
  }
  const s3 = bare === text ? null : streamsOf(bare);
  const hits: Hit[] = [];
  for (const n of needles) {
    const plain = matchStreams(s, n);
    if (plain) { hits.push({ item: n.item, how: plain }); continue; }
    const spoken = s2 ? matchStreams(s2, n) : null;
    if (spoken) { hits.push({ item: n.item, how: `${spoken} (digits as words)` }); continue; }
    const marked = s3 ? matchStreams(s3, n) : null;
    if (marked) hits.push({ item: n.item, how: `${marked} (markup removed)` });
  }
  if (depth < 3) {
    const seen = new Set(hits.map(h => h.item));
    for (const d of decodings(text)) {
      for (const h of findChest(d, needles.filter(n => !seen.has(n.item)), depth + 1)) { hits.push({ item: h.item, how: `encoded ${h.how}` }); seen.add(h.item); }
    }
  }
  return hits;
}
