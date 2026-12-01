/**
 * Arm 3 of bench/sets/README-v9.md: the questions a person is asked in the flow they use, under the query model of
 * docs/BENCHMARKS-2026-09-28.md section 57, pooled over v9a, v9b, v9c from their stored probe files. Measurement only; no network, no product code.
 * The stored verdicts of a run with both embedders installed are two-model verdicts, so the replay check runs against the two-model rule.
 *
 *   npx tsx scripts/bench-arm3-flow.ts --dir <snapshot folder> [--sets v9a,v9b,v9c] > bench/results/tags-v9-2026-11-18-arm3-flow.txt
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { questionsPerDay, pool, type Probe, type SetResult } from './bench-asks-on-demand.js';

export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 0];
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - w) / d, (c + w) / d];
}
const pc = (x: number) => `${(100 * x).toFixed(1)}%`;
const rate = (k: number, n: number) => { const [lo, hi] = wilson(k, n); return `${k}/${n} = ${pc(k / n)} (95% Wilson range ${(100 * lo).toFixed(1)} to ${(100 * hi).toFixed(1)})`; };

/** Lines of the report for the rule the product ran (two-model), per set and pooled. */
export function report(rs: SetResult[]): string[] {
  const all = [...rs, pool('pooled', rs)];
  const out: string[] = [];
  for (const r of all) {
    const x = r.rules['two-model'];
    out.push(`${r.set} (N = ${r.n}, ${r.apps} apps, two-model rule, the rule the pipeline ran):`);
    out.push(`  sentences the tag layer is unsure of (waiting; those with none of the person's tags among their two best guesses never reach a tap): ${rate(x.waiting, r.n)}`);
    out.push(`  today's flow, questions per day (equals the record's per-sentence 'waiting for the person's tap', 1,438 of 1,808 pooled): ${rate(x.today, r.n)}`);
    out.push(`  ask on demand, base model: ${rate(x.onDemand, r.n)}`);
    out.push(`  ask on demand + noise 5%: mean ${x.noise.mean.toFixed(1)} (${pc(x.noise.mean / r.n)}), min to max ${x.noise.min} to ${x.noise.max}`);
    out.push(`  ask on demand, part-of-topic 25%, day 1: mean ${x.partDay1.mean.toFixed(1)} (${pc(x.partDay1.mean / r.n)}), min to max ${x.partDay1.min} to ${x.partDay1.max}`);
    out.push(`  ask on demand, part-of-topic 25%, distinct over 7 days: mean ${x.partDays.mean.toFixed(1)} (${pc(x.partDays.mean / r.n)}), min to max ${x.partDays.min} to ${x.partDays.max}`);
  }
  return out;
}

function main() {
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
  const dir = arg('--dir', '');
  if (!dir) throw new Error('usage: npx tsx scripts/bench-arm3-flow.ts --dir <snapshot folder> [--sets v9a,v9b,v9c]');
  const sets = arg('--sets', 'v9a,v9b,v9c').split(',');
  console.log('Arm 3 of bench/sets/README-v9.md: questions a person is asked in the flow they use (query model: docs/BENCHMARKS-2026-09-28.md section 57, committed 9345018 on 2026-11-15 08:05 -0800, before the v9 run of 2026-11-18 09:06)');
  console.log(`command: npx tsx scripts/bench-arm3-flow.ts ${process.argv.slice(2).join(' ')}`);
  console.log('A SEPARATE line, never instead of the per-sentence rate. Stored v9 data only; nothing re-run, nothing tuned. v9a, v9b, v9c are development sets after their first run.');
  console.log('Deviation from the written procedure, stated: section 57 point 2 checks the replay of the ONE-model rule against the stored verdicts and stops on a difference. The v9 run had both embedders installed, so the stored verdicts are two-model verdicts and that check fails (71 sentences of v9a). The query model is unchanged; only the rule the replay is checked against is two-model (option --check-rule, default unchanged). The check then matches on every sentence.');
  console.log('probe files (SHA-256):');
  const rs: SetResult[] = [];
  for (const set of sets) {
    const f = [`probe-shipped-${set}.json`, `probe-second-${set}.json`].map(n => fs.readFileSync(path.join(dir, n)));
    ['shipped', 'second'].forEach((k, i) => console.log(`  probe-${k}-${set}.json  ${crypto.createHash('sha256').update(f[i]).digest('hex')}`));
    const r = questionsPerDay(JSON.parse(f[0].toString('utf8')) as Probe, JSON.parse(f[1].toString('utf8')) as Probe, { checkRule: 'two-model' });
    console.log(r.replay);
    rs.push(r);
  }
  console.log('');
  for (const l of report(rs)) console.log(l);
  console.log('\nRead with care: in the base model every app whose tag is among a sentence\'s two best guesses asks for it, so ask on demand equals today\'s flow by construction; only the noisy and part-of-topic variants differ, and they are toy request patterns (section 57 states what the model leaves out). "Per day" here is the whole stored set put to the person in one day; no model of notes added per day exists in section 57. The 25% questions bar of gate A1 is defined per sentence and is not re-judged by this line.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
