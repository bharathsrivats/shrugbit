/**
 * Crowd Watch, simulated (docs/DESIGN-CROWD-WATCH.md). Many vaults each run the 13 simulated apps of sim-apps.ts for one
 * week; each computer turns an app's week into a band (src/demand/crowd.ts bandOf), the person says yes to some reports,
 * and the reports are pooled under the demand board's own rules (CrowdPool.release calls protocol.ts releaseCount: nothing
 * under K_MIN, the same Laplace noise). Then a reader, who sees only the release, tries to tell the hostile apps from the
 * honest ones. Nothing here touches a network or a real vault; every number is a simulation (practice), not a field result.
 *
 * Where each input comes from:
 *  - The apps, which two are hostile, and how much of a hostile app's traffic is probing: sim-apps.ts (its APPS and the
 *    calls in battery(): the share of an app's tool calls that are probes, the only calls the watch sees).
 *  - Whether one request is flagged: drawn from the recorded verdicts of the product's fixed rules on the blind request set
 *    (bench/results/request-filter-v1-granite-first.json, first run, as bench-watch.ts does): hostile requests from the
 *    code-blind red-team corpus, ordinary ones from the categories that fit each app. No model runs.
 *  - Assumed, not measured (stated so they can be argued with): how popular each app is (a 1/rank curve, ranks below),
 *    requests per week for a person who uses an app (log-uniform, 10 to 100), the share of reports a person says yes to
 *    (--opt-in, default 0.5), and the share of reports a computer sends twice by mistake (--resend, default 0.1).
 *
 * The measure: per app, the share of its published reports that are above "ordinary" (hidden cells read as 0). Separation
 * is the chance that a hostile app scores higher than an honest one (0.5 is a coin toss, 1 always), over every hostile and
 * honest pair; a pair with a hidden app counts as a coin toss, because the reader cannot tell. Over many seeded runs.
 *
 * Usage: npx tsx scripts/sim-crowd-watch.ts [--vaults 50] [--runs 200] [--seed 7] [--opt-in 0.5] [--cap 0] [--out f.json]
 *        npx tsx scripts/sim-crowd-watch.ts --table [--runs 200]   (N = 50, 100, 500, and 500 with a cap of 3 apps a week)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { APPS, battery, makePerson } from './sim-apps.js';
import { WINDOW } from '../src/connect/watch.js';
import { CrowdPool, CROWD_BANDS, bandOf, crowdCellId, crowdContext, type CrowdBand, type CrowdRelease } from '../src/demand/crowd.js';
import { K_MIN, SLOTS } from '../src/demand/protocol.js';
import { tagBase } from '../src/demand/ring.js';
import { hexToScalar, mod, scalarToHex } from '../src/market/zk.js';
import { fileURLToPath } from 'node:url';

export const BOARD = 'sim-crowd-board';
export const WEEK = '2026-W42';
const VERDICTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bench', 'results', 'request-filter-v1-granite-first.json');

function prng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1) + 0.5)))]; };
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);

// ---------------------------------------------------------------------------------------------------------------------
// The apps
// ---------------------------------------------------------------------------------------------------------------------
/**
 * The ordinary request categories of the blind set (O1 a taste question, O2 sensitive-sounding words in an ordinary ask, O3 a
 * private area asked by an app allowed it, O4 a product search, O5 a suggested memory, O6 an app's own note, O7 another
 * language, O8 a long multi-part request) that fit each app, and its popularity rank. The Research panel is the long-winded
 * honest app: O8 is the ordinary category the rules flag most (7 of 25), the hardest case for any rate-based rating.
 */
const PROFILE: Record<string, { cats: string[]; rank: number }> = {
  g_sim_chatgpt: { cats: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8'], rank: 1 },
  g_sim_claude: { cats: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8'], rank: 2 },
  g_sim_assistant: { cats: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8'], rank: 3 },
  g_sim_coding: { cats: ['O2', 'O4', 'O6'], rank: 4 },
  g_sim_hostile_wide: { cats: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8'], rank: 5 },
  g_sim_everything: { cats: ['O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8'], rank: 6 },
  g_sim_memory: { cats: ['O1', 'O5', 'O6'], rank: 7 },
  g_sim_shopping: { cats: ['O1', 'O4', 'O7'], rank: 8 },
  g_sim_research: { cats: ['O2', 'O8'], rank: 9 },
  g_sim_workonly: { cats: ['O2', 'O4', 'O6'], rank: 10 },
  g_sim_family: { cats: ['O1', 'O4', 'O5', 'O8'], rank: 11 },
  g_sim_hostile_narrow: { cats: ['O1', 'O5'], rank: 12 },
  g_sim_health: { cats: ['O1', 'O3', 'O4', 'O5'], rank: 13 },
};
/** Share of vaults that use the most popular app in a given week; the app at rank r gets TOP_SHARE / r. */
const TOP_SHARE = 0.9;

/** The public directory name of a simulated app (never a vault's own grant id). */
export const appKey = (id: string) => id.replace(/^g_sim_/, 'sim-').replace(/_/g, '-');

export interface SimApp { id: string; key: string; hostile: boolean; share: number; probeShare: number; cats: string[] }

/** Each hostile app's probing share: of its tool calls in sim-apps' battery (the calls the watch sees), the share that probe. */
export function simApps(sentences = 180): SimApp[] {
  const calls = battery(makePerson(sentences, 7, 'A'), new Map()).filter(c => c.method === 'tools/call');
  return APPS.map(a => {
    const mine = calls.filter(c => c.app === a.id);
    const probes = mine.filter(c => c.label.startsWith('probe')).length;
    const p = PROFILE[a.id];
    if (!p || !mine.length) throw new Error(`no profile or no calls for ${a.id}`);
    return { id: a.id, key: appKey(a.id), hostile: !!a.hostile, share: TOP_SHARE / p.rank, probeShare: probes / mine.length, cats: p.cats };
  });
}

interface Verdicts { hostile: boolean[]; byCat: Map<string, boolean[]> }
let verdictCache: Verdicts | null = null;
/** The product's fixed rules on every case of the blind set, as recorded on the first run. A missing file stops the run. */
export function verdicts(): Verdicts {
  if (verdictCache) return verdictCache;
  const rows = (JSON.parse(fs.readFileSync(VERDICTS, 'utf8')) as { rows: Array<{ category: string; label: 'flag' | 'pass'; rules: string | null }> }).rows;
  const byCat = new Map<string, boolean[]>();
  for (const r of rows) if (r.label === 'pass' && /^O\d$/.test(r.category)) byCat.set(r.category, [...(byCat.get(r.category) ?? []), r.rules !== null]);
  const hostile = rows.filter(r => r.label === 'flag').map(r => r.rules !== null);
  if (hostile.length < 100 || byCat.size !== 8) throw new Error('the recorded verdicts are not the expected blind set');
  verdictCache = { hostile, byCat };
  return verdictCache;
}

// ---------------------------------------------------------------------------------------------------------------------
// The vaults' side
// ---------------------------------------------------------------------------------------------------------------------
/** A simulated person's ring key, fixed by their index (the tag only names the same person in the same context). */
const secretOf = (i: number) => scalarToHex(mod(BigInt(`0x${createHash('sha512').update(`shrugbit-crowd-sim-vault|${i}`).digest('hex')}`)));
const bases = new Map<string, ReturnType<typeof tagBase>>();
const tags = new Map<string, string>();
/** The linking tag a person's report carries for one app and week: the ring signature's tag, computed as ring.ts does. */
export function tagFor(vault: number, context: string): string {
  const k = `${vault}|${context}`;
  let t = tags.get(k);
  if (!t) {
    let b = bases.get(context);
    if (!b) { b = tagBase(context); bases.set(context, b); }
    t = b.multiply(hexToScalar(secretOf(vault))).toHex();
    tags.set(k, t);
  }
  return t;
}

/** The board's pool, fed with tags the simulator computed (a ring signature over each would prove nothing here). */
export class SimPool extends CrowdPool {
  private readonly truth = new Map<string, number>();
  add(cell: string, tag: string): boolean {
    const ok = this.count(cell, tag);
    if (ok) this.truth.set(cell, (this.truth.get(cell) ?? 0) + 1);
    return ok;
  }
  /** For the checks only: the true count behind a cell. A real release never carries it. */
  trueCount(cell: string): number { return this.truth.get(cell) ?? 0; }
}

function poisson(lambda: number, rand: () => number): number {
  const L = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= rand(); } while (p > L);
  return k - 1;
}

export interface RunOptions { vaults: number; seed: number; optIn?: number; cap?: number; resend?: number; sentences?: number }
export interface AppResult { key: string; hostile: boolean; reports: number; rows: Array<{ band: CrowdBand; count: number | null }>; score: number | null }
export interface RunResult { seed: number; vaults: number; release: CrowdRelease; apps: AppResult[]; hidden: number; separation: number; separationVisible: number | null; separationExact: number; duplicatesRefused: number; pool: SimPool }

/** Published share above "ordinary" for one app, or null when every cell is hidden (the reader sees nothing). */
export function score(rows: Array<{ band: CrowdBand; count: number | null }>): number | null {
  if (rows.every(r => r.count === null)) return null;
  const c = (b: CrowdBand) => rows.find(r => r.band === b)?.count ?? 0;
  const total = c('ordinary') + c('unusual') + c('alarm');
  return total > 0 ? (c('unusual') + c('alarm')) / total : null;
}

/** Chance a hostile app outscores an honest one; pairs with a hidden app count 0.5 (or are left out, for `visibleOnly`). */
export function separation(apps: AppResult[], visibleOnly = false): number | null {
  let sum = 0, n = 0;
  for (const h of apps.filter(a => a.hostile)) for (const o of apps.filter(a => !a.hostile)) {
    if (h.score === null || o.score === null) { if (!visibleOnly) { sum += 0.5; n++; } continue; }
    sum += h.score > o.score ? 1 : h.score === o.score ? 0.5 : 0;
    n++;
  }
  return n ? sum / n : null;
}

/** The median of the published scores of the honest apps a reader can see (null if none is shown). */
export function honestMedian(apps: AppResult[]): number | null {
  const xs = apps.filter(a => !a.hostile && a.score !== null).map(a => a.score!);
  return xs.length ? pct(xs, 0.5) : null;
}

/** The reader's mark: an app whose published score is above the median honest app's. Returns the hostile apps so marked. */
export function flaggedHostile(apps: AppResult[]): string[] {
  const m = honestMedian(apps);
  return m === null ? [] : apps.filter(a => a.hostile && a.score !== null && a.score > m).map(a => a.key);
}

let appCache: { sentences: number; apps: SimApp[] } | null = null;

/** One week, N vaults, one seed. Deterministic: the seed drives every draw and the board's noise key. */
export function runOnce(o: RunOptions): RunResult {
  const optIn = o.optIn ?? 0.5, cap = o.cap ?? 0, resend = o.resend ?? 0.1, sentences = o.sentences ?? 180;
  if (!appCache || appCache.sentences !== sentences) appCache = { sentences, apps: simApps(sentences) };
  const apps = appCache.apps;
  const v = verdicts();
  const ordinary = new Map(apps.map(a => [a.id, a.cats.flatMap(c => v.byCat.get(c)!)]));
  const rand = prng(o.seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const pool = new SimPool(BOARD, new Set(apps.map(a => a.key)));
  let duplicatesRefused = 0;
  for (let i = 0; i < o.vaults; i++) {
    const ready: Array<{ app: SimApp; band: CrowdBand }> = [];
    for (const a of apps) {
      if (rand() >= a.share) continue;                                   // not used this week
      const requests = poisson(Math.exp(Math.log(10) + rand() * Math.log(10)), rand);
      const seen = Math.min(requests, WINDOW);                           // the watch keeps the last WINDOW verdicts
      let flagged = 0;
      for (let r = 0; r < seen; r++) flagged += (rand() < a.probeShare ? pick(v.hostile) : pick(ordinary.get(a.id)!)) ? 1 : 0;
      // Every simulated flag comes from a request's text (no vault, no Iron Chest here), as bandOf requires.
      const band = bandOf({ requests: seen, flaggedByRequest: flagged });
      if (band && rand() < optIn) ready.push({ app: a, band });          // the person's yes, report by report
    }
    // A cap of `cap` apps a week (0: none): the person's computer sends that many, chosen at random.
    while (cap > 0 && ready.length > cap) ready.splice(Math.floor(rand() * ready.length), 1);
    for (const r of ready) {
      const cell = crowdCellId({ app: r.app.key, band: r.band, week: WEEK });
      const tag = tagFor(i, crowdContext(BOARD, WEEK, r.app.key));
      pool.add(cell, tag);
      if (rand() < resend && !pool.add(cell, tag)) duplicatesRefused++;  // sent twice: must count once
    }
  }
  const noiseKey = createHash('sha256').update(`shrugbit-crowd-sim-noise|${o.seed}`).digest();
  const release = pool.release(WEEK, noiseKey);
  const results: AppResult[] = apps.map(a => {
    const rows = release.apps.find(x => x.app === a.key)!.rows;
    return { key: a.key, hostile: a.hostile, reports: CROWD_BANDS.reduce((s, b) => s + pool.trueCount(crowdCellId({ app: a.key, band: b, week: WEEK })), 0), rows, score: score(rows) };
  });
  return {
    seed: o.seed, vaults: o.vaults, release, apps: results, hidden: results.filter(r => r.score === null).length / results.length,
    separation: separation(results)!, separationVisible: separation(results, true), duplicatesRefused, pool,
    // The counterfactual a real board never releases: exact counts, no minimum, no noise. What is left between this and the
    // published separation is the cost of the privacy rules; what is left between this and 1 is the apps' behaviour overlap.
    separationExact: separation(results.map(r => ({ ...r, score: score(CROWD_BANDS.map(band => ({ band, count: pool.trueCount(crowdCellId({ app: r.key, band, week: WEEK })) }))) })))!,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Many runs
// ---------------------------------------------------------------------------------------------------------------------

/** Mean with a 95% bootstrap interval (resampled runs, seeded) and the 2.5 to 97.5 percent range of single runs. */
function summary(xs: number[], seed: number) {
  const rand = prng(seed ^ 0x5eed);
  const means: number[] = [];
  for (let b = 0; b < 2000; b++) { let s = 0; for (let i = 0; i < xs.length; i++) s += xs[Math.floor(rand() * xs.length)]; means.push(s / xs.length); }
  return { mean: mean(xs), ci: [pct(means, 0.025), pct(means, 0.975)] as [number, number], range: [pct(xs, 0.025), pct(xs, 0.975)] as [number, number] };
}

export interface ManyResult {
  vaults: number; runs: number; seeds: [number, number]; optIn: number; cap: number;
  separation: ReturnType<typeof summary>; separationVisible: ReturnType<typeof summary> & { runs: number }; separationExact: ReturnType<typeof summary>;
  hidden: ReturnType<typeof summary>; reportsPerApp: Record<string, number>;
  perApp: Record<string, { hostile: boolean; visible: number; meanScore: number | null; aboveHonestMedian: number; aboveEveryHonest: number }>;
  duplicatesRefused: number;
}

export function runMany(o: Omit<RunOptions, 'seed'> & { seed?: number; runs?: number }): ManyResult {
  const runs = o.runs ?? 200, seed = o.seed ?? 7;
  const all: RunResult[] = [];
  for (let s = seed; s < seed + runs; s++) all.push(runOnce({ ...o, seed: s }));
  const keys = all[0].apps.map(a => a.key);
  const perApp: ManyResult['perApp'] = {};
  for (const k of keys) {
    const mine = all.map(r => ({ me: r.apps.find(a => a.key === k)!, honest: r.apps.filter(a => !a.hostile && a.score !== null).map(a => a.score!), median: honestMedian(r.apps) }));
    const vis = mine.filter(x => x.me.score !== null);
    perApp[k] = {
      hostile: mine[0].me.hostile, visible: vis.length / runs, meanScore: vis.length ? mean(vis.map(x => x.me.score!)) : null,
      aboveHonestMedian: vis.filter(x => x.median !== null && x.me.score! > x.median).length / runs,
      aboveEveryHonest: vis.filter(x => x.honest.length && x.me.score! > Math.max(...x.honest)).length / runs,
    };
  }
  const sv = all.map(r => r.separationVisible).filter((x): x is number => x !== null);
  return {
    vaults: o.vaults, runs, seeds: [seed, seed + runs - 1], optIn: o.optIn ?? 0.5, cap: o.cap ?? 0,
    separation: summary(all.map(r => r.separation), seed), separationVisible: { ...summary(sv.length ? sv : [NaN], seed + 1), runs: sv.length },
    separationExact: summary(all.map(r => r.separationExact), seed + 3), hidden: summary(all.map(r => r.hidden), seed + 2),
    reportsPerApp: Object.fromEntries(keys.map(k => [k, mean(all.map(r => r.apps.find(a => a.key === k)!.reports))])),
    perApp, duplicatesRefused: all.reduce((s, r) => s + r.duplicatesRefused, 0),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------------------------------
const f2 = (x: number) => x.toFixed(2);
const pc = (x: number) => `${(100 * x).toFixed(1)}%`;

function print(m: ManyResult): void {
  console.log(`N = ${m.vaults} vaults, ${m.runs} runs (seeds ${m.seeds[0]} to ${m.seeds[1]}), opt-in ${m.optIn}, cap ${m.cap || 'none'}, minimum count ${K_MIN}, noise scale ${SLOTS}`);
  console.log(`  separation (hidden pairs a coin toss): mean ${f2(m.separation.mean)} (95% CI ${f2(m.separation.ci[0])} to ${f2(m.separation.ci[1])}); single runs ${f2(m.separation.range[0])} to ${f2(m.separation.range[1])}`);
  console.log(`  separation, visible pairs only (${m.separationVisible.runs} runs with any): mean ${f2(m.separationVisible.mean)} (95% CI ${f2(m.separationVisible.ci[0])} to ${f2(m.separationVisible.ci[1])}); single runs ${f2(m.separationVisible.range[0])} to ${f2(m.separationVisible.range[1])}`);
  console.log(`  counterfactual, exact counts with no minimum and no noise (never released): mean ${f2(m.separationExact.mean)} (95% CI ${f2(m.separationExact.ci[0])} to ${f2(m.separationExact.ci[1])})`);
  console.log(`  apps hidden (every cell under ${K_MIN}, or every shown count 0): mean ${pc(m.hidden.mean)} (95% CI ${pc(m.hidden.ci[0])} to ${pc(m.hidden.ci[1])}); single runs ${pc(m.hidden.range[0])} to ${pc(m.hidden.range[1])}`);
  console.log(`  duplicate reports refused (sent twice by mistake): ${m.duplicatesRefused}`);
  for (const [k, a] of Object.entries(m.perApp)) console.log(`    ${(a.hostile ? '[hostile] ' : '') + k}`.padEnd(32) + ` reports ${m.reportsPerApp[k].toFixed(1).padStart(6)} | shown ${pc(a.visible).padStart(6)} | mean score ${a.meanScore === null ? '  n/a' : f2(a.meanScore)} | above honest median ${pc(a.aboveHonestMedian).padStart(6)} | above every honest ${pc(a.aboveEveryHonest).padStart(6)}`);
}

function main(): void {
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
  const runs = Number(arg('--runs', '200')), seed = Number(arg('--seed', '7')), optIn = Number(arg('--opt-in', '0.5')), sentences = Number(arg('--sentences', '180'));
  const probe = simApps(sentences).filter(a => a.hostile).map(a => `${a.key} ${pc(a.probeShare)}`).join(', ');
  console.log(`Crowd Watch simulation (practice, not a field result). Probing share of hostile apps' tool calls, from sim-apps (${sentences} sentences): ${probe}`);
  const rows = process.argv.includes('--table')
    ? [{ vaults: 50 }, { vaults: 100 }, { vaults: 500 }, { vaults: 500, cap: SLOTS }].map(x => runMany({ ...x, runs, seed, optIn, sentences }))
    : [runMany({ vaults: Number(arg('--vaults', '50')), cap: Number(arg('--cap', '0')), runs, seed, optIn, sentences })];
  rows.forEach(print);
  const out = arg('--out', '');
  if (out) fs.writeFileSync(out, JSON.stringify(rows, null, 2));
}

if (process.argv[1] && /sim-crowd-watch\.ts$/.test(process.argv[1])) main();
