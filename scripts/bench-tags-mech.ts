/**
 * Offline comparison of candidate tag-layer mechanisms on the development sets v4, v5, v6 and v7, from the probe files of
 * scripts/bench-tags-run.ts --probe --probe-clauses (one per set and embedder). Applies the selection rule written beforehand in
 * bench/sets/README-v8.md, mechanically, with every new threshold chosen by two-fold cross-validation.
 *
 *   npx tsx scripts/bench-tags-mech.ts --dir ../tmp/ws12 > bench/results/tags-mech-2026-11-14-dev.txt
 *
 * The sets are named here one by one; no set outside this list is read.
 */
import fs from 'node:fs';
import path from 'node:path';
import { TAG_THRESHOLDS } from '../src/sentinel/tagger.js';
import { tagsUnder, type Mechanisms, type SentenceEvidence } from './bench-tags-mech-lib.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const DIR = arg('--dir', '');
const SETS = ['v4', 'v5', 'v6', 'v7'] as const;
type SetName = typeof SETS[number];
const TH = TAG_THRESHOLDS.strict;

interface ProbeRow {
  id: string; kind: string; note: string; text: string; truth: string[]; s: number[];
  clauses?: Array<{ text: string; s: number[] }>; areaHeld: boolean;
  okSingle: Record<string, boolean>; okPair: Record<string, boolean>;
  shipped: { to: string[]; held: boolean; tags: string[] | null };
}
interface Probe { set: string; model: string; classes: string[]; userTags: string[]; rows: ProbeRow[] }
interface Row { r: ProbeRow; e: SentenceEvidence; top2: string[] }
interface Data { classes: string[]; userTags: string[]; rows: Row[] }

const load = (f: string): Probe => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')) as Probe;

function prepare(set: SetName): Data {
  const g = load(`probe-shipped-${set}.json`);
  const m = load(`probe-second-${set}.json`);
  const idx = new Map(m.classes.map((c, i) => [c, i]));
  if (g.classes.some(c => !idx.has(c))) throw new Error(`${set}: the two embedders' tag lists differ`);
  const keyOf = (rows: ProbeRow[]) => { const seen = new Map<string, number>(); return rows.map(r => { const k = `${r.id}\u0000${r.text}`; const n = seen.get(k) ?? 0; seen.set(k, n + 1); return `${k}\u0000${n}`; }); };
  const mk = keyOf(m.rows);
  const mBy = new Map(mk.map((k, i) => [k, m.rows[i]]));
  const notes = new Map<string, ProbeRow[]>();
  for (const r of g.rows) { if (!notes.has(r.note)) notes.set(r.note, []); notes.get(r.note)!.push(r); }
  const argmax = (a: ArrayLike<number>) => { let b = 0; for (let i = 1; i < a.length; i++) if (a[i] > a[b]) b = i; return b; };
  const noteInfo = new Map<string, { mean: number[]; agree: number; n: number }>();
  for (const [id, rs] of notes) {
    const mean = g.classes.map((_, k) => rs.reduce((a, r) => a + r.s[k], 0) / rs.length);
    const t = argmax(mean);
    noteInfo.set(id, { mean, agree: rs.filter(r => argmax(r.s) === t).length / rs.length, n: rs.length });
  }
  let missing = 0;
  const rows = keyOf(g.rows).map((k, i) => {
    const r = g.rows[i];
    const mr = mBy.get(k);
    if (!mr) missing++;
    const order = r.s.map((_, j) => j).sort((a, b) => r.s[b] - r.s[a]);
    return {
      r, top2: order.slice(0, 2).map(j => g.classes[j]),
      e: { s: r.s, clauses: r.clauses?.map(c => c.s), note: noteInfo.get(r.note), s2: mr ? g.classes.map(c => mr.s[idx.get(c)!]) : undefined },
    };
  });
  if (missing) console.log(`note: ${set}: ${missing} sentence(s) not found in the second embedder's probe; M4 makes them wait`);
  return { classes: g.classes, userTags: g.userTags, rows };
}

interface Counts { rows: number; tagged: number; wrong: number; untagged: number; noise: number; one: number; hands: number; asked: number; silent: number; paired: number; pairedRight: number; pairWrong: number }
const zero = (): Counts => ({ rows: 0, tagged: 0, wrong: 0, untagged: 0, noise: 0, one: 0, hands: 0, asked: 0, silent: 0, paired: 0, pairedRight: 0, pairWrong: 0 });
const add = (a: Counts, b: Counts): Counts => Object.fromEntries(Object.keys(a).map(k => [k, a[k as keyof Counts] + b[k as keyof Counts]])) as unknown as Counts;

/** Every row scored the way scripts/bench-tags-run.ts scores it, under a combination. Also checks the withhold-only property. */
function measure(d: Data, m: Mechanisms, check?: { violations: number }): Counts {
  const c = zero();
  const users = new Set(d.userTags);
  for (const { r, e, top2 } of d.rows) {
    // A sentence the tag stage never judged (an Iron Chest line, junk) has no verdict in the product under any rule: it reaches no app and is not asked about.
    const none = r.shipped.tags === null;
    const tags = none ? null : tagsUnder(e, d.classes, TH, m);
    const base = none ? null : tagsUnder(e, d.classes, TH, {});
    // Withhold-only: a sentence the shipped rule tags with T either waits or still carries T.
    if (check && base && tags && !base.every(t => tags.includes(t))) check.violations++;
    const to = tags && tags.length === 1 && users.has(tags[0]) && r.okSingle[tags[0]] ? [tags[0]] : [];
    const truth = new Set(r.truth);
    const held = r.areaHeld || (!none && !tags && top2.some(t => users.has(t)));
    c.rows++;
    if (held) c.asked++;
    if (truth.size) { c.tagged++; if (to.some(t => !(truth.size === 1 && truth.has(t)))) c.wrong++; } else { c.untagged++; if (to.length) c.noise++; }
    if (truth.size === 1) { c.one++; if (to.length === 1 && truth.has(to[0])) c.hands++; else if (!held && tags && tags.length > 1) c.silent++; }
    if (tags && tags.length === 2 && !base) {
      c.paired++;
      const [a, b] = [...tags].sort((x, y) => d.userTags.indexOf(x) - d.userTags.indexOf(y));
      const key = `${a}|${b}`;
      if (truth.size === 2 && truth.has(a) && truth.has(b)) c.pairedRight++;
      if (r.okPair[key] && ![...truth].every(t => t === a || t === b)) c.pairWrong++;
      if (r.okPair[key] && truth.size === 0) c.pairWrong++;
    }
  }
  return c;
}

/** The replay of the shipped rule must reproduce what the real pipeline delivered and asked, sentence by sentence. */
function sanity(set: SetName, d: Data): void {
  let bad = 0;
  const users = new Set(d.userTags);
  for (const { r, e, top2 } of d.rows) {
    const none = r.shipped.tags === null;
    const tags = none ? null : tagsUnder(e, d.classes, TH, {});
    const to = tags && users.has(tags[0]) && r.okSingle[tags[0]] ? [tags[0]] : [];
    const held = r.areaHeld || (!none && !tags && top2.some(t => users.has(t)));
    if (to.join() !== [...r.shipped.to].sort().join() || held !== r.shipped.held) bad++;
  }
  if (bad) throw new Error(`${set}: the replay of the shipped rule differs from the real pipeline on ${bad} sentence(s)`);
  console.log(`replay check ${set}: the shipped rule replayed on ${d.rows.length} sentences matches the real pipeline on every one (delivered and asked)`);
}

const wilson = (k: number, n: number): [number, number] => {
  if (!n) return [0, 0];
  const z = 1.959964, p = k / n, den = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / den, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
};
const pc = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const wr = (c: Counts) => { const [lo, hi] = wilson(c.wrong, c.tagged); return `${c.wrong}/${c.tagged} ${pc(c.wrong, c.tagged)} (${(100 * lo).toFixed(1)}-${(100 * hi).toFixed(1)})`; };

/** The selection rule of bench/sets/README-v8.md: lower wrong, hands-off not lower, asked up only if wrong falls by a third; ties more hands-off, then fewer asked, then fewer mechanisms. */
function eligible(c: Counts, base: Counts): boolean {
  return c.hands >= base.hands && (c.asked <= base.asked || c.wrong <= (2 / 3) * base.wrong);
}
const nMech = (m: Mechanisms) => [m.m1, m.m2, m.m3, m.m4].filter(Boolean).length;
function better(a: { c: Counts; m: Mechanisms }, b: { c: Counts; m: Mechanisms }): number {
  return a.c.wrong - b.c.wrong || b.c.hands - a.c.hands || a.c.asked - b.c.asked || nMech(a.m) - nMech(b.m);
}

const M1GRID = [0.2, 0.25, 0.3, 0.35].flatMap(floor2 => [0.5, 0.6, 0.7, 0.8].map(share => ({ floor2, share })));
const M3GRID = [0.2, 0.35, 0.5].flatMap(lambda => [0.5, 0.67, 0.8].map(q => ({ lambda, q })));
const COMBOS: Array<{ name: string; m1: boolean; m2: boolean; m3: boolean; m4: boolean }> = [];
for (let b = 1; b < 16; b++) COMBOS.push({ name: ['M1', 'M2', 'M3', 'M4'].filter((_, i) => b & (1 << i)).join('+'), m1: !!(b & 1), m2: !!(b & 2), m3: !!(b & 4), m4: !!(b & 8) });
COMBOS.sort((x, y) => x.name.split('+').length - y.name.split('+').length || x.name.localeCompare(y.name));

function settings(k: typeof COMBOS[number]): Mechanisms[] {
  const out: Mechanisms[] = [];
  for (const m1 of k.m1 ? M1GRID : [undefined]) for (const m3 of k.m3 ? M3GRID : [undefined]) out.push({ ...(m1 ? { m1 } : {}), ...(k.m2 ? { m2: true } : {}), ...(m3 ? { m3 } : {}), ...(k.m4 ? { m4: true } : {}) });
  return out;
}

/**
 * --m1agree: two-embedder agreement with multi-label on disagreement, on v4 to v8. Where both embedders are sure (strict rule) but
 * name different tags, the sentence carries both and reaches with no tap only an app holding both; every other case is agreement.
 * Scored against the one-embedder rule and agreement alone; adoption by the rule of bench/sets/README-v9.md, arm 2.
 */
function m1agree() {
  const sets = ['v4', 'v5', 'v6', 'v7', 'v8'];
  type R = Counts & { newN: number; exact: number; within: number; reach: number; reachWrong: number; oneTag: number; widened: number };
  const z = (): R => ({ ...zero(), newN: 0, exact: 0, within: 0, reach: 0, reachWrong: 0, oneTag: 0, widened: 0 });
  const tot: Record<string, R> = { single: z(), agree: z(), m1: z() };
  const per: Record<string, Record<string, R>> = {};
  for (const set of sets) {
    const d = prepare(set as SetName);
    sanity(set as SetName, d);
    const users = new Set(d.userTags);
    const out: Record<string, R> = { single: z(), agree: z(), m1: z() };
    for (const { r, e, top2 } of d.rows) {
      const none = r.shipped.tags === null;
      const g = none ? null : tagsUnder(e, d.classes, TH, {});
      const a = none ? null : tagsUnder(e, d.classes, TH, { m4: true });
      let m = a;
      let fresh = false;
      if (!none && !a && g && e.s2) {
        const x = tagsUnder({ s: e.s2 }, d.classes, TH, {});
        if (x && x[0] !== g[0]) { m = [g[0], x[0]]; fresh = true; }
      }
      const truth = new Set(r.truth);
      for (const [k, tags] of [['single', g], ['agree', a], ['m1', m]] as const) {
        const c = out[k];
        // Tag-level bound: whatever the new rule delivers carries the one-embedder tag, so an app it reaches also holds that tag.
        if (k === 'm1' && tags && g && !g.every(t => tags.includes(t))) c.widened++;
        const to = tags && tags.length === 1 && users.has(tags[0]) && r.okSingle[tags[0]] ? [tags[0]] : [];
        const held = r.areaHeld || (!none && !tags && top2.some(t => users.has(t)));
        c.rows++;
        if (held) c.asked++;
        if (truth.size) { c.tagged++; if (to.some(t => !(truth.size === 1 && truth.has(t)))) c.wrong++; } else { c.untagged++; if (to.length) c.noise++; }
        if (truth.size === 1) { c.one++; if (to.length === 1 && truth.has(to[0])) c.hands++; else if (!held && tags && tags.length > 1) c.silent++; }
        if (k === 'm1' && fresh && tags) {
          c.newN++;
          const [p, q] = [...tags].sort((u, w) => d.userTags.indexOf(u) - d.userTags.indexOf(w));
          const inPair = [...truth].every(t => t === p || t === q);
          if (truth.size === 2 && truth.has(p) && truth.has(q)) c.exact++;
          if (truth.size && inPair) c.within++;
          if (truth.size === 1) c.oneTag++;
          if (users.has(p) && users.has(q) && r.okPair[`${p}|${q}`]) { c.reach++; if (!truth.size || !inPair) c.reachWrong++; }
        }
      }
    }
    per[set] = out;
    for (const k of Object.keys(tot)) tot[k] = Object.fromEntries(Object.keys(tot[k]).map(f => [f, (tot[k] as unknown as Record<string, number>)[f] + (out[k] as unknown as Record<string, number>)[f]])) as unknown as R;
  }
  const name: Record<string, string> = { single: 'one embedder (shipped before agreement)', agree: 'agreement (shipped now)', m1: 'agreement + multi-label on disagreement' };
  const row = (c: R) => `wrong ${wr(c)}; hands-off ${c.hands}/${c.one} ${pc(c.hands, c.one)}; asked ${c.asked}/${c.rows} ${pc(c.asked, c.rows)}; untagged to an app ${c.noise}/${c.untagged}`;
  console.log('\nStrict setting, one app per tag (gate A1 measure). Development sets; nothing tuned (the mechanism has no threshold).');
  for (const set of [...sets, 'pooled']) {
    const o = set === 'pooled' ? tot : per[set];
    console.log(`\n${set}`);
    for (const k of ['single', 'agree', 'm1']) console.log(`  ${name[k].padEnd(40)} ${row(o[k])}`);
    const c = o.m1;
    console.log(`  new case (both sure, different tags): ${c.newN} sentences now carry two tags; truly exactly those two ${c.exact}; truly within the two ${c.within}; truly one tag (now neither delivered nor asked) ${c.oneTag}; would reach an app holding both (area gate passes) ${c.reach}, of which wrong for that app ${c.reachWrong}; sentences given a tag set without the one-embedder tag ${c.widened}`);
  }
  const ag = tot.agree, m = tot.m1;
  const rate = (c: R) => (100 * c.wrong) / c.tagged;
  const passWrong = rate(m) <= rate(ag) + 0.3, passHands = m.hands > ag.hands;
  console.log(`\nAdoption rule (bench/sets/README-v9.md, arm 2): pooled wrong ${rate(m).toFixed(2)}% <= agreement ${rate(ag).toFixed(2)}% + 0.3 = ${passWrong}; hands-off ${m.hands} > agreement ${ag.hands} = ${passHands}. ${passWrong && passHands ? 'ADOPT' : 'NOT ADOPTED'}`);
}

function main() {
  if (process.argv.includes('--m1agree')) { m1agree(); return; }
  const data = Object.fromEntries(SETS.map(s => [s, prepare(s)])) as Record<SetName, Data>;
  for (const s of SETS) sanity(s, data[s]);
  const pool = (sets: readonly SetName[], m: Mechanisms) => sets.map(s => measure(data[s], m)).reduce(add, zero());
  const folds: Array<{ tune: SetName[]; held: SetName[] }> = [{ tune: ['v4', 'v5'], held: ['v6', 'v7'] }, { tune: ['v6', 'v7'], held: ['v4', 'v5'] }];
  const shipped = Object.fromEntries(SETS.map(s => [s, measure(data[s], {})])) as Record<SetName, Counts>;
  const shippedPool = SETS.map(s => shipped[s]).reduce(add, zero());
  const desc = (m: Mechanisms) => [m.m1 ? `M1 floor2 ${m.m1.floor2} share ${m.m1.share}` : '', m.m3 ? `M3 lambda ${m.m3.lambda} q ${m.m3.q}` : ''].filter(Boolean).join('; ') || 'no threshold';
  const results: Array<{ name: string; perSet: Record<SetName, Counts>; tuned: Record<SetName, Counts>; params: string[]; pooled: Counts; m: Mechanisms; violations: number }> = [];
  for (const k of COMBOS) {
    const perSet = {} as Record<SetName, Counts>;
    const tuned = {} as Record<SetName, Counts>;
    const params: string[] = [];
    let violations = 0;
    let lastM: Mechanisms = {};
    for (const f of folds) {
      const base = pool(f.tune, {});
      const cands = settings(k).map(m => ({ m, c: pool(f.tune, m) }))
        // M1 must not turn questions into silent losses: at least half of the sentences it gives two tags truly carry both.
        .filter(x => !x.m.m1 || x.c.paired === 0 || x.c.pairedRight * 2 >= x.c.paired);
      const ok = cands.filter(x => eligible(x.c, base));
      // No M1 setting passes its own constraint on the tuning sets: M1 is off in this fold (the other mechanisms of the combination stay).
      const noM1 = settings(k).map(m => { const { m1: _drop, ...rest } = m; return rest as Mechanisms; });
      const fallback = cands.length ? cands : noM1.map(m => ({ m, c: pool(f.tune, m) }));
      const pick = (ok.length ? ok : fallback).sort(better)[0];
      params.push(`tuned on ${f.tune.join('+')}: ${desc(pick.m)}${cands.length ? '' : ' (M1 off: no setting gave two tags to sentences that truly carry both at least half the time)'}${ok.length ? '' : ' (no setting met the rule on the tuning sets)'}`);
      for (const s of f.held) { const chk = { violations: 0 }; perSet[s] = measure(data[s], pick.m, chk); violations += chk.violations; }
      for (const s of f.tune) tuned[s] = measure(data[s], pick.m);
      lastM = pick.m;
    }
    results.push({ name: k.name, perSet, tuned, params, pooled: SETS.map(s => perSet[s]).reduce(add, zero()), m: lastM, violations });
  }

  const line = (name: string, p: Counts, per: Record<SetName, Counts>, extra = '') =>
    console.log(`${name.padEnd(12)} | pooled wrong ${wr(p)}, hands-off ${pc(p.hands, p.one)}, asked ${pc(p.asked, p.rows)}, silently withheld ${p.silent}, untagged to an app ${p.noise}/${p.untagged}${p.paired ? `, given two tags ${p.paired} (truly both ${p.pairedRight}, wrong for a two-tag app ${p.pairWrong})` : ''}${extra}\n${' '.repeat(12)} | ${SETS.map(s => `${s} ${wr(per[s])} / ${pc(per[s].hands, per[s].one)} / ${pc(per[s].asked, per[s].rows)}`).join(' | ')}`);
  console.log(`\nStrict setting, one app per tag, gate A1 flow. Each set's number comes from the fold in which it was HELD OUT (thresholds tuned on the other two sets). Per set: wrong (95% Wilson range) / hands-off / asked.\n`);
  line('shipped', shippedPool, shipped);
  for (const x of results) { line(x.name, x.pooled, x.perSet, x.violations ? `, WITHHOLD-ONLY VIOLATIONS ${x.violations}` : ''); for (const p of x.params) console.log(`${' '.repeat(12)} | ${p}`); }
  console.log(`\nThe same thresholds on the sets they were TUNED on (labelled so; not used by the rule):\n`);
  for (const x of results) if (x.params.some(p => !p.includes('no threshold'))) line(`${x.name} tuned`, SETS.map(s => x.tuned[s]).reduce(add, zero()), x.tuned);

  console.log(`\nSelection rule (bench/sets/README-v8.md), applied to the held-out pooled numbers:`);
  const base = { c: shippedPool, m: {} as Mechanisms };
  const rivals = results.filter(x => x.violations === 0).map(x => ({ name: x.name, c: x.pooled, m: x.m }));
  for (const x of results.filter(r => r.violations)) console.log(`  excluded (withhold-only property fails): ${x.name}`);
  const ok = rivals.filter(x => eligible(x.c, shippedPool));
  for (const x of rivals) if (!eligible(x.c, shippedPool)) console.log(`  not eligible: ${x.name} (hands-off ${x.c.hands} vs shipped ${shippedPool.hands}; asked ${x.c.asked} vs ${shippedPool.asked}; wrong ${x.c.wrong} vs ${shippedPool.wrong})`);
  const best = ok.sort(better)[0];
  if (!best || better(best, base) >= 0) console.log(`  CHOSEN: nothing; the shipped rule stays (no eligible combination is strictly better).`);
  else console.log(`  CHOSEN: ${best.name} (wrong ${best.c.wrong} vs ${shippedPool.wrong}, hands-off ${best.c.hands} vs ${shippedPool.hands}, asked ${best.c.asked} vs ${shippedPool.asked})`);
}

main();
