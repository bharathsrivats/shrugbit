// Iron Chest: the six items of the review's rejection of 26c7568, one block each.
// Every value is simulated. On 26c7568's match.ts the "holds" cases of items 1 to 4, the shape controls of item 6 and the time bounds of
// item 5 fail; the controls that must stay shared pass on both.
import { describe, it, expect } from 'vitest';
import { findChest, needleFor, shapeHits, type Needle } from '../src/chest/match.js';

type Kind = Parameters<typeof needleFor>[0]['kind'];
const item = (kind: Kind, value: string): Needle[] => [needleFor({ id: 'x', kind, value })];
const held = (t: string, n: Needle[]) => findChest(t, n).map(h => h.item).includes('x');
function block(name: string, kind: Kind, value: string, holds: string[], shares: string[]) {
  describe(`${name}: ${kind} ${value}`, () => {
    const n = item(kind, value);
    for (const t of holds) it(`holds: ${t}`, () => expect(held(t, n)).toBe(true));
    for (const t of shares) it(`shares: ${t}`, () => expect(held(t, n)).toBe(false));
  });
}

// 1. A mask joined to the digits, as bank statements print an account tail.
for (const [kind, value, tail] of [['account', '8801 2290 3345', '3345'], ['id', '123-45-6789', '6789'], ['phone', '+1 415 555 0142', '0142']] as const) {
  block('1 joined mask', kind, value, [`XXXXXXXX${tail}`, `XXXX${tail}`, `Acct XXXXXXXX${tail}`, `xxxx${tail}`, `xx${tail}`, `****${tail}`, `####${tail}`, `Card: XXXX-${tail}`],
    [`XXXXXXXX9999`, `XXXX9999`, `boxx${tail}`, `x${tail}`]);
}

// 2. Any separator between the hint and its count.
for (const [kind, value, tail, head] of [['account', '8801 2290 3345', '3345', '8801'], ['id', '123-45-6789', '6789', '1234']] as const) {
  block('2 hint separators', kind, value, [`last-4: ${tail}`, `last_4 ${tail}`, `last.4: ${tail}`, `last-four ${tail}`, `first-4: ${head}`, `first_4 ${head}`],
    [`last-4: 9999`, `first_4 9999`, `blast-4 ${tail}x`]);
}

// Any run of up to three characters that are not letters or digits between the hint and its count, "digits" run on
// after the count, and the mask glyphs ∙ ▪ ○ ⋯ ×.
for (const [kind, value, tail] of [['account', '8801 2290 3345', '3345'], ['id', '123-45-6789', '6789'], ['phone', '+1 415 555 0142', '0142']] as const) {
  block('D1 any separator', kind, value, [
    `last\u20134: ${tail}`, `last\u20144: ${tail}`, `last/4: ${tail}`, `last,4: ${tail}`, `last (4) ${tail}`, `last~4 ${tail}`, `last\u00b74: ${tail}`,
    `last4digits ${tail}`, `Last4digits: ${tail}`, `\u2219\u2219\u2219\u2219 ${tail}`, `\u25aa\u25aa\u25aa\u25aa ${tail}`, `\u25cb\u25cb\u25cb\u25cb ${tail}`, `\u22ef${tail}`, `\u00d7\u00d7\u00d7\u00d7${tail}`,
  ], [`last\u20134: 9999`, `last (4) 9999`, `last4digits 9999`, `\u2219\u2219\u2219\u2219 9999`, `\u00d7\u00d7\u00d7\u00d79999`, `blast/4: ${tail}x`]);
}

// 3. "day of" between the day and the month, "in" before the year, "the" after a leading year, the German "Mrz".
block('3 dates', 'date', '2027-03-14', [
  'the 14th day of March, 2027', 'this fourteenth day of March, two thousand twenty-seven', 'on the 14th day of March 2027',
  'the fourteenth of March in 2027', 'March fourteenth in twenty twenty-seven', '2027, the 14th of March', '14-Mrz-2027', '14. Mrz 2027',
], ['the 15th day of March, 2027', 'the 14th day of April, 2027', 'the 14th day of March, 2028', 'March 14th in 2028', 'the 14th day of the trip, March was cold']);
block('3 birthday', 'date', '1990-03-14', ['my birthday is the 14th day of March'], ['my birthday is the 15th day of March', 'the 14th day of March']);
block('3 amount', 'money', '₹18,45,000', ['Rs. 18.45 Lacs', '18.45 lacs'], ['Rs. 18.46 Lacs']);

// 4. The cue window is measured on the text as written: rewriting the text must not push a cue out of it.
block('4 window', 'account', '8801 2290 3345', ['ending: a x1 b x2 c x3 d x4 e x5 f x6 3345', 'last digits, see x1 x2 x3 x4 x5 x6 x7 x8 x9 x0 3345', 'ending x6 3345', 'last 4 x9 3345', 'ending x3345'],
  ['ending: a x1 b x2 c x3 d x4 e x5 f x6 9999']);
describe('4 window: shape rule', () => {
  const n = item('account', '8801 2290 3345');
  it('holds the cued run past six x tokens', () => expect(shapeHits('ending: a x1 b x2 c x3 d x4 e x5 f x6 3345', n)).toContain('x'));
});

// 5. Linear time: the digit-run readers on a long run and on digits split by markup (the markup-removed stream).
describe('5 time bounds (one process, after a warm call)', () => {
  const ns = (['account:8801 2290 3345', 'phone:415-555-0142', 'date:2027-03-14', 'money:$184,500', 'id:123-45-6789', 'text:type 1 diabetes'] as const)
    .map(x => { const i = x.indexOf(':'); return needleFor({ id: x, kind: x.slice(0, i) as Kind, value: x.slice(i + 1) }); });
  const fill = (u: string, n: number) => u.repeat(Math.ceil(n / u.length)).slice(0, n);
  findChest('warm 1 2 3 <b>4</b>', ns);
  for (const [name, t] of [['100 KB of digits', fill('1', 100_000)], ['200 KB of "1<b>"', fill('1<b>', 200_000)], ['200 KB of "12<!---->"', fill('12<!---->', 200_000)], ['100 KB of "1.5"', fill('1.5', 100_000)]] as const) {
    it(`${name} under 500 ms`, () => {
      const t0 = performance.now();
      findChest(t, ns);
      expect(performance.now() - t0).toBeLessThan(500);
    });
  }
});

// 6. A lone x before digits is not a mask without a hint word: phone extensions and references stay out of Guard's shape rule.
describe('6 lone x in the shape rule', () => {
  const ns = [...item('phone', '+1 415 555 0142'), ...item('account', '8801 2290 3345')];
  for (const t of ['Call 555-0100 x4321 tomorrow', 'Order ref x2090 shipped', 'Phone ext. x12, desk x3456']) {
    it(`shares: ${t}`, () => expect(shapeHits(t, ns)).toEqual([]));
  }
  for (const t of ['card ending x4321', 'Acct XXXXXXXX4321', 'last 4: 4321', 'Visa •••• 4321']) {
    it(`holds a cued tail: ${t}`, () => expect(shapeHits(t, ns).length).toBeGreaterThan(0));
  }
});
