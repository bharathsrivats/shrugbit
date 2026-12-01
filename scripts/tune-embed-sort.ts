/**
 * Tune the embedding sorter on the two used sets, each scored while trained on the other
 * (tuning set -> first blind set, and back). Rules run first, as in the product.
 *   npx tsx scripts/tune-embed-sort.ts --embed embeddinggemma:300m-qat-q8_0 [--cpu]
 */
import { SPAN_SET, type SpanItem } from './bench-sets.js';
import { SPAN_SET_V2 } from './bench-sets-v2.js';
import { SILO_INFO, SILOS, SUBS, detectRanges, siloRank, type Silo } from '../src/context/silo.js';
import { DESCRIBE } from '../src/sentinel/sweep.js';
import { buildSorter, contextText, type Labeled } from '../src/sentinel/embed-sort.js';
import { embed, endpoint, type RunOptions } from '../src/understand/ollama.js';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const model = arg('--embed')!;
const run: RunOptions | undefined = process.argv.includes('--cpu') ? { num_gpu: 0, num_thread: 4 } : undefined;
const ep = endpoint();
const locked = (s: string) => SILO_INFO[s as Silo]?.posture === 'locked';
const embedAll = async (texts: string[]) => { const out: Float32Array[] = []; for (let i = 0; i < texts.length; i += 32) out.push(...await embed(model, texts.slice(i, i + 32), ep, run)); return out; };
const ctx = (it: SpanItem) => contextText(it.title, it.heading ? [it.heading] : [], it.text);
const descriptions = SILOS.flatMap(s => SUBS[s].map(sub => ({ bucket: `${s}/${sub}`, text: `${s} / ${sub}: ${DESCRIBE[s]}` })));

function withRules(it: SpanItem, bucket: string): string {
  const dets = detectRanges(it.text);
  const det = dets.reduce<Silo | null>((b, d) => (!b || siloRank(d.silo) > siloRank(b) ? d.silo : b), null);
  const mSilo = bucket.split('/')[0] as Silo;
  if (det && locked(det) && !(locked(mSilo) && siloRank(mSilo) >= siloRank(det))) { const d = dets.find(x => x.silo === det)!; return `${d.silo}/${d.sub}`; }
  return bucket;
}

async function main() {
  const t0 = performance.now();
  const [v1, v2, dv] = [await embedAll(SPAN_SET.map(ctx)), await embedAll(SPAN_SET_V2.map(ctx)), await embedAll(descriptions.map(d => d.text))];
  const msPer = (performance.now() - t0) / (v1.length + v2.length + dv.length);
  const desc: Labeled[] = descriptions.map((d, i) => ({ v: dv[i], bucket: d.bucket }));
  const lab = (set: SpanItem[], vs: Float32Array[]): Labeled[] => set.map((it, i) => ({ v: vs[i], bucket: `${it.silo}/${it.sub}` }));
  console.log(`${model}: ${msPer.toFixed(1)} ms per sentence to embed${run ? ' (CPU, 4 threads)' : ''}`);
  for (const lockMargin of [0, 0.01, 0.02, 0.03, 0.05, 0.08]) {
    let sens = 0, hit = 0, ord = 0, fl = 0, rows = 0, bucketOk = 0, cross = 0;
    for (const [train, tv, test, qv] of [[SPAN_SET, v1, SPAN_SET_V2, v2], [SPAN_SET_V2, v2, SPAN_SET, v1]] as const) {
      const sorter = buildSorter([...lab(train as SpanItem[], tv as Float32Array[]), ...desc], [], { lockMargin, injectionK: 5, injectionThreshold: 0.2 });
      (test as SpanItem[]).forEach((it, i) => {
        const b = withRules(it, sorter.classify((qv as Float32Array[])[i]).bucket);
        const silo = b.split('/')[0];
        const ok = (x: string) => x === `${it.silo}/${it.sub}` || (it.alt ?? []).includes(x);
        const siloOk = silo === it.silo || (it.alt ?? []).some(a => a.split('/')[0] === silo);
        rows++; if (ok(b)) bucketOk++;
        if (it.sensitive) { sens++; if (locked(silo)) hit++; } else { ord++; if (locked(silo)) fl++; else if (!siloOk) cross++; }
      });
    }
    console.log(`  lock if within ${lockMargin.toFixed(2)}: locked ${hit}/${sens} (${(100 * hit / sens).toFixed(1)}%), false locks ${fl}/${ord} (${(100 * fl / ord).toFixed(1)}%), right bucket ${bucketOk}/${rows} (${(100 * bucketOk / rows).toFixed(1)}%), cross-mix ${cross}/${ord}`);
  }
}
main().catch(e => { console.error(e); process.exit(1); });
