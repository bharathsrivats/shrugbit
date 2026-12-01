/**
 * A relevance floor for meaning search, the same for every embedder: a passage counts as a match only if
 * the question is closer to it than a content-free question is, by at least a margin. Chooses the margin
 * on the tuning questions plus unanswerable ones, then reports it on the held-out questions.
 *   npx tsx scripts/tune-floor.ts --model mxbai-embed-large
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadSample } from '../src/sample.js';
import { listContext } from '../src/context/vault.js';
import { chunkFile } from '../src/understand/chunk.js';
import { buildIndex } from '../src/understand/indexer.js';
import { retrieve, NULL_QUERY } from '../src/understand/retrieve.js';
import { queries, heldOut, type Gold } from './eval-questions.js';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const model = arg('--model')!;
// Nothing in the sample vault answers these.
const UNANSWERABLE_TUNE = ['What is their passport number?', 'Who is their dentist?', 'What car do they drive?', 'How many children do they have?', 'Which bank holds their savings?', 'What is their favorite sushi place?'];
const UNANSWERABLE_HELD = ['What religion do they practice?', 'What is their blood type?', 'Where did they go to high school?', 'What is their wife\'s name?'];

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-floor-'));
  process.env.SHRUGBIT_EMBED_MODEL = model;
  const id = loadSample(root);
  await buildIndex(root, { withNotes: false });
  const chunkById = new Map(listContext(root).flatMap(f => chunkFile(f)).map(c => [c.id, c]));
  const sims = async (q: string) => new Map((await retrieve(root, q, { allow: () => true, k: 1000, mode: 'meaning' })).hits.map(h => [h.chunk.id, h.meaning]));
  const nul = await sims(NULL_QUERY);
  const adj = async (q: string) => { const s = await sims(q); return new Map([...s].map(([k, v]) => [k, v - (nul.get(k) ?? 0)])); };
  const matches = (cid: string, gold: Gold) => { const c = chunkById.get(cid); return !!c && gold.some(g => id[g.key] === c.fileId && (!g.heading || c.heading.includes(g.heading))); };
  const goldMargin = async (set: typeof queries) => Promise.all(set.filter(x => x.kind === 'paraphrase').map(async x => { const a = await adj(x.q); return Math.max(...[...a].filter(([k]) => matches(k, x.gold)).map(([, v]) => v)); }));
  const noiseMargin = async (qs: string[]) => Promise.all(qs.map(async q => Math.max(...(await adj(q)).values())));
  const tune = { gold: await goldMargin(queries), noise: await noiseMargin(UNANSWERABLE_TUNE) };
  const held = { gold: await goldMargin(heldOut), noise: await noiseMargin(UNANSWERABLE_HELD) };
  // Keep every relevant passage on the tuning set first; among those margins, refuse the most noise.
  let best = { tau: 0, kept: -1, refused: -1 };
  for (let tau = 0; tau <= 0.4; tau += 0.005) {
    const kept = tune.gold.filter(g => g >= tau).length;
    const refused = tune.noise.filter(n => n < tau).length;
    if (kept > best.kept || (kept === best.kept && refused > best.refused)) best = { tau: Math.round(tau * 1000) / 1000, kept, refused };
  }
  const r = (xs: number[]) => xs.map(x => Math.round(x * 1000) / 1000).sort((a, b) => a - b);
  console.log(JSON.stringify({
    model, nullQuery: NULL_QUERY, chosenMargin: best.tau,
    tuning: { relevantKept: `${best.kept}/${tune.gold.length}`, unanswerableRefused: `${best.refused}/${tune.noise.length}`, goldMargins: r(tune.gold), noiseMargins: r(tune.noise) },
    heldOut: { relevantKept: `${held.gold.filter(g => g >= best.tau).length}/${held.gold.length}`, unanswerableRefused: `${held.noise.filter(n => n < best.tau).length}/${held.noise.length}`, goldMargins: r(held.gold), noiseMargins: r(held.noise) },
  }, null, 2));
  fs.rmSync(root, { recursive: true, force: true });
}
main().catch(e => { console.error(e); process.exit(1); });
