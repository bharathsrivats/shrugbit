// A note that calls off one occasion is not a newer word on where or how much (2026-11-18, fresh person, now a development person: "Where does the
// chess club meet?" was held as "a newer note says otherwise" because another note said the club was cancelled that week). For a question about
// when, the cancellation still counts.
import { describe, it, expect } from 'vitest';
import { verifyAnswer } from '../src/sentinel/verify.js';

const CLUB = 'Chess club restarts today. Thursdays 18:30 to 20:00 in the library at Kvaloysletta school. 12 kids signed up.';
const MEDIATION = 'Mediation board meeting about the fence: Thursday 26 Nov at 10:00, Forliksradet, Tromso town hall. Taking the day off. Chess club is cancelled that week anyway.';

describe('a cancellation is about when, not where', () => {
  it('"Where does the chess club meet?" is not held for a note that cancels one week', () => {
    const v = verifyAnswer('Where does the chess club meet?', 'Thursdays 18:30 to 20:00 in the library at Kvaloysletta school. [1]', [CLUB, MEDIATION]);
    expect(v.ok).toBe(true);
  });
  it('"When does the chess club meet?" is still held when a newer note calls it off', () => {
    const v = verifyAnswer('When does the chess club meet?', 'Thursdays 18:30 to 20:00 in the library at Kvaloysletta school. [1]', [CLUB, MEDIATION]);
    expect(v.ok).toBe(false);
  });
});
