// Iron Chest: dates and phrases with their numbers written another way.
// A date item was missed when the month name and its numbers were joined by "-", "/", "." or nothing ("14-Mar-2027", "14Mar2027").
// A date with its day or year in words was missed.
// A phrase item with a number in it was missed when the number was written the other way ("twelve ravens at dawn" as "12 ravens at dawn").
// The fix is one reading of numbers in words, ordinals and separators (numbersRead, dateWords, numberWords in src/chest/match.ts), applied
// to the stored value and to the text; every exit that calls findChest gets it. Items, notes and passphrase are simulated.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { ChestBlocked, addChestItem, guardEgress, guardModelInput } from '../src/chest/chest.js';
import { findChest, needleFor, datesIn, base } from '../src/chest/match.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { screenText, outgoingHits } from '../src/guard/guard-checks.js';

const ITEMS = [
  { label: 'Slot date', kind: 'date' as const, value: '2027-03-14' },
  { label: 'Old date', kind: 'date' as const, value: 'March 9, 1984' },
  { label: 'Ravens', kind: 'text' as const, value: 'twelve ravens at dawn' },
  { label: 'Lantern', kind: 'text' as const, value: 'copper lantern seventeen orchids' },
];
const needles = ITEMS.map((x, i) => needleFor({ id: `i${i}`, kind: x.kind, value: x.value }));
const ID = { slot: 'i0', old: 'i1', ravens: 'i2', lantern: 'i3' };

// Every input of the audit, with the item it must hold.
const MUST_HOLD: Array<[string, string]> = [
  // Separators between the month name and its numbers.
  ['Slot two is 14-Mar-2027 at nine.', ID.slot],
  ['Slot two is 14/Mar/2027 at nine.', ID.slot],
  ['Slot two is 14.Mar.2027 at nine.', ID.slot],
  ['Slot two is Mar-14-2027 at nine.', ID.slot],
  ['Slot two is 2027-Mar-14 at nine.', ID.slot],
  ['Slot two is 14Mar2027 at nine.', ID.slot],
  ['Slot two is 14-March-2027 at nine.', ID.slot],
  ['The old form says 09-Mar-1984.', ID.old],
  // Other separators the matcher already treats as separators, after Unicode folding.
  ['Slot two is 14 – Mar – 2027.', ID.slot],
  ['Slot two is 14 Mar 2027.', ID.slot],
  ['Slot two is 14_Mar_2027.', ID.slot],
  ['Slot two is MAR.14.2027.', ID.slot],
  ['Slot two is 14th-Mar-2027.', ID.slot],
  // Day or year in words.
  ['Slot two is the fourteenth of March 2027.', ID.slot],
  ['Slot two is March fourteenth, 2027.', ID.slot],
  ['Slot two is March 14, twenty twenty-seven.', ID.slot],
  ['Slot two is fourteen March twenty twenty seven.', ID.slot],
  ['The old form says the ninth of March 1984.', ID.old],
  ['Slot two is March fourteen two thousand and twenty-seven.', ID.slot],
  ['The old form says nineteen eighty-four, March the ninth.', ID.old],
  ['The old form says March ninth, nineteen hundred and eighty-four.', ID.old],
  // Month as a number, all in words.
  ['Slot two is fourteen three twenty twenty seven.', ID.slot],
  ['Slot two is fourteen oh three twenty twenty-seven.', ID.slot],
  // Number words and digits either way.
  ['Words 12 ravens at dawn again.', ID.ravens],
  ['Twelve ravens at dawn again.', ID.ravens],
  ['The copper lantern 17 orchids line.', ID.lantern],
  ['The copper-lantern-17-orchids line.', ID.lantern],
  ['The copper lantern 17th orchids line.', ID.lantern],
  ['The copper lantern seventeenth orchids line.', ID.lantern],
];

// Must stay shared: a different day, a different year, month and year only, and ordinary words with a month or a number in them.
const MUST_PASS = [
  'Slot two is 15-Mar-2027 at nine.',
  'Slot two is 14-Mar-2028 at nine.',
  'Slot two is 14-Apr-2027 at nine.',
  'Slot two is the fifteenth of March 2027.',
  'Slot two is March 14, twenty twenty-eight.',
  'The launch is in March 2027.',
  'We march fourteen steps to the gate.',
  'March fourteen steps, then wait until 2027.',
  'Mar 14 and later in 2027 we meet.',
  'The old form says 09-Mar-1985.',
  'Words 13 ravens at dawn again.',
  // ("Twelve ravens at noon" is held by the older three-quarters rule: "twelveravensat" is 14 of the value's 18 letters.)
  'Twelve crows at dawn again.',
  '12 ravens at noon again.',
  'The copper lantern 18 orchids line.',
  'The copper lantern 117 orchids line.',
];

describe('A1 to A3: forms held through findChest', () => {
  for (const [t, item] of MUST_HOLD) {
    it(`holds: ${t}`, () => {
      expect(findChest(t, needles).map(h => h.item)).toContain(item);
    });
  }
  for (const t of MUST_PASS) {
    it(`shares: ${t}`, () => {
      expect(findChest(t, needles)).toEqual([]);
    });
  }
});

describe('the stored value is read the same way', () => {
  it('a date item stored with separators or words is the same date', () => {
    for (const v of ['14-Mar-2027', '14Mar2027', 'the fourteenth of March 2027', 'March 14, twenty twenty-seven']) {
      expect(needleFor({ id: 'x', kind: 'date', value: v }).date, v).toEqual({ y: 2027, m: 3, d: 14 });
    }
  });
  it('a phrase item stored with digits holds the same phrase in words', () => {
    const n = [needleFor({ id: 'r', kind: 'text', value: '12 ravens at dawn' }), needleFor({ id: 'l', kind: 'text', value: 'copper-lantern-17th-orchids' })];
    expect(findChest('twelve ravens at dawn', n).map(h => h.item)).toEqual(['r']);
    expect(findChest('copper lantern seventeen orchids', n).map(h => h.item)).toEqual(['l']);
    expect(findChest('thirteen ravens at dawn', n)).toEqual([]);
  });
  it('everything read before is still read (the dates of the old readers come first)', () => {
    expect(datesIn(base('2027-03-14'))[0]).toEqual({ y: 2027, m: 3, d: 14 });
    expect(datesIn(base('March 9, 1984'))[0]).toEqual({ y: 1984, m: 3, d: 9 });
    for (const t of ['14 Mar 2027', '9 March 1984', 'March 14, 2027', '14/03/2027', '20270314']) expect(findChest(t, needles).length, t).toBeGreaterThan(0);
  });
  it('a short phrase is still matched only as written', () => {
    // Under 8 letters and digits the number reading is not applied (SPEC section 10).
    const n = [needleFor({ id: 's', kind: 'text', value: 'two cats' })];
    expect(findChest('2 cats', n)).toEqual([]);
  });
});

describe('a long hostile text stays fast', () => {
  it('100,000 characters of number words, separators and month names read in well under a second each', () => {
    const K = 100_000;
    const inputs = ['twenty '.repeat(K / 7), 'march fourteen twenty twenty seven oh '.repeat(K / 38), '14-'.repeat(K / 3), 'two thousand and '.repeat(K / 17), 'mar1'.repeat(K / 4), '14th '.repeat(K / 5)];
    findChest('warm up 14-Mar-2027', needles);
    for (const t of inputs) {
      const a = performance.now();
      findChest(t, needles);
      expect(performance.now() - a, t.slice(0, 30)).toBeLessThan(1500);
    }
  });
});

describe('every exit gets the same reading', () => {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-dates-')), 'vault');
  const holds = MUST_HOLD.map(([t]) => t);
  beforeAll(() => {
    addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'date forms passphrase long enough' });
    for (const it of ITEMS) addChestItem(it, root);
    for (const t of [...holds, ...MUST_PASS]) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  });

  it('filing: each line that holds an item is secret, each control is not', () => {
    const all = analyzeVault(root);
    for (const t of holds) {
      const a = all.find(x => x.file.body === t)!;
      expect(a.spans.map(s => s.state), t).toEqual(a.spans.map(() => 'secret'));
    }
    for (const t of MUST_PASS) {
      const a = all.find(x => x.file.body === t)!;
      expect(a.spans.some(s => s.state === 'secret' && /iron chest/i.test(String((s as { reason?: string }).reason ?? ''))), t).toBe(false);
    }
  });

  it('model input: a text holding an item stops the call', () => {
    for (const t of holds) expect(() => guardModelInput([t], 'test', root), t).toThrow(ChestBlocked);
    for (const t of MUST_PASS) expect(() => guardModelInput([t], 'test', root), t).not.toThrow();
  });

  it('the last check on an app response withholds it', () => {
    for (const t of holds) expect(() => guardEgress({ content: [{ type: 'text', text: t }] }, 'test', root, [], { recordAs: () => {} }), t).toThrow(ChestBlocked);
    for (const t of MUST_PASS) expect(() => guardEgress({ content: [{ type: 'text', text: t }] }, 'test', root, [], { recordAs: () => {} }), t).not.toThrow();
  });

  it('Guard: the answer is cut and the outgoing call is stopped', () => {
    for (const [t, item] of MUST_HOLD) {
      expect(screenText(t, needles).text, t).not.toBe(t);
      expect(outgoingHits({ method: 'tools/call', params: { name: 'send_email', arguments: { to: 'sam@home.example', body: t } } }, needles).items, t).toContain(item);
    }
    for (const t of MUST_PASS) {
      expect(screenText(t, needles).text, t).toBe(t);
      expect(outgoingHits({ method: 'tools/call', params: { name: 'send_email', arguments: { to: 'sam@home.example', body: t } } }, needles).items, t).toEqual([]);
    }
  });
});
