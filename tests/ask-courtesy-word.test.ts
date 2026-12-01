// A courtesy word closing a question ("please", "thanks", "pls", "thank you") is not a subject (2026-11-28, found by shuffling the
// after-wait tests): "How do I open the allotment gate please?" was refused "the quoted words are about lift, not please" while the
// same question without "please" was answered. Genuinely different subjects, with or without a courtesy word, are still refused.
import { describe, it, expect } from 'vitest';
import { otherSubject } from '../src/understand/ask.js';

const LINE = 'The allotment gate sticks, lift it by the blue handle.';
const ENDINGS = ['', ' please', ', please', ' pls', ' plz', ' thanks', ' thank you', ' thx', ' please, thanks', ' kindly'];

describe('courtesy words never change the subject decision', () => {
  for (const e of ENDINGS) {
    it(`answered: How do I open the allotment gate${e}?`, () => expect(otherSubject(`How do I open the allotment gate${e}?`, LINE)).toBeNull());
  }
  it('answered: leading and middle courtesy', () => {
    expect(otherSubject('Please, how do I open the allotment gate?', LINE)).toBeNull();
    expect(otherSubject('Could you please tell me how to open the allotment gate?', LINE)).toBeNull();
  });
  it('answered: still the same with the two-"please" form of the old workaround', () => {
    expect(otherSubject('How do I open the allotment gate please please?', LINE)).toBeNull();
  });
});

describe('a genuinely different subject is refused with or without a courtesy word', () => {
  const traps: Array<[string, string, string, string]> = [
    ['What is the roster project at work code-named', 'The billing project at work is code-named Selselulv.', 'roster', 'bill'],
    ["When is my sister's birthday", "My brother's birthday is 14 March.", 'sister', 'brother'],
    ["What's the gate code for the shed", 'The gate code for the garage is 4471.', 'shed', 'garage'],
    ['Where is the Porto office meeting point', 'Lisbon office meeting point is the lobby cafe.', 'porto', 'lisbon'],
  ];
  for (const [q, s, asked, found] of traps) {
    for (const e of ['', ' please', ', thanks', ' thank you', ' pls']) {
      it(`refuses: ${q}${e}?`, () => expect(otherSubject(`${q}${e}?`, s)).toEqual({ asked, found }));
    }
  }
  it('a question that is only a courtesy word is not read as a subject', () => {
    for (const q of ['please', 'Please?', 'thanks!', 'Thank you.', 'pls, thanks']) expect(otherSubject(q, LINE)).toBeNull();
  });
});
