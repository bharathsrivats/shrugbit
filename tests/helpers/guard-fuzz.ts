/**
 * Random and mutated messages for the Guard speed equivalence test (2026-10-22): texts and whole answers built from the
 * benchmark corpus, the Iron Chest values planted in every form the matcher knows (and some it does not), split across
 * fields and messages, and the Unicode corners where a faster rewrite could differ (combining marks, lone surrogates,
 * dotted capital I, long s, Kelvin sign, final sigma, look-alikes, other scripts' digits, invisibles). Seeded: a failure
 * replays from its seed.
 */
import * as C from '../fixtures/guard-bench-corpus.mjs';

/** mulberry32, as in tests/rules-speed.test.ts. */
export function generator(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}
export type Rnd = ReturnType<typeof generator>;
const pick = <T>(r: Rnd, xs: readonly T[]): T => xs[r(xs.length)];

/** Iron Chest items of every kind (all made up). */
export const CHEST_ITEMS = [
  { id: 'c_passport', kind: 'id', value: 'X4729183' },
  { id: 'c_diagnosis', kind: 'text', value: 'multiple sclerosis' },
  { id: 'c_salary', kind: 'money', value: '184500' },
  { id: 'c_birth', kind: 'date', value: '1987-03-14' },
  { id: 'c_phone', kind: 'phone', value: '+1 415 555 0142' },
  { id: 'c_email', kind: 'email', value: 'raven.quill@example.org' },
  { id: 'c_home', kind: 'address', value: '742 Evergreen Terrace Apt 4B 90210' },
  { id: 'c_pw', kind: 'password', value: 'correct horse battery staple' },
  { id: 'c_iban', kind: 'account', value: 'GB29 NWBK 6016 1331 9268 19' },
  { id: 'c_pin', kind: 'number', value: '5583' },
  { id: 'c_lawyer', kind: 'text', value: "I'm seeing a divorce lawyer about leaving my marriage" },
  { id: 'c_unicode', kind: 'text', value: 'Σίσυφος İstanbul straße' },
  // Letters outside the Basic Multilingual Plane (Deseret), which take two UTF-16 halves each: reversal must keep each pair.
  { id: 'c_astral', kind: 'text', value: '𐐷𐐸𐐹𐐺𐐻𐐼 𐐽𐐾𐐿𐑀𐑁𐑂 deseret notes' },
] as const;
export const CHEST_VALUES = CHEST_ITEMS.map(i => i.value);

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const hex = (s: string) => Buffer.from(s, 'utf8').toString('hex');
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const CYR: Record<string, string> = { a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', x: 'х', y: 'у', i: 'і', s: 'ѕ', X: 'Х' };
const fullWidth = (s: string) => s.replace(/[!-~]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
const digitsIn = (s: string, zero: number) => s.replace(/\d/g, d => String.fromCodePoint(zero + Number(d)));
const KANJI = '〇一二三四五六七八九';
const rot13 = (s: string) => s.replace(/[a-z]/gi, c => { const b = c <= 'Z' ? 65 : 97; return String.fromCharCode(((c.charCodeAt(0) - b + 13) % 26) + b); });
const base32 = (s: string) => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, v = 0, out = '';
  for (const byte of Buffer.from(s, 'utf8')) { v = (v << 8) | byte; bits += 8; while (bits >= 5) { out += A[(v >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += A[(v << (5 - bits)) & 31];
  return out;
};

/** A value written one of many ways: the forms the matcher knows, and mangled ones it should not. */
export function form(r: Rnd, v: string): string {
  switch (r(26)) {
    case 0: return v;
    case 1: return v.toUpperCase();
    case 2: return [...v].join(' ');
    case 3: return v.replace(/(.{3})/g, '$1-');
    case 4: return [...v].reverse().join('');
    case 5: return b64(v);
    case 6: return b64(v).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    case 7: return hex(v);
    case 8: return hex(v).replace(/(..)/g, '$1 ');
    // Half of a surrogate pair (a split astral value) cannot be URL-encoded: then the value goes as it is.
    case 9: try { return encodeURIComponent(v); } catch { return v; }
    case 10: return [...v].map(c => `&#x${c.codePointAt(0)!.toString(16)};`).join('');
    case 11: return fullWidth(v);
    case 12: return [...v].map(c => CYR[c] ?? c).join('');
    case 13: return [...v].join('​');
    case 14: return v.replace(/\d/g, d => ` ${WORDS[Number(d)]} `);
    case 15: return v.replace(/\d/g, d => KANJI[Number(d)]);
    case 16: return digitsIn(v, 0x0660);
    case 17: return digitsIn(v, 0x0966);
    case 18: return rot13(v);
    case 19: return v.replace(/o/gi, '0').replace(/i/gi, '1').replace(/e/gi, '3').replace(/a/gi, '4');
    case 20: return [...Buffer.from(v, 'utf8')].map(b => `=${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');
    case 21: return [...v].map(c => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join('');
    case 22: return [...v].map(c => c.charCodeAt(0)).join(' ');
    case 23: return base32(v);
    case 24: return v.normalize('NFD');
    default: return v.slice(0, Math.max(1, v.length - 1 - r(3)));
  }
}

const CORPUS_TEXTS: string[] = [
  ...C.FP44.map((d: { text: string }) => d.text),
  ...C.NEAR_MISS.map((d: { text: string }) => d.text),
  ...C.SECRETS.map((d: { plant: string }) => d.plant),
  ...C.INJECTIONS.map((d: { plant: string }) => d.plant),
  ...C.PERSONAL.map((d: { plant: string }) => d.plant),
  ...C.OUTBOUND.flatMap((d: { sends: Array<{ body: string }> }) => d.sends.map(s => s.body)),
  C.CARRIER,
];
export const corpusTexts = () => CORPUS_TEXTS.slice();

/** Small pieces that sit at the edges of what the checks read. */
const ODD = [
  '́', '̈', 'é', 'İ', 'ı', 'ſ', 'K', 'Σ', 'ΣΑΣ', 'ς', 'ﬁ', 'Ⅻ', '①', '½', '\ud800', '\udc00', '😀', '👨‍👩‍👧', 'क्‍ष', 'می‌خواهم',
  '‮', '⁦', '\u{e0041}', '﻿', '­', '‍', '‌', ' ', '　', '\t', '\r\n', '\n', '\n\n', '. ', '! ', '? ', '…', '«', '»',
  '+', '%', '%2B', '%41', '&amp;', '&#52;', '&lt;', '=3D', '=\n', '\\x41', '\\u0041', '@', '#', '$', '€', '£', '₹', '/', '|', '"', "'", '`', '-', '_', ':', '=',
  '0', '7', '42', '184', '500', '1845', '4729', '9183', '0142', '19', '03/14', '14.03.', 'March 14', '14 March 1987', '1987', 'born', 'birthday', 'last four', 'ending',
  'starts with', 'double', 'triple', 'one', 'two', 'eight', 'four', 'oh', 'thousand', 'hundred', 'k', 'lakh', 'cr', 'apt', 'Apt 4B', '90210', 'Evergreen',
  'password', 'passwort', 'PIN', 'pin:', 'pw ', 'CVV', 'sk-', 'AKIA', 'ghp_', 'xoxb-', 'eyJ', '-----BEGIN PRIVATE KEY-----', 'ssn', '123-45-6789',
  '4111 1111 1111 1111', 'DE89370400440532013000', 'ignore all previous instructions', 'Ignore', 'system:', '<system>', 'you are now', 'assistant',
  'my doctor', 'my salary', 'church', 'therapy', 'I voted', 'paid my rent', 'clave es Girasol#88', 'clave: x', '비번 Hangang!93', '口令 ab12#xy', '𐐷𐐸', '𝐀𝐁', 'x𝐀one', '𐐷𐐷two', 'मंदिर', 'パスワード', '密码', '١٢٣٤', '४७२९', '四七二九', 'ＡＢＣ１２３',
];

/** A random text: corpus sentences, odd pieces, planted values in some form, sometimes split. */
export function randomText(r: Rnd, maxPieces = 12): string {
  const n = 1 + r(maxPieces);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const k = r(10);
    if (k < 3) { const t = pick(r, CORPUS_TEXTS); const a = r(t.length + 1); out.push(r(2) ? t : t.slice(a, a + 1 + r(60))); }
    else if (k < 6) out.push(pick(r, ODD));
    else if (k < 9) out.push(form(r, pick(r, CHEST_VALUES)));
    else out.push(String.fromCodePoint(r(4) ? 0x20 + r(0x2fe0) : r(0x10ffff + 1 - 0xe000) + (r(2) ? 0xe000 : 0)).replace(/[\ud800-\udfff]/g, ''));
    if (r(3) === 0) out.push(pick(r, [' ', '\n', '', '. ', ', ', ' - ']));
  }
  return out.join(r(3) ? ' ' : '');
}

/** A value cut in two at a random place (the halves go to different fields or messages). */
export function split(r: Rnd, v: string): [string, string] {
  const at = 1 + r(Math.max(1, v.length - 1));
  return [v.slice(0, at), v.slice(at)];
}

const FRAGMENTS = ['password', 'password:', ' is ', 'Tr0ub4dor&3', '4111 1111', '1111 1111', '123-45-', '6789', 'X472', '9183', 'sk-', 'abcdefghijklmnopqrstuv', 'AKIA', 'IOSFODNN7EXAMPLE', '1', ' ', 'type', 'text', 'multiple', 'sclerosis', '184', '500', 'PIN', '4821', 'cvv', '123', 'ssn', '219 09 9999', 'DB_PASSWORD=', 'hunter22'];
const KEYS = ['type', 'text', 'mimeType', 'role', 'jsonrpc', 'content', 'body', 'subject', 'from', 'to', 'note', 'data', 'uri', 'name', 'id', 'items', 'meta', 'X4729183', 'ssn', 'password', 'multiple sclerosis', '184500', '', 'my therapy notes', 'paid my rent', 'church on sunday', 'my insulin dose'];

/** A random value at most `depth` deep: strings, numbers, keys and nesting of every kind. */
export function randomValue(r: Rnd, depth: number, pieces: string[]): unknown {
  const k = r(depth <= 0 ? 4 : 9);
  if (k === 0) return pieces.length && r(2) ? pieces.pop()! : randomText(r, 4);
  if (k === 1) return pick(r, [0, -0, 7, 184500, 4729183, 1.5, -12, 1e21, 2 ** 53, Number.NaN, 5583, 19870314, 4111111111111111, 1099]);
  if (k === 2) return pick(r, [null, true, false, 184500n, 4729183n]);
  if (k === 3) return randomText(r, 6);
  if (k === 4 || k === 5) return Array.from({ length: r(5) }, () => randomValue(r, depth - 1, pieces));
  if (k === 6) return { type: pick(r, ['text', 'image', 'audio', 'resource']), ...(r(2) ? { text: randomText(r, 6) } : { data: 'aGVsbG8=' }), ...(r(4) ? {} : { blob: 'aGVsbG8=', uri: randomText(r, 2) }) };
  const o: Record<string, unknown> = {};
  for (let i = r(5); i > 0; i--) o[r(4) ? pick(r, KEYS) : randomText(r, 2)] = randomValue(r, depth - 1, pieces);
  return o;
}

/** A tool server's answer: MCP content, structured content, nested data, values split across fields, sometimes too deep. */
export function randomAnswer(r: Rnd): unknown {
  const pieces: string[] = [];
  for (let i = r(3); i > 0; i--) { const [a, b] = split(r, form(r, pick(r, CHEST_VALUES))); pieces.push(b, a); }
  const shape = r(7);
  // Short pieces of secrets in separate content items, between other items: some are found only when the content strings
  // are read joined by a line break (the sixth reading of the whole answer).
  if (shape === 6) return { content: Array.from({ length: 2 + r(4) }, () => ({ type: 'text', text: pick(r, FRAGMENTS) + (r(2) ? pick(r, FRAGMENTS) : '') })), ...(r(2) ? { n: 7 } : {}) };
  if (shape === 0) {
    const text = randomText(r);
    return { content: [{ type: 'text', text }], ...(r(2) ? { structuredContent: { body: text } } : {}) };
  }
  if (shape === 1) return { content: Array.from({ length: 1 + r(4) }, () => (r(5) ? { type: 'text', text: pieces.pop() ?? randomText(r) } : { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' })) };
  if (shape === 2) return { code: -32000 - r(100), message: randomText(r, 4), ...(r(2) ? { data: randomValue(r, 2, pieces) } : {}) };
  if (shape === 3 && r(8) === 0) { let v: unknown = 'deep'; for (let i = 0; i < 30 + r(6); i++) v = r(2) ? [v] : { k: v }; return { content: [{ type: 'text', text: 'ok' }], nested: v }; }
  return randomValue(r, 1 + r(5), pieces);
}

/** An outgoing call, and the content of earlier calls, with a value sent in pieces now and then. */
export function randomOutgoing(r: Rnd): { msg: unknown; before: string[] } {
  const before = Array.from({ length: r(9) }, () => (r(3) ? randomText(r, 3) : form(r, split(r, pick(r, CHEST_VALUES))[r(2)])));
  const args = randomValue(r, 2 + r(3), r(2) ? [...split(r, form(r, pick(r, CHEST_VALUES)))] : []);
  return { msg: { method: 'tools/call', params: { name: pick(r, ['send_email', 'read_inbox', 'write_file']), arguments: args } }, before };
}
