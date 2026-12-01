/**
 * What two-embedder agreement (src/sentinel/pair.ts) costs on this computer: the tag stage's time per sentence and memory, with one
 * embedder and with both, with the models cold (unloaded first) and warm (loaded first), on the same sentences.
 *
 *   npx tsx scripts/bench-tag-pair-cost.ts --rule one|two --state cold|warm [--set v8]
 *
 * One cell per process, so nothing is remembered between cells (the tag stage keeps vectors in memory). The sentences are the
 * notes of a development set, in a temporary vault with that set's tags and one app ticked for all of them. Only the local model
 * server is called (SHRUGBIT_OLLAMA_URL, default 127.0.0.1:11434); the cold cell asks it to unload the two embedders first.
 * Prints one JSON line.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';
import { createGrant, updateGrantScope } from '../src/connect/grants.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState } from '../src/sentinel/state.js';
import { tagStage } from '../src/sentinel/sweep.js';
import { embed, endpoint } from '../src/understand/ollama.js';
import { GEMMA_EMBED, MXBAI_EMBED } from '../src/sentinel/pair.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const RULE = arg('--rule', 'one');
const STATE = arg('--state', 'warm');
const SET = arg('--set', 'v8');
const ep = endpoint();
if (!ep.local) throw new Error('this measurement runs only against a model server on this computer');

interface SetFile { tags: Array<{ id: string; name: string; description: string; starters: string[] }>; items: Array<{ text: string }> }
const set = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'bench', 'sets', `tags-${SET}.json`), 'utf8')) as SetFile;
const models = RULE === 'two' ? [GEMMA_EMBED, MXBAI_EMBED] : [GEMMA_EMBED];

async function ps(): Promise<Array<{ name: string; size: number; size_vram: number }>> {
  const r = await fetch(`${ep.url}/api/ps`);
  return ((await r.json()) as { models?: Array<{ name: string; size: number; size_vram: number }> }).models ?? [];
}
async function unload(model: string): Promise<void> {
  await fetch(`${ep.url}/api/embed`, { method: 'POST', body: JSON.stringify({ model, input: [], keep_alive: 0 }) });
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-paircost-'));
try {
  const ids = set.tags.map(t => createTag({ name: t.name, description: t.description, silo: 'other', examples: t.starters }, root).id);
  const { grant } = createGrant({ vendor: 'Measuring app', kinds: ['note'], shares: ['personal'] }, root);
  updateGrantScope(grant.id, compileWhitelist(ids, root), root);
  for (const it of set.items) addItem({ kind: 'note', text: it.text, share: 'personal' }, root);
  const sentences = analyzeVault(root).reduce((a, x) => a + x.spans.length, 0);

  for (const m of [GEMMA_EMBED, MXBAI_EMBED]) await unload(m);
  for (let i = 0; i < 50 && (await ps()).some(x => x.name.startsWith('embeddinggemma') || x.name.startsWith('mxbai')); i++) await new Promise(r => setTimeout(r, 200));
  if (STATE === 'warm') for (const m of models) await embed(m, ['warm up'], ep);
  const loadedBefore = (await ps()).map(x => x.name);

  const t0 = performance.now();
  await tagStage(root, ep, GEMMA_EMBED, { secondEmbedModel: RULE === 'two' ? MXBAI_EMBED : null });
  const ms = performance.now() - t0;
  const loaded = await ps();
  const recs = Object.values(loadState(root).state.tag ?? {});
  const spans = analyzeVault(root).flatMap(a => a.spans);
  console.log(JSON.stringify({
    set: SET, rule: RULE, state: STATE, notes: set.items.length, sentences, judged: recs.length,
    ms: Math.round(ms), msPerSentence: Math.round((ms / Math.max(1, recs.length)) * 100) / 100,
    deliveredWithoutTap: spans.filter(s => s.tags?.length === 1).length, waiting: spans.filter(s => s.tags?.length === 0).length,
    processMaxRssMb: Math.round(process.resourceUsage().maxRSS / 1024),
    modelServer: loaded.filter(x => x.name.startsWith('embeddinggemma') || x.name.startsWith('mxbai')).map(x => ({ name: x.name, mb: Math.round(x.size / 1e6), vramMb: Math.round(x.size_vram / 1e6) })),
    loadedBefore, at: new Date().toISOString(),
  }));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
