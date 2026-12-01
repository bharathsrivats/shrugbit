/**
 * How well do people agree with the set's labels, and with each other? Reads the files friends exported from the label tool.
 *   npx tsx scripts/label-agreement.ts --key ~/Desktop/label-v2.key.json --set v2 ~/Downloads/labels-*.json
 * Reports, per labeler and pooled: the share of sentences with an identical tag set, Cohen's kappa over every (sentence, tag) decision,
 * and how many disagreements there are. The disagreements are the sentences to adjudicate before trusting a score on them.
 */
import fs from 'node:fs';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const SET = arg('--set', 'v2')!;
const KEY = arg('--key');
if (!KEY) throw new Error('--key is required (the key file written beside the label page)');
const files = process.argv.slice(2).filter(a => a.endsWith('.json') && a !== KEY && !process.argv[process.argv.indexOf(a) - 1]?.startsWith('--'));

interface Item { id: string; tags: string[]; sentences?: Array<{ text: string; tags: string[] }> }
async function truth(): Promise<{ items: Map<string, Item>; tags: string[] }> {
  if (SET === 'v1') { const m = await import('./bench-tags.js'); return { items: new Map(m.TAG_ITEMS.map(i => [i.id, i])), tags: m.USER_TAGS.map(t => t.id) }; }
  if (SET === 'v2') { const m = await import('./bench-tags-v2.js'); return { items: new Map(m.TAG_ITEMS_V2.map(i => [i.id, i])), tags: m.USER_TAGS_V2.map(t => t.id) }; }
  const m = await import('./bench-tags-v3.js');
  return { items: new Map(m.TAG_ITEMS_V3.map(i => [i.id, i])), tags: m.USER_TAGS_V3.map(t => t.id) };
}

function kappa(x: number[], y: number[]): number {
  const n = x.length;
  const po = x.filter((v, i) => v === y[i]).length / n;
  const px = x.reduce((s, v) => s + v, 0) / n;
  const py = y.reduce((s, v) => s + v, 0) / n;
  const pe = px * py + (1 - px) * (1 - py);
  return pe >= 1 ? 1 : (po - pe) / (1 - pe);
}

async function main() {
  const { items, tags } = await truth();
  const key = (JSON.parse(fs.readFileSync(KEY!, 'utf8')) as { key: Array<{ n: number; id: string; index: number }> }).key;
  const first = new Map(key.map(k => { const it = items.get(k.id)!; return [k.n, new Set(it.sentences ? it.sentences[k.index].tags : it.tags)]; }));
  const all: Array<{ who: string; n: number; a: Set<string>; b: Set<string> }> = [];
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(f, 'utf8')) as { labeler: string; labels: Array<{ n: number; tags: string[] }> };
    const rows = j.labels.filter(l => first.has(l.n)).map(l => ({ who: j.labeler || f, n: l.n, a: first.get(l.n)!, b: new Set(l.tags) }));
    report(j.labeler || f, rows, tags);
    all.push(...rows);
  }
  if (files.length > 1) report('all labelers pooled', all, tags);
}

function report(who: string, rows: Array<{ a: Set<string>; b: Set<string> }>, tags: string[]): void {
  const same = rows.filter(r => r.a.size === r.b.size && [...r.a].every(t => r.b.has(t))).length;
  const x: number[] = [];
  const y: number[] = [];
  for (const r of rows) for (const t of tags) { x.push(r.a.has(t) ? 1 : 0); y.push(r.b.has(t) ? 1 : 0); }
  console.log(`${who}: ${rows.length} sentences, identical tag sets ${same} (${(100 * same / Math.max(1, rows.length)).toFixed(1)}%), kappa ${kappa(x, y).toFixed(3)}, disagreements ${rows.length - same}`);
}

main().catch(e => { console.error(e); process.exit(1); });
