#!/usr/bin/env node
/**
 * One place for the five-person accuracy figures (2026-11-21). The figures live in docs/claims.json under "devFigures". Every page that
 * states one wraps it in a marker, <!--fig:small.right-->66<!--/fig-->, which a reader never sees. This script writes the registry's
 * value into every marker (and into the pairs of the ask.dev5 facts), so one registry update moves every page; with --check it
 * changes nothing and exits 1 when a page, or the registry's own pairs, disagree with devFigures.
 *
 *   node scripts/sync-dev-figures.mjs            write every marker
 *   node scripts/sync-dev-figures.mjs --check    report drift, change nothing
 *
 * To change a number: first change the record (bench/results/ask-dev5-2026-11-21.md), then devFigures, then run this script.
 * It reads and writes files only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PAGES = ['docs/TECHNICAL.md', 'docs/START-HERE.md', 'docs/SPEC.md', 'docs/FOR-APP-MAKERS.md', 'site/index.html'];
const MARK = /<!--fig:([A-Za-z0-9_.]+)-->([^<]*)<!--\/fig-->/g;

export function lookup(figures, key) {
  let v = figures;
  for (const part of key.split('.')) v = v?.[part];
  if (typeof v !== 'number' && typeof v !== 'string') throw new Error(`devFigures has no value for "${key}"`);
  return String(v);
}
/** The text with every marker holding the registry's value; `drift` lists the markers that did not. */
export function syncText(text, figures) {
  const drift = [];
  const out = text.replace(MARK, (all, key, old) => { const v = lookup(figures, key); if (v !== old) drift.push(`${key}: page says ${old}, registry says ${v}`); return `<!--fig:${key}-->${v}<!--/fig-->`; });
  return { text: out, drift };
}
/** The pairs the claims registry holds for the ask.dev5 facts, computed from devFigures. */
export function derivedPairs(f) {
  return {
    'ask.dev5.app-search': [[f.app.right, 100, null], [f.app.traps, f.app.traps, null]],
    'ask.dev5.on-device': [[f.small.right, 100, null], [f.small.prevRight, 100, null], [f.small.firstRight, 100, null]],
    'ask.dev5.stronger-reader': [[f.strong.right, 100, null], [f.strong.prevRight, 100, null]],
  };
}
/** The registry text with the ask.dev5 facts' pairs written from devFigures, in the file's own layout (so nothing else in the file moves). */
const fmtPairs = (pairs) => `"pairs": [\n${pairs.map(p => `    [\n${p.map(x => `     ${x === null ? 'null' : x}`).join(',\n')}\n    ]`).join(',\n')}\n   ],`;
export function syncRegistry(raw) {
  const reg = JSON.parse(raw);
  const want = derivedPairs(reg.devFigures);
  const drift = [];
  let text = raw;
  for (const fact of reg.facts) {
    if (!(fact.id in want)) continue;
    if (JSON.stringify(fact.pairs) !== JSON.stringify(want[fact.id])) drift.push(`${fact.id}: pairs ${JSON.stringify(fact.pairs)} but devFigures give ${JSON.stringify(want[fact.id])}`);
    const at = text.indexOf(`"id": "${fact.id}"`);
    const from = text.indexOf('"pairs": [', at), to = text.indexOf('\n   ],', from) + '\n   ],'.length;
    if (at < 0 || from < 0 || to < from) throw new Error(`cannot find the pairs of ${fact.id}`);
    text = text.slice(0, from) + fmtPairs(want[fact.id]) + text.slice(to);
  }
  return { text, drift };
}

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const claimsPath = path.join(here, 'docs/claims.json');
  const reg = JSON.parse(fs.readFileSync(claimsPath, 'utf8'));
  let bad = 0;
  for (const p of PAGES) {
    const file = path.join(here, p), t = fs.readFileSync(file, 'utf8');
    const { text, drift } = syncText(t, reg.devFigures);
    for (const d of drift) { if (check) console.error(`${p}: ${d}`); bad++; }
    if (!check && text !== t) fs.writeFileSync(file, text);
  }
  const raw = fs.readFileSync(claimsPath, 'utf8');
  const r = syncRegistry(raw);
  for (const d of r.drift) { if (check) console.error(`docs/claims.json: ${d}`); bad++; }
  if (!check && r.text !== raw) fs.writeFileSync(claimsPath, r.text);
  if (check && bad) { console.error(`${bad} figure(s) out of step: run node scripts/sync-dev-figures.mjs`); process.exit(1); }
  console.log(check ? 'every figure is in step with devFigures' : 'figures written');
}
