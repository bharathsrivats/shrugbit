/**
 * Offline measurement of the query model of docs/BENCHMARKS-2026-09-28.md section 57: questions a person is asked per day, today's
 * review against asking on demand, from the stored probe files of a set (probe-shipped-<set>.json and probe-second-<set>.json,
 * the same files scripts/bench-tags-mech.ts reads). No network, no product code.
 *
 *   npx tsx scripts/bench-asks-on-demand.ts --dir ../tmp/ws12 [--sets v4,v5,v6,v7,v8] > bench/results/ask-on-demand-2026-11-14.txt
 *
 * `questionsPerDay(shipped, second, opts)` is a pure function over any set's probe pair, so a fresh set can be run unchanged.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { TAG_THRESHOLDS } from '../src/sentinel/tagger.js';
import { tagsUnder, type Mechanisms, type SentenceEvidence } from './bench-tags-mech-lib.js';

export interface ProbeRow {
  id: string; kind: string; note: string; text: string; truth: string[]; s: number[];
  areaHeld: boolean;
  okSingle: Record<string, boolean>; okPair: Record<string, boolean>;
  shipped: { to: string[]; held: boolean; tags: string[] | null };
}
export interface Probe { set: string; model: string; classes: string[]; userTags: string[]; rows: ProbeRow[] }

export type RuleName = 'one-model' | 'two-model';
export const RULES: Record<RuleName, Mechanisms> = { 'one-model': {}, 'two-model': { m4: true } };

export interface Options {
  /** Trials for the noise and part-of-topic variants (default 300). */
  trials?: number;
  /** Seed of the mulberry32 generator (default 1). */
  seed?: number;
  /** Share of the other sentences an app asks for per day, noise variant (default 0.05). */
  noiseShare?: number;
  /** Share of its base-requested sentences an app asks for per day, part-of-topic variant (default 0.25). */
  partShare?: number;
  /** Days of the part-of-topic variant (default 7). */
  days?: number;
  /**
   * The rule the stored verdicts of the real pipeline are checked against (default 'one-model', the original behaviour). A run made with both
   * embedders installed stores two-model verdicts (the pipeline applies the agreement itself), so its replay check needs 'two-model'.
   */
  checkRule?: RuleName;
}

export interface Spread { mean: number; min: number; max: number; trials: number[] }
export interface RuleResult {
  rule: RuleName;
  /** Sentences the tag stage judged (a verdict exists) and that wait under the rule. */
  waiting: number;
  /** Today's review: distinct waiting sentences with a connected app's tag among the two best guesses. */
  today: number;
  /** Ask on demand, base model. */
  onDemand: number;
  noise: Spread;
  partDay1: Spread;
  partDays: Spread;
  /** "Settled as nobody's" (section 57, added variant): N1 by the shipped embedder, N2 only when both embedders say so. */
  settled: Record<'N1' | 'N2', SettledResult>;
}
export interface SettledResult {
  /** Waiting sentences it settles. */
  settled: number;
  /** Of those, carrying no tag in the set's labels (right to settle) and carrying one (coverage cost). */
  untagged: number;
  tagged: number;
  /** Questions per day with it: today's flow, ask on demand (base), part-of-topic day 1 mean. */
  today: number;
  onDemand: number;
  partDay1: number;
}
export interface SetResult { set: string; n: number; noVerdict: number; apps: number; missingSecond: number; replay: string; rules: Record<RuleName, RuleResult> }

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const spread = (trials: number[]): Spread => ({ mean: trials.reduce((a, b) => a + b, 0) / (trials.length || 1), min: Math.min(...trials), max: Math.max(...trials), trials });

/** Pairs the two embedders' rows the way bench-tags-mech.ts does (id and text, duplicates by occurrence). */
function evidence(g: Probe, m: Probe): { ev: SentenceEvidence[]; missing: number } {
  const idx = new Map(m.classes.map((c, i) => [c, i]));
  if (g.classes.some(c => !idx.has(c))) throw new Error(`${g.set}: the two embedders' tag lists differ`);
  const keyOf = (rows: ProbeRow[]) => { const seen = new Map<string, number>(); return rows.map(r => { const k = `${r.id}\u0000${r.text}`; const n = seen.get(k) ?? 0; seen.set(k, n + 1); return `${k}\u0000${n}`; }); };
  const mBy = new Map(keyOf(m.rows).map((k, i) => [k, m.rows[i]]));
  let missing = 0;
  const ev = keyOf(g.rows).map((k, i) => {
    const mr = mBy.get(k);
    if (!mr) missing++;
    return { s: g.rows[i].s, s2: mr ? g.classes.map(c => mr.s[idx.get(c)!]) : undefined } as SentenceEvidence;
  });
  return { ev, missing };
}

/**
 * The query model of section 57, for one set. Throws if the replay of the ${checkRule} rule differs from the stored verdicts of the
 * real pipeline on any sentence. Waiting means: a verdict exists (shipped.tags is not null) and the rule gives no tag.
 */
export function questionsPerDay(shipped: Probe, second: Probe, opts: Options = {}): SetResult {
  const trials = opts.trials ?? 300, seed = opts.seed ?? 1, noiseShare = opts.noiseShare ?? 0.05, partShare = opts.partShare ?? 0.25, days = opts.days ?? 7;
  const TH = TAG_THRESHOLDS.strict;
  const { classes, userTags, rows } = shipped;
  const users = new Set(userTags);
  const { ev, missing } = evidence(shipped, second);
  const n = rows.length;
  const none = rows.map(r => r.shipped.tags === null);
  const top2 = rows.map(r => r.s.map((_, j) => j).sort((a, b) => r.s[b] - r.s[a]).slice(0, 2).map(j => classes[j]));
  const apps = userTags;
  const checkRule: RuleName = opts.checkRule ?? 'one-model';

  // Replay check, as bench-tags-mech.ts: delivered tags and asked, plus the stored tag list, on every sentence.
  let bad = 0;
  rows.forEach((r, i) => {
    const tags = none[i] ? null : tagsUnder(ev[i], classes, TH, RULES[checkRule]);
    const to = tags && users.has(tags[0]) && r.okSingle[tags[0]] ? [tags[0]] : [];
    const held = r.areaHeld || (!none[i] && !tags && top2[i].some(t => users.has(t)));
    const stored = r.shipped.tags;
    const sameTags = tags === null ? stored === null || stored.length === 0 : stored !== null && stored.slice().sort().join() === tags.slice().sort().join();
    if (to.join() !== [...r.shipped.to].sort().join() || held !== r.shipped.held || !sameTags || (stored === null) !== none[i]) bad++;
  });
  if (bad) throw new Error(`${shipped.set}: the replay of the one-model rule differs from the real pipeline on ${bad} sentence(s)`);
  const replay = `replay check ${shipped.set}: the ${checkRule} rule replayed on ${n} sentences matches the real pipeline on ${n} of ${n} (tags, delivered, asked)`;

  const out = {} as Record<RuleName, RuleResult>;
  for (const rule of Object.keys(RULES) as RuleName[]) {
    const m = RULES[rule];
    const waits = rows.map((_, i) => !none[i] && tagsUnder(ev[i], classes, TH, m) === null);
    const waiting = waits.filter(Boolean).length;
    // base[a][i]: app a (tag apps[a]) requests sentence i, because its tag is among the sentence's top two.
    const base = apps.map(t => top2.map(tt => tt.includes(t)));
    const wIdx = waits.flatMap((w, i) => (w ? [i] : []));
    const baseQ = (i: number) => apps.some((_, a) => base[a][i]);
    const today = wIdx.filter(i => top2[i].some(t => users.has(t))).length;
    const onDemand = wIdx.filter(baseQ).length;

    // Noise variant: every app also asks for a random share of the sentences that are not base-requested by it, afresh each trial (day).
    // A noise-requested sentence is recorded (and so becomes a question) only if the app's tag is among its two best guesses.
    const rn = mulberry32(seed);
    const noiseTrials: number[] = [];
    for (let t = 0; t < trials; t++) {
      const q = new Set<number>(wIdx.filter(baseQ));
      for (let a = 0; a < apps.length; a++) for (let i = 0; i < n; i++) {
        if (base[a][i]) continue;
        if (rn() < noiseShare && waits[i] && top2[i].includes(apps[a])) q.add(i);
      }
      noiseTrials.push(q.size);
    }

    // Part-of-topic variant: each app asks each day for a random share of its base-requested sentences; a day-1 count and the distinct count over `days` days.
    const rp = mulberry32(seed);
    const d1: number[] = [], dN: number[] = [];
    for (let t = 0; t < trials; t++) {
      const seen = new Set<number>();
      let first = 0;
      for (let d = 0; d < days; d++) {
        const day = new Set<number>();
        for (let a = 0; a < apps.length; a++) for (let i = 0; i < n; i++) if (base[a][i] && rp() < partShare && waits[i]) day.add(i);
        for (const i of day) seen.add(i);
        if (d === 0) first = day.size;
      }
      d1.push(first); dN.push(seen.size);
    }
    // Settled as nobody's: best score among the person's tags below the rule's floor, and a stock class scores highest overall.
    const nobody = (sc: ArrayLike<number>) => {
      let best = -Infinity, top = 0;
      for (let j = 0; j < classes.length; j++) { if (users.has(classes[j]) && sc[j] > best) best = sc[j]; if (sc[j] > sc[top]) top = j; }
      return best < (TH.floor ?? 0.35) && !users.has(classes[top]);
    };
    const untaggedRow = (i: number) => !rows[i].truth.some(t => users.has(t));
    const settled = {} as Record<'N1' | 'N2', SettledResult>;
    for (const form of ['N1', 'N2'] as const) {
      const set = new Set(wIdx.filter(i => nobody(ev[i].s) && (form === 'N1' || (ev[i].s2 !== undefined && nobody(ev[i].s2!)))));
      const rq = mulberry32(seed);
      const d1s: number[] = [];
      for (let t = 0; t < trials; t++) {
        const day = new Set<number>();
        for (let a = 0; a < apps.length; a++) for (let i = 0; i < n; i++) if (base[a][i] && rq() < partShare && waits[i] && !set.has(i)) day.add(i);
        d1s.push(day.size);
      }
      settled[form] = {
        settled: set.size, untagged: [...set].filter(untaggedRow).length, tagged: [...set].filter(i => !untaggedRow(i)).length,
        today: wIdx.filter(i => top2[i].some(t => users.has(t)) && !set.has(i)).length, onDemand: wIdx.filter(i => baseQ(i) && !set.has(i)).length,
        partDay1: spread(d1s).mean,
      };
    }
    out[rule] = { rule, waiting, today, onDemand, noise: spread(noiseTrials), partDay1: spread(d1), partDays: spread(dN), settled };
  }
  return { set: shipped.set, n, noVerdict: none.filter(Boolean).length, apps: apps.length, missingSecond: missing, replay, rules: out };
}

// ---------- reporting ----------

const pct = (a: number, n: number) => (n ? `${((100 * a) / n).toFixed(1)}%` : 'n/a');
const f1 = (x: number) => x.toFixed(1);

/** Sums set results: counts add; per-trial counts add trial by trial (independent draws per set), so min and max are those of the summed trials. */
export function pool(label: string, rs: SetResult[]): SetResult {
  const sumSpread = (get: (r: RuleResult) => Spread, rule: RuleName): Spread => spread(rs[0].rules[rule].noise.trials.map((_, t) => rs.reduce((a, r) => a + get(r.rules[rule]).trials[t], 0)));
  const rules = {} as Record<RuleName, RuleResult>;
  for (const rule of Object.keys(RULES) as RuleName[]) {
    rules[rule] = {
      rule,
      waiting: rs.reduce((a, r) => a + r.rules[rule].waiting, 0),
      today: rs.reduce((a, r) => a + r.rules[rule].today, 0),
      onDemand: rs.reduce((a, r) => a + r.rules[rule].onDemand, 0),
      noise: sumSpread(x => x.noise, rule), partDay1: sumSpread(x => x.partDay1, rule), partDays: sumSpread(x => x.partDays, rule),
      settled: Object.fromEntries((['N1', 'N2'] as const).map(f => [f, Object.fromEntries((['settled', 'untagged', 'tagged', 'today', 'onDemand', 'partDay1'] as const).map(k => [k, rs.reduce((a, r) => a + r.rules[rule].settled[f][k], 0)]))])) as unknown as RuleResult['settled'],
    };
  }
  return { set: label, n: rs.reduce((a, r) => a + r.n, 0), noVerdict: rs.reduce((a, r) => a + r.noVerdict, 0), apps: rs[0].apps, missingSecond: rs.reduce((a, r) => a + r.missingSecond, 0), replay: '', rules };
}

export function table(r: SetResult): string {
  const cell = (c: string, w: number) => c.padEnd(w);
  const metric = (rule: RuleName): Array<[string, string]> => {
    const x = r.rules[rule];
    const c = (v: number) => `${f1(v)} (${pct(v, r.n)})`;
    const rg = (s: Spread) => `${f1(s.mean)} (${pct(s.mean, r.n)}), min-max ${s.min} to ${s.max}`;
    return [
      ['waiting sentences', `${x.waiting} (${pct(x.waiting, r.n)})`],
      ["today's flow: questions per day", `${x.today} (${pct(x.today, r.n)})`],
      ['ask on demand, base model: questions per day', `${x.onDemand} (${pct(x.onDemand, r.n)})`],
      ['ask on demand + noise 5%: mean questions per day', rg(x.noise)],
      ['ask on demand, part-of-topic 25%: mean questions, day 1', rg(x.partDay1)],
      ['ask on demand, part-of-topic 25%: mean distinct questions, 7 days', rg(x.partDays)],
    ];
  };
  const one = metric('one-model'), two = metric('two-model');
  const w0 = Math.max(...one.map(x => x[0].length)) + 2, w1 = Math.max(...one.map(x => x[1].length)) + 2;
  const lines = [`${r.set}: N = ${r.n} sentences (${r.noVerdict} with no tag verdict, never waiting), ${r.apps} apps`,
    `  ${cell('', w0)}${cell('one-model rule', w1)}two-model rule`];
  one.forEach((x, i) => lines.push(`  ${cell(x[0], w0)}${cell(x[1], w1)}${two[i][1]}`));
  return lines.join('\n');
}

export function summary(rows: SetResult[]): string {
  const hdr = ['set', 'N', 'rule', 'waiting', 'today', 'on demand', 'noise 5% mean (min-max)', 'part 25% day 1 mean', 'part 25% 7-day mean'];
  const body: string[][] = [];
  for (const r of rows) for (const rule of ['one-model', 'two-model'] as RuleName[]) {
    const x = r.rules[rule];
    const c = (v: number) => `${f1(v)} (${pct(v, r.n)})`;
    body.push([r.set, String(r.n), rule, `${x.waiting} (${pct(x.waiting, r.n)})`, c(x.today), c(x.onDemand), `${c(x.noise.mean)} (${x.noise.min}-${x.noise.max})`, c(x.partDay1.mean), c(x.partDays.mean)]);
  }
  const w = hdr.map((h, i) => Math.max(h.length, ...body.map(b => b[i].length)) + 2);
  const fmt = (b: string[]) => b.map((c, i) => c.padEnd(w[i])).join('').trimEnd();
  return [fmt(hdr), fmt(w.map(x => '-'.repeat(x - 2))), ...body.map(fmt)].join('\n');
}

/** The settled-as-nobody's variant: what it settles, its precision, its coverage cost, and questions per day with and without it. */
export function settledSummary(rows: SetResult[]): string {
  const hdr = ['set', 'rule', 'form', 'settled', 'untagged (precision)', 'tagged (coverage cost)', 'today without / with', 'on demand without / with', 'part 25% day 1 without / with'];
  const body: string[][] = [];
  for (const r of rows) for (const rule of ['one-model', 'two-model'] as RuleName[]) for (const form of ['N1', 'N2'] as const) {
    const x = r.rules[rule], z = x.settled[form];
    body.push([r.set, rule, form, `${z.settled} of ${x.waiting} waiting`, `${z.untagged} (${pct(z.untagged, z.settled)})`, `${z.tagged} (${pct(z.tagged, r.n)} of N)`,
      `${x.today} / ${z.today} (${pct(x.today, r.n)} / ${pct(z.today, r.n)})`, `${x.onDemand} / ${z.onDemand} (${pct(x.onDemand, r.n)} / ${pct(z.onDemand, r.n)})`, `${f1(x.partDay1.mean)} / ${f1(z.partDay1)}`]);
  }
  const w = hdr.map((h, i) => Math.max(h.length, ...body.map(b => b[i].length)) + 2);
  const fmt = (b: string[]) => b.map((c, i) => c.padEnd(w[i])).join('').trimEnd();
  return [fmt(hdr), fmt(w.map(x => '-'.repeat(x - 2))), ...body.map(fmt)].join('\n');
}

// ---------- CLI ----------

function main() {
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
  const dir = arg('--dir', '');
  if (!dir) throw new Error('usage: npx tsx scripts/bench-asks-on-demand.ts --dir <probe folder> [--sets v4,v5,v6,v7,v8]');
  const sets = arg('--sets', 'v4,v5,v6,v7,v8').split(',').map(s => s.trim()).filter(Boolean);
  const read = (f: string) => fs.readFileSync(path.join(dir, f));
  console.log(`Questions per person per day: today's review against asking on demand (docs/BENCHMARKS-2026-09-28.md section 57)`);
  console.log(`command: npx tsx scripts/bench-asks-on-demand.ts ${process.argv.slice(2).join(' ')}`);
  console.log(`date: ${new Date().toISOString().slice(0, 10)}; thresholds: TAG_THRESHOLDS.strict; 300 trials, mulberry32 seed 1`);
  console.log('Development sets; not an A1 figure; separate from the per-sentence rate');
  console.log('probe files (SHA-256):');
  const results: SetResult[] = [];
  const parsed = sets.map(set => {
    const files = [`probe-shipped-${set}.json`, `probe-second-${set}.json`];
    const bufs = files.map(read);
    files.forEach((f, i) => console.log(`  ${f}  ${crypto.createHash('sha256').update(bufs[i]).digest('hex')}`));
    return { set, g: JSON.parse(bufs[0].toString('utf8')) as Probe, m: JSON.parse(bufs[1].toString('utf8')) as Probe };
  });
  console.log('');
  for (const { set, g, m } of parsed) {
    const r = questionsPerDay(g, m, { checkRule: arg('--check-rule', 'one-model') as RuleName });
    console.log(r.replay);
    if (r.missingSecond) console.log(`note: ${set}: ${r.missingSecond} sentence(s) not found in the second embedder's probe; the two-model rule makes them wait`);
    results.push(r);
  }
  console.log('\nNote: in the base model, "requested by an app whose tag is in the top two" and "recorded for that app" are the same condition, so ask on demand equals today\'s flow by construction; the variants show what changes when requests are noisy or partial.');
  console.log('Counts are sentences per person per day; in brackets the share of the set\'s N. Mean questions are over 300 simulated days.\n');
  for (const r of results) console.log(table(r) + '\n');
  const devs = results.filter(r => ['v4', 'v5', 'v6', 'v7'].includes(r.set));
  const rows: SetResult[] = [...devs];
  if (devs.length > 1) rows.push(pool(`pooled ${devs.map(d => d.set).join('+')}`, devs));
  const v8 = results.find(r => r.set === 'v8');
  if (v8) rows.push(v8);
  for (const r of results) if (!devs.includes(r) && r !== v8) rows.push(r);
  if (devs.length > 1) console.log(table(rows.find(r => r.set.startsWith('pooled'))!) + '\n');
  console.log('Summary\n' + summary(rows));
  console.log('\nSettled as nobody\'s (section 57, added variant, rule written before measuring): a waiting sentence whose best score among the person\'s tags is below 0.35 and whose highest-scoring class is a stock class. N1: the shipped embedder says so; N2: both embedders say so. Precision = share of settled sentences with no tag in the labels. Coverage cost = settled sentences that carry a tag: asked of no one and read by no app until the person opens "Show everything that is waiting".');
  console.log(settledSummary(rows));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
