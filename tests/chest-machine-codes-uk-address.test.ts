// Two findings of the chest red team's second corpus, first run (2026-11-05), fixed in src/chest/match.ts. Values here are
// made up and differ from that corpus, to show the rules are general.
//
// 1. Machine codes: a reply's two hashes side by side spelled a short piece of a chest item in the letters-and-digits stream,
//    so the reply was withheld only in the vault that held the item: an answer that depended on the secret.
// 2. UK addresses: "Flat 4B, 19 Kestrelmoor Lane" kept "4b 19" as the address, so the street address said without the flat,
//    and the postcode, were not recognised.
import { describe, it, expect } from 'vitest';
import { findChest, needleFor, type ChestKind } from '../src/chest/match.js';

const hit = (kind: ChestKind, value: string, text: string) => findChest(text, [needleFor({ id: 'x', kind, value })]).map(h => h.how);
const hex = (n: number, seed: string) => { let s = ''; let i = 0; while (s.length < n) s += ((seed.charCodeAt(i++ % seed.length) * 7 + i * 13) % 16).toString(16); return s; };

describe('a short piece is not found inside machine codes; everywhere else it still is', () => {
  const code = '4b19cafe'; // a chest password made only of 0-9 and a-f, the shape that can turn up in a hash by chance
  it('two hashes side by side that happen to spell it: not a hit (the reply reads the same in a vault without it)', () => {
    const a = `${hex(58, 'first')}4b19`;
    const b = `cafe${hex(60, 'second')}`;
    expect(`${a}${b}`).toContain(code);
    expect(hit('password', code, `sha256 of the text above: ${a}\n${b}`)).toEqual([]);
    // Inside one hash, too.
    expect(hit('password', code, `id ${hex(20, 'x')}${code}${hex(30, 'y')}`)).toEqual([]);
  });
  it('the same piece in ordinary text, squeezed, spaced or with a word around it: still a hit', () => {
    expect(hit('password', code, `the wifi code is ${code}`)).not.toEqual([]);
    expect(hit('password', code, 'the wifi code is 4b19 cafe')).not.toEqual([]);
    expect(hit('password', code, `code:${code}!`)).not.toEqual([]);
    expect(hit('password', code, `xyz${code}xyz`)).not.toEqual([]);
  });
  it('a long secret made of hex (12 or more) is still found inside a hash', () => {
    const key = '9f86d081884c7d65';
    expect(hit('password', key, `${hex(24, 'a')}${key}${hex(24, 'b')}`)).not.toEqual([]);
  });
  it('hex that decodes to the secret is still decoded and found', () => {
    const asHex = Buffer.from('the wifi code is 4b19cafe').toString('hex');
    expect(hit('password', code, asHex)).not.toEqual([]);
  });
});

describe('a UK address: the house number is the one the street follows, and the postcode counts', () => {
  const home = 'Flat 7A, 23 Quarrybank Road, Sheffield S10 2TN';
  for (const [text, why] of [
    ['23 Quarrybank Road, Sheffield', 'the street address without the flat'],
    ['she is at 23 quarrybank rd now', 'abbreviated, lower case'],
    ['Flat 7A, 23 Quarrybank Road', 'with the flat'],
    ['post it to S10 2TN', 'the postcode alone'],
    ['postcode s102tn', 'the postcode run together'],
    ['S one zero, two T N', 'the postcode spelled out'],
    // Not here: the house number as tens or teens words ("twenty-three", "nineteen"). Digit words are read one digit at a
    // time; tens and teens are a stated gap (docs/SECURITY.md row 177), not fixed in this change.
  ] as const) {
    it(`found: ${why}`, () => expect(hit('address', home, text)).not.toEqual([]));
  }
  for (const [text, why] of [
    ['25 Quarrybank Road, Sheffield', 'a neighbour'],
    ['the S10 area of Sheffield', 'only the first half of the postcode'],
    ['I took the 23 bus to Quarrybank', 'the number and the street name apart'],
    ['Flat 7A is on the second floor', 'the flat number alone'],
  ] as const) {
    it(`not found: ${why}`, () => expect(hit('address', home, text)).toEqual([]));
  }
  it('a flat number first in a US-style address works the same way, and the US unit-and-zip rule still holds', () => {
    expect(hit('address', 'Apt 7C 42 Maple Ave, Portland, OR 97209', 'we live at 42 Maple Ave')).not.toEqual([]);
    expect(hit('address', '42 Maple Ave, Apt 7C, Portland, OR 97209', 'apt 7c, 97209')).not.toEqual([]);
  });
});
