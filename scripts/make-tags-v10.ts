/**
 * Copy the code-blind author's file of blind set v10 into bench/sets/tags-v10.json and write its SHA-256 (bench/sets/tags-v10.sha256).
 * Run once, before the first run on the set; after that the bytes are fixed and tests/bench-tags-v10.test.ts fails if they change.
 *   npx tsx scripts/make-tags-v10.ts --from <folder holding the author's set.json>
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const from = arg('--from', '');
if (!from) { console.error('usage: npx tsx scripts/make-tags-v10.ts --from <folder holding set.json>'); process.exit(2); }
const out = path.resolve(import.meta.dirname, '../bench/sets/tags-v10.json');
const sha = path.resolve(import.meta.dirname, '../bench/sets/tags-v10.sha256');
if (fs.existsSync(sha)) { console.error('bench/sets/tags-v10.sha256 exists: the set is fixed.'); process.exit(1); }

const set = JSON.parse(fs.readFileSync(path.join(from, 'set.json'), 'utf8'));
const order = ['clear', 'subtle', 'multi', 'overlap', 'distractor', 'trap'];
const items = (set.items as Array<Record<string, unknown>>).map(it => ({ ...it, kind: it.kind ?? String(it.id).split('-')[0] }));
items.sort((a, b) => order.indexOf(String(a.kind)) - order.indexOf(String(b.kind)) || String(a.id).localeCompare(String(b.id)));
const data = { person: set.person, rules: set.rules, pairs: set.pairs, tags: set.tags, items };
fs.writeFileSync(out, JSON.stringify(data, null, 1) + '\n');
const h = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
fs.writeFileSync(sha, `${h}  tags-v10.json\n`);
console.log(`wrote ${path.relative(process.cwd(), out)}: ${items.length} items, ${set.tags.length} tags, sha256 ${h.slice(0, 16)}...`);
