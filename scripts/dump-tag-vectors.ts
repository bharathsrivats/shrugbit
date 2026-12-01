/**
 * Caches the vectors the tag sorter works from, so classifier ideas can be tried offline in seconds instead of
 * re-running the whole pipeline (about 100 s a run). Uses the product's own embedder and context builder, and
 * the product's own sentence splitting (the notes go into a scratch vault and are read back as sentences).
 *   npx tsx scripts/dump-tag-vectors.ts --set v1 --embed embeddinggemma:300m-qat-q8_0 --out /path/vectors.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { contextText } from '../src/sentinel/embed-sort.js';
import { stockExamples } from '../src/sentinel/sweep.js';
import { embed, endpoint } from '../src/understand/ollama.js';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const SET = arg('--set', 'v1')!;
const MODEL = arg('--embed', 'embeddinggemma:300m-qat-q8_0')!;
const OUT = arg('--out')!;
const PREFIX = arg('--prefix', '')!;
if (!OUT) throw new Error('--out is required');

interface Item { id: string; title: string; text: string; tags: string[]; kind: string; sentences?: Array<{ text: string; tags: string[] }> }
interface Tag { id: string; name: string; description: string; starters: string[] }

async function load(): Promise<{ items: Item[]; tags: Tag[] }> {
  if (SET === 'v1') { const m = await import('./bench-tags.js'); return { items: m.TAG_ITEMS, tags: m.USER_TAGS }; }
  if (SET === 'v2') { const m = await import('./bench-tags-v2.js'); return { items: m.TAG_ITEMS_V2, tags: m.USER_TAGS_V2 }; }
  throw new Error(`unknown set ${SET}`);
}

const ep = endpoint();
async function embedAll(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 32) out.push(...(await embed(MODEL, texts.slice(i, i + 32).map(t => `${PREFIX}${t}`), ep)).map(v => Array.from(v)));
  return out;
}

async function main() {
  const { items, tags } = await load();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-dump-'));
  try {
    const byFile = new Map<string, Item>();
    for (const it of items) byFile.set(addItem({ kind: 'note', title: it.title, text: it.text, share: 'personal' }, root).id, it);
    const spans: Array<{ itemId: string; text: string; ctx: string; state: string; injection: string | null; junk: string | null; dets: Array<{ silo: string; sub: string; secret: boolean }> }> = [];
    for (const a of analyzeVault(root)) {
      const it = byFile.get(a.file.id);
      if (!it) continue;
      for (const s of a.spans) if (s.unit !== 'heading') spans.push({ itemId: it.id, text: s.text, ctx: contextText(a.file.title, s.path, s.text), state: s.state, injection: s.injection, junk: s.junk, dets: s.detections.map(d => ({ silo: d.silo, sub: d.sub, secret: d.secret })) });
    }
    const stock = stockExamples().sort.map(e => ({ text: e[0], bucket: e[1] }));
    const tagTexts = tags.flatMap(t => [`${t.name}: ${t.description}`, ...t.starters]);
    const flags = stockExamples().flags.map(f => ({ text: f[0], yes: f[1] }));
    const [sv, tv, kv, fv] = [await embedAll(spans.map(s => s.ctx)), await embedAll(tagTexts), await embedAll(stock.map(s => s.text)), await embedAll(flags.map(f => f.text))];
    let k = 0;
    const out = {
      model: MODEL, set: SET, prefix: PREFIX,
      items: items.map(({ id, title, text, tags: t, kind, sentences }) => ({ id, title, text, tags: t, kind, ...(sentences ? { sentences } : {}) })),
      spans: spans.map((s, i) => ({ ...s, v: sv[i] })),
      tags: tags.map(t => { const o = { id: t.id, name: t.name, description: t.description, starters: t.starters, vDesc: tv[k], vStarters: tv.slice(k + 1, k + 1 + t.starters.length) }; k += 1 + t.starters.length; return o; }),
      stock: stock.map((s, i) => ({ ...s, v: kv[i] })),
      flags: flags.map((f, i) => ({ ...f, v: fv[i] })),
    };
    fs.writeFileSync(OUT, JSON.stringify(out));
    console.log(`${SET} ${MODEL}: ${items.length} notes, ${spans.length} sentences, ${tags.length} tags, ${stock.length} stock examples -> ${OUT} (${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB)`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch(e => { console.error(e); process.exit(1); });
