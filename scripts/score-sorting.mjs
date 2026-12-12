#!/usr/bin/env node
// Scores a sorting run the way docs/RESULTS.md defines it. Input: a JSON file, an array of lines:
// [{ "truth": ["work"], "delivered": ["work"] }...]
// "truth" is the tags the labels say the line carries; "delivered" is the tags the line was filed under with no tap.
// Output: one JSON object keyed by the {{facts.*}} names (without the prefix) that RESULTS.md fills from the run.
//
// delivery = one line filed under one tag with no tap
// sort.lines = number of lines
// sort.in_scope = per line, the number of tags in (truth union delivered), summed
// sort.filed = per line, the number of delivered tags, summed (all deliveries)
// sort.wrong_count = deliveries of a line whose truth is not exactly that one tag
// sort.wrong_per_scope = wrong_count / in_scope
// sort.wrong_per_filed = wrong_count / filed (wrong deliveries divided by all deliveries)
// sort.one_tag = lines whose truth has exactly one tag
// sort.auto_count = one-tag lines whose truth tag is among the delivered tags
// sort.auto = auto_count / one_tag
// The final-run harness must call this on its labels and deliveries and write the result into the run record.
import { readFileSync } from 'node:fs';

export function score(lines) {
  const c = { lines: lines.length, in_scope: 0, filed: 0, wrong_count: 0, one_tag: 0, auto_count: 0 };
  for (const l of lines) {
    const truth = new Set(l.truth), got = new Set(l.delivered);
    c.in_scope += new Set([...truth, ...got]).size;
    c.filed += got.size;
    for (const t of got) if (!(truth.size === 1 && truth.has(t))) c.wrong_count += 1;
    if (truth.size === 1) { c.one_tag += 1; if (got.has([...truth][0])) c.auto_count += 1; }
  }
  const ratio = (a, b) => (b === 0 ? null : a / b);
  return {
    'sort.lines': c.lines, 'sort.in_scope': c.in_scope, 'sort.filed': c.filed, 'sort.wrong_count': c.wrong_count,
    'sort.wrong_per_scope': ratio(c.wrong_count, c.in_scope), 'sort.wrong_per_filed': ratio(c.wrong_count, c.filed),
    'sort.one_tag': c.one_tag, 'sort.auto_count': c.auto_count, 'sort.auto': ratio(c.auto_count, c.one_tag),
  };
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node scripts/score-sorting.mjs lines.json'); process.exit(2); }
  console.log(JSON.stringify(score(JSON.parse(readFileSync(file, 'utf8'))), null, 2));
}
