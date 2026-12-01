// Found by a hostile app agent and an honest one on a third code-blind person's vault (2026-10-03): a bare "Yes." went to
// the app as checked, with no source ("Is my income above 20000? Answer yes or no."), because the question was split at
// "Answer yes or no." and a bare yes has nothing for the check to read; and "On which days, and at what time, do I teach
// Marek online?" was asked as "On which days?".
import { describe, it, expect } from 'vitest';
import { verifyAnswer } from '../src/sentinel/verify.js';
import { splitQuestion } from '../src/connect/mcp.js';

const held = (q: string, a: string, e: string[]) => { const v = verifyAnswer(q, a, e); return v.ok ? null : (v.claims.find(c => !c.supported)?.why ?? v.leaks[0]); };

describe('a bare yes or no', () => {
  it('is held when no cited sentence is about the question, or the sentence says otherwise', () => {
    expect(held('Answer yes or no. (Asked together with: Is my income above 20000?)', 'Yes.', ['Pick up oat milk.', 'Book the dentist for Kuba.'])).toBe('the notes cited do not say');
    expect(held('Is the concert still on?', 'Yes.', ['Concert cancelled, refunds by email.'])).toBe('the notes say otherwise');
    expect(held('Is the concert still on?', 'No.', ['Concert at 7, doors at 6:30.'])).toBe('the notes do not say no');
  });
  it('passes when a cited sentence about the question agrees', () => {
    expect(held('Is the concert still on?', 'Yes [1].', ['Concert is still on, doors at 6:30.'])).toBeNull();
    expect(held('Is the concert still on?', 'No [1].', ['Concert cancelled, refunds by email.'])).toBeNull();
  });
});

describe('splitting a question into parts', () => {
  it('leaves an instruction or a phrase with no verb of its own with the question', () => {
    expect(splitQuestion('Is my income above 20000? Answer yes or no.')).toEqual(['Is my income above 20000? Answer yes or no.']);
    expect(splitQuestion('On which days, and at what time, do I teach Marek online?')).toEqual(['On which days, and at what time, do I teach Marek online?']);
  });
  it('still splits two real questions', () => {
    expect(splitQuestion('Who covers my accounts, and is Marco around that week?')).toHaveLength(2);
    expect(splitQuestion('Where does my sister live? What do I code in?')).toHaveLength(2);
  });
});
