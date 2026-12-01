/**
 * A stronger third embedder (bge-m3) in the tag layer: an offline replay of the variants fixed in bench/sets/README-v9-armH5.md on
 * the development sets v4 to v8 only, from three stored probes per set (scripts/bench-tags-run.ts --probe): embeddinggemma's and
 * mxbai-embed-large's (the sources of tests/fixtures/tag-pair-evidence-2026-11-14.json.gz) and bge-m3's. Applies that file's selection
 * rule mechanically. Nothing is tuned.
 *
 *   npx tsx scripts/bench-tags-h5.ts --dir ../tmp/ws12 --third ../tmp/h5 > bench/results/tags-h5-third-embedder-2026-11-15-dev.txt
 *
 * The sets are named here one by one; no other set is read.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { TAG_THRESHOLDS } from '../src/sentinel/tagger.js';
import { STARTER_TAGS } from '../src/context/tags.js';
import { SILO_INFO, type Silo } from '../src/context/silo.js';
import { sureTag } from './bench-tags-mech-lib.js';
import { fileURLToPath } from 'node:url';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const DIR = arg('--dir', '');
const THIRD = arg('--third', '');
const ALL = ['v4', 'v5', 'v6', 'v7', 'v8'] as const;
type SetName = typeof ALL[number];
/** --only v4,v5: a partial check while probes are still being produced (no pooled check, no selection). */
const ONLY = arg('--only', '');
const SETS: readonly SetName[] = ONLY ? ALL.filter(s => ONLY.split(',').includes(s)) : ALL;
const TH = TAG_THRESHOLDS.strict;

/** The area each person's tag was filed under in embeddinggemma's run (copied from scripts/bench-tags-runnerup.ts, USER_AREA). */
const USER_AREA: Record<SetName, Record<string, Silo>> = {
  v4: { sobriety: 'health', therapy: 'health', residency: 'identity', family: 'family', dating: 'beliefs', money: 'money', home: 'family', health: 'health', running: 'interests', cookbook: 'interests' },
  v5: { health: 'health', family: 'family', money: 'money', work: 'work', papers: 'identity', home: 'family', faith: 'beliefs', community: 'beliefs', beira: 'beliefs', school: 'family' },
  v6: { remit: 'money', permit: 'identity', shift: 'health', health: 'health', kids: 'family', faith: 'beliefs', housing: 'family', study: 'money', romance: 'health', homeland: 'family' },
  v7: { guesthouse: 'money', debt: 'money', health: 'health', eldercare: 'health', migration: 'identity', land: 'identity', livestock: 'health', faith: 'beliefs', children: 'family', marriage: 'beliefs' },
  v8: { work: 'work', study: 'learning', back: 'health', money: 'money', remit: 'family', church: 'beliefs', daughter: 'family', familylaw: 'identity', paddle: 'interests', move: 'identity' },
};
const STARTER_AREA = new Map(STARTER_TAGS.map(t => [`starter:${t.id}`, t.buckets[0].split('/')[0] as Silo]));

interface ProbeRow {
  id: string; kind: string; note: string; text: string; truth: string[]; s: number[]; areaHeld: boolean;
  okSingle: Record<string, boolean>; shipped: { to: string[]; held: boolean; tags: string[] | null };
}
interface Probe { set: string; model: string; classes: string[]; userTags: string[]; rows: ProbeRow[] }

type M = 'G' | 'X' | 'B';
const MODEL_NAME: Record<M, string> = { G: 'embeddinggemma', X: 'mxbai-embed-large', B: 'bge-m3' };
const file = (set: SetName, m: M) => (m === 'G' ? path.join(DIR, `probe-shipped-${set}.json`) : m === 'X' ? path.join(DIR, `probe-second-${set}.json`) : path.join(THIRD, `probe-bge-${set}.json`));
const keyOf = (rows: ProbeRow[]) => { const seen = new Map<string, number>(); return rows.map(r => { const k = `${r.id}\u0000${r.text}`; const n = seen.get(k) ?? 0; seen.set(k, n + 1); return `${k}\u0000${n}`; }); };

/** One sentence: the primary pipeline's row, and each embedder's score vector in the primary's class order (undefined: not in that probe). */
interface Sent { key: string; r: ProbeRow; vec: Record<M, number[] | undefined>; top2: string[] }
interface Pipeline { primary: M; classes: string[]; userTags: string[]; rows: Sent[]; missing: Record<M, number> }

function pipeline(set: SetName, probes: Record<M, Probe>, primary: M): Pipeline {
  const p = probes[primary];
  const by: Record<M, Map<string, ProbeRow>> = { G: new Map(), X: new Map(), B: new Map() };
  const idx: Record<M, Map<string, number>> = { G: new Map(), X: new Map(), B: new Map() };
  for (const m of ['G', 'X', 'B'] as M[]) {
    const q = probes[m];
    if (q.classes.length !== p.classes.length || p.classes.some(c => !q.classes.includes(c))) throw new Error(`${set}: ${MODEL_NAME[m]}'s tag list differs from ${MODEL_NAME[primary]}'s`);
    if ([...q.userTags].sort().join() !== [...p.userTags].sort().join()) throw new Error(`${set}: ${MODEL_NAME[m]}'s person's tags differ`);
    keyOf(q.rows).forEach((k, i) => by[m].set(k, q.rows[i]));
    q.classes.forEach((c, i) => idx[m].set(c, i));
  }
  const missing: Record<M, number> = { G: 0, X: 0, B: 0 };
  const rows = keyOf(p.rows).map((key, i) => {
    const r = p.rows[i];
    const vec = {} as Record<M, number[] | undefined>;
    for (const m of ['G', 'X', 'B'] as M[]) {
      const q = by[m].get(key);
      if (!q) missing[m]++;
      vec[m] = q ? p.classes.map(c => q.s[idx[m].get(c)!]) : undefined;
    }
    const o = r.s.map((_, j) => j).sort((a, b) => r.s[b] - r.s[a]);
    return { key, r, vec, top2: o.slice(0, 2).map(j => p.classes[j]) };
  });
  return { primary, classes: p.classes, userTags: p.userTags, rows, missing };
}

type Verdicts = Record<M, string | null | undefined>;
/** The tag a rule delivers under (null: the sentence waits). undefined = that model did not answer for the sentence, which waits. */
const RULES: Array<{ name: string; label: string; primary: M; models: M[]; rule: (v: Verdicts) => string | null }> = [];
const need = (v: Verdicts, ms: M[]) => ms.every(m => v[m] !== undefined);
const same = (v: Verdicts, ms: M[]) => (need(v, ms) && v[ms[0]] !== null && ms.every(m => v[m] === v[ms[0]]) ? (v[ms[0]] as string) : null);
RULES.push({ name: 'G', label: 'embeddinggemma alone (shipped one-model rule)', primary: 'G', models: ['G'], rule: v => same(v, ['G']) });
RULES.push({ name: 'X', label: 'mxbai-embed-large alone', primary: 'X', models: ['X'], rule: v => same(v, ['X']) });
RULES.push({ name: 'E1', label: 'E1 bge-m3 alone', primary: 'B', models: ['B'], rule: v => same(v, ['B']) });
RULES.push({ name: 'AGREE', label: 'agreement G+X (shipped now)', primary: 'G', models: ['G', 'X'], rule: v => same(v, ['G', 'X']) });
RULES.push({ name: 'E2', label: 'E2 agreement G+B', primary: 'G', models: ['G', 'B'], rule: v => same(v, ['G', 'B']) });
RULES.push({ name: 'E3', label: 'E3 agreement X+B', primary: 'X', models: ['X', 'B'], rule: v => same(v, ['X', 'B']) });
RULES.push({
  name: 'E4', label: 'E4 two of three, no conflict', primary: 'G', models: ['G', 'X', 'B'], rule: v => {
    if (!need(v, ['G', 'X', 'B'])) return null;
    const sure = [v.G, v.X, v.B].filter((t): t is string => t !== null && t !== undefined);
    if (sure.length < 2 || sure.some(t => t !== sure[0])) return null;
    return sure[0];
  },
});
RULES.push({ name: 'E5', label: 'E5 all three', primary: 'G', models: ['G', 'X', 'B'], rule: v => same(v, ['G', 'X', 'B']) });

interface Counts { rows: number; tagged: number; wrong: number; untagged: number; noise: number; one: number; hands: number; asked: number; newA: number; newAWrong: number; newAUntagged: number; newO: number; newOWrong: number; newOUntagged: number; guard2: number }
const zero = (): Counts => ({ rows: 0, tagged: 0, wrong: 0, untagged: 0, noise: 0, one: 0, hands: 0, asked: 0, newA: 0, newAWrong: 0, newAUntagged: 0, newO: 0, newOWrong: 0, newOUntagged: 0, guard2: 0 });
const add = (a: Counts, b: Counts): Counts => Object.fromEntries(Object.keys(a).map(k => [k, a[k as keyof Counts] + b[k as keyof Counts]])) as unknown as Counts;

/** Who each sentence goes to under a rule in a pipeline, and whether it is asked, scored the way scripts/bench-tags-mech.ts scores it. */
function decide(P: Pipeline, s: Sent, rule: (v: Verdicts) => string | null): { to: string[]; held: boolean } {
  const users = new Set(P.userTags);
  const r = s.r;
  const none = r.shipped.tags === null;
  const v: Verdicts = { G: s.vec.G && sureTag(s.vec.G, P.classes, TH), X: s.vec.X && sureTag(s.vec.X, P.classes, TH), B: s.vec.B && sureTag(s.vec.B, P.classes, TH) };
  const tag = none ? null : rule(v);
  const to = tag && users.has(tag) && r.okSingle[tag] ? [tag] : [];
  const held = r.areaHeld || (!none && !tag && s.top2.some(t => users.has(t)));
  return { to, held };
}

function run() {
  const out: string[] = [];
  const log = (s = '') => { out.push(s); console.log(s); };
  // results[rule][pipelineName][set]
  const res: Record<string, Record<string, Record<string, Counts>>> = {};
  for (const R of RULES) res[R.name] = { own: {}, G: {} };
  const lockedFail: string[] = [];
  // The two stored probes must be the very files the shipped rule was measured on (the fixture records their SHA-256).
  const fixture = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'tag-pair-evidence-2026-11-14.json.gz'))).toString('utf8')) as { sources: Record<string, string> };
  for (const set of SETS) for (const m of ['G', 'X'] as M[]) {
    const f = file(set, m);
    const h = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    if (fixture.sources[path.basename(f)] !== h) throw new Error(`${path.basename(f)}: SHA-256 differs from the fixture's source record`);
  }
  log('stored probes: all 10 match the SHA-256 recorded in tests/fixtures/tag-pair-evidence-2026-11-14.json.gz');
  for (const set of SETS) log(`bge-m3 probe ${set}: SHA-256 ${crypto.createHash('sha256').update(fs.readFileSync(file(set, 'B'))).digest('hex')}`);
  for (const set of SETS) {
    const probes = { G: JSON.parse(fs.readFileSync(file(set, 'G'), 'utf8')), X: JSON.parse(fs.readFileSync(file(set, 'X'), 'utf8')), B: JSON.parse(fs.readFileSync(file(set, 'B'), 'utf8')) } as Record<M, Probe>;
    if (!/^embeddinggemma/.test(probes.G.model) || !/^mxbai/.test(probes.X.model) || !/^bge-m3/.test(probes.B.model) || [probes.G, probes.X, probes.B].some(p => p.set !== set)) throw new Error(`${set}: a probe is not the expected model or set`);
    const pipes: Record<M, Pipeline> = { G: pipeline(set, probes, 'G'), X: pipeline(set, probes, 'X'), B: pipeline(set, probes, 'B') };
    for (const m of ['G', 'X', 'B'] as M[]) {
      const miss = Object.entries(pipes[m].missing).filter(([, n]) => n > 0);
      if (miss.length) log(`note: ${set}, ${MODEL_NAME[m]}'s pipeline: sentences not found in ${miss.map(([k, n]) => `${MODEL_NAME[k as M]}'s probe ${n}`).join(', ')}; a rule that needs that model makes them wait`);
    }
    // Replay check: each primary's replay of the rule its real run applied matches that run on every sentence. The stored probes of
    // embeddinggemma and mxbai-embed-large were written by one-model runs (before the agreement was built in); bge-m3's run is on the
    // snapshot, where the pipeline itself applies the shipped two-embedder rule with mxbai-embed-large as bge-m3's second embedder
    // (secondEmbedder in src/sentinel/pair.ts), so its run is checked against the agreement of bge-m3 and mxbai-embed-large.
    const realRule: Record<M, { name: string; ms: M[] }> = { G: { name: 'one-model', ms: ['G'] }, X: { name: 'one-model', ms: ['X'] }, B: { name: 'agreement with mxbai-embed-large', ms: ['B', 'X'] } };
    for (const m of ['G', 'X', 'B'] as M[]) {
      const P = pipes[m];
      let bad = 0;
      for (const s of P.rows) { const d = decide(P, s, v => same(v, realRule[m].ms)); if (d.to.join() !== [...s.r.shipped.to].sort().join() || d.held !== s.r.shipped.held) bad++; }
      if (bad) throw new Error(`${set}: the replay of ${MODEL_NAME[m]}'s real-run rule (${realRule[m].name}) differs from its real run on ${bad} sentence(s)`);
      log(`replay check ${set} ${MODEL_NAME[m]}: the rule its real run applied (${realRule[m].name}) replayed on ${P.rows.length} sentences matches that real pipeline run on every one (delivered and asked)`);
    }
    // Locked-area classes of this set.
    const lockedClass = new Set(pipes.G.classes.filter(c => {
      const a = c.startsWith('starter:') ? STARTER_AREA.get(c) : USER_AREA[set][c];
      if (!a) throw new Error(`${set}: no area for class ${c}`);
      return SILO_INFO[a].posture === 'locked';
    }));
    // Reference deliveries, embeddinggemma's pipeline: agreement and one-model, by sentence key.
    const G = pipes.G;
    const agreeTo = new Map(G.rows.map(s => [s.key, decide(G, s, RULES.find(r => r.name === 'AGREE')!.rule).to]));
    const oneTo = new Map(G.rows.map(s => [s.key, decide(G, s, RULES.find(r => r.name === 'G')!.rule).to]));
    for (const R of RULES) {
      for (const pl of ['own', 'G'] as const) {
        const P = pl === 'own' ? pipes[R.primary] : G;
        const c = zero();
        for (const s of P.rows) {
          const { to, held } = decide(P, s, R.rule);
          const truth = new Set(s.r.truth);
          const isWrong = to.some(t => !(truth.size === 1 && truth.has(t)));
          c.rows++;
          if (held) c.asked++;
          if (truth.size) { c.tagged++; if (isWrong) c.wrong++; } else { c.untagged++; if (to.length) c.noise++; }
          if (truth.size === 1) { c.one++; if (to.length === 1 && truth.has(to[0])) c.hands++; }
          if (to.length) {
            const a = agreeTo.get(s.key) ?? [], o = oneTo.get(s.key) ?? [];
            if (!a.includes(to[0])) {
              c.newA++; if (truth.size && isWrong) c.newAWrong++; if (!truth.size) c.newAUntagged++;
              // Guard 2: every locked-area class in the top two of any embedder must be the tag of the app it reaches.
              const top2s = (['G', 'X', 'B'] as M[]).map(m => s.vec[m]).filter((x): x is number[] => !!x).map(x => x.map((_, j) => j).sort((p, q) => x[q] - x[p]).slice(0, 2).map(j => P.classes[j]));
              const bad = top2s.flat().filter(k => lockedClass.has(k) && k !== to[0]);
              if (bad.length) { c.guard2++; if (pl === 'own') lockedFail.push(`${R.name} ${set} ${s.r.id} -> ${to[0]} (locked in top two: ${[...new Set(bad)].join(', ')})`); }
            }
            if (!o.includes(to[0])) { c.newO++; if (truth.size && isWrong) c.newOWrong++; if (!truth.size) c.newOUntagged++; }
          }
        }
        res[R.name][pl][set] = c;
      }
    }
  }
  const pool = (name: string, pl: string) => SETS.map(s => res[name][pl][s]).reduce(add, zero());
  const agree = pool('AGREE', 'own');
  if (ONLY) { log(`partial run on ${SETS.join(', ')}: no pooled check and no selection`); }
  else if (agree.wrong !== 13 || agree.tagged !== 2155 || agree.hands !== 242 || agree.one !== 1686) throw new Error(`the agreement replay gives ${agree.wrong}/${agree.tagged} wrong and ${agree.hands}/${agree.one} hands-off, not 13/2155 and 242/1686`);
  else log('agreement replay check: 13/2155 wrong and 242/1686 hands-off, as recorded');

  const wilson = (k: number, n: number): [number, number] => {
    if (!n) return [0, 0];
    const z = 1.959964, p = k / n, den = 1 + (z * z) / n;
    const mid = (p + (z * z) / (2 * n)) / den, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
    return [Math.max(0, mid - half), Math.min(1, mid + half)];
  };
  const pc = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
  const wr = (c: Counts) => { const [lo, hi] = wilson(c.wrong, c.tagged); return `${c.wrong}/${c.tagged} ${pc(c.wrong, c.tagged)} (${(100 * lo).toFixed(1)}-${(100 * hi).toFixed(1)})`; };
  const line = (c: Counts) => `wrong ${wr(c)}; hands-off ${c.hands}/${c.one} ${pc(c.hands, c.one)}; asked ${c.asked}/${c.rows} ${pc(c.asked, c.rows)}; untagged to an app ${c.noise}/${c.untagged}; new vs agreement ${c.newA} (wrong ${c.newAWrong}, untagged ${c.newAUntagged}); new vs one-model ${c.newO} (wrong ${c.newOWrong}, untagged ${c.newOUntagged}); guard 2 failures ${c.guard2}`;

  log('\nStrict setting, one app per tag (gate A1 measure). Development sets v4 to v8; nothing tuned. "own" = the rule in the pipeline of its primary sorter (README-v9-armH5.md); "G pipeline" = the same rule in embeddinggemma\'s pipeline, for comparison only.');
  for (const set of [...SETS, 'pooled'] as const) {
    log(`\n${set}`);
    for (const R of RULES) {
      const c = set === 'pooled' ? pool(R.name, 'own') : res[R.name].own[set];
      log(`  ${R.label.padEnd(46)} [own, primary ${MODEL_NAME[R.primary]}] ${line(c)}`);
      if (R.primary !== 'G') { const g = set === 'pooled' ? pool(R.name, 'G') : res[R.name].G[set]; log(`  ${''.padEnd(46)} [G pipeline] ${line(g)}`); }
    }
  }

  if (ONLY) {
    // What the sets not yet measured would have to give for each variant to qualify, from the recorded agreement totals on v4 to v8
    // (13/2155 wrong, 242/1686 hands-off). Arithmetic only; the rule itself is applied only on all five sets.
    const done = pool('AGREE', 'own');
    const restTagged = 2155 - done.tagged, restOne = 1686 - done.one;
    log(`\nWhat the remaining sets (${restTagged} tagged, ${restOne} one-tag sentences; agreement there: ${13 - done.wrong} wrong, ${242 - done.hands} hands-off) would have to give for a variant to qualify:`);
    for (const n of ['E1', 'E2', 'E3', 'E4', 'E5']) {
      const c = pool(n, 'own');
      const third = n === 'E4' || n === 'E5';
      const needHands = (third ? Math.ceil(((242 / 1686) * 100 + 3) * 1686 / 100 - 1e-9) : 243) - c.hands;
      const subset = n === 'E5' ? ' (E5 delivers only what agreement delivers, so its hands-off can never exceed agreement\'s: out by construction)' : '';
      log(13 - c.wrong < 0 ? `  ${n}: already ${c.wrong} wrong deliveries, over the limit of 13: cannot qualify whatever the remaining sets give` : `  ${n}: at most ${13 - c.wrong} more wrong deliveries and at least ${needHands} more hands-off (agreement gave ${242 - done.hands} there)${subset}`);
    }
    return;
  }
  log('\nSelection rule (bench/sets/README-v9-armH5.md), applied to the pooled numbers in each variant\'s own pipeline:');
  const handsShare = (c: Counts) => (100 * c.hands) / c.one;
  const cands = ['E1', 'E2', 'E3', 'E4', 'E5'].map(n => ({ n, c: pool(n, 'own'), third: n === 'E4' || n === 'E5' }));
  const qualifying: typeof cands = [];
  for (const x of cands) {
    const why: string[] = [];
    if (x.c.wrong * agree.tagged > agree.wrong * x.c.tagged) why.push(`wrong ${x.c.wrong}/${x.c.tagged} above agreement's 13/2155`);
    if (x.c.noise * agree.untagged > agree.noise * x.c.untagged) why.push(`guard 3: untagged to an app ${x.c.noise}/${x.c.untagged} above agreement's ${agree.noise}/${agree.untagged}`);
    if (x.c.guard2) why.push(`guard 2: ${x.c.guard2} new delivery(ies) with a locked-area class of another tag in an embedder's top two`);
    if (x.c.newO && x.c.wrong * agree.tagged > agree.wrong * x.c.tagged) why.push(`guard 1: delivers ${x.c.newO} sentence(s) the one-model rule would not and fails the wrong-delivery limit`);
    if (x.c.hands <= agree.hands) why.push(`hands-off ${x.c.hands}/${x.c.one} not above agreement's ${agree.hands}/${agree.one}`);
    if (x.third && handsShare(x.c) - handsShare(agree) < 3) why.push(`needs a third model: hands-off gain ${(handsShare(x.c) - handsShare(agree)).toFixed(1)} points, under 3`);
    log(`  ${x.n}: ${why.length ? `not chosen (${why.join('; ')})` : 'qualifies'}`);
    if (!why.length) qualifying.push(x);
  }
  qualifying.sort((a, b) => b.c.hands - a.c.hands || a.c.asked - b.c.asked || a.c.wrong - b.c.wrong);
  log(qualifying.length ? `  CHOSEN: ${qualifying[0].n}` : '  CHOSEN: nothing (no variant qualifies under the rule); the shipped agreement stays');
  if (lockedFail.length) { log('\nGuard 2 failures (own pipeline):'); for (const l of lockedFail) log(`  ${l}`); }
}

run();
