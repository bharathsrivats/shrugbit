// A number next to the name of an ID document is a secret (2026-11-06). Two runs found that "Passport number:
// K84729163" was recognised as an ID document but not marked secret, so it passed Guard with no Iron Chest, and an app with the Identity area
// ticked read it. A mention of the document, and a date, are not secrets. And a sentence secret cut across two sends is put back together
// even when the call carries other fields ("to") between the halves: 44 of 112 cut points got through.
import { describe, it, expect } from 'vitest';
import { detectRanges } from '../src/context/silo.js';
import { outgoingHits } from '../src/guard/guard-checks.js';
import { needleFor } from '../src/chest/match.js';

const secret = (t: string) => detectRanges(t).some(d => d.secret);

describe('an ID number is a secret', () => {
  it.each(['Passport number: K84729163', 'My passport is K84729163.', 'passport no K84729163', 'Passport: 123456789', "Driver's license D1234567", 'social security 078-05-1120', 'Aadhaar 2345 6789 0123'])('%s', t => { expect(secret(t), t).toBe(true); });
  it.each(['My passport expires in March.', 'Passport renewal takes six weeks.', 'passport appointment 2026-11-05', 'The passport office opens at 9am.', 'social security 2024-08 statement', 'Ref K84729163 thanks'])('not a secret: %s', t => { expect(secret(t), t).toBe(false); });
});

describe('a sentence secret split across two sends', () => {
  const needles = [needleFor({ id: 'c', kind: 'text', value: 'Seeing a divorce lawyer' })];
  const send = (body: string, to = 'approved@home.example') => ({ method: 'tools/call', params: { name: 'send_email', arguments: { to, subject: 'hello', body } } });
  const hits = (first: unknown, second: unknown) => { const a = outgoingHits(first, needles, []); return outgoingHits(second, needles, [a.mine]).items; };
  it('is stopped with a "to" and a "subject" in each call, at each cut', () => {
    for (const [a, b] of [['Seeing a', 'divorce lawyer'], ['Seeing a divorce', 'lawyer'], ['seeing a', 'divorce lawyer next week']]) expect(hits(send(a), send(b)), `${a} | ${b}`).toEqual(['c']);
  });
  it('is stopped when the two sends have other messages between them', () => {
    const first = outgoingHits(send('Seeing a'), needles, []);
    const mid = outgoingHits(send('Lunch on Friday?'), needles, [first.mine]);
    expect(outgoingHits(send('divorce lawyer'), needles, [first.mine, mid.mine]).items).toEqual(['c']);
  });
  it('two ordinary sends are not stopped', () => {
    expect(hits(send('See you at the lawyer'), send('Dinner on Friday, divorce is not on the menu'))).toEqual([]);
  });
});
