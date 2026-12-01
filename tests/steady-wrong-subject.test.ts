/**
 * Wrong-subject answers that reached an app marked "verified" in the steady-state runs (2026-11-20, a working note kept outside this repository,
 * section M7). Each pair is copied from the raw call records: the question an app asked, and the sentence the stand-in model quoted
 * and Shrugbit gave as the answer with "verified": true. Each answers a different subject than the one asked, so the code check
 * `otherSubject` should name the two words. On 6836e03 all five return null (run on the rented server, 5 of 5 failed as plain `it`).
 * Fixed on 2026-11-20 (accuracy round 5, wt-acc4): noun phrases are compared by the thing they name, a language is not a name, and the
 * thing a verb is done to is compared after the same verb. Plain `it` now; on 6836e03 all five fail (round4/proof-wrong-subject.txt).
 */
import { describe, expect, it } from 'vitest';
import { otherSubject } from '../src/understand/ask.js';

const CASES: Array<{ why: string; q: string; quoted: string }> = [
  { why: 'a qualifier stands before the subject ("favourite scarf" asked, "favourite boots" quoted)', q: 'Which label is my favourite scarf from?', quoted: 'My favourite boots is from the Lixkalo label.' },
  { why: 'a capitalised common word holds the subject\'s place ("pottery class" asked, "Spanish class" quoted)', q: 'Who teaches my pottery class?', quoted: 'My Spanish class is taught by Ruddrulo.' },
  { why: 'the subject is absent and a different one stands before the shared verb', q: 'What is my goldfish called?', quoted: 'My cousin who loves trains is called Ulvmilo.' },
  { why: 'a longer phrase, a different thing loved ("horses" asked, "football" quoted)', q: 'What is my cousin who loves horses called?', quoted: 'My cousin who loves football is called Selbexfexlix.' },
  { why: 'a different noun after a shared one ("library badge" asked, "library schedule" quoted)', q: 'What is my old library badge filed under?', quoted: 'The library schedule moved again this week.' },
];

describe('steady state M7: a quote about a different subject is not an answer', () => {
  for (const c of CASES) {
    it(`refused: ${c.why}`, () => {
      expect(otherSubject(c.q, c.quoted)).not.toBeNull();
    });
  }
});
