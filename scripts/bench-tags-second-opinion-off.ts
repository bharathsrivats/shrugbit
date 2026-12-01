/**
 * Replay of the "Second opinion" setting on stored scores (no model is run). For each sentence of the fresh blind set v9 it applies,
 * to the stored first-run score vectors of both embedders, the PRODUCT's own rule (`agreedTags` of src/sentinel/pair.ts, the same
 * function the Tags page's setting drives):
 *
 *   one model   the first model alone (the second model not installed)
 *   on          both models must agree (the default, as shipped)
 *   off         one model decides for tags in everyday areas; tags in locked areas (identity, health, money, beliefs) keep the
 *               agreement, and so does a sentence whose second-model best guess is a locked tag
 *
 * plus, labelled and NOT shipped, the same without that last guard, to show what the guard costs.
 *
 * Which tags are locked: the starter tags medical, money, identity and beliefs, and each of the person's own tags by the area the first-run
 * log recorded for it ("notes; tags: name=area/id ..." in <logs>/v9X-arm1.txt, the first model's run, which is the one that files a tag).
 *
 *   npx tsx scripts/bench-tags-second-opinion-off.ts --snap <dir with probe-*-v9*.json> --logs <dir with v9*-arm1.txt> > bench/results/tags-v9-2026-11-18-second-opinion-off.txt
 *
 * Labelled "replay on the stored v9 scores after its first run; development, not a claim": the set has been scored once and is spent.
 */
import fs from 'node:fs';
import path from 'node:path';
import { LOCKED_SILOS, isSilo } from '../src/context/silo.js';
import { TAG_THRESHOLDS, Tagger, type RidgeModel } from '../src/sentinel/tagger.js';
import { agreedTags, type PairPolicy, type PairRecord, type TagEvidence } from '../src/sentinel/pair.js';
import { tagsUnder, type SentenceEvidence } from './bench-tags-mech-lib.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const SNAP = arg('--snap', '');
const LOGS = arg('--logs', '');
if (!SNAP || !LOGS) throw new Error('usage: --snap <dir> --logs <dir>');
const SETS = ['v9a', 'v9b', 'v9c'];
const TH = TAG_THRESHOLDS.strict;

interface ProbeRow { id: string; text: string; truth: string[]; s: number[]; areaHeld: boolean; okSingle: Record<string, boolean>; shipped: { to: string[]; held: boolean; tags: string[] | null } }
interface Probe { set: string; model: string; classes: string[]; userTags: string[]; rows: ProbeRow[] }
const load = (f: string): Probe => JSON.parse(fs.readFileSync(path.join(SNAP, f), 'utf8')) as Probe;

const STARTER_LOCKED = new Set(['starter:medical', 'starter:money', 'starter:identity', 'starter:beliefs']);
/** The areas of a set's own tags, from the first model's run log. */
function areasOf(set: string): Map<string, string> {
  const line = fs.readFileSync(path.join(LOGS, `${set}-arm1.txt`), 'utf8').split('\n').find(l => l.includes('notes; tags:'));
  if (!line) throw new Error(`${set}: no tag areas in the log`);
  const m = new Map<string, string>();
  for (const part of line.split('notes; tags:')[1].trim().split(/\s+/)) { const [k, v] = part.split('='); m.set(k, v.split('/')[0]); }
  return m;
}

const dummy = (K: number): RidgeModel => ({ d: 0, K, beta: new Float64Array(0), b: new Float64Array(K) });
const evidenceOf = (classes: string[], scores: ArrayLike<number>): TagEvidence => {
  const v = new Tagger(classes, dummy(classes.length)).verdict(scores, TH);
  return { top: v.top.map(t => t.tag), margin: v.margin, second: v.second };
};

interface Counts { rows: number; tagged: number; wrong: number; untagged: number; noise: number; one: number; hands: number; asked: number; delivered: number; deliveredLocked: number }
const zero = (): Counts => ({ rows: 0, tagged: 0, wrong: 0, untagged: 0, noise: 0, one: 0, hands: 0, asked: 0, delivered: 0, deliveredLocked: 0 });
const add = (a: Counts, b: Counts): Counts => Object.fromEntries(Object.keys(a).map(k => [k, a[k as keyof Counts] + b[k as keyof Counts]])) as unknown as Counts;
const wilson = (k: number, n: number): [number, number] => {
  if (!n) return [0, 0];
  const z = 1.959964, p = k / n, den = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / den, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
};
const pc = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const wr = (c: Counts) => { const [lo, hi] = wilson(c.wrong, c.tagged); return `${c.wrong}/${c.tagged} ${pc(c.wrong, c.tagged)} (95% range ${(100 * lo).toFixed(1)} to ${(100 * hi).toFixed(1)}%)`; };

type Arm = 'one' | 'on' | 'off' | 'offLiteral';
const ARMS: Arm[] = ['one', 'on', 'off', 'offLiteral'];
const NAME: Record<Arm, string> = {
  one: 'one model (second model not installed)',
  on: 'Second opinion ON (agreement, as shipped)',
  off: 'Second opinion OFF (everyday: one model; locked: agreement)',
  offLiteral: 'OFF without the second-model guard (NOT shipped)',
};

const per: Record<string, Record<Arm, Counts>> = {};
let violations = 0, replayMismatch = 0, checked = 0, guardWithheld = 0, offLoosened = 0;
for (const set of SETS) {
  const g = load(`probe-shipped-${set}.json`), m = load(`probe-second-${set}.json`);
  const idx = new Map(m.classes.map((c, i) => [c, i]));
  if (g.classes.some(c => !idx.has(c))) throw new Error(`${set}: the two embedders' tag lists differ`);
  const areas = areasOf(set);
  const lockedTag = (t: string): boolean => (t.startsWith('starter:') ? STARTER_LOCKED.has(t) : (() => { const a = areas.get(t); return !a || !isSilo(a) || LOCKED_SILOS.includes(a); })());
  const policy: PairPolicy = { off: true, locked: lockedTag };
  const keyOf = (rows: ProbeRow[]) => { const seen = new Map<string, number>(); return rows.map(r => { const k = `${r.id}\u0000${r.text}`; const n = seen.get(k) ?? 0; seen.set(k, n + 1); return `${k}\u0000${n}`; }); };
  const mBy = new Map(keyOf(m.rows).map((k, i) => [k, m.rows[i]]));
  const users = new Set(g.userTags);
  const out = Object.fromEntries(ARMS.map(a => [a, zero()])) as Record<Arm, Counts>;
  keyOf(g.rows).forEach((k, i) => {
    const r = g.rows[i];
    const mr = mBy.get(k);
    const none = r.shipped.tags === null;
    const first = evidenceOf(g.classes, r.s);
    const s2 = mr ? g.classes.map(c => mr.s[idx.get(c)!]) : undefined;
    const pair: PairRecord = s2 ? { model: m.model, ...evidenceOf(g.classes, s2) } : { model: m.model, failed: true };
    const tags: Record<Arm, string[] | null> = none
      ? { one: null, on: null, off: null, offLiteral: null }
      : {
        one: agreedTags(first, undefined, TH),
        on: agreedTags(first, pair, TH),
        off: agreedTags(first, pair, TH, policy),
        // Literal reading: only the first model's own tag decides whether the looser rule applies.
        offLiteral: (() => { const f = agreedTags(first, undefined, TH); return f.length && !lockedTag(f[0]) ? f : agreedTags(first, pair, TH); })(),
      };
    if (!none) {
      // The replay of the product's functions must equal the replay of the benchmark's own score-vector rules, sentence by sentence.
      const e: SentenceEvidence = { s: r.s, s2 };
      checked++;
      if (JSON.stringify(tags.one) !== JSON.stringify(tagsUnder(e, g.classes, TH, {}) ?? [])) replayMismatch++;
      if (JSON.stringify(tags.on) !== JSON.stringify(tagsUnder(e, g.classes, TH, { m4: true }) ?? [])) replayMismatch++;
      // Withhold-only against the one-model rule (the tag it delivers is the one-model tag), and never looser for a locked tag.
      if (tags.off!.length && JSON.stringify(tags.off) !== JSON.stringify(tags.one)) violations++;
      if (tags.off!.length && lockedTag(tags.off![0]) && !tags.on!.length) violations++;
      if (tags.off!.length && !tags.on!.length) offLoosened++;
      if (tags.offLiteral!.length && !tags.off!.length) guardWithheld++;
    }
    const top2 = first.top.slice(0, 2);
    for (const a of ARMS) {
      const t = tags[a];
      const c = out[a];
      const to = t && t.length === 1 && users.has(t[0]) && r.okSingle[t[0]] ? [t[0]] : [];
      const truth = new Set(r.truth);
      const held = r.areaHeld || (!none && !t && top2.some(x => users.has(x))) || (!none && t !== null && t.length === 0 && top2.some(x => users.has(x)));
      c.rows++;
      if (held) c.asked++;
      if (to.length) { c.delivered++; if (lockedTag(to[0])) c.deliveredLocked++; }
      if (truth.size) { c.tagged++; if (to.some(x => !(truth.size === 1 && truth.has(x)))) c.wrong++; } else { c.untagged++; if (to.length) c.noise++; }
      if (truth.size === 1) { c.one++; if (to.length === 1 && truth.has(to[0])) c.hands++; }
    }
  });
  per[set] = out;
}
if (replayMismatch) throw new Error(`the product's rule differs from the benchmark's score-vector replay on ${replayMismatch} cell(s)`);
if (violations) throw new Error(`withhold-only property broken on ${violations} cell(s)`);

const pooled = Object.fromEntries(ARMS.map(a => [a, SETS.map(s => per[s][a]).reduce(add, zero())])) as Record<Arm, Counts>;
const row = (c: Counts) => `wrong deliveries of tagged sentences ${wr(c)}; one-tag sentences handled with no tap ${c.hands}/${c.one} ${pc(c.hands, c.one)}; waiting for a tap ${c.asked}/${c.rows} ${pc(c.asked, c.rows)}; untagged sentences that reached an app ${c.noise}/${c.untagged}`;
console.log('Replay on the stored v9 scores after its first run; development, not a claim (the set is spent: it was scored once, on 2026-11-18, and the one-model and agreement arms are replays of the same scores, not separate tests).');
console.log('Strict setting, one app per tag, scored as scripts/bench-tags-mech.ts scores (the area gate as the real pipeline applied it).');
console.log(`Checks passed: the product's rule (agreedTags) equals the benchmark's score-vector replay for one model and for agreement on all ${checked} judged sentences; the OFF rule delivered nothing the one-model rule would not, and nothing in a locked area that agreement would hold (0 violations); the guard on the second model's best guess withheld ${guardWithheld} sentence(s) that the literal reading would deliver.`);
console.log(`Sentences OFF delivers that ON holds back: ${offLoosened}. Locked-tag sentences delivered under OFF: ${pooled.off.deliveredLocked} (ON: ${pooled.on.deliveredLocked}).`);
for (const set of [...SETS, 'pooled']) {
  console.log(`\n${set}`);
  for (const a of ARMS) console.log(`  ${NAME[a].padEnd(62)} ${row(set === 'pooled' ? pooled[a] : per[set][a])}`);
}
