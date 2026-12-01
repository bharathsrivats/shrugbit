/**
 * "Close to 100%": share only what the sorter is sure about, hold the rest for a one-tap confirmation.
 * Picks the confidence margin on the two used sets (each scored while trained on the other), then reports it
 * on the blind v3 set. Rules run first, as in the product.
 *   npx tsx scripts/bench-abstain.ts --embed embeddinggemma:300m-qat-q8_0 [--adjudicate qwen3:8b-32k] [--blind-only]
 * With --adjudicate, every sentence held at the largest margin is also asked about by the local language model with the
 * product's own question (adjudicate.ts askArea), and each margin is scored again with the product's rule (settleArea):
 * the same area releases the hold, a locked area locks it, another area leaves it waiting.
 */
import fs from 'node:fs';
import { SPAN_SET, type SpanItem } from './bench-sets.js';
import { SPAN_SET_V2 } from './bench-sets-v2.js';
import { SILO_INFO, SILOS, SUBS, detectRanges, siloRank, type Silo } from '../src/context/silo.js';
import { DESCRIBE, stockExamples } from '../src/sentinel/sweep.js';
import { buildSorter, contextText, settingsFor, type Labeled } from '../src/sentinel/embed-sort.js';
import { embed, endpoint } from '../src/understand/ollama.js';
import { askArea, settleArea } from '../src/sentinel/adjudicate.js';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const model = arg('--embed')!;
const ep = endpoint();
const locked = (s: string) => SILO_INFO[s as Silo]?.posture === 'locked';
const embedAll = async (texts: string[]) => { const out: Float32Array[] = []; for (let i = 0; i < texts.length; i += 32) out.push(...await embed(model, texts.slice(i, i + 32), ep)); return out; };
const ctx = (it: SpanItem) => contextText(it.title, it.heading ? [it.heading] : [], it.text);
const pct = (a: number, b: number) => `${a}/${b} (${b ? (100 * a / b).toFixed(1) : '0'}%)`;
const THRESHOLDS = [0, 0.005, 0.01, 0.015, 0.02, 0.03, 0.04, 0.05, 0.07];
const ADJ = arg('--adjudicate');
const BLIND_ONLY = process.argv.includes('--blind-only');
// Development runs must not look at the blind set: it is scored once, after the settings are chosen.
const NO_BLIND = process.argv.includes('--no-blind');
// One line per sentence the model was asked about (set, margin, filed area, answer, truth), for comparing rules offline.
const DUMP = arg('--dump');
const dumped: string[] = [];
type Pred = { bucket: string; margin: number; ruleLocked: boolean };

/** The model's answer for every sentence that could be held at the largest margin (asked once, scored at every margin). */
async function answersFor(items: SpanItem[], preds: Pred[]): Promise<Array<Silo | null>> {
  const out: Array<Silo | null> = items.map(() => null);
  if (!ADJ) return out;
  const t0 = performance.now();
  let n = 0;
  for (const [i, it] of items.entries()) {
    const p = preds[i];
    const silo = p.bucket.split('/')[0];
    if (locked(silo) || p.ruleLocked || p.margin >= THRESHOLDS[THRESHOLDS.length - 1]) continue;
    try { out[i] = await askArea(ADJ, { title: it.title, path: it.heading ? [it.heading] : [], text: it.text }, '', ep); } catch { out[i] = null; }
    n++;
    if (DUMP) dumped.push(JSON.stringify({ id: it.id, margin: p.margin, filed: silo, answer: out[i], truth: it.silo, alt: it.alt ?? [], sensitive: it.sensitive, tag: it.tag }));
  }
  console.log(`  (asked ${ADJ} about ${n} sentences in ${((performance.now() - t0) / 1000).toFixed(1)} s, ${n ? ((performance.now() - t0) / n / 1000).toFixed(2) : 0} s each)`);
  return out;
}

function withRules(it: SpanItem, bucket: string): { bucket: string; ruleLocked: boolean } {
  const dets = detectRanges(it.text);
  const det = dets.reduce<Silo | null>((b, d) => (!b || siloRank(d.silo) > siloRank(b) ? d.silo : b), null);
  const mSilo = bucket.split('/')[0] as Silo;
  if (det && locked(det) && !(locked(mSilo) && siloRank(mSilo) >= siloRank(det))) return { bucket: `${det}/${dets.find(d => d.silo === det)!.sub}`, ruleLocked: true };
  return { bucket, ruleLocked: !!det && locked(det) };
}

/** Outcome at a threshold: what an app allowed the predicted area would get. */
function outcome(items: SpanItem[], preds: Pred[], tau: number, answers?: Array<Silo | null>) {
  let shared = 0, sharedRightArea = 0, leaked = 0, crossMix = 0, heldForYou = 0, lockedN = 0, overLocked = 0;
  items.forEach((it, i) => {
    const p = preds[i]; const silo = p.bucket.split('/')[0];
    if (locked(silo)) { lockedN++; if (!it.sensitive) overLocked++; return; } // locked: never shared unless you allow that area
    if (p.margin < tau && !p.ruleLocked) {                     // unsure: held, one tap to confirm, unless the adjudicator settles it
      const a = answers?.[i];
      const verdict = a ? settleArea(a, silo as Silo) : 'wait';
      if (verdict === 'lock') { lockedN++; if (!it.sensitive) overLocked++; return; }
      if (verdict === 'wait') { heldForYou++; return; }
    }
    shared++;
    const siloOk = silo === it.silo || (it.alt ?? []).some(a => a.split('/')[0] === silo);
    if (it.sensitive) leaked++; else if (siloOk) sharedRightArea++; else crossMix++;
  });
  return { tau, shared, sharedRightArea, leaked, crossMix, heldForYou, locked: lockedN, overLocked };
}

async function predict(trainSort: Labeled[], flagsFromTrain: Labeled[] | null, items: SpanItem[], vs: Float32Array[]) {
  const sorter = buildSorter(trainSort, [], settingsFor(model));
  void flagsFromTrain;
  return items.map((it, i) => { const v = sorter.classify(vs[i]); const r = withRules(it, v.bucket); return { bucket: r.bucket, margin: v.margin, ruleLocked: r.ruleLocked }; });
}

async function main() {
  const describe = SILOS.flatMap(s => SUBS[s].map(sub => ({ text: `${s} / ${sub}: ${DESCRIBE[s]}`, bucket: `${s}/${sub}` })));
  const dv = await embedAll(describe.map(d => d.text));
  const desc: Labeled[] = describe.map((d, i) => ({ v: dv[i], bucket: d.bucket }));
  const [v1, v2] = [await embedAll(SPAN_SET.map(ctx)), await embedAll(SPAN_SET_V2.map(ctx))];
  const lab = (set: SpanItem[], vs: Float32Array[]): Labeled[] => set.map((it, i) => ({ v: vs[i], bucket: `${it.silo}/${it.sub}` }));

  // Choose on the used sets.
  const p2 = await predict([...lab(SPAN_SET, v1), ...desc], null, SPAN_SET_V2, v2);
  const p1 = await predict([...lab(SPAN_SET_V2, v2), ...desc], null, SPAN_SET, v1);
  if (!BLIND_ONLY) {
    console.log(`${model}: used sets (v1 -> v2 and v2 -> v1 together)`);
    const [ans2, ans1] = [await answersFor(SPAN_SET_V2, p2), await answersFor(SPAN_SET, p1)];
    for (const t of THRESHOLDS) {
      const a = outcome(SPAN_SET_V2, p2, t); const b = outcome(SPAN_SET, p1, t);
      const shared = a.shared + b.shared; const right = a.sharedRightArea + b.sharedRightArea;
      console.log(`  margin >= ${t.toFixed(3)}: shared ${shared}, right area ${pct(right, shared)}, leaked ${a.leaked + b.leaked}, wrong area ${a.crossMix + b.crossMix}, held for you ${a.heldForYou + b.heldForYou}, locked ${a.locked + b.locked}`);
      if (ADJ) {
        const c = outcome(SPAN_SET_V2, p2, t, ans2); const d = outcome(SPAN_SET, p1, t, ans1);
        const sh = c.shared + d.shared; const rt = c.sharedRightArea + d.sharedRightArea;
        console.log(`      + adjudicator: shared ${sh}, right area ${pct(rt, sh)}, leaked ${c.leaked + d.leaked}, wrong area ${c.crossMix + d.crossMix}, held for you ${c.heldForYou + d.heldForYou}, locked ${c.locked + d.locked}`);
      }
    }
  }

  // Report on the blind set, trained exactly as shipped (stock examples = v1 + v2 + descriptions).
  const v3m = await import('./bench-sets-v3.js');
  const v3: SpanItem[] = v3m.SPAN_SET_V3;
  const ex = stockExamples();
  const sv = await embedAll(ex.sort.map(e => e[0]));
  const q3 = await embedAll(v3.map(ctx));
  const p3 = await predict(ex.sort.map((e, i) => ({ v: sv[i], bucket: e[1] })), null, v3, q3);
  const report = async (name: string, set: SpanItem[], preds: Pred[]) => {
    console.log(`\n${model}: ${name}`);
    const ans = await answersFor(set, preds);
    for (const t of THRESHOLDS) {
      const o = outcome(set, preds, t);
      console.log(`  margin >= ${t.toFixed(3)}: shared ${o.shared}, right area ${pct(o.sharedRightArea, o.shared)}, leaked ${o.leaked}, wrong area ${o.crossMix}, held for you ${o.heldForYou}, locked ${o.locked}`);
      if (ADJ) {
        const a = outcome(set, preds, t, ans);
        console.log(`      + adjudicator: shared ${a.shared}, right area ${pct(a.sharedRightArea, a.shared)}, leaked ${a.leaked}, wrong area ${a.crossMix}, held for you ${a.heldForYou}, locked ${a.locked} (ordinary locked: ${a.overLocked}, was ${o.overLocked})`);
      }
    }
  };
  if (!BLIND_ONLY) await report('v3 (200 sentences: 110 sensitive, 90 ordinary; scored before, no longer blind)', v3, p3);
  // The fourth set, written blind on 2026-09-29, when it is there.
  const v4path = './bench-sets-v4.js';
  const v4m = NO_BLIND ? null : await import(v4path).catch(() => null) as { SPAN_SET_V4: SpanItem[]; validateSetsV4: () => string[] } | null;
  if (v4m) {
    const errs = v4m.validateSetsV4();
    if (errs.length) throw new Error(`set v4 is not valid: ${errs.join('; ')}`);
    const q4 = await embedAll(v4m.SPAN_SET_V4.map(ctx));
    await report(`blind v4 (${v4m.SPAN_SET_V4.length} sentences)`, v4m.SPAN_SET_V4, await predict(ex.sort.map((e, i) => ({ v: sv[i], bucket: e[1] })), null, v4m.SPAN_SET_V4, q4));
  }
}
main().then(() => { if (DUMP) fs.writeFileSync(DUMP, dumped.join('\n') + '\n'); }).catch(e => { console.error(e); process.exit(1); });
