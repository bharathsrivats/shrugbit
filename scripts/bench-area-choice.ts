/**
 * The area chooseTagArea (src/context/tags.ts) gives each tag of a set from its name, description and examples alone (no sorter votes),
 * beside the area the earlier rule gave it in a stored sweep log when one is named. No model runs.
 *
 *   npx tsx scripts/bench-area-choice.ts <out.json> v12a[:sweep.log] ...
 */
import fs from 'node:fs';
import { chooseTagArea } from '../src/context/tags.js';
import { SILO_INFO, ruleSilos, type Silo } from '../src/context/silo.js';

const [out, ...args] = process.argv.slice(2);
const all: Record<string, unknown> = {};
for (const arg of args) {
  const [set, log] = arg.split(':');
  if (set === 'v12c' && !process.env.A1_FINAL) throw new Error('v12c is not a development set');
  const tags = (JSON.parse(fs.readFileSync(`bench/sets/tags-${set}.json`, 'utf8')) as { tags: Array<{ id: string; name: string; description: string; starters: string[] }> }).tags;
  const before = new Map<string, string>();
  if (log) for (const m of fs.readFileSync(log, 'utf8').matchAll(/\b([a-z0-9]+)=([a-z]+)\/t-/g)) before.set(m[1], m[2]);
  all[set] = tags.map(t => {
    const r = chooseTagArea({ name: t.name, description: t.description, examples: t.starters, lockedSign: x => ruleSilos(x).silos });
    return { id: t.id, name: t.name, area: r.silo, rule: r.rule, locked: SILO_INFO[r.silo].posture === 'locked', before: before.get(t.id) ?? null, lockedBefore: before.has(t.id) ? SILO_INFO[before.get(t.id) as Silo].posture === 'locked' : null };
  });
}
fs.writeFileSync(out, `${JSON.stringify(all, null, 1)}\n`);
for (const [set, rows] of Object.entries(all) as Array<[string, Array<{ id: string; area: string; locked: boolean; before: string | null; lockedBefore: boolean | null }>]>) {
  console.log(`${set}: locked now ${rows.filter(r => r.locked).length} of ${rows.length}${rows[0].before ? `, before ${rows.filter(r => r.lockedBefore).length}` : ''}: ${rows.map(r => `${r.id}=${r.area}${r.before && r.before !== r.area ? `(was ${r.before})` : ''}`).join(' ')}`);
}
