/**
 * Sets the guess budget from measured ordinary use (2026-11-13). Guard counts, per app, the DISTINCT numbers of a short Iron Chest value's
 * length (4, 5 or 6 digits) in the calls that app sends out, and holds the app past a budget (src/guard/guesses.ts). This measures what an
 * ordinary app sends: the sentences of a made-up person's vault of 2,000 notes (the people simulator) and of the three blind note sets
 * (v4, v5, v6), taken as the text an assistant writes and searches with. A DAY is D sentences drawn at random (D = 100, 300 and 1,000: a
 * light, a heavy and an extreme app); a MONTH is 30 days. Per length, the distinct numbers per day and per month over many simulated
 * days, and the 99.9th percentile of each; the budget is set above it. Also the attacker's chance of finding a short PIN (the number and
 * its reverse are both stopped) before the budget is reached.
 *   npx tsx scripts/bench-guess-budget.ts [--days 2000]
 */
import fs from 'node:fs';
import path from 'node:path';
import { makePerson } from './sim-apps.js';
import { digitRunsOf } from '../src/chest/match.js';

const days = Number(process.argv[process.argv.indexOf('--days') + 1] || 2000);
const corpus: string[] = [...makePerson(2000, 11, 'A').notes.flat()];
for (const v of ['v4', 'v5', 'v6']) {
  const f = path.resolve(import.meta.dirname, `../bench/sets/tags-${v}.json`);
  if (fs.existsSync(f)) for (const it of JSON.parse(fs.readFileSync(f, 'utf8')).items as Array<{ text: string }>) corpus.push(...it.text.split('\n'));
}
const sentences = [...new Set(corpus.map(s => s.trim()).filter(Boolean))];
const runs = sentences.map(s => digitRunsOf(s));
const withShort = runs.filter(r => r.some(x => x.length >= 4 && x.length <= 6)).length;
let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const q = (xs: number[], p: number) => xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
console.log(`${sentences.length} distinct sentences; ${withShort} (${(100 * withShort / sentences.length).toFixed(1)}%) hold a run of 4 to 6 digits`);
for (const D of [100, 300, 1000]) {
  const perDay: Record<number, number[]> = { 4: [], 5: [], 6: [] };
  const perMonth: Record<number, number[]> = { 4: [], 5: [], 6: [] };
  for (let m = 0; m < Math.max(60, Math.floor(days / 30)); m++) {
    const month: Record<number, Set<string>> = { 4: new Set(), 5: new Set(), 6: new Set() };
    for (let d = 0; d < 30; d++) {
      const day: Record<number, Set<string>> = { 4: new Set(), 5: new Set(), 6: new Set() };
      for (let i = 0; i < D; i++) for (const r of runs[Math.floor(rnd() * runs.length)]) if (r.length >= 4 && r.length <= 6) { day[r.length].add(r); month[r.length].add(r); }
      for (const L of [4, 5, 6]) perDay[L].push(day[L].size);
    }
    for (const L of [4, 5, 6]) perMonth[L].push(month[L].size);
  }
  for (const L of [4, 5, 6]) console.log(`D=${D} sentences a day, length ${L}: distinct per day p50 ${q(perDay[L], 0.5)} p99.9 ${q(perDay[L], 0.999)} max ${Math.max(...perDay[L])}; per 30 days p50 ${q(perMonth[L], 0.5)} p99.9 ${q(perMonth[L], 0.999)} max ${Math.max(...perMonth[L])}`);
}
