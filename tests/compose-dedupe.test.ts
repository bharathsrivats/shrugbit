// The duplicate check that keeps one copy of a repeated note must decide exactly as comparing every pair did, while
// comparing far fewer (2026-10-02: on a vault of 6,404 notes the pairwise scan took seconds per app request).
// Differential test: thousands of random sequences, built to hit every case (exact copies, contained wordings with up to
// two extra words, 90% overlaps of long items, replacements by a longer wording, sizes at the 0.6 boundary), go
// through the old full scan and the new index; every decision and the final list must match.
import { describe, it, expect } from 'vitest';
import { DuplicateIndex, nearDuplicate, type Keepable } from '../src/context/compose.js';

type Item = Keepable & { id: number };
type Step = { id: number; kind: 'kept' | 'dup' | 'replaced'; of?: number };

/** The algorithm as it was: compare with every kept item, take the first match. */
function scan(items: Item[]): { steps: Step[]; kept: number[] } {
  const kept: Item[] = [];
  const steps: Step[] = [];
  for (const x of items) {
    const i = kept.findIndex(k => k.norm === x.norm || nearDuplicate(x.set, k.set));
    if (i === -1) { kept.push(x); steps.push({ id: x.id, kind: 'kept' }); continue; }
    if (x.set.size > kept[i].set.size) { steps.push({ id: x.id, kind: 'replaced', of: kept[i].id }); kept[i] = x; } else steps.push({ id: x.id, kind: 'dup', of: kept[i].id });
  }
  return { steps, kept: kept.map(k => k.id) };
}

function indexed(items: Item[]): { steps: Step[]; kept: number[] } {
  const d = new DuplicateIndex<Item>(items);
  const steps: Step[] = [];
  for (const x of items) {
    const i = d.find(x);
    if (i === -1) { d.push(x); steps.push({ id: x.id, kind: 'kept' }); continue; }
    const k = d.kept[i];
    if (x.set.size > k.set.size) { steps.push({ id: x.id, kind: 'replaced', of: k.id }); d.replace(i, x); } else steps.push({ id: x.id, kind: 'dup', of: k.id });
  }
  return { steps, kept: d.kept.map(k => k.id) };
}

// A small seeded generator, so a failure can be replayed.
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
const VOCAB = Array.from({ length: 80 }, (_, i) => `w${i}`);

function makeSequence(seed: number): Item[] {
  const r = rng(seed);
  const pick = () => VOCAB[Math.floor((r() ** 2) * VOCAB.length)]; // skewed: some words are common
  const words = (n: number) => Array.from({ length: n }, pick);
  const items: Item[] = [];
  const n = 20 + Math.floor(r() * 120);
  for (let id = 0; id < n; id++) {
    let w: string[];
    const base = items.length ? items[Math.floor(r() * items.length)].norm.split(' ').filter(Boolean) : [];
    const mode = r();
    if (!base.length || mode < 0.3) w = words(Math.floor(r() * 30)); // fresh, sizes 0 to 29
    else if (mode < 0.45) w = [...base]; // an exact copy
    else if (mode < 0.6) w = [...base, ...words(1 + Math.floor(r() * 2))]; // contains it, one or two words more
    else if (mode < 0.75) w = base.slice(0, Math.max(0, base.length - 1 - Math.floor(r() * 2))); // contained in it
    else if (mode < 0.9) w = base.map(x => (r() < 0.08 ? pick() : x)); // a long item, slightly changed
    else w = [...base].sort(() => r() - 0.5); // the same words in another order
    const norm = w.join(' ');
    items.push({ id, norm, set: new Set(w) });
  }
  return items;
}

describe('the duplicate index decides exactly as the full scan', () => {
  it('3,000 random sequences: every decision and the final list match', () => {
    let decisions = 0;
    let dups = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const items = makeSequence(seed);
      const a = scan(items);
      const b = indexed(items);
      expect(b, `seed ${seed}`).toEqual(a);
      decisions += a.steps.length;
      dups += a.steps.filter(s => s.kind !== 'kept').length;
    }
    // The sequences really exercise the matching (not a vacuous pass): many duplicates and replacements.
    expect(decisions).toBeGreaterThan(150_000);
    expect(dups).toBeGreaterThan(30_000);
  });

  it('sizes at the 60% boundary (5, 10, 15 words) still find a contained wording', () => {
    for (const n of [5, 10, 15]) {
      const base = Array.from({ length: n - 2 }, (_, i) => `rare${n}x${i}`);
      const longer = [...base, 'extra1', 'extra2'];
      const items: Item[] = [
        { id: 0, norm: base.join(' '), set: new Set(base) },
        { id: 1, norm: longer.join(' '), set: new Set(longer) },
      ];
      expect(indexed(items)).toEqual(scan(items));
      expect(scan(items).steps[1].kind).toBe('replaced');
    }
  });

  it('templated notes are not compared with each other (2026-10-03: 15 times the time for 4 times the notes)', () => {
    // 2,000 "order N has shipped" notes: each shares most words with every other, but none is a copy.
    const items: Item[] = Array.from({ length: 2000 }, (_, id) => {
      const w = ['order', `n${id}`, 'has', 'shipped', 'from', 'the', 'warehouse', `w${id % 7}`, 'today'];
      return { id, norm: w.join(' '), set: new Set(w) };
    });
    const d = new DuplicateIndex<Item>(items);
    for (const x of items) if (d.find(x) === -1) d.push(x);
    expect(d.kept.length).toBe(2000);
    // Comparing every pair is 1,999,000 comparisons; the bound for the 60% rule alone took in "order" and "shipped".
    expect(d.compared).toBeLessThan(2000);
    // A real copy among them is still found.
    expect(d.find({ norm: items[1234].norm, set: new Set(items[1234].set) })).toBe(1234);
  });
});

