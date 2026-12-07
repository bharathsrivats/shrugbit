#!/usr/bin/env node
// Order check: shuffle the tests inside every file and fail if anything outside a known journey fails.
//
// A journey (tests/helpers/journeys.json) is one scenario told in steps that build on each other; it is expected to
// break when its steps are shuffled. Every other test must pass in any order: one that does not is leaning on state
// another test left behind, which hides bugs. The seed is printed so any failure can be replayed exactly.
//
// Usage: node scripts/order-check.mjs [--seed 1234]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const i = process.argv.indexOf('--seed');
const seed = i >= 0 ? Number(process.argv[i + 1]) : Math.floor(Math.random() * 1e6);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { journeys } = JSON.parse(fs.readFileSync(path.join(root, 'tests/helpers/journeys.json'), 'utf8'));
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-order-')), 'report.json');

console.log(`Shuffling the tests inside every file, seed ${seed} (replay: node scripts/order-check.mjs --seed ${seed})`);
spawnSync('npx', ['vitest', 'run', '--sequence.shuffle.tests', `--sequence.seed=${seed}`, '--reporter=json', `--outputFile=${out}`], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
if (!fs.existsSync(out)) { console.error('The test run produced no report.'); process.exit(2); }
const report = JSON.parse(fs.readFileSync(out, 'utf8'));

let total = 0, failedInJourneys = 0;
const violations = [];
for (const file of report.testResults) {
  const rel = path.relative(root, file.name).split(path.sep).join('/');
  // A file that fails as a whole (an error in its setup) is a violation unless the whole file is a known journey file.
  if (file.status === 'failed' && file.assertionResults.every(a => a.status !== 'failed')) violations.push(`${rel}: ${String(file.message).slice(0, 200)}`);
  for (const a of file.assertionResults) {
    total++;
    if (a.status !== 'failed') continue;
    const group = `${rel} > ${a.ancestorTitles[0] ?? ''}`;
    if (journeys[group]) failedInJourneys++;
    else violations.push(`${group} > ${a.title}: ${String(a.failureMessages?.[0] ?? '').split('\n')[0].slice(0, 200)}`);
  }
}
console.log(`${total} tests; ${failedInJourneys} steps of known journeys broke when shuffled (expected); ${violations.length} other failure(s).`);
for (const v of violations) console.log(`ORDER-DEPENDENT: ${v}`);
fs.rmSync(path.dirname(out), { recursive: true, force: true });
process.exit(violations.length ? 1 : 0);
