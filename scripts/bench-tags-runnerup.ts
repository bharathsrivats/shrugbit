/**
 * How the tag layer reads the runner-up: an offline replay of the twelve candidates fixed in bench/sets/README-v9-arm3.md, on the
 * development sets v4 to v8 only, from the stored score vectors of both embedders (tests/fixtures/tag-pair-evidence-2026-11-14.json.gz).
 * Applies that file's selection rule mechanically, with leave-one-set-out for every free choice.
 *
 *   npx tsx scripts/bench-tags-runnerup.ts > bench/results/tags-runnerup-2026-11-15-dev.txt
 *
 * The sets are named here one by one; no other set is read.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { TAG_THRESHOLDS, isSure } from '../src/sentinel/tagger.js';
import { STARTER_TAGS } from '../src/context/tags.js';
import { SILO_INFO, type Silo } from '../src/context/silo.js';
import { fileURLToPath } from 'node:url';

const TH = TAG_THRESHOLDS.strict;
const FLOOR = TH.floor ?? 0;
const SETS = ['v4', 'v5', 'v6', 'v7', 'v8'] as const;
type SetName = typeof SETS[number];
const LAMBDAS = [0, 0.25, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9];

/**
 * The area each of the person's tags was filed under when the benchmark made it (createTag with area auto) in the shipped
 * embedder's run that wrote the stored probe: the "notes; tags" line of ../tmp/ws12/run-gemma-v4..v7.txt (the runs whose probe files
 * are the fixture's sources, same SHA-256) and of bench/results/tags-v8-2026-11-14-run1-first.txt. In the product this is Tag.silo.
 */
const USER_AREA: Record<SetName, Record<string, Silo>> = {
  v4: { sobriety: 'health', therapy: 'health', residency: 'identity', family: 'family', dating: 'beliefs', money: 'money', home: 'family', health: 'health', running: 'interests', cookbook: 'interests' },
  v5: { health: 'health', family: 'family', money: 'money', work: 'work', papers: 'identity', home: 'family', faith: 'beliefs', community: 'beliefs', beira: 'beliefs', school: 'family' },
  v6: { remit: 'money', permit: 'identity', shift: 'health', health: 'health', kids: 'family', faith: 'beliefs', housing: 'family', study: 'money', romance: 'health', homeland: 'family' },
  v7: { guesthouse: 'money', debt: 'money', health: 'health', eldercare: 'health', migration: 'identity', land: 'identity', livestock: 'health', faith: 'beliefs', children: 'family', marriage: 'beliefs' },
  v8: { work: 'work', study: 'learning', back: 'health', money: 'money', remit: 'family', church: 'beliefs', daughter: 'family', familylaw: 'identity', paddle: 'interests', move: 'identity' },
};

/** A starter's area, from the code: the area of its bucket in STARTER_TAGS. */
const STARTER_AREA = new Map(STARTER_TAGS.map(t => [`starter:${t.id}`, t.buckets[0].split('/')[0] as Silo]));
const locked = (a: Silo) => SILO_INFO[a].posture === 'locked';

interface Row { id: string; truth: string[]; s: number[]; s2: number[]; areaHeld: boolean; ok: string[]; judged: boolean; to: string[]; held: boolean }
interface SetData { models: string[]; classes: string[]; userTags: string[]; rows: Row[] }
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'tag-pair-evidence-2026-11-14.json.gz');
const evidence = JSON.parse(zlib.gunzipSync(fs.readFileSync(FIXTURE)).toString('utf8')) as { sources: Record<string, string>; sets: Record<string, SetData> };

interface Info { name: SetName; d: SetData; area: Silo[]; isUser: boolean[]; isLocked: boolean[]; isStarter: boolean[] }
function info(set: SetName): Info {
  const d = evidence.sets[set];
  const area = d.classes.map(c => {
    const a = c.startsWith('starter:') ? STARTER_AREA.get(c) : USER_AREA[set][c];
    if (!a) throw new Error(`${set}: no area for class ${c}`);
    return a;
  });
  const isUser = d.classes.map(c => d.userTags.includes(c));
  if (d.userTags.some(u => !USER_AREA[set][u]) || Object.keys(USER_AREA[set]).some(u => !d.userTags.includes(u))) throw new Error(`${set}: the area table and the tags differ`);
  // The same-name case of C1: every starter named like one of the person's tags must lie in that tag's area, or C1 is not what was fixed.
  for (const u of d.userTags) { const st = STARTER_AREA.get(`starter:${u}`); if (st && st !== USER_AREA[set][u]) throw new Error(`${set}: starter ${u} and the tag ${u} lie in different areas`); }
  return { name: set, d, area, isUser, isLocked: area.map(locked), isStarter: d.classes.map(c => c.startsWith('starter:')) };
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const order = (sc: ArrayLike<number>) => Array.from({ length: sc.length }, (_, i) => i).sort((a, b) => sc[b] - sc[a]);

type Kind = 'C1' | 'C2';
/** The changed runner-up for top-1 class t (one of the person's tags). */
function runnerUp(I: Info, sc: number[], t: number, kind: Kind, lambda: number): number {
  let r = -Infinity;
  for (let k = 0; k < sc.length; k++) {
    if (k === t) continue;
    if (kind === 'C1') { if (I.isStarter[k] && I.area[k] === I.area[t]) continue; r = Math.max(r, sc[k]); }
    else if (!I.isStarter[k] || I.isLocked[k]) r = Math.max(r, sc[k]);
    else r = Math.max(r, lambda * sc[k]);
  }
  return r;
}

/** The shipped rule on a full score vector (all-class runner-up), as the product decides it from its stored, rounded evidence. */
function shippedSure(I: Info, sc: number[]): number | null {
  const o = order(sc);
  return isSure(r4(sc[o[0]] - sc[o[1]]), r4(sc[o[1]]), TH) ? o[0] : null;
}
/** The changed rule: unchanged when the top-1 is a starter. Returns the sure class and the runner-up used. */
function changedSure(I: Info, sc: number[], kind: Kind, lambda: number): { t: number | null; top: number; r: number } {
  const o = order(sc);
  const t = o[0];
  if (!I.isUser[t]) return { t: shippedSure(I, sc), top: t, r: sc[o[1]] };
  const r = runnerUp(I, sc, t, kind, lambda);
  return { t: isSure(r4(sc[t] - r), r4(r), TH) ? t : null, top: t, r };
}

/** The guard set, as seen by one score vector: a locked-area class in the top-2, or any locked-area class at or above the floor. */
function touchesLocked(I: Info, sc: number[]): boolean {
  const o = order(sc);
  if (I.isLocked[o[0]] || I.isLocked[o[1]]) return true;
  return sc.some((x, k) => I.isLocked[k] && x >= FLOOR);
}

type Form = 'single' | 'agree' | 'veto';
interface Cand { name: string; kind: Kind; form: Form; guarded: boolean }
const CANDS: Cand[] = [];
for (const kind of ['C1', 'C2'] as Kind[]) for (const form of ['single', 'agree', 'veto'] as Form[]) for (const guarded of [false, true]) CANDS.push({ name: `${kind}-${form}${guarded ? '-G' : ''}`, kind, form, guarded });

/** The class a sentence is delivered under (null = waits) for each rule. */
function oneModel(I: Info, r: Row): number | null { return r.judged ? shippedSure(I, r.s) : null; }
function agreement(I: Info, r: Row): number | null { if (!r.judged) return null; const a = shippedSure(I, r.s), b = shippedSure(I, r.s2); return a !== null && a === b ? a : null; }
function candidate(I: Info, r: Row, c: Cand, lambda: number): number | null {
  if (!r.judged) return null;
  if (c.guarded) {
    const g = c.form === 'single' ? touchesLocked(I, r.s) : touchesLocked(I, r.s) || touchesLocked(I, r.s2);
    if (g) return c.form === 'single' ? oneModel(I, r) : agreement(I, r);
  }
  const a = changedSure(I, r.s, c.kind, lambda);
  if (c.form === 'single' || a.t === null) return a.t;
  if (c.form === 'agree') { const b = changedSure(I, r.s2, c.kind, lambda); return b.t === a.t ? a.t : null; }
  // veto: the second embedder names the same top-1 and its changed runner-up is under the strict `second` threshold.
  const b = changedSure(I, r.s2, c.kind, lambda);
  if (b.top !== a.t) return null;
  const rb = I.isUser[b.top] ? b.r : -Infinity;
  return r4(rb) < TH.second ? a.t : null;
}

interface Counts { g2ids?: string[]; rows: number; tagged: number; wrong: number; untagged: number; noise: number; one: number; hands: number; asked: number; newVsOne: number; newVsOneWrong: number; newVsOneUntagged: number; newVsAgree: number; newVsAgreeWrong: number; newVsAgreeUntagged: number; g1: number; g2: number }
const zero = (): Counts => ({ rows: 0, tagged: 0, wrong: 0, untagged: 0, noise: 0, one: 0, hands: 0, asked: 0, newVsOne: 0, newVsOneWrong: 0, newVsOneUntagged: 0, newVsAgree: 0, newVsAgreeWrong: 0, newVsAgreeUntagged: 0, g1: 0, g2: 0 });
const add = (a: Counts, b: Counts): Counts => ({ ...(Object.fromEntries(Object.keys(zero()).map(k => [k, (a[k as keyof Counts] as number) + (b[k as keyof Counts] as number)])) as unknown as Counts), g2ids: [...(a.g2ids ?? []), ...(b.g2ids ?? [])] });

function score(I: Info, decide: (r: Row) => number | null): Counts {
  const c = zero();
  const { d } = I;
  for (const r of d.rows) {
    const deliver = (t: number | null) => (t !== null && I.isUser[t] && r.ok.includes(d.classes[t]) ? d.classes[t] : null);
    const t = decide(r);
    const to = deliver(t);
    const one = deliver(oneModel(I, r));
    const agr = deliver(agreement(I, r));
    const top2 = order(r.s).slice(0, 2);
    const truth = new Set(r.truth);
    const held = r.areaHeld || (r.judged && t === null && top2.some(k => I.isUser[k]));
    const wrongTo = to !== null && !(truth.size === 1 && truth.has(to));
    c.rows++;
    if (held) c.asked++;
    if (truth.size) { c.tagged++; if (wrongTo) c.wrong++; } else { c.untagged++; if (to) c.noise++; }
    if (truth.size === 1) { c.one++; if (to !== null && truth.has(to)) c.hands++; }
    if (to !== null && to !== one) {
      c.newVsOne++;
      if (truth.size && wrongTo) { c.newVsOneWrong++; c.g2++; (c.g2ids ??= []).push(`${I.name}:${r.id} (truly ${[...truth].join('+')}, delivered to the ${to} app)`); }
      if (!truth.size) c.newVsOneUntagged++;
      if (touchesLocked(I, r.s) || touchesLocked(I, r.s2)) c.g1++;
    }
    if (to !== null && to !== agr) { c.newVsAgree++; if (truth.size && wrongTo) c.newVsAgreeWrong++; if (!truth.size) c.newVsAgreeUntagged++; }
  }
  return c;
}

/** The replay of the shipped one-model rule must match the real pipeline's stored deliveries and questions on every sentence. */
function sanity(set: SetName, I: Info): void {
  let bad = 0;
  for (const r of I.d.rows) {
    const t = oneModel(I, r);
    const to = t !== null && I.isUser[t] && r.ok.includes(I.d.classes[t]) ? [I.d.classes[t]] : [];
    const held = r.areaHeld || (r.judged && t === null && order(r.s).slice(0, 2).some(k => I.isUser[k]));
    if (to.join() !== [...r.to].sort().join() || held !== r.held) bad++;
  }
  if (bad) throw new Error(`${set}: the replay of the shipped rule differs from the real pipeline on ${bad} sentence(s)`);
  console.log(`replay check ${set}: the shipped one-model rule replayed on ${I.d.rows.length} sentences matches the real pipeline on every one (delivered and asked)`);
}

const wilson = (k: number, n: number): [number, number] => {
  if (!n) return [0, 0];
  const z = 1.959964, p = k / n, den = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / den, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
};
const pc = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const wr = (c: Counts) => { const [lo, hi] = wilson(c.wrong, c.tagged); return `${c.wrong}/${c.tagged} ${pc(c.wrong, c.tagged)} (${(100 * lo).toFixed(1)}-${(100 * hi).toFixed(1)})`; };
const wrongOk = (c: Counts) => c.wrong <= 0.01 * c.tagged;
const noiseOk = (c: Counts, one: Counts) => c.noise * one.untagged <= one.noise * c.untagged;

function main() {
  console.log(`Evidence: ${path.relative(process.cwd(), FIXTURE)}; sources ${Object.entries(evidence.sources).map(([f, h]) => `${f} ${h.slice(0, 12)}`).join(', ')}`);
  const I = Object.fromEntries(SETS.map(s => [s, info(s)])) as Record<SetName, Info>;
  for (const s of SETS) sanity(s, I[s]);
  const pool = (sets: readonly SetName[], f: (s: SetName) => Counts) => sets.map(f).reduce(add, zero());
  const oneBy = Object.fromEntries(SETS.map(s => [s, score(I[s], r => oneModel(I[s], r))])) as Record<SetName, Counts>;
  const agrBy = Object.fromEntries(SETS.map(s => [s, score(I[s], r => agreement(I[s], r))])) as Record<SetName, Counts>;
  const onePool = pool(SETS, s => oneBy[s]);
  const agrPool = pool(SETS, s => agrBy[s]);
  const guardSet = SETS.reduce((a, s) => a + I[s].d.rows.filter(r => touchesLocked(I[s], r.s) || touchesLocked(I[s], r.s2)).length, 0);
  console.log(`guard set: ${guardSet} of ${SETS.reduce((a, s) => a + I[s].d.rows.length, 0)} sentences (a locked-area class in the top-2 or at or above ${FLOOR}, in either embedder)`);

  // Self-check of the replay: C2 with lambda 1 reads the all-class runner-up, so its single and agree forms are the shipped rules exactly.
  for (const s of SETS) for (const r of I[s].d.rows) {
    if (candidate(I[s], r, { name: 'x', kind: 'C2', form: 'single', guarded: false }, 1) !== oneModel(I[s], r)) throw new Error(`${s}:${r.id}: C2 single at lambda 1 differs from the one-model rule`);
    if (candidate(I[s], r, { name: 'x', kind: 'C2', form: 'agree', guarded: false }, 1) !== agreement(I[s], r)) throw new Error(`${s}:${r.id}: C2 agree at lambda 1 differs from agreement`);
  }
  console.log('self-check: C2 at lambda 1 gives the shipped one-model rule (single) and the shipped agreement (agree) on every sentence');

  // Where the withheld right answers sit: one-tag sentences the one-model rule withholds although its top-1 is the right tag.
  let lost = 0, lostStarter = 0, lostGuard = 0, lostStarterGuard = 0;
  for (const s of SETS) for (const r of I[s].d.rows) {
    if (!r.judged || r.truth.length !== 1 || oneModel(I[s], r) !== null) continue;
    const o = order(r.s);
    if (I[s].d.classes[o[0]] !== r.truth[0]) continue;
    const g = touchesLocked(I[s], r.s) || touchesLocked(I[s], r.s2);
    lost++; if (g) lostGuard++;
    if (I[s].isStarter[o[1]]) { lostStarter++; if (g) lostStarterGuard++; }
  }
  const lockedTags = SETS.reduce((a, s) => a + I[s].d.userTags.filter(u => locked(USER_AREA[s][u])).length, 0);
  console.log(`one-tag sentences withheld by the one-model rule although its top-1 is right: ${lost} (v4 to v8), ${lostStarter} with a starter as runner-up; in the guard set ${lostGuard} and ${lostStarterGuard} of those. The person's tags in a locked area: ${lockedTags} of ${SETS.length * 10}.`);

  type Res = { c: Cand; per: Record<SetName, Counts>; pooled: Counts; lambdas: string[] };
  const results: Res[] = [];
  for (const c of CANDS) {
    const per = {} as Record<SetName, Counts>;
    const lambdas: string[] = [];
    for (const h of SETS) {
      const train = SETS.filter(s => s !== h);
      let lambda: number | null = 1;
      if (c.kind === 'C2') {
        const opts = LAMBDAS.map(l => ({ l, p: pool(train, s => score(I[s], r => candidate(I[s], r, c, l))) }))
          .filter(x => wrongOk(x.p) && noiseOk(x.p, pool(train, s => oneBy[s])) && x.p.g1 === 0 && x.p.g2 === 0)
          .sort((a, b) => b.p.hands - a.p.hands || a.p.asked - b.p.asked || b.l - a.l);
        lambda = opts.length ? opts[0].l : null;
        lambdas.push(`${h}: ${lambda === null ? 'none met the limits on the other four; shipped counterpart' : `lambda ${lambda}`}`);
      }
      const fallback = (r: Row) => (c.form === 'single' ? oneModel(I[h], r) : agreement(I[h], r));
      per[h] = score(I[h], r => (lambda === null ? fallback(r) : candidate(I[h], r, c, lambda)));
    }
    results.push({ c, per, pooled: pool(SETS, s => per[s]), lambdas });
  }

  const row = (name: string, p: Counts, extra = '') => `${name.padEnd(16)} hands-off ${String(p.hands).padStart(3)}/${p.one} ${pc(p.hands, p.one).padStart(5)} | wrong ${wr(p)} | asked ${p.asked}/${p.rows} ${pc(p.asked, p.rows)} | untagged to an app ${p.noise}/${p.untagged} ${pc(p.noise, p.untagged)}${extra}`;
  const newer = (p: Counts) => ` | new vs one-model ${p.newVsOne} (wrong ${p.newVsOneWrong}, untagged ${p.newVsOneUntagged}) | new vs agreement ${p.newVsAgree} (wrong ${p.newVsAgreeWrong}, untagged ${p.newVsAgreeUntagged}) | guard G1 ${p.g1} G2 ${p.g2}`;
  console.log('\nStrict setting, one app per tag (gate A1 measure). Development sets only. Each set\'s numbers come from the fold in which it was held out.');
  for (const s of [...SETS, 'pooled'] as const) {
    console.log(`\n${s}`);
    const one = s === 'pooled' ? onePool : oneBy[s], agr = s === 'pooled' ? agrPool : agrBy[s];
    console.log(`  ${row('one-model', one)}  (shipped one-model rule)`);
    console.log(`  ${row('agreement', agr)}${newer(agr)}  (shipped two-embedder rule)`);
    for (const x of results) { const p = s === 'pooled' ? x.pooled : x.per[s]; console.log(`  ${row(x.c.name, p)}${newer(p)}${p.newVsOne ? ' NEW-DELIVERY' : ''}`); }
  }
  console.log('\nLambda chosen for C2 in each fold (on the four other sets):');
  for (const x of results) if (x.lambdas.length) console.log(`  ${x.c.name}: ${x.lambdas.join('; ')}`);

  console.log(`\nSelection rule (bench/sets/README-v9-arm3.md), applied to the pooled held-out numbers. Limits: wrong at most 1.0%; untagged to an app at most the one-model rate ${pc(onePool.noise, onePool.untagged)} (${onePool.noise}/${onePool.untagged}); guard G1 = 0 and G2 = 0; then hands-off above agreement's ${agrPool.hands}/${agrPool.one}.`);
  const pass: Res[] = [];
  for (const x of results) {
    const p = x.pooled;
    const why = [!wrongOk(p) ? `wrong ${pc(p.wrong, p.tagged)} over 1.0%` : '', !noiseOk(p, onePool) ? `untagged ${pc(p.noise, p.untagged)} over the one-model rate` : '', p.g1 ? `guard G1 fails on ${p.g1} sentence(s)` : '', p.g2 ? `guard G2 fails on ${p.g2} sentence(s)` : '', p.hands <= agrPool.hands ? `hands-off ${p.hands} not above agreement's ${agrPool.hands}` : ''].filter(Boolean);
    const loose = wrongOk(p) && noiseOk(p, onePool) && p.g1 === 0 && p.hands > agrPool.hands;
    console.log(`  ${x.c.name.padEnd(14)} ${why.length ? `excluded: ${why.join('; ')}` : 'meets every limit'}${why.length && loose ? ' (would meet the limits under the looser guard reading, G1 alone; not used by the rule)' : ''}`);
    if (p.g2ids?.length) console.log(`${' '.repeat(17)}G2 sentence(s): ${p.g2ids.join('; ')}`);
    if (!why.length) pass.push(x);
  }
  pass.sort((a, b) => b.pooled.hands - a.pooled.hands || a.pooled.asked - b.pooled.asked);
  if (!pass.length) console.log('  CHOSEN: nothing. No candidate beats the shipped two-embedder agreement under these limits.');
  else console.log(`  CHOSEN: ${pass[0].c.name} (hands-off ${pass[0].pooled.hands}/${pass[0].pooled.one} ${pc(pass[0].pooled.hands, pass[0].pooled.one)} vs agreement ${pc(agrPool.hands, agrPool.one)}; wrong ${wr(pass[0].pooled)}; asked ${pc(pass[0].pooled.asked, pass[0].pooled.rows)})`);
}

main();
