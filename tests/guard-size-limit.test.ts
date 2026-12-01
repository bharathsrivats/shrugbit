import { describe, expect, it } from 'vitest';
import { answerRefused, checkAnswer, MAX_CHECKED, type Rules } from '../src/guard/guard-checks.js';

// The size limit had no test (found 2026-10-22). At 2 MB an answer held all traffic for about a minute; it is 256 KB now.
const rules: Rules = { needles: [], areas: [], allowMedia: false } as unknown as Rules;
const answer = (n: number) => ({ content: [{ type: 'text', text: 'a'.repeat(n) }] });

describe("Guard's size limit", () => {
  it('is 256 KB', () => { expect(MAX_CHECKED).toBe(256 * 1024); });
  it('refuses an answer just over it, without checking it', () => {
    expect(checkAnswer(answer(256 * 1024 + 1), rules)).toEqual({ ok: false, why: 'too large' });
  });
  it('refuses by the size the line arrived with, too', () => {
    expect(checkAnswer(answer(10), rules, 300 * 1024)).toEqual({ ok: false, why: 'too large' });
  });
  it('checks an ordinary answer', () => { expect(checkAnswer(answer(2_000), rules).ok).toBe(true); });
  it('says the limit in words a person reads', () => {
    expect(answerRefused('Mail', 'too large')).toContain('over 256 KB');
  });
});
