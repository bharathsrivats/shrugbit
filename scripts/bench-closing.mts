// Scores how plain sentences are read into closed areas, on a set written by someone who never saw the code.
// A row passes when everything it must close is closed or ticked for the person, and nothing it must not close is.
// Usage: tsx scripts/bench-closing.mts <set.json> [--out result.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { previewClosing } from '../src/connect/closing.js';

type Row = { said: string; must_close: string[]; may_close: string[]; must_not_close: string[]; kind: string };
const args = process.argv.slice(2);
const rows = JSON.parse(fs.readFileSync(args[0], 'utf8')) as Row[];
const root = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'bench-closing-'));
const out: Record<string, unknown> = { rows: rows.length };
const only = args.includes('--model') ? args[args.indexOf('--model') + 1] : null;
const settings: Array<{ key: string; useSorter: boolean; useModel: boolean; model?: string }> = only
  ? [{ key: only, useSorter: false, useModel: true, model: only }]
  : [{ key: 'wordsOnly', useSorter: false, useModel: false }, { key: 'wordsAndSorter', useSorter: true, useModel: false }];
for (const set of settings) {
  const kinds: Record<string, { n: number; pass: number }> = {};
  let pass = 0, needed = 0, covered = 0, wrong = 0, asks = 0, passWordsFirst = 0;
  const misses: unknown[] = [];
  const t0 = Date.now();
  for (const r of rows) {
    const p = await previewClosing(r.said, root, set);
    const got = new Set([...p.closes.map(c => c.silo as string), ...p.suggested.map(c => c.silo as string)]);
    // The same row if a model's extra areas were shown unticked whenever the words found something themselves.
    const stricter = new Set([...p.closes.map(c => c.silo as string), ...(p.closes.length ? [] : p.suggested.map(c => c.silo as string))]);
    if (r.must_close.every(x => stricter.has(x)) && !r.must_not_close.some(x => stricter.has(x))) passWordsFirst++;
    const missing = r.must_close.filter(a => !got.has(a));
    const bad = r.must_not_close.filter(a => got.has(a));
    needed += r.must_close.length;
    covered += r.must_close.length - missing.length;
    wrong += bad.length;
    if (!got.size && p.unclear.length) asks++;
    const ok = !missing.length && !bad.length;
    (kinds[r.kind] ??= { n: 0, pass: 0 }).n++;
    if (ok) { pass++; kinds[r.kind].pass++; } else misses.push({ said: r.said, kind: r.kind, missing, bad, got: [...got], unclear: p.unclear });
  }
  out[set.key] = { pass, passWordsFirst, of: rows.length, mustCloseCovered: `${covered} of ${needed}`, wronglyClosed: wrong, askedPersonToTick: asks, msPerRow: Math.round((Date.now() - t0) / rows.length), kinds, misses };
}
const i = args.indexOf('--out');
if (i >= 0) fs.writeFileSync(args[i + 1], JSON.stringify(out, null, 2));
for (const set of settings) { const { misses: _m, kinds, ...rest } = out[set.key] as { misses: unknown[]; kinds: Record<string, { n: number; pass: number }> }; void _m; console.log(set.key, JSON.stringify(rest), Object.entries(kinds).map(([k, v]) => `${k} ${v.pass}/${v.n}`).join(' ')); }
fs.rmSync(root, { recursive: true, force: true });
