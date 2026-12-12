/**
 * Plain LABELLED secrets that the owner could file into an everyday area,
 * because no rule marked them secret. Each was found one phrase at a time before ("Seed phrase is" held, "Seed words:" did not; "Credit card
 * number" held, "Card number" did not; "Safe combination 58-20" held, "Safe 58-20" did not). Here they are one table of labels, each with the
 * shape its value must have:
 *
 * - a card, bank account, sort code, IBAN, card ending, routing number: a run of digit groups (spaced, dashed, dotted, in parts, spoken);
 * - an ID document (passport, travel document, document, national insurance, driving licence, licence, ID, identity, tax ID): a run of
 * letter and digit groups, the digits written or spoken ("M Q seven three nine...");
 * - a key (private, encryption, decryption, master, signing, wallet, root, SSH, PGP, recovery, backup, secret): a key-like value;
 * - a seed (seed words, recovery words, mnemonic, backup phrase, wallet seed, recovery seed, seed): a list of plain words, numbered,
 * comma-, space- or hyphen-joined;
 * - a password word with a leet value before or after it on the same sentence ("Use C0baltHarb0r44 as the wifi password.");
 * - a combination whose only cue is a lock word or "code is": spelled with number words, two groups or one group next to the lock word.
 *
 * A label alone is never enough ("the door code is on the fridge", "our account manager", "a card game", "the private key is never shared"):
 * the value must have its shape. Every finding is a secret, so this only makes a sentence stricter; nothing another rule holds is let go.
 * Every repetition is bounded; each label is read once, with a value read of at most VALUE_CHARS characters.
 */
import type { Detection } from './silo.js';
import { passwordLike } from './credential-shapes.js';

const hit = (start: number, end: number, reason: string, sub = 'account', silo: Detection['silo'] = 'identity'): Detection => ({ start, end, silo, sub, reason, secret: true });

const SP = '[ \\t]{1,2}';
const NUM = `(?:${SP}(?:number|no\\.?|num|nr|#))`;

type Value = 'digits' | 'key' | 'words';
interface Row { reason: string; sub: string; silo?: Detection['silo']; ni?: boolean; label: string; value: Value; minDigits?: number; maxDigits?: number; minAlnum?: number; minWords?: number; unmarkedWords?: number; longGap?: boolean }

/** The one table: a label and the shape of the value that must follow it. A longer label sits before a shorter one it starts with. */
export const LABELS: Row[] = [
  { reason: 'card ending', silo: 'money', sub: 'spending', value: 'digits', minDigits: 3, maxDigits: 6,
    label: `(?:cards?|accounts?|acct|mastercard|visa|amex|maestro)${SP}(?:ending|ends|that ends)(?:${SP}(?:in|with))?` },
  { reason: 'card number', silo: 'money', sub: 'spending', value: 'digits', minDigits: 12, maxDigits: 19,
    label: `(?:(?:credit|debit|bank|payment|visa|mastercard|amex)${SP})?cards?${NUM}?` },
  { reason: 'account number', silo: 'money', sub: 'savings', value: 'digits', minDigits: 6, maxDigits: 34,
    label: `(?:(?:bank|current|checking|savings|cheque|chequing|joint|business|building society)${SP})?(?:accounts?|acct|a/c)${NUM}?` },
  { reason: 'account number', silo: 'money', sub: 'savings', value: 'digits', minDigits: 6, maxDigits: 6, label: `sort${SP}code` },
  { reason: 'account number', silo: 'money', sub: 'savings', value: 'digits', minDigits: 9, maxDigits: 9, label: `(?:routing|aba)${NUM}` },
  { reason: 'account number', silo: 'money', sub: 'savings', value: 'digits', minDigits: 4, maxDigits: 34, minAlnum: 15, label: 'iban' },
  { reason: 'ID number', sub: 'ids', value: 'digits', minDigits: 4, maxDigits: 30, minAlnum: 6,
    label: `(?:(?:travel|identity|id)${SP}document${NUM}?|document${NUM}`
      + `|(?:driving|driver'?s?)${SP}licen[cs]e${NUM}?|licen[cs]e${NUM}|(?:national${SP})?(?:id|identity)(?:${SP}card)?${NUM}`
      + `|identity${SP}card|passport${NUM}?|tax${SP}(?:id|reference|number)|personal${SP}(?:id|identity)${SP}(?:number|code))` },
  // A national insurance number with a label, written any way; a look-alike with a prefix that is never issued (the form's example QQ 12 34 56 C)
  // stays open, as the unlabelled rule in silo.ts keeps it.
  { reason: 'ID number', sub: 'ids', value: 'digits', minDigits: 6, maxDigits: 6, minAlnum: 8, ni: true, label: `(?:national${SP}insurance${NUM}?|ni${NUM})` },
  { reason: 'private key', sub: 'account', value: 'key', longGap: true,
    label: `(?:private|encryption|decryption|master|signing|wallet|root|ssh|pgp|gpg|recovery|backup|secret)${SP}keys?` },
  { reason: 'recovery phrase', sub: 'account', value: 'words', minWords: 4, longGap: true,
    label: `(?:seed${SP}(?:words?|phrase)|recovery${SP}(?:words?|seed|phrase)|mnemonic(?:${SP}(?:words?|phrase|seed))?|backup${SP}(?:words?|phrase|seed)|wallet${SP}(?:seed|words?|phrase|recovery${SP}(?:words?|phrase)))` },
  // "seed" alone is also a garden seed: only right before its value, and six words or more.
  { reason: 'recovery phrase', sub: 'account', value: 'words', minWords: 6, label: 'seed' },
];
/**
 * and its review fix: seed word lists with no mark after the cue ("Recovery words hazel river..."). A SEPARATE pass, one pattern per
 * label, whose findings are added to those of LABELS above: the table above is unchanged, so a longer new label ("seed backup") can never take
 * the text an old label ("backup words") matched (a pattern's matches do not overlap). Six plain words are enough with no mark after the cue;
 * "word list" and "write down" also start everyday lists, so they need six words even with a mark.
 */
const SEED_CUE = (label: string): Row => ({ reason: 'recovery phrase', sub: 'account', value: 'words', minWords: 4, unmarkedWords: 6, longGap: true, label });
export const EXTRA_LABELS: Row[] = [
  ...[`seed${SP}(?:words?|phrase)`, `recovery${SP}(?:words?|seed|phrase)`, `mnemonic(?:${SP}(?:words?|phrase|seed))?`, `backup${SP}(?:words?|phrase|seed)`,
    `wallet${SP}(?:seed|words?|phrase)`, `wallet${SP}recovery${SP}(?:words?|phrase)`, `seed${SP}backup`, `recovery${SP}key${SP}words?`,
    `restore${SP}(?:words?|phrase|seed)`, `secret${SP}(?:words?|phrase)`, `passphrase${SP}words?`].map(SEED_CUE),
  { reason: 'recovery phrase', sub: 'account', value: 'words', minWords: 6, unmarkedWords: 6, longGap: true, label: `word${SP}list` },
  { reason: 'recovery phrase', sub: 'account', value: 'words', minWords: 6, unmarkedWords: 6, longGap: true, label: `write${SP}(?:these${SP})?down` },
];
// One pattern per row, each read over the whole text: a shorter label that matches first ("Debit card") never hides a longer one
// ("card ending") that starts inside it.
const LABEL_RES = LABELS.map(r => new RegExp(`(?<![\\p{L}\\p{N}])(?:${r.label})(?![\\p{L}\\p{N}])`, 'giu'));
const EXTRA_RES = EXTRA_LABELS.map(r => new RegExp(`(?<![\\p{L}\\p{N}])(?:${r.label})(?![\\p{L}\\p{N}])`, 'giu'));

// Right after the label: a copula or a mark. Or (longGap and digit rows) up to 30 characters of other words, then one of them.
// A short note in brackets may sit after the label ("Seed words (12):"); the mark may be a question mark or a dash ("Wifi password?...").
const GAP_NEAR = /(?:[ \t]{0,2}\([^()\n]{1,24}\))?[ \t]{0,3}(?:(?:is|was|are|were|reads|:|=|#|\?|-|–|—)[ \t]{0,3})?["'“‘]?/iy;
const GAP_FAR = /[^\n.!?:=\d]{1,30}?(?:[ \t](?:is|was|are|were)(?![\p{L}])|[:=])[ \t]{0,3}["'“‘]?/iuy;
const VALUE_CHARS = 90;

const UNITS = ['zero', 'oh', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const TEENS = ['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
/** Digits a number word stands for: one for a unit, two for a teen or a ten. */
function wordDigits(w: string): number {
  const l = w.toLowerCase();
  return UNITS.includes(l) ? 1 : TEENS.includes(l) || TENS.includes(l) ? 2 : 0;
}

interface Run { end: number; digits: number; alnum: number; groups: string[]; raw: string; ends: number[]; digitsAt: number[]; alnumAt: number[] }
/**
 * A run of value groups from `from`: digit groups, letters-and-digits groups, groups of one to six capitals, number words; apart by
 * spaces, a dash, a slash, a comma, a dot with no space around it, or "and" / "then". At most VALUE_CHARS characters.
 */
function readRun(text: string, from: number): Run | null {
  const limit = Math.min(text.length, from + VALUE_CHARS);
  const tok = /[\p{L}\p{N}]{1,40}/uy;
  const sep = /(?:[ \t]{0,2}[-–—/,][ \t]{0,2}|\.(?=[\p{L}\p{N}])|[ \t]{1,2}(?:(?:and|then)[ \t]{1,2}){0,2})/iuy;
  let pos = from, end = -1, digits = 0, alnum = 0;
  const groups: string[] = [], ends: number[] = [], digitsAt: number[] = [], alnumAt: number[] = [];
  while (pos < limit) {
    tok.lastIndex = pos;
    const m = tok.exec(text);
    if (!m) break;
    const t = m[0];
    const nd = (t.match(/\p{Nd}/gu) ?? []).length;
    const wd = nd === 0 ? wordDigits(t) : 0;
    if (nd > 0 && /^[\p{L}\p{Nd}]+$/u.test(t)) { digits += nd; alnum += t.length; }
    else if (wd > 0) { digits += wd; alnum += wd; }
    else if (/^\p{Lu}{1,6}$/u.test(t) && groups.length < 30) { alnum += t.length; }
    else break;
    groups.push(t);
    end = pos + t.length;
    ends.push(end); digitsAt.push(digits); alnumAt.push(alnum);
    sep.lastIndex = end;
    const s = sep.exec(text);
    if (!s || s[0].length === 0) break;
    pos = sep.lastIndex;
  }
  if (end < 0 || digits === 0) return null;
  return { end, digits, alnum, groups, raw: text.slice(from, end), ends, digitsAt, alnumAt };
}

/** An amount, a date or a measure, not an account or an ID. */
function everydayRun(text: string, from: number, r: Run): boolean {
  if (/\d,\d{3}(?!\d)|\d\.\d{2}(?!\d)/.test(r.raw)) return true;
  if (/[$£€¥₹][ \t]?$/.test(text.slice(Math.max(0, from - 2), from))) return true;
  if (/^[ \t]{0,2}(?:%|percent|pounds?|dollars?|euros?|points?|pts|miles?|km|kg|minutes?|hours?|days?|years?)(?![\p{L}])/iu.test(text.slice(r.end, r.end + 12))) return true;
  const g = r.groups;
  // A year or a tax year ("2024", "2024/25"), not an account or an ID.
  if (/^(?:19|20)\d\d(?:[/-]\d\d)?$/.test(r.raw)) return true;
  if (g.length === 3 && g.every(x => /^\d+$/.test(x)) && ((g[0].length <= 2 && g[1].length <= 2 && g[2].length === 4) || (g[0].length === 4 && g[1].length <= 2 && g[2].length <= 2))) return true;
  return false;
}

/** A key's value: six or more characters, not an everyday word, with a digit, a symbol people put in keys, or twenty characters. */
function keyValue(text: string, from: number): number {
  const m = /[^\s"'”’]{6,200}/y;
  m.lastIndex = from;
  const r = m.exec(text);
  if (!r) return -1;
  const tok = r[0].replace(/[.,;:!?)\]*_`]+$/, '');
  if (tok.length < 6 || /^(?:https?:|www\.)/i.test(tok) || /^[$%<{(*`_[]/.test(tok) || /\.\.\.|…|XXXX/.test(tok)) return -1;
  const ok = /\p{L}|^[0-9a-f]+$/iu.test(tok) && (/\p{Nd}/u.test(tok) || /[!@#$%^&*_+=~?]/.test(tok) || tok.length >= 20);
  return ok && !/^\d+(?:[.,:/-]\d+)*$/.test(tok) ? from + tok.length : -1;
}

const STOP = new Set(['the', 'and', 'are', 'was', 'were', 'for', 'with', 'from', 'into', 'onto', 'about', 'after', 'before', 'under', 'over', 'this', 'that',
  'these', 'those', 'there', 'here', 'where', 'when', 'what', 'which', 'who', 'how', 'why', 'not', 'yes', 'all', 'some', 'any', 'none', 'its', 'his', 'her',
  'our', 'your', 'their', 'my', 'has', 'have', 'had', 'been', 'being', 'can', 'could', 'should', 'would', 'will', 'must', 'may', 'might', 'shall', 'did',
  'does', 'listed', 'written', 'stored', 'kept', 'saved', 'shown', 'printed', 'help', 'helps', 'never', 'always', 'also', 'still', 'then', 'than', 'but',
  'you', 'they', 'them', 'him', 'she', 'one', 'two', 'just', 'only', 'very', 'too', 'more', 'most', 'less', 'like', 'such', 'each', 'every', 'both', 'either',
  'neither', 'same', 'other', 'another', 'somewhere', 'nowhere', 'anywhere', 'safe', 'drawer', 'manual', 'book', 'paper', 'card', 'notebook', 'below', 'above']);
/** A list of plain words: three to twelve letters each, none a common word, optionally numbered, joined by spaces, commas or hyphens. */
function wordList(text: string, from: number, min: number): number {
  const limit = Math.min(text.length, from + 240);
  const word = /(?:\d{1,2}[.):]?[ \t]{1,2})?(\p{L}{3,12})(?![\p{L}\p{N}])/uy;
  const sep = /(?:[ \t]{0,2}[,;\-–][ \t]{0,2}|[ \t]{1,3})/y;
  let pos = from, count = 0, end = -1;
  while (pos < limit) {
    word.lastIndex = pos;
    const m = word.exec(text);
    if (!m || STOP.has(m[1].toLowerCase())) break;
    count++; end = word.lastIndex;
    sep.lastIndex = end;
    if (!sep.exec(text)) break;
    pos = sep.lastIndex;
  }
  return count >= min ? end : -1;
}

function valueEnd(text: string, from: number, row: Row, marked = true): number {
  if (row.value === 'key') return keyValue(text, from);
  // A list of words needs a mark after the label (":", "is", a dash), numbering, or twelve words: "Recovery seed company sells heirloom tomatoes" is a sentence.
  // A row of EXTRA_LABELS says how many unmarked words are enough (six); a longer sentence of that shape is held too, a stated cost.
  if (row.value === 'words') return wordList(text, from, marked || /^\d/.test(text.slice(from, from + 1)) ? row.minWords ?? 4 : row.unmarkedWords ?? 12);
  const full = readRun(text, from);
  if (!full) return -1;
  // The longest leading part of the run that has the label's shape: a card number followed by its expiry ("... 7654 09/28") is still a card.
  let k = full.groups.length - 1;
  while (k >= 0 && full.digitsAt[k] > (row.maxDigits ?? 64)) k--;
  if (k < 0 || full.digitsAt[k] < (row.minDigits ?? 1) || full.alnumAt[k] < (row.minAlnum ?? 0)) return -1;
  const r: Run = { ...full, end: full.ends[k], digits: full.digitsAt[k], alnum: full.alnumAt[k], groups: full.groups.slice(0, k + 1), raw: text.slice(from, full.ends[k]) };
  if (row.ni) {
    const letters = r.groups.filter(g => /^\p{L}+$/u.test(g)).join('').toUpperCase();
    if (!/^(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]/.test(letters)) return -1;
  }
  return everydayRun(text, from, r) ? -1 : r.end;
}

/** A label from the table, then (right after it, or after a few words and "is" or ":") a value of that label's shape. */
export function labelledValues(text: string, out: Detection[]): void {
  labelPass(text, LABELS, LABEL_RES, out);
  labelPass(text, EXTRA_LABELS, EXTRA_RES, out);
}
function labelPass(text: string, rows: Row[], res: RegExp[], out: Detection[]): void {
  for (let i = 0; i < rows.length; i++) for (const m of text.matchAll(res[i])) {
    const row = rows[i];
    const b = m.index! + m[0].length;
    let end = -1;
    GAP_NEAR.lastIndex = b;
    const g = GAP_NEAR.exec(text);
    if (g) end = valueEnd(text, GAP_NEAR.lastIndex, row, /[:=#?\-–—]|\b(?:is|was|are|were|reads)\b/i.test(g[0]));
    if (end < 0 && (row.longGap || row.value === 'digits') && row.label !== 'seed') {
      GAP_FAR.lastIndex = b;
      if (GAP_FAR.exec(text)) end = valueEnd(text, GAP_FAR.lastIndex, row);
    }
    if (end > 0) out.push(hit(m.index!, end, row.reason, row.sub, row.silo));
  }
}

const PW_WORD = /(?<![\p{L}\p{N}])(?:passwords?|passwd|passcodes?|passphrases?|pwd|pw)(?![\p{L}])/giu;
/** Leet: a password-like word with a digit for a letter (between letters) and digits in two places ("C0baltHarbor44"); one place is a name ("Argon2id"). */
const leet = (tok: string) => passwordLike(tok) && /\p{L}\p{Nd}{1,3}\p{L}/u.test(tok) && (tok.match(/\p{Nd}+/gu) ?? []).length >= 2;
/**
 * Leet with the digit at the front ("4mberFalcon41"): one to three digits, then a letter, and digits in a second place.
 * Not an ordinal ("3rdFloor22", "2ndRound10"). Read only where the stricter `leet` found nothing, so every earlier finding stays as it was.
 */
const leetEdge = (tok: string) => passwordLike(tok) && /^\p{Nd}{1,3}\p{L}/u.test(tok) && !/^\p{Nd}{1,3}(?:st|nd|rd|th|ST|ND|RD|TH)(?!\p{Ll})/u.test(tok) && (tok.match(/\p{Nd}+/gu) ?? []).length >= 2;
const leetAny = (tok: string) => leet(tok) || leetEdge(tok);
/**
 * A password word with a leet value, or a value with a symbol, BEFORE it in the same sentence ("Use C0baltHarb0r44 as the wifi password."),
 * or a leet value after it with other words between ("Password leet C0baltHarb0r49 here."). Up to 48 characters either side.
 */
export function passwordNearWord(text: string, out: Detection[]): void {
  for (const m of text.matchAll(PW_WORD)) nearWord(text, m.index!, m.index! + m[0].length, false, out);
  // A login word with a leet value before or after it ("Login 4mberFalcon41"); a plain user name ("Login: priya.k") is not leet.
  for (const m of text.matchAll(LOGIN_WORD)) nearWord(text, m.index!, m.index! + m[0].length, true, out);
  spelledAfterWord(text, out);
}
const LOGIN_WORD = /(?<![\p{L}\p{N}])(?:log-?ins?|logons?)(?![\p{L}])/giu;

/**
 * The rule above for one word at s..e. `login`: only leet values count. The first pass is the rule as it was before, unchanged;
 * the leading-digit leet is read only where that pass found nothing, so no finding of the old rule moves or shrinks.
 */
function nearWord(text: string, s: number, e: number, login: boolean, out: Detection[]): void {
  let back = text.slice(Math.max(0, s - 48), s);
  const cut = Math.max(back.lastIndexOf('\n'), back.search(/[.!?][ \t]+[^.!?]*$/));
  if (cut >= 0) back = back.slice(cut + 1);
  const backStart = s - back.length;
  const mark = /^[ \t]{0,3}[?:=—–-]/.exec(text.slice(e, e + 4))?.[0].length ?? 0;
  const fwd = text.slice(e + mark, e + mark + 48).split(/\n|[.!?](?:[ \t]|$)/)[0];
  const passes: Array<(raw: string) => boolean> = login ? [leetAny] : [leet, leetAny];
  let backDone = false, fwdDone = false;
  for (let p = 0; p < passes.length; p++) {
    const isLeet = passes[p];
    const first = !login && p === 0;
    if (!backDone) for (const w of back.matchAll(/\S+/g)) {
      const raw = w[0].replace(/^["'“‘(]+|["'”’),;:.]+$/g, '');
      // "Use X as the wifi password", not "the network is X and the password is...": no clause break between the value and the word.
      const between = back.slice(w.index! + w[0].length);
      if (passwordLike(raw) && (isLeet(raw) || (!login && /[!@#$%^&*_+=~?]/.test(raw))) && !/(?<![\p{L}])(?:and|but|or|is|was|are|while|whereas)(?![\p{L}])|[;,]/iu.test(between)) { out.push(hit(backStart + w.index!, e, 'password')); backDone = true; break; }
    }
    if (!fwdDone) for (const w of fwd.matchAll(/\S+/g)) {
      const raw = w[0].replace(/^["'“‘(]+|["'”’),;:.]+$/g, '');
      if (isLeet(raw) || (first && mark > 0 && w.index! <= 3 && passwordLike(raw))) { out.push(hit(s, e + mark + w.index! + w[0].length, 'password')); fwdDone = true; break; }
    }
  }
}

/**
 * A password spelled out one character at a time after a password word in the same sentence ("Password spelled C o p p e r
 * F o x here.", "password is B r o n z e 7 7"): five or more single letters or digits, apart by a space or a dot or dash. Any value counts,
 * with or without a digit: nobody spells an everyday word letter by letter after a password word.
 */
const SPELLED_AFTER = /(?<![\p{L}\p{N}])(?:passwords?|passwd|passcodes?|passphrases?|pwd|pw)(?![\p{L}])[^\n.!?]{0,40}?(?<![\p{L}\p{N}])(?:[\p{L}\p{N}](?:[ \t]{1,3}|[ \t]{0,2}[-.·][ \t]{0,2})){4,63}[\p{L}\p{N}](?![\p{L}\p{N}])/giu;
function spelledAfterWord(text: string, out: Detection[]): void {
  for (const m of text.matchAll(SPELLED_AFTER)) out.push(hit(m.index!, m.index! + m[0].length, 'password'));
}

// ---- combinations whose only cue is a lock word, or "code is" ----
const NUMW_CORE = `(?:${[...TENS.map(t => `${t}(?:-(?:${UNITS.slice(2).join('|')}))?`), ...TEENS, ...UNITS].join('|')})`;
const NUMW = `${NUMW_CORE}(?![\\p{L}])`;
const NUMW_ALL = new RegExp(`(?<![\\p{L}])${NUMW}`, 'giu');
const NUM_SEP = '(?:[ \\t]{0,2}[-,][ \\t]{0,2}|[ \\t]{1,2}(?:(?:then|dash)[ \\t]{1,2})?)';
const NUM_RUN = new RegExp(`(?<![\\p{L}])${NUMW}(?:${NUM_SEP}${NUMW}){1,11}`, 'giu');
const LOCK_LINE = /(?<![\p{L}])(?:safe|lockers?|locks?|padlocks?|bike lock|gates?|doors?|vaults?|keypads?|lockbox(?:es)?|lock box|strongbox|combos?|combinations?)(?![\p{L}])/iu;
const spelledDigits = (run: string) => (run.match(NUMW_ALL) ?? []).reduce((n, w) => n + w.split('-').reduce((k, p) => k + wordDigits(p), 0), 0);
const spelledWords = (run: string) => (run.match(NUMW_ALL) ?? []).length;

// A lock word (singular), "room" after "locker", an optional code word, an optional "is" or ":", then the value right away.
const LOCK_ONE = '(?:safe|locker(?:[ \\t]{1,2}room)?|lock|padlock|bike lock|gate|door|vault|keypad|lockbox|lock box|strongbox|combination|combo)';
const CODE_W = '(?:code|pin|passcode|combo|combination)';
const LOCK_NEXT = new RegExp(`(?<![\\p{L}\\p{N}_-])(?<lock>${LOCK_ONE})(?<code>[ \\t]{1,2}${CODE_W})?(?:[ \\t]{1,2}[-–—][ \\t]{1,2}|[ \\t]{0,2}(?:(?:is|was|:|=)[ \\t]{0,2})?)`
  + `(?:(?<a>\\d{1,2})[ \\t]{0,2}(?<sep>[-–./]|[ \\t])[ \\t]{0,2}(?<b>\\d{1,2})(?![\\p{L}\\p{N}]|[-–./:,]\\d)|(?<one>\\d{3,8})(?![\\p{L}\\p{N}]|[.,:/-]\\d)|(?<words>${NUMW}(?:${NUM_SEP}${NUMW}){1,11}))`, 'giu');
// "code is", "code:" not after a word that makes it an everyday code.
const CODE_IS = /(?<![\p{L}])(?:(?<w>\p{L}{1,14})[ \t]{1,2})?code[ \t]{0,2}(?:is|was|=|:)[ \t]{0,2}/giu;
const EVERYDAY_CODE = /^(?:pin|meeting|invite|invitation|event|class|room|join|session|webinar|conference|area|zip|post|postal|country|dress|error|status|exit|return|tax|discount|promo|promotional|coupon|voucher|referral|gift|source|bar|qr|course|product|reference|tracking|booking|colour|color|iso|zone|region|dialling|dialing|airport|sic|icd|cpt|style|morse|cheat|machine|binary|genetic|cpu|program|programme|python|javascript|sample|example|test|html|css|source|legacy|new|old|final|whole|entire)$/iu;
const GROUPS_AFTER = /(?<a>\d{1,2}(?:[ \t]{0,2}[-–./][ \t]{0,2}\d{1,2}){1,7})(?![\p{L}\p{N}]|[-–./:,]\d)|(?<one>\d{4,8})(?=[ \t]{0,2}(?:[.,;!)]|$|\n))/uy;
const NUM_AFTER = new RegExp(`${NUMW}(?:${NUM_SEP}${NUMW}){1,11}`, 'iuy');

const isTime = (a: number, b: number) => a <= 23 && b <= 59;
const isDayMonth = (a: number, b: number) => (a >= 1 && a <= 31 && b >= 1 && b <= 12) || (a >= 1 && a <= 12 && b >= 1 && b <= 31);

export function lockWordCombinations(text: string, out: Detection[]): void {
  // 1. Spelled with number words on a line that has a lock word: three or more number words (as three or more digit groups are, in lockLines).
  let start = 0;
  while (start <= text.length) {
    const nl = text.indexOf('\n', start);
    const end = nl < 0 ? text.length : nl;
    const line = text.slice(start, end);
    // Not a time ("at nine thirty five").
    if (LOCK_LINE.test(line)) for (const m of line.matchAll(NUM_RUN)) if (spelledWords(m[0]) >= 3 && !/(?<![\p{L}])(?:at|by|until|till|from|after|before|around|about)[ \t]{1,2}$/iu.test(line.slice(Math.max(0, m.index! - 10), m.index!))) out.push(hit(start + m.index!, start + m.index! + m[0].length, 'combination'));
    if (nl < 0) break;
    start = nl + 1;
  }
  // 2. Right after a lock word: two groups, one group, or two spelled number words.
  for (const m of text.matchAll(LOCK_NEXT)) {
    const g = m.groups!;
    let ok = false;
    if (g.a !== undefined) {
      const a = +g.a, b = +g.b;
      // A close range after a door, gate or locker ("Door 12-14", "gate 10-12") numbers the doors; a combination dial does not count up.
      const range = /^(?:door|gate|locker(?:[ \t]{1,2}room)?)$/i.test(g.lock) && /[-–]/.test(g.sep) && b > a && b - a <= 10;
      ok = (g.a + g.b).length >= 3 && !range && !(g.sep === '.' && isTime(a, b)) && !(g.sep === '/' && isDayMonth(a, b));
    } else if (g.one !== undefined) {
      // Without a code word: a locker, door, gate or lock number is short ("Locker 4417"), a keypad's or padlock's code is not.
      const codeLock = /^(?:padlock|keypad|safe|vault|lockbox|lock box|strongbox|combination|combo)$/i.test(g.lock);
      ok = g.code !== undefined ? true : g.one.length >= (codeLock ? 4 : 5) && !/^(?:19|20)\d\d$/.test(g.one);
    } else if (g.words !== undefined) {
      ok = spelledDigits(g.words) >= 3;
    }
    if (ok) out.push(hit(m.index!, m.index! + m[0].length, 'combination'));
  }
  // 3. "code is" (not an area, zip, error or discount code), then digit groups, four to eight digits at a sentence end, or number words.
  for (const m of text.matchAll(CODE_IS)) {
    if (m.groups!.w !== undefined && EVERYDAY_CODE.test(m.groups!.w)) continue;
    const b = m.index! + m[0].length;
    GROUPS_AFTER.lastIndex = b;
    const d = GROUPS_AFTER.exec(text);
    if (d && ((d.groups!.one !== undefined && !/^(?:19|20)\d\d$/.test(d.groups!.one)) || (d.groups!.a !== undefined && (d.groups!.a.match(/\d/g) ?? []).length >= 3))) { out.push(hit(m.index!, GROUPS_AFTER.lastIndex, 'combination')); continue; }
    NUM_AFTER.lastIndex = b;
    const w = NUM_AFTER.exec(text);
    if (w && spelledDigits(w[0]) >= 3) out.push(hit(m.index!, NUM_AFTER.lastIndex, 'combination'));
  }
}

/** Every labelled secret of. */
export function labelledSecrets(text: string, out: Detection[]): void {
  labelledValues(text, out);
  passwordNearWord(text, out);
  lockWordCombinations(text, out);
}
