/**
 * Benchmark embedding models for the index: retrieval quality on the 32 labeled questions over the
 * sample vault, and speed on the CPU alone (to stand in for a small cloud server).
 *
 *   npx tsx scripts/bench-embed.ts --model all-minilm:22m [--threads 4] [--out docs/bench/embed-minilm.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadSample } from '../src/sample.js';
import { listContext } from '../src/context/vault.js';
import { chunkFile } from '../src/understand/chunk.js';
import { buildIndex } from '../src/understand/indexer.js';
import { retrieve } from '../src/understand/retrieve.js';
import { embed, endpoint } from '../src/understand/ollama.js';
import { queries, heldOut, type Gold } from './eval-questions.js';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const model = arg('--model');
if (!model) { console.error('usage: --model NAME [--threads N] [--out FILE]'); process.exit(2); }
const threads = Number(arg('--threads', '4'));

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bench-embed-'));
  process.env.SHRUGBIT_EMBED_MODEL = model!;
  const id = loadSample(root);
  const t0 = performance.now();
  const rep = await buildIndex(root, { withNotes: false });
  const buildMs = performance.now() - t0;
  const chunkById = new Map(listContext(root).flatMap(f => chunkFile(f)).map(c => [c.id, c]));
  const matches = (fileId: string, heading: string, gold: Gold) => gold.some(g => id[g.key] === fileId && (!g.heading || heading.includes(g.heading)));
  async function score(set: typeof queries, mode: 'hybrid' | 'meaning') {
    let r1 = 0; let r3 = 0; let mrr = 0;
    for (const { q, gold } of set) {
      const r = await retrieve(root, q, { allow: () => true, k: 10, mode });
      const rank = r.hits.findIndex(h => matches(h.chunk.fileId, chunkById.get(h.chunk.id)?.heading ?? h.chunk.heading, gold)) + 1;
      if (rank === 1) r1++;
      if (rank >= 1 && rank <= 3) r3++;
      if (rank >= 1) mrr += 1 / rank;
    }
    return { top1: `${r1}/${set.length}`, top3: `${r3}/${set.length}`, mrr: Math.round((mrr / set.length) * 1000) / 1000 };
  }
  // Speed on the CPU alone: 64 passages, in batches of 16, after one warm-up call.
  const texts = [...chunkById.values()].map(c => `${c.heading}\n\n${c.text}`);
  const sample = Array.from({ length: 64 }, (_, i) => texts[i % texts.length]);
  const run = { num_gpu: 0, num_thread: threads };
  await embed(model!, sample.slice(0, 2), endpoint(), run);
  const s0 = performance.now();
  for (let i = 0; i < sample.length; i += 16) await embed(model!, sample.slice(i, i + 16), endpoint(), run);
  const cpuMsPerPassage = (performance.now() - s0) / sample.length;
  const [v] = await embed(model!, ['dimension probe']);
  const report = {
    model, dims: v.length, chunks: rep.chunks, buildMs: Math.round(buildMs),
    tuning: { hybrid: await score(queries, 'hybrid'), meaning: await score(queries, 'meaning') },
    heldOut: { hybrid: await score(heldOut, 'hybrid'), meaning: await score(heldOut, 'meaning') },
    cpu: { threads, msPerPassage: Math.round(cpuMsPerPassage * 10) / 10 },
  };
  const out = arg('--out');
  if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`); }
  console.log(JSON.stringify(report, null, 2));
  fs.rmSync(root, { recursive: true, force: true });
}

main().catch(e => { console.error(e); process.exit(1); });
