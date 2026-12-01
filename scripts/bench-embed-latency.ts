/**
 * How long the two embedding models take per sentence, and how much memory they hold (2026-11-13). The sentences are those of a made-up
 * person's vault of N notes (the people simulator), embedded in batches of 32 with the same prefix the tag layer adds (`tagPrefix`), through
 * the local model server, exactly as `embedTagged` does. COLD: the model is unloaded first (`ollama stop`), so the first batch includes loading it.
 * WARM: a second pass over different sentences with the model resident. Nothing leaves the computer; no model is downloaded.
 *   npx tsx scripts/bench-embed-latency.ts --models embeddinggemma:300m-qat-q8_0,mxbai-embed-large:latest --notes 2000 --sentences 2000
 */
import { execFileSync } from 'node:child_process';
import { makePerson } from './sim-apps.js';
import { tagPrefix } from '../src/sentinel/tagger.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const models = arg('--models', 'embeddinggemma:300m-qat-q8_0,mxbai-embed-large:latest').split(',');
const notes = Number(arg('--notes', '2000'));
const want = Number(arg('--sentences', '2000'));
const base = process.env.SHRUGBIT_OLLAMA_URL ?? 'http://127.0.0.1:11434';
const P = makePerson(notes, 11, 'A');
const sentences = [...new Set(P.notes.flat().map(s => s.trim()).filter(s => s.length > 8))].slice(0, want * 2);
const half = Math.floor(sentences.length / 2);
const cold = sentences.slice(0, half), warm = sentences.slice(half);

async function embedAll(model: string, texts: string[]): Promise<number> {
  const prefix = tagPrefix(model);
  const t0 = performance.now();
  for (let i = 0; i < texts.length; i += 32) {
    const r = await fetch(`${base}/api/embed`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, input: texts.slice(i, i + 32).map(t => `${prefix}${t}`) }) });
    if (!r.ok) throw new Error(`${model}: ${r.status}`);
    await r.json();
  }
  return performance.now() - t0;
}
const sh = (...a: string[]) => { try { return execFileSync(a[0], a.slice(1), { encoding: 'utf8', timeout: 30000 }); } catch { return ''; } };

console.log(`${notes} notes, ${sentences.length} distinct sentences; ${half} cold pass, ${warm.length} warm pass`);
for (const model of models) {
  sh('ollama', 'stop', model); await new Promise(r => setTimeout(r, 3000));
  const c = await embedAll(model, cold);
  const w = await embedAll(model, warm);
  const ps = sh('ollama', 'ps').split('\n').find(l => l.startsWith(model.split(':')[0])) ?? '';
  const size = sh('ollama', 'list').split('\n').find(l => l.startsWith(model)) ?? '';
  console.log(`${model}: cold pass ${(c / 1000).toFixed(1)} s = ${(c / cold.length).toFixed(1)} ms per sentence (includes loading); warm pass ${(w / 1000).toFixed(1)} s = ${(w / warm.length).toFixed(1)} ms per sentence`);
  console.log(`  resident: ${ps.replace(/\s+/g, ' ').trim()}`);
  console.log(`  installed: ${size.replace(/\s+/g, ' ').trim()}`);
}
process.exit(0);
