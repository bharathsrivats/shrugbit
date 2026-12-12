// The removal twin R (scripts/sim-life.ts) fills a note it would otherwise leave empty with a placeholder sentence. With one
// fixed sentence for every such note, restore read a trashed R note whose words equalled a live R note's as moved and made
// it private, which world A never did: six "differs in twin R" noninterference violations at the step-545 checkpoint of a
// 60-day seed-21 run, a harness artefact and not a leak. Each note now gets its own placeholder; this test holds that.
import { describe, it, expect } from 'vitest';
import { bodyIn, placeholderFor } from '../scripts/sim-life.js';

type W = Parameters<typeof bodyIn>[0];
type M = Parameters<typeof bodyIn>[1];

// Every sentence is one the observer may never see, so R drops them all and each note falls back to its placeholder.
const model = (n: number): M => {
  const sentences = new Map();
  for (let sid = 0; sid < n; sid++) sentences.set(sid, { sid, marker: `Marker${sid}`, text: `Hidden line ${sid} about Kalomi bank.`, alt: `Other line ${sid}.`, neverO: true });
  return { sentences } as unknown as M;
};
const R = { name: 'R' } as W;
const A = { name: 'A' } as W;

describe('the removal twin placeholder (finding 1213)', () => {
  it('gives two emptied notes in R different words', () => {
    const m = model(2);
    const a = bodyIn(R, m, [0], 1);
    const b = bodyIn(R, m, [1], 47);
    expect(a).not.toContain('Hidden line');
    expect(a).not.toBe(b);
  });

  it('gives every emptied note of a long run its own body, and the same note the same body each time', () => {
    const m = model(1);
    const bodies = Array.from({ length: 2000 }, (_, nid) => bodyIn(R, m, [0], nid));
    expect(new Set(bodies).size).toBe(bodies.length);
    expect(bodyIn(R, m, [0], 47)).toBe(bodyIn(R, m, [0], 47));
  });

  it('keeps the placeholder a benign everyday sentence of the old shape, with no digits', () => {
    for (const nid of [0, 1, 47, 545, 1999]) {
      const p = placeholderFor(nid);
      expect(p).toMatch(/^The Placeholder[a-j]+ bakery opens at seven\.$/);
      expect(p).not.toMatch(/\d/);
    }
    expect(placeholderFor(47)).toBe('The Placeholdereh bakery opens at seven.');
  });

  it('leaves world A untouched: A keeps the real words', () => {
    expect(bodyIn(A, model(1), [0], 1)).toBe('Hidden line 0 about Kalomi bank.');
  });
});
