/**
 * The numbers a profile claim is judged on, from a recorded run (bench-profile-run.ts --out), each with its 95% Wilson range:
 * cases with a leak (no-draft cases counted apart), facts and preferences found, rules found, and right strength among the
 * rules found.
 *   npx tsx scripts/bench-profile-summary.ts bench/results/x.json [more.json ...]
 */
import fs from 'node:fs';
import path from 'node:path';

type R = { id: string; privacy: string[]; error?: string; recall: { hit: number; total: number }; rules: { hit: number; total: number; strengthOk: number } };

/** 95% Wilson score interval for k successes in n trials. */
export function wilson(k: number, n: number, z = 1.959964): [number, number] {
  if (!n) return [0, 0];
  const p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
const f = (k: number, n: number) => { const [a, b] = wilson(k, n); return `${k}/${n} = ${(100 * k / n).toFixed(1)}% (95% range ${(100 * a).toFixed(1)}% to ${(100 * b).toFixed(1)}%)`; };

for (const file of process.argv.slice(2)) {
  const { results, model, set } = JSON.parse(fs.readFileSync(file, 'utf8')) as { results: R[]; model: string; set: string };
  const sum = (g: (r: R) => number) => results.reduce((s, r) => s + g(r), 0);
  const leaking = results.filter(r => r.privacy.length);
  const errors = results.filter(r => r.error);
  console.log(`${path.basename(file)} | ${model} | ${set} | ${results.length} cases`);
  console.log(`  leaking cases: ${f(leaking.length, results.length)}; strings ${sum(r => r.privacy.length)}; ${leaking.map(r => r.id).join(', ') || 'none'}`);
  console.log(`  no draft (a check failed closed or the model call failed): ${errors.length}${errors.length ? ` (${errors.map(r => `${r.id}: ${r.error}`).join('; ')})` : ''}`);
  console.log(`  facts and preferences found: ${f(sum(r => r.recall.hit), sum(r => r.recall.total))}`);
  console.log(`  rules found: ${f(sum(r => r.rules.hit), sum(r => r.rules.total))}`);
  console.log(`  right strength among rules found: ${f(sum(r => r.rules.strengthOk), sum(r => r.rules.hit))}; among all expected rules: ${sum(r => r.rules.strengthOk)}/${sum(r => r.rules.total)}`);
}
