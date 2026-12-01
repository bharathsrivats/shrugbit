/**
 * How to combine keyword and meaning search. Builds the sample index once per embedder, then scores
 * fusion settings on the 20 tuning questions (to choose) and the 12 held-out questions (to confirm).
 *   npx tsx scripts/tune-fusion.ts --model embeddinggemma:300m-qat-q8_0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadSample } from '../src/sample.js';
import { listContext } from '../src/context/vault.js';
import { chunkFile } from '../src/understand/chunk.js';
import { buildIndex } from '../src/understand/indexer.js';
import { retrieve } from '../src/understand/retrieve.js';
import { queries, heldOut, type Gold } from './eval-questions.js';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const model = arg('--model')!;

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fusion-'));
  process.env.SHRUGBIT_EMBED_MODEL = model;
  const id = loadSample(root);
  await buildIndex(root, { withNotes: false });
  const chunkById = new Map(listContext(root).flatMap(f => chunkFile(f)).map(c => [c.id, c]));
  const matches = (fileId: string, heading: string, gold: Gold) => gold.some(g => id[g.key] === fileId && (!g.heading || heading.includes(g.heading)));
  const configs: Array<{ name: string; mode: 'hybrid' | 'meaning' | 'keyword'; rrfK?: number; fusion?: { keyword: number; meaning: number } }> = [
    { name: 'keyword only', mode: 'keyword' },
    { name: 'meaning only', mode: 'meaning' },
    { name: 'rrf k=60 w1:3 (current)', mode: 'hybrid', rrfK: 60, fusion: { keyword: 1, meaning: 3 } },
    { name: 'rrf k=10 w1:3', mode: 'hybrid', rrfK: 10, fusion: { keyword: 1, meaning: 3 } },
    { name: 'rrf k=5 w1:3', mode: 'hybrid', rrfK: 5, fusion: { keyword: 1, meaning: 3 } },
    { name: 'rrf k=2 w1:3', mode: 'hybrid', rrfK: 2, fusion: { keyword: 1, meaning: 3 } },
    { name: 'rrf k=5 w1:5', mode: 'hybrid', rrfK: 5, fusion: { keyword: 1, meaning: 5 } },
    { name: 'rrf k=60 w1:10', mode: 'hybrid', rrfK: 60, fusion: { keyword: 1, meaning: 10 } },
  ];
  const out: Record<string, unknown> = { model };
  for (const c of configs) {
    const score = async (set: typeof queries) => {
      let r1 = 0; let mrr = 0;
      for (const { q, gold } of set) {
        const r = await retrieve(root, q, { allow: () => true, k: 10, mode: c.mode, rrfK: c.rrfK, fusion: c.fusion });
        const rank = r.hits.findIndex(h => matches(h.chunk.fileId, chunkById.get(h.chunk.id)?.heading ?? h.chunk.heading, gold)) + 1;
        if (rank === 1) r1++;
        if (rank >= 1) mrr += 1 / rank;
      }
      return `${r1}/${set.length} top1, MRR ${(mrr / set.length).toFixed(3)}`;
    };
    out[c.name] = { tuning: await score(queries), heldOut: await score(heldOut) };
  }
  console.log(JSON.stringify(out, null, 2));
  fs.rmSync(root, { recursive: true, force: true });
}
main().catch(e => { console.error(e); process.exit(1); });
