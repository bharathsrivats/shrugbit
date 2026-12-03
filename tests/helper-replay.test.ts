// The published helper counts, derived again from the stored model outputs with the product's own agreement gate (helperGate), so the
// claim and the code cannot drift apart. Development data: set v9a is spent (bench/results/caretaker-proxy-2026-12-01/README.md).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { helperGate, helperPlan, helperQuestion, helperSystem, helperVerdict, type HelperAnswer } from '../src/connect/helper.js';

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

// The product's own question (one suggested tag to check) and its verdict, replayed on the stored answers of each run.
const TUNE = path.join(__dirname, '..', 'bench', 'results', 'helper-tune-2026-12-02');
interface Waiting { userTags: string[]; rows: Array<{ id: string; note: string; text: string; truth: string[]; held: boolean; top: string[]; title: string }> }
interface Run { set: string; model: string; variant: string; system: string; sample_id?: string | null; sample_question?: string | null; answers: Array<Partial<HelperAnswer> & { id: string; skipped?: boolean; error?: string }> }
const json = <T>(f: string): T => JSON.parse(fs.readFileSync(f, 'utf8')) as T;

/** Offered, right, wrong and taps of one stored run under the product's verdict. */
function replay(dir: string, set: string, runFile: string) {
  const w = json<Waiting>(path.join(dir, `waiting-${set}.json`));
  const run = json<Run>(path.join(dir, 'raw', runFile));
  const rows = w.rows.filter(r => r.held);
  expect(run.answers).toHaveLength(rows.length);
  expect(run.answers.map(a => a.id)).toEqual(rows.map(r => r.id));
  const users = new Set(w.userTags);
  const offer = rows.map((r, k) => {
    const a = run.answers[k];
    const first = users.has(r.top[0]) ? r.top[0] : null;
    return a.skipped || a.error || typeof a.fits !== 'boolean' || typeof a.evidence !== 'string' ? null : helperVerdict({ fits: a.fits, evidence: a.evidence }, r.text, first);
  });
  return { ...score(offer, rows.map(r => r.truth)), run, w };
}

describe('the product\'s question, replayed on its stored answers', () => {
  it('development data, set v9a, an 8B model: the counts in docs/STEWARD.md', () => {
    const { run, w, ...counts } = replay(TUNE, 'v9a', 'v9a-qwen3-8b-verify+strict+title.json');
    expect(counts).toEqual({ offered: 224, right: 212, wrong: 12, taps: 44, waiting: 213 });
    // The instructions the measurement used are the instructions the product sends, word for word, for the same tags.
    const set = json<{ tags: Array<{ id: string; name: string; description: string; starters: string[] }> }>(path.join(__dirname, '..', 'bench', 'sets', 'tags-v9a.json'));
    expect(helperSystem(set.tags.map(t => ({ id: t.id, name: t.name, description: t.description, examples: t.starters })))).toBe(run.system);
    expect(w.rows.filter(r => r.held)).toHaveLength(437);
  });
});


// The second guess (3 December 2026), replayed through the product's own order of questions (helperPlan) and verdict (helperVerdict)
// on stored answers: the first-guess answers of the 2 December runs and the second-guess answers asked only where those turned the
// first guess down. Development data: set v10 is spent (it was measured once, on 2 December).
const SECOND_CASES = [
  ['development data, set v10', 'helper-blind-v10-2026-12-02', 'helper-tune-2026-12-03', 'v10', [
    ['qwen3:14b', { offered: 140, right: 139, wrong: 1 }], ['qwen3:8b', { offered: 143, right: 134, wrong: 9 }]]],
  // The result of record (bench/results/helper-blind-v11-2026-12-03/README.md), all ten tags counted.
  ['blind set v11, first run', 'helper-blind-v11-2026-12-03', 'helper-blind-v11-2026-12-03', 'v11', [
    ['qwen3:14b', { offered: 136, right: 134, wrong: 2 }], ['qwen3:8b', { offered: 145, right: 141, wrong: 4 }]]],
] as const;
for (const [label, firstDir, secondDir, set, models] of SECOND_CASES) describe(`the second guess, replayed through the product's plan (${label})`, () => {
  const BLIND = path.join(__dirname, '..', 'bench', 'results', firstDir);
  const DEV = path.join(__dirname, '..', 'bench', 'results', secondDir);
  type Ans = Partial<HelperAnswer> & { id: string; tag?: string; skipped?: boolean; error?: string };
  const w = json<Waiting>(path.join(BLIND, `waiting-${set}.json`));
  const rows = w.rows.filter(r => r.held);
  const users = new Set(w.userTags);
  it.each(models.map(([m, want]) => [m, `${set}-${m.replace(':', '-')}-verify+strict+title.json`, `${set}-${m.replace(':', '-')}-second.json`, want] as const))('%s', (model, firstFile, secondFile, want) => {
    const one = json<{ answers: Ans[] }>(path.join(BLIND, 'raw', firstFile)).answers;
    const two = json<{ model: string; answers: Ans[] }>(path.join(DEV, 'raw2', secondFile));
    expect(two.model).toBe(model);
    expect(one.map(a => a.id)).toEqual(rows.map(r => r.id));
    expect(two.answers.map(a => a.id)).toEqual(rows.map(r => r.id));
    const ok = (a: Ans | undefined): HelperAnswer | null => (!a || a.skipped || a.error || typeof a.fits !== 'boolean' || typeof a.evidence !== 'string' ? null : { fits: a.fits, evidence: a.evidence });
    let asked2 = 0;
    const offer = rows.map((r, k) => {
      const first = users.has(r.top[0]) ? r.top[0] : null;
      if (!first) return null;
      const second = r.top.slice(1, 3).find(t => t !== first && users.has(t)) ?? null;
      for (const step of helperPlan({ first, firstName: '', second, secondName: '' }, [model])) {
        const a = step.second ? two.answers[k] : one[k];
        if (step.second) { asked2++; expect(a.tag).toBe(step.tag); }
        const t = helperVerdict(ok(a), r.text, step.tag);
        if (t) return t;
      }
      return null;
    });
    // Every second-guess question the plan asks has a stored answer, and no other was asked.
    expect(asked2).toBe(two.answers.filter(a => !a.skipped).length);
    const s = score(offer, rows.map(r => r.truth));
    expect({ offered: s.offered, right: s.right, wrong: s.wrong }).toEqual(want);
  });
});
