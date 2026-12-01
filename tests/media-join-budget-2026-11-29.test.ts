// The joining budget and media (2026-11-29). Long single runs of base64 (a sound, a picture, sent twice, with field names) were withheld whole
// because every join of two unreadable words spent the 200,000. Those joins are now counted apart, in proportion to the text; joins that
// read keep the fixed budget. An item cut over pieces is still found next to a long run, and past either budget every item is held. Made-up values.
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { decodings, findChest, IDLE_MAX, JOIN_BUDGET, joinBudget, JOINS_OVER, encodedWindows, needleFor, shapeHits } from '../src/chest/match.js';
import type { ChestItem } from '../src/chest/chest.js';
import { checkAnswer } from '../src/guard/guard-checks.js';
import { unsaidNumber } from '../src/understand/ask.js';

const needles = [needleFor({ id: 'z', kind: 'id', value: 'ZX9981QQ4417' } as ChestItem)];
const rules = { needles, areas: [], allowMedia: true, maxChecked: 4 * 1024 * 1024 };
// Bytes that are the same on every run.
const bytes = (n: number, seed: string) => { const out: Buffer[] = []; for (let i = 0; i * 32 < n; i++) out.push(createHash('sha256').update(`${seed}${i}`).digest()); return Buffer.concat(out).subarray(0, n); };
const answer = (data: string) => { const content = [{ type: 'audio', data, mimeType: 'audio/wav' }]; return { content, structuredContent: { content } }; };
const split = Buffer.from('ZX-9981-QQ-4417').toString('base64').match(/.{1,8}/g)!;

describe('media through the joining budget', () => {
  for (const kb of [60, 140, 300]) it(`${kb} KB of bytes, sent twice, passes byte for byte`, () => {
    const a = answer(bytes(kb * 1024, 'm').toString('base64'));
    const r = checkAnswer(a, rules);
    expect(r.ok && JSON.stringify(r.checked) === JSON.stringify(a)).toBe(true);
  });
  it('the item inside the bytes, as base64 inside the base64, or cut over lines before or after a long run: never passes', () => {
    const run = bytes(160 * 1024, 'm').toString('base64');
    const held = (text: string) => findChest(text, needles).some(h => h.item === 'z');
    for (const sep of ['\n', ' ', '+', '<br>']) {
      expect(held(`${run}\n${split.join(sep)}\n`), `after ${sep}`).toBe(true);
      expect(held(`${split.join(sep)}\n${run}`), `before ${sep}`).toBe(true);
      const r = checkAnswer({ content: [{ type: 'audio', data: run, mimeType: 'audio/wav' }, { type: 'text', text: split.join(sep) }] }, rules);
      expect(JSON.stringify(r).includes(split[0]), `answer ${sep}`).toBe(false);
    }
    const r = checkAnswer({ content: [{ type: 'audio', data: Buffer.from('Locker ZX-9981-QQ-4417 at noon').toString('base64'), mimeType: 'audio/wav' }] }, rules);
    expect(JSON.stringify(r)).toContain('withheld');
  });
  it('joins that read have the same 200,000 whatever the size of the text; past it every item is held', () => {
    const t = `${bytes(300 * 1024, 'm').toString('base64')}\n${'QUJD '.repeat(4000)}`;
    const b = joinBudget(t.length);
    expect(b.left).toBe(JOIN_BUDGET);
    encodedWindows(t.split('\n'), b);
    expect(b.over && b.left < 0).toBe(true);
    expect(b.joins).toBeLessThan(40_000);
    expect(findChest(t, needles)).toEqual([{ item: 'z', how: JOINS_OVER }]);
    expect(shapeHits(t, needles)).toEqual(['z']);
  });
  it('joins that do not read are bounded by the size of the text; past it every item is held', () => {
    expect(joinBudget(1000).idle).toBe(JOIN_BUDGET);
    // Two characters a line: up to five joins for each start word.
    const t = bytes(60 * 1024, 'm').toString('base64').match(/.{1,2}/g)!.join('\n');
    const t0 = performance.now();
    expect(findChest(t, needles)).toEqual([{ item: 'z', how: JOINS_OVER }]);
    expect(performance.now() - t0).toBeLessThan(5000);
  });
  it('the work of one reading is bounded in joins, whatever the size: 2 MB and 8 MB of two-character lines make the same number, then held', () => {
    const work = (n: number) => { const t = '//\n'.repeat(n / 3); const b = joinBudget(t.length); encodedWindows(t.split('\n'), b); return b; };
    const two = work(2_097_152), eight = work(8_388_608);
    expect([two.over, eight.over]).toEqual([true, true]);
    expect(two.joins).toBe(eight.joins);
    expect(two.joins).toBeLessThan(1_200_000);
    expect(joinBudget(8_388_608).idle).toBe(IDLE_MAX);
    expect(findChest('//\n'.repeat(700_000), needles)).toEqual([{ item: 'z', how: JOINS_OVER }]);
  });
});

describe('a question an app asks has the one strict number, unreadable joins included', () => {
  const src = { sentences: [{ text: 'The plumber comes at noon.' }] } as unknown as Parameters<typeof unsaidNumber>[1];
  const q = (reads: number, silent: number) => 'QUJD\n'.repeat(reads) + '//\n'.repeat(silent);
  it('a question held by the one number for readable and unreadable joins together is held', () => {
    expect(joinBudget().idle).toBeNull();
    expect(unsaidNumber(q(30, 2000), src)).toBe(true); // passed on 14f6af2f
    expect(unsaidNumber(q(0, 3000), src)).toBe(true);
    const b = joinBudget();
    decodings(q(0, 6000), b); // unreadable joins alone spend it
    expect(b.over).toBe(true);
  });
  it('shorter ones are not', () => { for (const [r, n] of [[0, 50], [30, 50], [10, 2000]]) expect(unsaidNumber(q(r, n), src)).toBe(false); });
});
