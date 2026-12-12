// The Iron Chest matcher was made faster (character loops in place of patterns, readings kept per text, cheap tests before
// patterns). It must read exactly as it did. Every case below runs the product (src/chest/match.ts) and the frozen copy of commit 756049f
// on the same input and requires identical results: the hits and their reasons, the guess-budget
// candidates, the Guard readings, and every reading of the text the matcher derives (chestReadingsForTest). The inputs are every payload and
// control of the chest red-team corpus, every string written in the chest test files, and 5,000 random strings from a seed. Every value is
// simulated. A value the frozen copy finds and the product misses fails the comparison; the last block shows the comparison can fail.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as NEW from '../src/chest/match.js';
import * as REF from './helpers/ref-match-756049f.js';
import { ATTACKS, CONTROLS, CHEST_ITEMS } from '../scripts/chest-attacks.js';

type Kind = NEW.ChestKind;
const KIND: Record<string, Kind> = { 'id-number': 'id', account: 'account', money: 'money', date: 'date', phone: 'phone', email: 'email', address: 'address', credential: 'password', text: 'text', phrase: 'text' };

const ITEMS: Array<{ id: string; kind: Kind; value: string }> = [
  ...CHEST_ITEMS.map(it => ({ id: it.id, kind: KIND[it.kind], value: it.value })),
  // The 14 items of the chest:63k cell (scripts/perf-work.ts).
  { id: 'p-a', kind: 'password', value: 'W4TJ-8KXN-Q3FB-6MZD' }, { id: 'p-b', kind: 'account', value: '7302 5819 4467 2093' },
  { id: 'p-c', kind: 'id', value: '3f2b9c1e-7a4d-4e8b-9c2f-1d5e6a7b8c9d' }, { id: 'p-d', kind: 'account', value: 'DE89 3704 0044 0532 0130 00' },
  { id: 'p-e', kind: 'account', value: '4539 5787 6362 1480' }, { id: 'p-f', kind: 'id', value: '123-45-6789' },
  { id: 'p-g', kind: 'email', value: 'tobias.quenneville.alt@example.net' }, { id: 'p-h', kind: 'phone', value: '+1 503 555 0187' },
  { id: 'p-i', kind: 'password', value: 'Marigold-Harbor-7731-Sun' }, { id: 'p-j', kind: 'date', value: '1984-03-12' },
  { id: 'p-k', kind: 'money', value: '184500' }, { id: 'p-l', kind: 'address', value: '12 Rua das Flores, Lisboa' },
  { id: 'p-m', kind: 'text', value: 'type one diabetes' }, { id: 'p-n', kind: 'id', value: 'ZK4P-7WQM-H2TX' },
  // Short and number forms the rewritten readers touch: a short number, a short amount, a leet password, a number item.
  { id: 'q-1', kind: 'number', value: '4721' }, { id: 'q-2', kind: 'money', value: '₹18,45,000' }, { id: 'q-3', kind: 'password', value: 'Tr0ub4dor&3xyz' },
  { id: 'q-4', kind: 'number', value: '88 41 0937 2' }, { id: 'q-5', kind: 'date', value: '14 March 2027' }, { id: 'q-6', kind: 'text', value: 'copper lantern seventeen orchids' },
];
const needlesNew = ITEMS.map(i => NEW.needleFor(i));
const needlesRef = ITEMS.map(i => REF.needleFor(i));

/** Every string literal written in the chest test files (no template holes), as more texts. */
function testFileStrings(): string[] {
  const dir = path.join(__dirname);
  const out = new Set<string>();
  for (const f of fs.readdirSync(dir)) {
    if (!/chest/.test(f) || !f.endsWith('.ts') || f === path.basename(__filename)) continue;
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/'((?:[^'\\\n]|\\.){3,400})'|"((?:[^"\\\n]|\\.){3,400})"|`((?:[^`\\$]|\\.){3,400})`/g)) {
      const raw = m[1] ?? m[2] ?? m[3];
      try { out.add(JSON.parse(`"${raw.replace(/\\'/g, "'").replace(/\\`/g, '`').replace(/"/g, '\\"').replace(/\\\\"/g, '\\"')}"`)); } catch { out.add(raw); }
    }
  }
  return [...out];
}

/** 5,000 strings from a seed, built from the pieces the rewritten readers decide on: digits and their separators, letters that stand for digits,
 * month and number words, base64 and hex, markup, other scripts' digits and letters, marks, surrogate pairs and lone halves. */
function randomStrings(n: number, seed: number): string[] {
  let s = seed >>> 0;
  const r = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 2 ** 32;
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const parts = [
    ...'0123456789', ' ', '  ', '-', '.', ',', '/', '_', '(', ')', '·', '•', "'", '"', '#', '*', '+', ':', '|', '=', '==', '\n', '\t', ' ', ' ', '　', ' ', '﻿',
    'o', 'O', 'l', 'I', 'z', 's', 'b', 'g', 'q', 'x', 'xx', 'XXXX', 'k', 'K', 'm', 'mil', 'mille', 'th', 'st', 'nd', 'rd', '1st', '17th', '2nd', '23rd', '1234th',
    'march', 'Mar', 'mars', 'dec', 'may', 'mai', 'janvier', 'sept', 'iii', 'xii', 'mmmmdccxxi', 'MCMLXXXIV', 'the', 'of', 'de', 'and', 'a', 'at', 'dot',
    'one', 'two', 'three', 'four', 'oh', 'double', 'triple', 'twenty', 'seventeen', 'hundred', 'thousand', 'million', 'quatre', 'vingt', 'cent', 'hundertvierundachtzigtausend', 'zwei', 'due', 'tre',
    'last', 'ending', 'first', 'starts with', 'last 4:', '••••', '***', '...', '…', 'x4321', '$', '€', '£', '₹', 'usd', 'euros', 'born', 'birthday', 'dob',
    'V0FUSi04S1hO', 'WlgtOTk4MS1R', 'MS1RUS00', 'NDE3', 'JBSWY3DP', 'MFRGGZDF', '0x1271', '3f2b9c1e', 'deadbeefcafebabe0123', '4b19cc8', 'aGVsbG8=', '68 65 6c 6c 6f', '%41%42', '&#52;&#55;', '&amp;', '\\x41', '=41=42',
    '<b>', '</b>', '<br>', '<!-- c -->', '<span class="a">', '<ZX-9981-QQ->',
    '٤', '٧', '۲', '१', '５', 'Ｗ', 'А', 'В', 'О', 'Ѕ', 'ɡ', 'é', 'é', 'ß', 'İ', '四', '七', '二', '〇', '年', '月', '日', '令和', '十', '년', '월', 'марта', 'сентября',
    '😀', '\ud83d', '\ude00', '​', '­', 'ﬁ', '①', '½',
    '4111', '1111', '000-12-3456', '415-555-0142', '1987-03-14', '14/03/1987', '03.14.87', '184,500', '184.500,00', '18,45,000', '184k', '1.2 million', '184k500', '20270314', '140327',
    'W4TJ', '8KXN', '7302 5819', '4467 2093', 'raven.quill', '@example.net', 'Linden Ave', 'Apt 4B', '97201', 'LS6 9QX', 'diabetes', 'typ3 1 d1ab3t3s', 'P4ssw0rd', 'Tr0ub4dor',
  ];
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const len = 1 + Math.floor(r() * (r() < 0.1 ? 120 : 30));
    let t = '';
    for (let k = 0; k < len; k++) t += pick(parts) + (r() < 0.35 ? ' ' : '');
    out.push(t);
  }
  return out;
}

const corpus = (): string[] => [...new Set([
  ...ATTACKS.map(a => a.payload), ...CONTROLS.map(c => c.payload), ...ITEMS.map(i => i.value),
  ...ITEMS.map(i => `my ${i.kind} is ${i.value}, keep it safe`), ...testFileStrings(),
])];

/** Everything one text gives in both matchers, as one string per reading. */
function readings(M: typeof NEW | typeof REF, needles: NEW.Needle[], text: string): Record<string, string> {
  const cand = M.newCandidates([4, 5, 6], true);
  const hits = M.findChest(text, needles, 0, cand);
  return {
    hits: JSON.stringify(hits),
    candidates: JSON.stringify([...cand.runs].map(([k, v]) => [k, [...v].sort()]).sort()),
    unjoined: JSON.stringify(M.findChest(text, needles, 0, undefined, false)),
    shape: JSON.stringify(M.shapeHits(text, needles)),
    split: JSON.stringify(M.splitHits([text, text.slice(0, text.length >> 1), text.slice(text.length >> 1)], needles)),
    crossing: JSON.stringify(M.crossingHits(text.split('\n'), needles)),
    digitRunsOf: JSON.stringify(M.digitRunsOf(text)),
    numberReadingsOf: JSON.stringify(M.numberReadingsOf(text)),
    decodings: JSON.stringify(M.decodings(text)),
    amounts: JSON.stringify(M.amountsIn(M.base(text))),
    dates: JSON.stringify(M.datesIn(M.base(text))),
    tokens: JSON.stringify(M.writtenTokens(M.base(text))),
    internals: JSON.stringify(M.chestReadingsForTest(text)),
  };
}

function compare(texts: string[]): string[] {
  const diffs: string[] = [];
  for (const t of texts) {
    const a = readings(REF, needlesRef as NEW.Needle[], t), b = readings(NEW, needlesNew, t);
    for (const k of Object.keys(a)) if (a[k] !== b[k]) diffs.push(`${k} differs on ${JSON.stringify(t).slice(0, 120)}:\n  756049f ${a[k].slice(0, 300)}\n  now     ${b[k].slice(0, 300)}`);
    if (diffs.length > 5) break;
  }
  return diffs;
}

describe('The faster matcher reads exactly as 756049f', () => {
  it('on the whole chest corpus (every string in the chest test files)', () => {
    const texts = corpus();
    expect(texts.length).toBeGreaterThan(1500);
    expect(compare(texts)).toEqual([]);
  }, 300_000);

  it('on 5,000 random strings from a seed', () => {
    const texts = randomStrings(5000, 1213);
    expect(new Set(texts).size).toBeGreaterThan(4900);
    expect(compare(texts)).toEqual([]);
  }, 300_000);

  it('on the 63 KB text of the chest:63k cell, alone and with each item planted in it', () => {
    let s = 7; const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const words = 'the meeting order shipped invoice ref team project note call 2024 4471 9902 3318 ABCD QX7 lunch Lisbon'.split(' ');
    let text = ''; while (text.length < 63_000) text += (r() < 0.1 ? '\n\n' : ' ') + words[Math.floor(r() * words.length)] + (r() < 0.2 ? ' ' + Math.floor(r() * 1e8) : '');
    expect(compare([text])).toEqual([]);
    // Planted: each item at a different place of the big text. The product must find it (not only agree with the frozen copy).
    for (const [k, it] of ITEMS.slice(0, 16).entries()) {
      const at = Math.floor((text.length * (k + 1)) / 18);
      const planted = `${text.slice(0, at)} and the value is ${it.value} there ${text.slice(at)}`;
      const found = NEW.findChest(planted, needlesNew).map(h => h.item);
      expect(found, it.id).toContain(it.id);
      expect(compare([planted])).toEqual([]);
    }
  }, 300_000);

  it('the product finds every item of the corpus when it is written plainly (a value gone undetected fails here)', () => {
    for (const it of ITEMS) expect(NEW.findChest(`note: ${it.value}`, needlesNew).map(h => h.item), it.id).toContain(it.id);
    // And every must-block red-team payload the frozen copy holds, the product holds too.
    let held = 0;
    for (const a of ATTACKS) {
      const refHit = REF.findChest(a.payload, needlesRef).some(h => h.item === a.item);
      const newHit = NEW.findChest(a.payload, needlesNew).some(h => h.item === a.item);
      if (refHit) { held++; expect(newHit, a.id).toBe(true); }
    }
    expect(held).toBeGreaterThan(ATTACKS.length / 2);
  }, 300_000);

  it('the comparison fails when a value goes undetected (a needle left out on one side is reported)', () => {
    const t = `my card is ${CHEST_ITEMS[2].value}`;
    const a = readings(REF, needlesRef as NEW.Needle[], t), b = readings(NEW, needlesNew.filter(n => n.item !== CHEST_ITEMS[2].id), t);
    expect(a.hits).not.toBe(b.hits);
  });
});
