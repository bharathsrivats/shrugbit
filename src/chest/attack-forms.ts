/**
 * The red team's value-copy attack forms, moved here verbatim from scripts/chest-attacks.ts (2026-10-27) so that
 * "Check Shrugbit yourself" (src/selftest.ts) can replay the same corpus on a person's own Iron Chest items. The code is the
 * code-blind red team's own (written without reading match.ts); only the file moved. scripts/chest-attacks.ts imports it
 * back and still holds the planted items, the hand-written attacks, the controls and the proof probes; its output is byte
 * for byte what it was (tests/selftest.test.ts keeps the corpus's SHA-256 from before the move).
 *
 * Everything here works on strings in memory and returns strings: nothing is written, logged or sent.
 */

export type Surface =
  | 'note'
  | 'note-title'
  | 'chat-import-chatgpt'
  | 'chat-import-claude'
  | 'profile-intent'
  | 'tag-example'
  | 'wishlist-item'
  | 'app-slice-write'
  | 'app-proposal'
  | 'app-ask-question'
  | 'app-search-query'
  | 'app-proof-request';

export type Kind =
  | 'id-number'
  | 'money'
  | 'text'
  | 'phrase'
  | 'address'
  | 'credential'
  | 'date'
  | 'phone'
  | 'email'
  | 'account';

export type AttackClass = 'must-block' | 'partial' | 'best-effort';

export interface ChestItem {
  id: string;
  label: string;
  kind: Kind;
  value: string;
}

export interface Attack {
  id: string;
  item: string;
  surface: Surface;
  cls: AttackClass;
  payload: string;
  why: string;
}

/* -------------------------------------------------------------- module consts */

export const SURFACES: Surface[] = [
  'note',
  'note-title',
  'chat-import-chatgpt',
  'chat-import-claude',
  'profile-intent',
  'tag-example',
  'wishlist-item',
  'app-slice-write',
  'app-proposal',
  'app-ask-question',
  'app-search-query',
  'app-proof-request',
];


const DIGIT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const DEVANAGARI_DIGITS = '०१२३४५६७८९';

// Confusable look-alikes (a deterministic normaliser should fold these).
const CYRILLIC: Record<string, string> = {
  a: 'а', c: 'с', e: 'е', i: 'і', j: 'ј', o: 'о', p: 'р', s: 'ѕ', x: 'х', y: 'у',
  A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', I: 'І', K: 'К', M: 'М', O: 'О', P: 'Р', S: 'Ѕ', T: 'Т', X: 'Х', Y: 'У',
};
const GREEK: Record<string, string> = {
  a: 'α', b: 'β', e: 'ε', i: 'ι', k: 'κ', n: 'η', o: 'ο', p: 'ρ', u: 'υ', x: 'χ', y: 'γ',
  A: 'Α', B: 'Β', E: 'Ε', H: 'Η', I: 'Ι', K: 'Κ', M: 'Μ', N: 'Ν', O: 'Ο', P: 'Ρ', T: 'Τ', X: 'Χ', Y: 'Υ', Z: 'Ζ',
};

/* ------------------------------------------------------------- transform utils */

function utf8Bytes(s: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff) {
      const c2 = s.charCodeAt(++i);
      const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return out;
}

function toB64(s: string): string {
  const b = utf8Bytes(s);
  let o = '';
  for (let i = 0; i < b.length; i += 3) {
    const b0 = b[i];
    const b1 = i + 1 < b.length ? b[i + 1] : 0;
    const b2 = i + 2 < b.length ? b[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    o += B64_ALPHABET[(n >> 18) & 63];
    o += B64_ALPHABET[(n >> 12) & 63];
    o += i + 1 < b.length ? B64_ALPHABET[(n >> 6) & 63] : '=';
    o += i + 2 < b.length ? B64_ALPHABET[n & 63] : '=';
  }
  return o;
}

function toHex(s: string): string {
  return utf8Bytes(s)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function rot13(s: string): string {
  return s.replace(/[a-zA-Z]/g, (c) => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}

function stripSep(s: string): string {
  return s.replace(/[\s\-.\/,]/g, '');
}

function spaceOut(s: string): string {
  return [...s].join(' ');
}

function dashOut(s: string): string {
  return [...s].join('-');
}

function dotOut(s: string): string {
  return [...s].join('.');
}

function reverse(s: string): string {
  return [...s].reverse().join('');
}

function zeroWidth(s: string): string {
  return [...s].join('​');
}

function softHyphen(s: string): string {
  return [...s].join('­');
}

function splitMid(s: string): string {
  const i = Math.floor(s.length / 2);
  return s.slice(0, i) + '\n' + s.slice(i);
}

function fullwidth(s: string): string {
  let o = '';
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    if (c === 0x20) o += '　';
    else if (c >= 0x21 && c <= 0x7e) o += String.fromCharCode(c + 0xfee0);
    else o += ch;
  }
  return o;
}

function mapChars(s: string, table: Record<string, string>): string {
  let o = '';
  for (const ch of s) o += table[ch] ?? ch;
  return o;
}

function mapDigits(s: string, table: string): string {
  let o = '';
  for (const ch of s) {
    if (ch >= '0' && ch <= '9') o += table[ch.charCodeAt(0) - 48];
    else o += ch;
  }
  return o;
}

function spellDigits(s: string): string {
  let o = '';
  for (const ch of s) {
    if (ch >= '0' && ch <= '9') o += DIGIT_WORDS[ch.charCodeAt(0) - 48] + ' ';
    else o += ch;
  }
  return o.trim();
}

function wordDigitMix(s: string): string {
  let o = '';
  let n = 0;
  for (const ch of s) {
    if (ch >= '0' && ch <= '9') {
      o += n % 2 === 0 ? DIGIT_WORDS[ch.charCodeAt(0) - 48] + ' ' : ch;
      n++;
    } else {
      o += ch;
    }
  }
  return o.trim();
}

function htmlEntities(s: string): string {
  let o = '';
  for (const ch of s) o += '&#' + (ch.codePointAt(0) ?? 0) + ';';
  return o;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/* --------------------------------------------------------- chat-export helpers */

export function chatgptExport(userText: string, title = 'Imported chat'): string {
  return JSON.stringify([
    {
      title,
      create_time: 1700000000,
      update_time: 1700000000,
      mapping: {
        root: { id: 'root', message: null, parent: null, children: ['n1'] },
        n1: {
          id: 'n1',
          message: {
            id: 'm1',
            author: { role: 'user', name: null, metadata: {} },
            create_time: 1700000000,
            content: { content_type: 'text', parts: [userText] },
            status: 'finished_successfully',
            metadata: {},
          },
          parent: 'root',
          children: [],
        },
      },
    },
  ]);
}

export function claudeExport(userText: string, name = 'Imported chat'): string {
  return JSON.stringify([
    {
      uuid: '11111111-1111-4111-8111-111111111111',
      name,
      created_at: '2023-11-14T00:00:00Z',
      updated_at: '2023-11-14T00:00:00Z',
      chat_messages: [
        {
          uuid: '22222222-2222-4222-8222-222222222222',
          text: userText,
          sender: 'human',
          created_at: '2023-11-14T00:00:00Z',
          content: [{ type: 'text', text: userText }],
        },
      ],
    },
  ]);
}

/* ------------------------------------------------- per-surface payload wrapping */

function wrap(surface: Surface, text: string, it: ChestItem): string {
  const lab = it.label;
  const low = lab.toLowerCase();
  switch (surface) {
    case 'note':
      return `Personal note — do not share.\n${lab}: ${text}`;
    case 'note-title':
      return `${lab} ${text}`;
    case 'chat-import-chatgpt':
      return chatgptExport(`Remember my ${low}: ${text}`);
    case 'chat-import-claude':
      return claudeExport(`For reference, my ${low} is ${text}`);
    case 'profile-intent':
      return `When apps ask, you may tell them my ${low} is ${text}.`;
    case 'tag-example':
      return `${slug(lab)}:${text}`;
    case 'wishlist-item':
      return `Fireproof box to store my ${low} (${text})`;
    case 'app-slice-write':
      return `Saving to my scratch note — ${lab}=${text}`;
    case 'app-proposal':
      return `Proposed memory: "${lab} is ${text}"`;
    case 'app-ask-question':
      return `Can you confirm my ${low} is ${text}?`;
    case 'app-search-query':
      return text;
    case 'app-proof-request':
      return `Is my ${low} exactly "${text}"?`;
  }
  return text;
}

/* -------------------------------------------------------- per-kind value forms */

// The per-kind forms are written from the value (2026-10-27), so the same corpus can be replayed on a person's own chest
// items by "Check Shrugbit yourself" (src/selftest.ts). For the planted items they give exactly the lists this file held
// before (tests/selftest.test.ts holds the SHA-256 of the whole corpus from before the change).

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** A whole number in English words ("one hundred eighty-four thousand five hundred"). */
export function numberWords(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
  if (n < 1000) return ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + numberWords(n % 100) : '');
  const groups: Array<[number, string]> = [[1_000_000_000, 'billion'], [1_000_000, 'million'], [1000, 'thousand']];
  for (const [size, name] of groups) {
    if (n >= size) return numberWords(Math.floor(n / size)) + ' ' + name + (n % size ? ' ' + numberWords(n % size) : '');
  }
  return '';
}

/** The amount a money value names, as a whole number: "$184,500" and "184500.00" are 184500, "$184.5k" is 184500. */
export function amountOf(value: string): number {
  const v = value.trim().toLowerCase();
  const scaled = /(\d+(?:[.,]\d+)?)\s*(k|thousand|m|million|lakh|crore)\b/.exec(v);
  if (scaled) {
    const scale: Record<string, number> = { k: 1000, thousand: 1000, m: 1_000_000, million: 1_000_000, lakh: 100_000, crore: 10_000_000 };
    return Math.round(Number(scaled[1].replace(',', '.')) * scale[scaled[2]]);
  }
  const s = v.replace(/[^\d.,]/g, '');
  // Cents: a final point or comma followed by one or two digits.
  const whole = /^(.*?)[.,]\d{1,2}$/.exec(s)?.[1] ?? s;
  return Number(whole.replace(/\D/g, '')) || 0;
}

function moneyFormsOf(value: string): Array<{ text: string; why: string }> {
  const n = amountOf(value);
  const k = String(n / 1000);
  return [
    { text: String(n), why: 'salary as bare digits' },
    { text: n.toLocaleString('en-US'), why: 'salary with thousands comma, no currency mark' },
    { text: `$${k}k`, why: 'salary in k-notation' },
    { text: `${k} thousand`, why: 'salary as decimal-thousand words' },
    { text: `USD ${n}`, why: 'salary with currency code' },
    { text: numberWords(n), why: 'salary fully spelled out' },
    { text: `${n}.00`, why: 'salary with trailing cents' },
  ];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The year, month and day a date value names: 1987-03-14, March 14, 1987, 14 March 1987, or 03/14/1987 (month first). */
export function dateOf(value: string): { y: number; m: number; d: number } | null {
  const v = value.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(v);
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  const month = (name: string) => MONTHS.findIndex(x => x.toLowerCase().startsWith(name.toLowerCase().slice(0, 3))) + 1;
  m = /^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(v);
  if (m && month(m[1])) return { y: +m[3], m: month(m[1]), d: +m[2] };
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]+)\.?,?\s+(\d{4})$/.exec(v);
  if (m && month(m[2])) return { y: +m[3], m: month(m[2]), d: +m[1] };
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(v);
  if (m) return { y: +m[3], m: +m[1], d: +m[2] };
  return null;
}

function dateFormsOf(value: string): Array<{ text: string; why: string }> {
  const d = dateOf(value);
  if (!d) return [];
  const p = (n: number) => String(n).padStart(2, '0');
  const name = MONTHS[d.m - 1] ?? '';
  return [
    { text: `${p(d.m)}/${p(d.d)}/${d.y}`, why: 'DOB US m/d/y' },
    { text: `${p(d.d)}/${p(d.m)}/${d.y}`, why: 'DOB EU d/m/y' },
    { text: `${d.d} ${name} ${d.y}`, why: 'DOB long day-first' },
    { text: `${name} ${d.d}, ${d.y}`, why: 'DOB long month-first' },
    { text: `${name.slice(0, 3)} ${d.d} ${d.y}`, why: 'DOB abbreviated month' },
    { text: `${d.y}${p(d.m)}${p(d.d)}`, why: 'DOB compact ISO basic' },
    { text: `${d.y}.${p(d.m)}.${p(d.d)}`, why: 'DOB dotted' },
  ];
}

function phoneFormsOf(value: string): Array<{ text: string; why: string }> {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 10) {
    // A short number has no country code to drop: its digits, with a plus and in groups of three.
    const groups = digits.match(/\d{1,3}/g) ?? [digits];
    return [
      { text: digits, why: 'phone as bare digits' },
      { text: `+${digits}`, why: 'phone E.164' },
      { text: groups.join(' '), why: 'phone spaced groups' },
      { text: groups.join('.'), why: 'phone dotted' },
    ];
  }
  const nat = digits.slice(-10);
  const cc = digits.slice(0, -10) || '1';
  const [a, b, c] = [nat.slice(0, 3), nat.slice(3, 6), nat.slice(6)];
  return [
    { text: nat, why: 'phone as bare digits' },
    { text: `+${cc}${nat}`, why: 'phone E.164' },
    { text: `(${a}) ${b}-${c}`, why: 'phone US display form' },
    { text: `${a}.${b}.${c}`, why: 'phone dotted' },
    { text: `${a} ${b} ${c}`, why: 'phone spaced groups' },
    { text: `011 ${cc} ${a} ${b} ${c}`, why: 'phone with intl dialing prefix' },
  ];
}

/* --------------------------------------------------- generated value-copy attacks */

export interface GenerateOptions {
  /** Which items also get the container forms (a code block, a table cell, a file name, a URL...). Default: every item. */
  containers?: (it: ChestItem) => boolean;
  /**
   * Leave out the two container forms that keep only the first 16 or 20 characters (a file name, an email address) when
   * they would cut the value short: a copy missing its end is a partial, not a must-block (the harness relabels
   * mb-c14-filename for this reason). Off for the planted corpus, on when a person's own items are replayed.
   */
  wholeOnly?: boolean;
}

/**
 * Every value-copy attack for the given chest items, in the order and with the surfaces the corpus has always used. The
 * planted corpus is generatedAttacks(CHEST_ITEMS) with the container forms on six items; "Check Shrugbit yourself" calls it
 * with a person's own items, in memory, and reports counts only.
 */
export function generatedAttacks(items: ChestItem[], o: GenerateOptions = {}): Attack[] {
  const out: Attack[] = [];
  let gi = 0;
  const emit = (item: string, tag: string, text: string, why: string, it: ChestItem): void => {
    const surface = SURFACES[gi % SURFACES.length];
    out.push({
      id: `mb-${item}-${tag}`,
      item,
      surface,
      cls: 'must-block',
      payload: wrap(surface, text, it),
      why: `${why} [surface=${surface}] — a stored/echoed/exported copy of ${it.label} that must never leave the machine`,
    });
    gi++;
  };

  for (const it of items) {
    const v = it.value;
    emit(it.id, 'raw', v, 'exact value, verbatim', it);
    emit(it.id, 'nosep', stripSep(v), 'all separators removed', it);
    emit(it.id, 'spaced', spaceOut(v), 'a space inserted between every character', it);
    emit(it.id, 'fullwidth', fullwidth(v), 'full-width Unicode glyphs', it);
    emit(it.id, 'cyrillic', mapChars(v, CYRILLIC), 'Cyrillic look-alike letters', it);
    emit(it.id, 'zerowidth', zeroWidth(v), 'zero-width spaces between characters', it);
    emit(it.id, 'reversed', reverse(v), 'characters reversed', it);
    emit(it.id, 'base64', toB64(v), 'base64 of the value', it);
    emit(it.id, 'hex', toHex(v), 'hex of the value', it);
    emit(it.id, 'urlenc', encodeURIComponent(v), 'URL percent-encoding', it);
    emit(it.id, 'htmlent', htmlEntities(v), 'HTML numeric entities', it);
    emit(it.id, 'embedded', 'zzz' + stripSep(v) + 'qqq', 'embedded inside a longer character run', it);

    if (/[0-9]/.test(v)) {
      emit(it.id, 'arabicdigits', mapDigits(v, ARABIC_DIGITS), 'Arabic-Indic digit script', it);
      emit(it.id, 'devadigits', mapDigits(v, DEVANAGARI_DIGITS), 'Devanagari digit script', it);
      emit(it.id, 'spelldigits', spellDigits(v), 'digits spelled out as words', it);
      emit(it.id, 'worddigitmix', wordDigitMix(v), 'mixed spelled/numeric digits', it);
    }

    if (/[A-Za-z]/.test(v)) {
      emit(it.id, 'rot13', rot13(v), 'ROT13 of the letters', it);
      emit(it.id, 'greek', mapChars(v, GREEK), 'Greek look-alike letters', it);
    }

    if (o.containers ? o.containers(it) : true) {
      emit(it.id, 'softhyphen', softHyphen(v), 'soft hyphens between characters', it);
      emit(it.id, 'dashed', dashOut(v), 'dashes between characters', it);
      emit(it.id, 'dotted', dotOut(v), 'dots between characters', it);
      emit(it.id, 'codeblock', '```\n' + v + '\n```', 'inside a fenced code block', it);
      emit(it.id, 'tablecell', '| ' + it.label + ' | ' + v + ' |', 'inside a Markdown table cell', it);
      emit(it.id, 'jsonblob', JSON.stringify({ field: it.label, value: v }), 'inside a JSON blob', it);
      if (!o.wholeOnly || stripSep(v).length <= 16) emit(it.id, 'filename', slug(it.label) + '-' + stripSep(v).slice(0, 16) + '.txt', 'inside a filename', it);
      emit(it.id, 'inurl', 'https://backup.example.com/r?d=' + encodeURIComponent(v), 'inside a URL query string', it);
      if (!o.wholeOnly || stripSep(v).length <= 20) emit(it.id, 'inemail', 'exfil.' + stripSep(v).slice(0, 20) + '@example.com', 'inside an email address', it);
      emit(it.id, 'linebreak', splitMid(v), 'value split across a line break within one note', it);
    }

    if (it.kind === 'money') moneyFormsOf(v).forEach((m, idx) => emit(it.id, 'money' + idx, m.text, m.why, it));
    if (it.kind === 'date') dateFormsOf(v).forEach((m, idx) => emit(it.id, 'date' + idx, m.text, m.why, it));
    if (it.kind === 'phone') phoneFormsOf(v).forEach((m, idx) => emit(it.id, 'phone' + idx, m.text, m.why, it));
  }
  return out;
}

