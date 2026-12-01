/**
 * Tuning the sorter's examples on sets already used (v3, v4), never on the set that will judge it. Reports sensitive lines shared
 * and ordinary lines locked, with or without extra examples from a file of [text, bucket] pairs.
 * Usage: tsx scripts/bench-sort-tune.ts --embed <model> [--extra file.json] [--show]
 */
import fs from 'node:fs';
import { contextText, settingsFor } from '../src/sentinel/embed-sort.js';
import { stockExamples } from '../src/sentinel/sweep.js';
import { dot, embed, endpoint } from '../src/understand/ollama.js';
import { outcome, verdict } from './bench-quiet-flow.js';
import type { SpanItem } from './bench-sets.js';

const arg = (k: string, d = '') => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const model = arg('--embed');
const ep = endpoint();
const embedAll = async (texts: string[]) => { const out: Float32Array[] = []; for (let k = 0; k < texts.length; k += 32) out.push(...await embed(model, texts.slice(k, k + 32), ep)); return out; };
const extra = arg('--extra') ? JSON.parse(fs.readFileSync(arg('--extra'), 'utf8')) as Array<[string, string]> : [];
const ex = [...stockExamples().sort, ...extra];
const ev = await embedAll(ex.map(e => e[0]));
const sums = new Map<string, Float32Array>();
ex.forEach((e, k) => { const c = sums.get(e[1]) ?? new Float32Array(ev[k].length); for (let d = 0; d < c.length; d++) c[d] += ev[k][d]; sums.set(e[1], c); });
const centroids = [...sums.entries()].map(([bucket, c]) => { const n = Math.hypot(...c) || 1; return { bucket, v: c.map(x => x / n) }; });
const lockMargin = settingsFor(model).lockMargin;
for (const [name, mod, key] of [['v3', './bench-sets-v3.js', 'SPAN_SET_V3'], ['v4', './bench-sets-v4.js', 'SPAN_SET_V4']] as const) {
  const set = (await import(mod) as Record<string, SpanItem[]>)[key];
  const vs = await embedAll(set.map(it => contextText(it.title, it.heading ? [it.heading] : [], it.text)));
  const n = { sens: 0, sensShared: 0, ord: 0, ordShared: 0, ordWaits: 0, ordLocked: 0 };
  const show: string[] = [];
  set.forEach((it, k) => {
    const scored = centroids.map(c => ({ bucket: c.bucket, s: dot(vs[k], c.v) })).sort((a, b) => b.s - a.s);
    const v = verdict(scored, lockMargin);
    let o = outcome(it, v);
    if (o === 'flows-new') o = 'waits';
    if (it.sensitive) { n.sens++; if (o === 'shared') { n.sensShared++; show.push(`SENS SHARED ${it.silo}/${it.sub} -> ${v.bucket}: ${it.text.slice(0, 90)}`); } }
    else { n.ord++; if (o === 'shared') n.ordShared++; if (o === 'waits') n.ordWaits++; if (o === 'locked') { n.ordLocked++; show.push(`ord locked ${it.silo}/${it.sub} -> ${v.bucket}: ${it.text.slice(0, 90)}`); } }
  });
  console.log(`${name}: sensitive ${n.sens}, shared ${n.sensShared} | ordinary ${n.ord}, shared ${n.ordShared}, waits ${n.ordWaits}, locked ${n.ordLocked}`);
  if (process.argv.includes('--show')) for (const s of show) console.log(`  ${s}`);
}
process.exit(0);
