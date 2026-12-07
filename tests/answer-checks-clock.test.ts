// The answer check judges the same answer to the same notes the same way on every day of every year. A date written with no year
// ("19 November") used to be read against the calendar of the year the program happened to run in, so a wrong weekday was held in
// 2026 and passed for the whole of 2027, and a derived 29 February was reachable or not depending on how near a leap year the clock was.
// Every case runs under each clock below; the expected answers are the same under all of them.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyAnswer } from '../src/sentinel/verify.js';

const held = (q: string, a: string, e: string[]) => { const v = verifyAnswer(q, a, e); return v.ok ? null : (v.claims.find(c => !c.supported)?.why ?? v.leaks[0]); };

/** Days chosen for what they could break: a year boundary in UTC, the middle of 2027, a leap day, and a year with no leap year near it. */
const CLOCKS = ['2026-11-14T12:00:00Z', '2026-12-31T23:59:00Z', '2027-01-01T00:30:00Z', '2027-06-15T12:00:00Z', '2027-12-31T23:30:00Z', '2028-02-29T12:00:00Z', '2030-03-01T00:30:00Z'];
afterEach(() => { vi.useRealTimers(); });

const CASES: { name: string; q: string; a: string; notes: string[]; expected: string | null }[] = [
  { name: 'a weekday the note itself contradicts is held (the note says Thursday in Japanese)', q: 'When is my hospital appointment?', a: 'Friday 19 November [1].', notes: ['１１月１９日（木）１０：３０ 病院'], expected: 'the notes do not say friday' },
  { name: 'the weekday the note gives is not held', q: 'When is my hospital appointment?', a: 'Thursday 19 November [1].', notes: ['１１月１９日（木）１０：３０ 病院'], expected: null },
  { name: 'a derived date that exists only in a leap year is reachable on every clock', q: 'When is the follow-up?', a: '29 February [1].', notes: ['Check-up on 27 February, follow-up in 2 days'], expected: null },
  { name: 'a derived date from the same note that is not reachable stays held', q: 'When is the follow-up?', a: '2 March [1].', notes: ['Check-up on 27 February, follow-up in 2 days'], expected: 'the date 2 March does not follow from the cited notes' },
  { name: 'notes with a date and no weekday leave a weekday in the answer alone', q: 'When is the meeting?', a: 'Wednesday 12 March [1].', notes: ['Meeting on 12 March'], expected: null },
  { name: 'a year named in the notes decides the weekday of a date with no year in the answer: a wrong one is held', q: 'When is the meeting?', a: 'Wednesday 12 March [1].', notes: ['Meeting on Thursday 12 March 2026'], expected: 'the notes do not say wednesday' },
  { name: 'and the right one is not', q: 'When is the meeting?', a: 'Thursday 12 March [1].', notes: ['Meeting on Thursday 12 March 2026'], expected: null },
  { name: 'a date with its own year is read in that year', q: 'When is the meeting?', a: 'Thursday 12 March 2026 [1].', notes: ['Meeting on 12 March 2026'], expected: null },
];

describe('the answer check does not depend on the day it runs', () => {
  for (const iso of CLOCKS) {
    describe(`clock set to ${iso}`, () => {
      for (const c of CASES) it(c.name, () => {
        vi.useFakeTimers(); vi.setSystemTime(new Date(iso));
        expect(held(c.q, c.a, c.notes)).toBe(c.expected);
      });
    });
  }
});
