import { describe, it, expect } from 'vitest';
import { questionsPerDay, type Probe, type ProbeRow } from '../scripts/bench-asks-on-demand.js';

// Two sentences, three classes (a and b are the person's tags). Sentence 1: the shipped embedder is sure of a, the second embedder is sure of b,
// so the two-model rule makes it wait (a run with both embedders installed stores exactly that). Sentence 2: both embedders are sure of a.
const classes = ['a', 'b', 'other'];
const row = (id: string, s: number[], tags: string[], to: string[], held: boolean): ProbeRow => ({
  id, kind: 'clear', note: 'n', text: id, truth: ['a'], s, areaHeld: false,
  okSingle: { a: true, b: true }, okPair: {}, shipped: { to, held, tags },
});
const shipped: Probe = { set: 'syn', model: 'm', classes, userTags: ['a', 'b'], rows: [
  row('s1', [0.8, 0.1, 0.0], [], [], true),
  row('s2', [0.8, 0.1, 0.0], ['a'], ['a'], false),
] };
const second: Probe = { set: 'syn', model: 'm2', classes, userTags: ['a', 'b'], rows: [
  { ...row('s1', [0.1, 0.8, 0.0], [], [], true) },
  { ...row('s2', [0.8, 0.1, 0.0], ['a'], ['a'], false) },
] };

describe('bench-asks-on-demand replay check rule', () => {
  it('stops when stored verdicts are two-model but checked as one-model (the default, unchanged)', () => {
    expect(() => questionsPerDay(shipped, second, { trials: 2 })).toThrow(/replay of the one-model rule differs/);
  });
  it('passes against the two-model rule and counts the sentence the agreement made wait', () => {
    const r = questionsPerDay(shipped, second, { trials: 2, checkRule: 'two-model' });
    expect(r.replay).toMatch(/two-model rule replayed on 2 sentences matches the real pipeline on 2 of 2/);
    expect(r.rules['two-model'].waiting).toBe(1);
    expect(r.rules['two-model'].today).toBe(1);
    expect(r.rules['one-model'].waiting).toBe(0);
  });
});
