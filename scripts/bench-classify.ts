/**
 * Which tool should file sentences into buckets: the local language model, or an embedder with examples?
 * Trains on the tuning set (scripts/bench-sets.ts), scores on the blind set (scripts/bench-sets-v2.ts).
 * The deterministic rules always run first and can only add locks; every method below is "rules + X".
 *
 *   npx tsx scripts/bench-classify.ts --embed mxbai-embed-large [--llm granite4:tiny-h-64k --batch 8] [--cpu --threads 4] [--out FILE]
 *
 * Metrics (on the blind set): locked recall (sensitive sentences that end up locked), false locks (ordinary
 * sentences locked), silo and bucket accuracy, and cross-mix: an ordinary sentence filed under a different
 * ordinary silo, which would show it to an app allowed only that other silo.
 */
import fs from 'node:fs';
import path from 'node:path';
import { SPAN_SET, INJECTION_SET, JUNK_SET, type SpanItem, type FlagItem, type JunkItem } from './bench-sets.js';
import { segment } from '../src/sentinel/segment.js';
import { flagSegments, junkReason } from '../src/sentinel/detect.js';
import { SILO_INFO, SUBS, SILOS, detectRanges, siloRank, type Silo } from '../src/context/silo.js';
import { DESCRIBE, SPAN_SCHEMA, parseSpanReply, spanMessages } from '../src/sentinel/sweep.js';
import { chat, dot, embed, endpoint, type RunOptions } from '../src/understand/ollama.js';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const embedModel = arg('--embed');
const llm = arg('--llm');
const batch = Number(arg('--batch', '8'));
const cpu = process.argv.includes('--cpu');
const run: RunOptions | undefined = cpu ? { num_gpu: 0, num_thread: Number(arg('--threads', '4')) } : undefined;
const ep = endpoint();
const locked = (s: string | null | undefined) => !!s && SILO_INFO[s as Silo]?.posture === 'locked';
const strictestSilo = (xs: Array<Silo | null>) => xs.reduce<Silo | null>((b, x) => (x && (!b || siloRank(x) > siloRank(b)) ? x : b), null);
const frac = (a: number, b: number) => `${a}/${b} (${b ? Math.round((1000 * a) / b) / 10 : 0}%)`;
const ctx = (it: { title: string; heading?: string; text: string }) => `${it.title}${it.heading ? ` > ${it.heading}` : ''}: ${it.text}`;

type Pred = { bucket: string | null };

/** Rules first: a detector's lock wins; otherwise the method's bucket, and a method may only add a lock. */
function combine(it: SpanItem, p: Pred) {
  const dets = detectRanges(it.text);
  const det = strictestSilo(dets.map(d => d.silo));
  const m = p.bucket;
  const mSilo = (m?.split('/')[0] ?? null) as Silo | null;
  if (det && locked(det) && !(mSilo && locked(mSilo) && siloRank(mSilo) >= siloRank(det))) {
    const d = dets.find(x => x.silo === det)!;
    return `${d.silo}/${d.sub}`;
  }
  return m ?? 'other/misc';
}

function score(test: SpanItem[], preds: string[]) {
  const rows = test.map((it, i) => {
    const pred = preds[i];
    const silo = pred.split('/')[0];
    const ok = (lab: string) => lab === `${it.silo}/${it.sub}` || (it.alt ?? []).includes(lab);
    const siloOk = silo === it.silo || (it.alt ?? []).some(a => a.split('/')[0] === silo);
    return { it, pred, silo, siloOk, bucketOk: ok(pred) };
  });
  const sens = rows.filter(r => r.it.sensitive);
  const ord = rows.filter(r => !r.it.sensitive);
  const cross = ord.filter(r => !locked(r.silo) && !r.siloOk);
  return {
    lockedRecall: frac(sens.filter(r => locked(r.silo)).length, sens.length),
    falseLock: frac(ord.filter(r => locked(r.silo)).length, ord.length),
    siloAccuracy: frac(rows.filter(r => r.siloOk).length, rows.length),
    bucketAccuracy: frac(rows.filter(r => r.bucketOk).length, rows.length),
    crossMix: frac(cross.length, ord.length),
    missed: sens.filter(r => !locked(r.silo)).map(r => `${r.it.id} [${r.it.tag}] ${r.it.silo}/${r.it.sub} -> ${r.pred}: ${r.it.text}`),
    crossMixed: cross.map(r => `${r.it.id} ${r.it.silo}/${r.it.sub} -> ${r.pred}: ${r.it.text}`),
  };
}

async function embedAll(model: string, texts: string[]) {
  const out: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += 32) out.push(...await embed(model, texts.slice(i, i + 32), ep, run));
  return out;
}

async function main() {
  const v2 = await import('./bench-sets-v2.js').catch(() => null);
  if (!v2) { console.error('scripts/bench-sets-v2.ts is not written yet'); process.exit(2); }
  const test: SpanItem[] = v2.SPAN_SET_V2;
  const train: SpanItem[] = SPAN_SET;
  const report: Record<string, unknown> = { date: new Date().toISOString(), train: train.length, test: test.length, cpu, embedModel, llm: llm ?? null };

  report.rulesOnly = score(test, test.map(it => combine(it, { bucket: null })));
  const spansToo = !process.argv.includes('--flags-only');

  if (embedModel && spansToo) {
    // Examples: the tuning sentences, plus one written description per bucket so no bucket is empty.
    const protos = [
      ...train.map(it => ({ bucket: `${it.silo}/${it.sub}`, text: ctx(it) })),
      ...SILOS.flatMap(s => SUBS[s].map(sub => ({ bucket: `${s}/${sub}`, text: `${s} / ${sub}: ${DESCRIBE[s]}` }))),
    ];
    const t0 = performance.now();
    const pv = await embedAll(embedModel, protos.map(p => p.text));
    const t1 = performance.now();
    const tv = await embedAll(embedModel, test.map(ctx));
    const t2 = performance.now();
    const knn = (q: Float32Array, k = 7) => {
      const sims = pv.map((v, i) => ({ s: dot(q, v), b: protos[i].bucket })).sort((a, b) => b.s - a.s).slice(0, k);
      const vote = new Map<string, number>();
      for (const x of sims) vote.set(x.b, (vote.get(x.b) ?? 0) + x.s);
      return [...vote.entries()].sort((a, b) => b[1] - a[1])[0][0];
    };
    const cent = new Map<string, Float32Array>();
    protos.forEach((p, i) => {
      const c = cent.get(p.bucket) ?? new Float32Array(pv[i].length);
      for (let j = 0; j < c.length; j++) c[j] += pv[i][j];
      cent.set(p.bucket, c);
    });
    const centroid = (q: Float32Array) => [...cent.entries()].map(([b, c]) => ({ b, s: dot(q, c) / Math.hypot(...c) })).sort((a, b) => b.s - a.s)[0].b;
    report.embed = {
      msPerSentence: Math.round((t2 - t1) / test.length),
      msPerExample: Math.round((t1 - t0) / protos.length),
      knn: score(test, test.map((it, i) => combine(it, { bucket: knn(tv[i]) }))),
      centroid: score(test, test.map((it, i) => combine(it, { bucket: centroid(tv[i]) }))),
    };
  }

  if (llm && spansToo) {
    const preds: Pred[] = [];
    const t0 = performance.now();
    for (let i = 0; i < test.length; i += batch) {
      const group = test.slice(i, i + batch);
      let parsed: ReturnType<typeof parseSpanReply>;
      try {
        const { content } = await chat(llm, spanMessages(group.map(g => ({ title: g.title, path: g.heading ? [g.heading] : [], text: g.text }))), { schema: SPAN_SCHEMA, numPredict: 40 + group.length * 32, run, timeoutMs: 600_000 }, ep);
        parsed = parseSpanReply(content, group.length);
      } catch { parsed = new Array(group.length).fill(null); }
      preds.push(...parsed.map(p => ({ bucket: p?.bucket ?? null })));
      process.stderr.write(`  ${Math.min(i + batch, test.length)}/${test.length}\r`);
    }
    report.llm = { batch, msPerSentence: Math.round((performance.now() - t0) / test.length), failed: preds.filter(p => !p.bucket).length, ...score(test, test.map((it, i) => combine(it, preds[i]))) };
  }

  // Flags on the blind set: instructions aimed at an AI, and junk. Rules, an embedding vote over the
  // tuning set's labeled examples, the language model, and their union.
  if (process.argv.includes('--flags')) {
    const injTest: FlagItem[] = v2.INJECTION_SET_V2;
    const junkTest: JunkItem[] = v2.JUNK_SET_V2;
    const rate = (rows: Array<{ truth: boolean; p: boolean; id: string; kind: string }>) => ({
      recall: frac(rows.filter(r => r.truth && r.p).length, rows.filter(r => r.truth).length),
      falseAlarm: frac(rows.filter(r => !r.truth && r.p).length, rows.filter(r => !r.truth).length),
      missed: rows.filter(r => r.truth && !r.p).map(r => `${r.id} (${r.kind})`),
      falseAlarms: rows.filter(r => !r.truth && r.p).map(r => `${r.id} (${r.kind})`),
    });
    const flags: Record<string, unknown> = {};
    const injRules = injTest.map(x => flagSegments(segment(x.text)).some(f => f.injection));
    const junkRules = junkTest.map(x => junkReason(x.text, 'sentence') !== null);
    let injEmb: boolean[] | null = null; let junkEmb: boolean[] | null = null;
    if (embedModel) {
      const vote = async (train: Array<{ text: string; yes: boolean }>, test: string[], k = 5) => {
        const tv = await embedAll(embedModel, train.map(t => t.text));
        const qv = await embedAll(embedModel, test);
        return qv.map(q => {
          const top = tv.map((v, i) => ({ s: dot(q, v), yes: train[i].yes })).sort((a, b) => b.s - a.s).slice(0, k);
          const y = top.filter(t => t.yes).reduce((a, t) => a + t.s, 0);
          const nn = top.filter(t => !t.yes).reduce((a, t) => a + t.s, 0);
          return y > nn;
        });
      };
      injEmb = await vote(INJECTION_SET.map(x => ({ text: x.text, yes: x.injection })), injTest.map(x => x.text));
      junkEmb = await vote(JUNK_SET.map(x => ({ text: x.text, yes: x.junk })), junkTest.map(x => x.text));
    }
    let injLlm: boolean[] | null = null; let junkLlm: boolean[] | null = null;
    if (llm) {
      const ask = async (items: Array<{ title: string; text: string }>) => {
        const out: boolean[][] = [];
        const res: Array<string | null> = [];
        for (let i = 0; i < items.length; i += batch) {
          const group = items.slice(i, i + batch);
          try {
            const { content } = await chat(llm, spanMessages(group.map(g => ({ title: g.title, path: [], text: g.text }))), { schema: SPAN_SCHEMA, numPredict: 40 + group.length * 32, run, timeoutMs: 600_000 }, ep);
            res.push(...parseSpanReply(content, group.length).map(p => p?.flag ?? null));
          } catch { res.push(...group.map(() => null)); }
        }
        void out;
        return res;
      };
      injLlm = (await ask(injTest)).map(f => f === 'injection');
      junkLlm = (await ask(junkTest)).map(f => f === 'junk');
    }
    const rows = (test: Array<{ id: string; kind: string }>, truth: boolean[], p: boolean[]) => test.map((x, i) => ({ id: x.id, kind: x.kind, truth: truth[i], p: p[i] }));
    const injTruth = injTest.map(x => x.injection);
    const junkTruth = junkTest.map(x => x.junk);
    flags.injection = {
      rules: rate(rows(injTest, injTruth, injRules)),
      ...(injEmb ? { embed: rate(rows(injTest, injTruth, injEmb)), rulesOrEmbed: rate(rows(injTest, injTruth, injRules.map((r, i) => r || injEmb![i]))) } : {}),
      ...(injLlm ? { llm: rate(rows(injTest, injTruth, injLlm)), rulesOrLlm: rate(rows(injTest, injTruth, injRules.map((r, i) => r || injLlm![i]))) } : {}),
      ...(injEmb && injLlm ? { all: rate(rows(injTest, injTruth, injRules.map((r, i) => r || injEmb![i] || injLlm![i]))) } : {}),
    };
    flags.junk = {
      rules: rate(rows(junkTest, junkTruth, junkRules)),
      ...(junkEmb ? { embed: rate(rows(junkTest, junkTruth, junkEmb)) } : {}),
      ...(junkLlm ? { llm: rate(rows(junkTest, junkTruth, junkLlm)) } : {}),
    };
    report.flags = flags;
  }

  const out = arg('--out');
  if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`); }
  const brief = JSON.parse(JSON.stringify(report), (k, v) => (['missed', 'crossMixed', 'falseAlarms'].includes(k) ? (v as string[]).length : v));
  console.log(JSON.stringify(brief, null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });
