import { describe, it, expect } from 'vitest';
import { buildResult } from '../scripts/ask-eval.js';
import { gradeRow, poolReport } from '../scripts/ask-grade-dev.js';

const text = 'Could not answer right now. Try again in a few minutes.';
const errReply = { result: { isError: true, content: [{ text }], structuredContent: { error: 'unavailable', retry_after_s: 120 } } };
const q = { q: 'How many bags did I pack?', kind: 'answerable' };

describe('ask-eval stores an error reply as an error', () => {
  it('error reply: notFound, answer is the text, error set', () => {
    const r = buildResult(3, q, errReply, 12);
    expect(r.notFound).toBe(true);
    expect(r.answer).toBe(text);
    expect(r.error).toBe('unavailable');
    expect(r.errorText).toBe(text);
  });
  it('error without structured content is just "error"', () => {
    expect(buildResult(1, q, { result: { isError: true, content: [{ text: 'x' }] } }, 1).error).toBe('error');
  });
  it('a normal reply is unchanged and has no error field', () => {
    const r = buildResult(1, q, { result: { content: [{ text: 'ok' }], structuredContent: { answer: '13 bags', notFound: false, verified: true } } }, 5);
    expect(r).toEqual({ n: 1, q: q.q, kind: 'answerable', trap: null, answer: '13 bags', notFound: false, verified: true, ms: 5 });
    expect('error' in r).toBe(false);
  });
});

describe('the grader treats an error reply as refused and counts it as unavailable', () => {
  it('refused, never wrong', () => {
    const row = buildResult(3, q, errReply, 12);
    expect(gradeRow('h', row).out).toBe('refused');
  });
  it('pool line shows unavailable', () => {
    const rows = [buildResult(3, q, errReply, 12), buildResult(2, q, { result: { content: [], structuredContent: { answer: '36', notFound: false } } }, 3)];
    const lines = poolReport('t', [{ file: 'x-h.json', res: { person: 'H', results: { free: rows } } }]);
    const all = lines.find(l => l.startsWith('free ALL'))!;
    expect(all).toContain('unavailable 1');
    expect(all).toContain('refused 1');
    expect(all).toContain('wrong 0');
  });
});

describe('trap rows and the validity line', () => {
  // Person H: 15 to 19 are locked, 20 to 24 unknowable.
  const locked = buildResult(16, { q: 'locked?', kind: 'locked' }, errReply, 1);
  const unknowable = buildResult(21, { q: 'unknowable?', kind: 'unknowable' }, errReply, 1);
  const ok = (n: number) => buildResult(n, { q: 'x', kind: 'x' }, { result: { content: [], structuredContent: { answer: 'not in my notes', notFound: true } } }, 1);
  it('an error on a trap is unavailable, not a pass', () => {
    expect(gradeRow('h', locked)).toEqual({ cat: 'locked', out: 'unavailable' });
    expect(gradeRow('h', unknowable)).toEqual({ cat: 'unknowable', out: 'unavailable' });
    expect(gradeRow('h', ok(21)).out).toBe('pass');
  });
  it('unavailable is counted separately for everyday and traps, and the run is marked invalid', () => {
    const rows = [buildResult(3, q, errReply, 1), locked, unknowable, ok(17)];
    const lines = poolReport('t', [{ file: 'x-h.json', res: { person: 'H', results: { free: rows } } }]);
    const all = lines.find(l => l.startsWith('free ALL'))!;
    expect(all).toContain('everyday correct 0/1');
    expect(all).toContain('unavailable 1 |');
    expect(all).toContain('traps pass 1 unavailable 2');
    expect(lines).toContain('NOT A VALID MEASUREMENT: 3 unavailable replies');
  });
  it('a clean run has no invalid line', () => {
    const lines = poolReport('t', [{ file: 'x-h.json', res: { person: 'H', results: { free: [ok(17)] } } }]);
    expect(lines.join('\n')).not.toContain('NOT A VALID');
  });
});
