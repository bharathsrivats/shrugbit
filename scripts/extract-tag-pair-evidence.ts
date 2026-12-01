/**
 * Copies the stored development evidence of the two-embedder measurement into one compact file the tests read
 * (tests/tag-pair.test.ts), so the product's own rule can be checked against the measured numbers without the models.
 *
 *   npx tsx scripts/extract-tag-pair-evidence.ts --dev <folder with probe-*-v4..v7.json> --v8 <folder with probe-*-v8.json>
 *
 * Input: the probe files of scripts/bench-tags-run.ts --probe (one per set and embedder), the same files scripts/bench-tags-mech.ts
 * reads. Output: per set, the tag list, the person's tags, and per sentence its true tags, both embedders' full score vectors (as
 * stored), whether the area gate held it, which single-tag apps the area gate allows, whether the tag stage judged it at all, and
 * what the real pipeline delivered and asked under the shipped rule. No sentence text is copied (ids only). Each source file's
 * SHA-256 is recorded in the output.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const arg = (k: string) => { const i = process.argv.indexOf(k); if (i < 0) throw new Error(`missing ${k}`); return process.argv[i + 1]; };
const DEV = arg('--dev');
const V8 = arg('--v8');
const OUT = 'tests/fixtures/tag-pair-evidence-2026-11-14.json.gz';

interface ProbeRow { id: string; text: string; truth: string[]; s: number[]; areaHeld: boolean; okSingle: Record<string, boolean>; shipped: { to: string[]; held: boolean; tags: string[] | null } }
interface Probe { set: string; model: string; classes: string[]; userTags: string[]; rows: ProbeRow[] }

const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const out: Record<string, unknown> = {};
const sources: Record<string, string> = {};
for (const [set, dir] of [['v4', DEV], ['v5', DEV], ['v6', DEV], ['v7', DEV], ['v8', V8]] as const) {
  const fg = path.join(dir, `probe-shipped-${set}.json`);
  const fm = path.join(dir, `probe-second-${set}.json`);
  sources[path.basename(fg)] = sha(fg);
  sources[path.basename(fm)] = sha(fm);
  const g = JSON.parse(fs.readFileSync(fg, 'utf8')) as Probe;
  const m = JSON.parse(fs.readFileSync(fm, 'utf8')) as Probe;
  if (g.rows.length !== m.rows.length || g.rows.some((r, i) => m.rows[i].id !== r.id || m.rows[i].text !== r.text)) throw new Error(`${set}: the two probes do not list the same sentences in the same order`);
  if (JSON.stringify(g.classes) !== JSON.stringify(m.classes)) throw new Error(`${set}: the two probes' tag lists differ`);
  out[set] = {
    models: [g.model, m.model], classes: g.classes, userTags: g.userTags,
    rows: g.rows.map((r, i) => ({ id: r.id, truth: r.truth, s: r.s, s2: m.rows[i].s, areaHeld: r.areaHeld, ok: g.userTags.filter(u => r.okSingle[u]), judged: r.shipped.tags !== null, to: r.shipped.to, held: r.shipped.held })),
  };
}
const body = JSON.stringify({ sources, sets: out });
fs.writeFileSync(OUT, zlib.gzipSync(body, { level: 9 }));
console.log(`wrote ${OUT}: ${body.length} bytes of JSON, ${fs.statSync(OUT).size} gzipped; sources:\n${Object.entries(sources).map(([k, v]) => `  ${k} ${v}`).join('\n')}`);
