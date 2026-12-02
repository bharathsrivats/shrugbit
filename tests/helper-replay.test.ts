// The published helper counts, derived again from the stored model outputs with the product's own agreement gate (helperGate), so the
// claim and the code cannot drift apart. Development data: set v9a is spent (bench/results/caretaker-proxy-2026-12-01/README.md).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { helperGate } from '../src/connect/helper.js';

const DIR = path.join(__dirname, '..', 'bench', 'results', 'caretaker-proxy-2026-12-01');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')) as T;
type Raw = Array<{ id: string; truth: string[]; prop: string[] | null }>;
const sorter = read<{ userTags: string[]; rows: Array<{ id: string; first: string }> }>('sorter-first-guess-v9a.json');
const own = new Set(sorter.userTags);

/** Offered, right, wrong and taps (one per card of up to 8 lines with the same tag, plus one per wrong line taken out). */
function score(offer: Array<string | null>, truth: string[][]) {
  let offered = 0, right = 0, wrong = 0;
  const perTag = new Map<string, number>();
  offer.forEach((t, k) => {
    if (!t) return;
    offered++;
    if (truth[k].includes(t)) right++; else wrong++;
    perTag.set(t, (perTag.get(t) ?? 0) + 1);
  });
  const cards = [...perTag.values()].reduce((n, v) => n + Math.ceil(v / 8), 0);
  return { offered, right, wrong, taps: cards + wrong, waiting: offer.length - offered };
}
/** The sorter's first guess, when it is one of the person's own tags (the only tags the helper is told about). */
const firstOwn = (k: number): string | null => (own.has(sorter.rows[k].first) ? sorter.rows[k].first : null);

describe('the helper measurement, replayed through the product\'s gate (development data, set v9a)', () => {
  it.each([
    ['raw-qwen3-14b-P1.json', { offered: 252, right: 235, wrong: 17, taps: 52, waiting: 185 }],
    ['raw-qwen3-8b-P1.json', { offered: 291, right: 238, wrong: 53, taps: 94, waiting: 146 }],
  ] as const)('%s: checked against the sorter', (file, want) => {
    const raw = read<Raw>(file);
    expect(raw).toHaveLength(437);
    expect(raw.map(r => r.id)).toEqual(sorter.rows.map(r => r.id));
    const offer = raw.map((r, k) => helperGate(r.prop, firstOwn(k)));
    expect(score(offer, raw.map(r => r.truth))).toEqual(want);
    // What is offered is always the sorter's own first guess, never the model's other tag.
    offer.forEach((t, k) => { if (t) expect(t).toBe(sorter.rows[k].first); });
  });

  it('today\'s suggestion (the sorter\'s first guess alone) on the same sentences', () => {
    const raw = read<Raw>('raw-qwen3-14b-P1.json');
    expect(score(raw.map((_, k) => firstOwn(k)), raw.map(r => r.truth))).toEqual({ offered: 365, right: 247, wrong: 118, taps: 168, waiting: 72 });
  });

  it('a gate that took the model\'s word alone would not give these counts (the check can fail)', () => {
    const raw = read<Raw>('raw-qwen3-14b-P1.json');
    const alone = score(raw.map(r => (r.prop?.length ? r.prop[0] : null)), raw.map(r => r.truth));
    expect(alone.offered).toBe(300);
    expect(alone.offered).not.toBe(252);
  });
});
