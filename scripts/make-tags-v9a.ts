/**
 * Merge the code-blind authors' files of blind set v9a into bench/sets/tags-v9a.json and write its SHA-256 (bench/sets/tags-v9a.sha256).
 * Run once, before the first run on the set; after that the bytes are fixed and tests/bench-tags-v9a.test.ts fails if they change.
 *   npx tsx scripts/make-tags-v9a.ts [--from <folder holding persona.json and items-A.json, items-B.json, items-C.json>]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const from = arg('--from', '');
if (!from) { console.error('usage: npx tsx scripts/make-tags-v9a.ts --from <folder holding persona.json, items-A.json, items-B.json, items-C.json>'); process.exit(2); }
const out = path.resolve(import.meta.dirname, '../bench/sets/tags-v9a.json');
const sha = path.resolve(import.meta.dirname, '../bench/sets/tags-v9a.sha256');
if (fs.existsSync(sha) && !process.argv.includes('--force')) { console.error('bench/sets/tags-v9a.sha256 exists: the set is fixed. (--force only for a set that has not been run yet)'); process.exit(1); }

const persona = JSON.parse(fs.readFileSync(path.join(from, 'persona.json'), 'utf8'));
// Descriptions the product would refuse (more than 200 characters) were shortened by the persona's own author, before any score existed
// (bench/sets/README-v9a.md): the file holds only the rewritten descriptions, by tag id.
const shortFile = path.join(from, 'tag-descriptions-short.json');
if (fs.existsSync(shortFile)) {
  const short = JSON.parse(fs.readFileSync(shortFile, 'utf8')) as Record<string, string>;
  for (const t of persona.tags as Array<{ id: string; description: string }>) if (short[t.id]) t.description = short[t.id];
}
const order = ['clear', 'subtle', 'multi', 'overlap', 'distractor', 'trap'];
// items-B.json (one author for subtle, multi and overlap) is skipped when the same kinds came as items-B1.json and items-B2.json (two authors, after the first never finished).
const all = fs.readdirSync(from).filter(f => /^items-[A-Za-z0-9]+\.json$/.test(f)).sort();
const itemFiles = all.includes('items-B1.json') ? all.filter(f => f !== 'items-B.json') : all;
console.log(`merging ${itemFiles.join(', ')}`);
const items = itemFiles.flatMap(f => JSON.parse(fs.readFileSync(path.join(from, f), 'utf8')) as Array<Record<string, unknown>>)
  .map(it => ({ ...it, kind: it.kind ?? String(it.id).split('-')[0] }));
items.sort((a, b) => order.indexOf(String(a.kind)) - order.indexOf(String(b.kind)) || String(a.id).localeCompare(String(b.id)));
const data = { person: persona.person, rules: persona.rules, pairs: persona.pairs, tags: persona.tags, items };
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(data, null, 1) + '\n');
const h = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
fs.writeFileSync(sha, `${h}  tags-v9a.json\n`);
console.log(`wrote ${path.relative(process.cwd(), out)}: ${items.length} items, ${persona.tags.length} tags, sha256 ${h.slice(0, 16)}...`);
