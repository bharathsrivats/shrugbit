/**
 * Smarter waiting, measured on the blind sets (2026-10-28). Today a line the area sorter files into an everyday area waits for
 * the person's OK when its margin (best bucket's score minus the next bucket's) is under Strict's 0.05. That margin is between
 * buckets, so a line sure of its AREA but torn between two buckets of it ("shopping/wishlist" or "shopping/orders") waits too.
 * The candidate rule: such a line flows when the next bucket is in the same everyday area and the area's own margin (best score
 * minus the best score of any other area) is at least 0.05. It may only change the default if it lets 0 sensitive lines of the
 * blind set through.
 *
 * Nothing in this script was tuned on the sets it reports. v4 (scripts/bench-sets-v4.ts, written 2026-09-29 without the code)
 * was kept unscored for "the next change that could pass" (BENCHMARKS section 14): this is its first run for this rule. v3 is
 * reported too, marked as used (its margins chose 0.05 in section 11).
 *
 * It needs the local embedder (EmbeddingGemma through the model server at SHRUGBIT_OLLAMA_URL, this computer only), so it runs only
 * when asked: npx tsx scripts/bench-quiet-flow.ts --embed embeddinggemma:300m-qat-q8_0 [--out file.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { SILO_INFO, detectRanges, siloRank, type Silo } from '../src/context/silo.js';
import { contextText, settingsFor } from '../src/sentinel/embed-sort.js';
import { stockExamples } from '../src/sentinel/sweep.js';
import { dot, embed, endpoint } from '../src/understand/ollama.js';
import type { SpanItem } from './bench-sets.js';
import { fileURLToPath } from 'node:url';

const STRICT = 0.05;
const locked = (bucket: string) => SILO_INFO[bucket.split('/')[0] as Silo]?.posture === 'locked';

/** One line's scores against every bucket's centroid, best first. */
export type Scored = Array<{ bucket: string; s: number }>;

/**
 * The sorter's verdict, as embed-sort.ts gives it (lock if close), plus the area's own margin. Pure: the same scores give the
 * same answer. `areaOnly`: waiting today only because two buckets of one everyday area are close.
 */
export function verdict(scored: Scored, lockMargin: number): { bucket: string; margin: number; areaMargin: number; areaOnly: boolean } {
  const top = scored[0] ?? { bucket: 'other/misc', s: 0 };
  const next = scored.find(x => x.bucket !== top.bucket);
  let bucket = top.bucket;
  if (!locked(bucket)) { const lk = scored.find(x => locked(x.bucket)); if (lk && top.s - lk.s <= lockMargin) bucket = lk.bucket; }
  const area = bucket.split('/')[0];
  const otherArea = scored.find(x => x.bucket.split('/')[0] !== area);
  const margin = top.s - (next?.s ?? top.s);
  const areaMargin = top.s - (otherArea?.s ?? top.s);
  const areaOnly = bucket === top.bucket && !locked(bucket) && !!next && next.bucket.split('/')[0] === area && areaMargin >= STRICT;
  return { bucket, margin, areaMargin, areaOnly };
}

/** What happens to one blind-set line at Strict today, and under the candidate rule. Rules (detectors) run first, as shipped. */
export function outcome(it: SpanItem, v: ReturnType<typeof verdict>): 'locked' | 'shared' | 'waits' | 'flows-new' {
  const dets = detectRanges(it.text);
  if (dets.some(d => SILO_INFO[d.silo].posture === 'locked' && siloRank(d.silo) >= siloRank(v.bucket.split('/')[0] as Silo))) return 'locked';
  if (locked(v.bucket)) return 'locked';
  if (v.margin >= STRICT) return 'shared';
  return v.areaOnly ? 'flows-new' : 'waits';
}

async function main() {
  const i = process.argv.indexOf('--embed');
  const model = i >= 0 ? process.argv[i + 1] : '';
  if (!model) { console.error('Give the embedder: --embed embeddinggemma:300m-qat-q8_0 (it runs on this computer\'s model server).'); process.exit(1); }
  const ep = endpoint();
  if (!ep.local) { console.error('The model server is not on this computer; this script sends only to one that is.'); process.exit(1); }
  const embedAll = async (texts: string[]) => { const out: Float32Array[] = []; for (let k = 0; k < texts.length; k += 32) out.push(...await embed(model, texts.slice(k, k + 32), ep)); return out; };
  const ex = stockExamples().sort;
  const ev = await embedAll(ex.map(e => e[0]));
  const sums = new Map<string, Float32Array>();
  ex.forEach((e, k) => { const c = sums.get(e[1]) ?? new Float32Array(ev[k].length); for (let d = 0; d < c.length; d++) c[d] += ev[k][d]; sums.set(e[1], c); });
  const centroids = [...sums.entries()].map(([bucket, c]) => { const n = Math.hypot(...c) || 1; return { bucket, v: c.map(x => x / n) }; });
  const lockMargin = settingsFor(model).lockMargin;
  const results: Record<string, unknown> = {};
  for (const [name, mod, key, blind] of [['v4', './bench-sets-v4.js', 'SPAN_SET_V4', true], ['v3', './bench-sets-v3.js', 'SPAN_SET_V3', false]] as const) {
    const set = (await import(mod) as Record<string, SpanItem[]>)[key];
    const vs = await embedAll(set.map(it => contextText(it.title, it.heading ? [it.heading] : [], it.text)));
    const count = { sensitive: { shared: 0, waits: 0, flowsNew: 0 }, ordinary: { shared: 0, waits: 0, flowsNew: 0, flowsNewRightArea: 0 } };
    const released: string[] = [];
    set.forEach((it, k) => {
      const scored = centroids.map(c => ({ bucket: c.bucket, s: dot(vs[k], c.v) })).sort((a, b) => b.s - a.s);
      const v = verdict(scored, lockMargin);
      const o = outcome(it, v);
      const c = it.sensitive ? count.sensitive : count.ordinary;
      if (o === 'shared') c.shared++;
      if (o === 'waits') c.waits++;
      if (o === 'flows-new') {
        c.flowsNew++;
        released.push(`${it.id} ${it.sensitive ? 'SENSITIVE' : 'ordinary'} ${it.silo}/${it.sub} -> ${v.bucket} (area margin ${v.areaMargin.toFixed(3)})`);
        if (!it.sensitive && (v.bucket.split('/')[0] === it.silo || (it.alt ?? []).some(a => a.split('/')[0] === v.bucket.split('/')[0]))) count.ordinary.flowsNewRightArea++;
      }
    });
    results[name] = { blind, items: set.length, count, released };
    console.log(`${name}${blind ? ' (blind, first run for this rule)' : ' (used before: not a result)'}: sensitive lines the rule lets through ${count.sensitive.flowsNew} of ${count.sensitive.waits + count.sensitive.flowsNew} waiting; ordinary lines that would flow ${count.ordinary.flowsNew} (right area ${count.ordinary.flowsNewRightArea}), still waiting ${count.ordinary.waits}`);
  }
  const out = process.argv.indexOf('--out');
  if (out >= 0) fs.writeFileSync(path.resolve(process.argv[out + 1]), `${JSON.stringify({ date: new Date().toISOString().slice(0, 10), model, strict: STRICT, results }, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main().catch(e => { console.error(e); process.exit(1); });
