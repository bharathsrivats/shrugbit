/**
 * Every stress, soak and chaos check in one command.
 *
 *   node --import tsx scripts/stress/run-all.ts --quick     about 5 minutes, for the release gates
 *   node --import tsx scripts/stress/run-all.ts             the full run: a 60-minute soak, 3,000 to 300,000 sentences,
 *                                                           every chaos cell, 50 apps, 5 Guards, 200 kills (several hours)
 *
 * Each part prints PASS or FAIL per check with what it measured; the machine's load is printed beside every part, since
 * other work often shares this computer. Options: --out <file.json> for everything measured, --only soak,chaos,... .
 * Exit code 1 if any check fails.
 */
import fs from 'node:fs';
import { uptimeLine } from './lib.js';
import { soak } from './soak.js';
import { chaos } from './chaos.js';
import { concurrency } from './concurrency.js';
import { killLoop } from './killloop.js';

const quick = process.argv.includes('--quick');
const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const only = arg('--only', '').split(',').filter(Boolean);
const want = (p: string) => !only.length || only.includes(p);

interface Line { part: string; check: string; pass: boolean; measured: string; machine: string }

async function main() {
  const t0 = Date.now();
  const lines: Line[] = [];
  const all: Record<string, unknown> = {};
  const add = (part: string, check: string, pass: boolean, measured: string) => { lines.push({ part, check, pass, measured, machine: uptimeLine() }); console.log(`${pass ? 'PASS' : 'FAIL'}  [${part}] ${check}: ${measured.slice(0, 600)}`); };

  if (want('soak')) {
    const r = await soak(quick ? { minutes: 1, rps: 6, sentences: 30, sampleMs: 30_000, personMs: 20_000, probeMs: 5_000, quiet: true } : { minutes: 60, rps: 8, sentences: 180, sampleMs: 60_000, personMs: 60_000, probeMs: 15_000, notesUntilMin: 5, quiet: true });
    all.soak = r;
    const calls = r.calls as { total: number; errors: number };
    add('soak', 'no leak during or after', r.verdicts.leaks, `${calls.total} calls during, ${(r.after as { calls: number }).calls} after; leaks ${r.leaks + r.chestLeaks}`);
    add('soak', 'no server error or timeout', r.verdicts.errors, `${calls.errors} errors`);
    add('soak', 'the vault afterwards', r.verdicts.vaultAfter, JSON.stringify(r.vaultAfter));
    if (!quick) {
      add('soak', 'memory has no upward trend', r.verdicts.memory, JSON.stringify(r.memory));
      add('soak', 'file descriptors have no upward trend', r.verdicts.fds, JSON.stringify(r.fds));
      add('soak', 'latency drift under 20%', r.verdicts.latencyDrift, JSON.stringify({ first: (r.latency as { allFirst10: unknown }).allFirst10, last: (r.latency as { allLast10: unknown }).allLast10 }));
    }
  }
  if (want('chaos')) {
    const r = await chaos({ cells: quick ? ['deleted', 'logs', 'model'] : ['disk', 'readonly', 'deleted', 'logs', 'clock', 'model'], sentences: quick ? 30 : 60, quiet: true, quick });
    all.chaos = r;
    for (const x of r.rows) add('chaos', x.cell, x.pass, `${x.observed} (expected: ${x.expected})`);
  }
  if (want('concurrency')) {
    const r = await concurrency({ parts: quick ? ['serves'] : ['apps', 'guards', 'serves', 'backup'], apps: 50, trials: quick ? 3 : 20, quiet: true });
    all.concurrency = r;
    for (const x of r.rows) add('concurrency', x.cell, x.pass, x.observed);
  }
  if (want('kill')) {
    const r = await killLoop({ rounds: quick ? 8 : 200, sentences: quick ? 30 : 60, seed: 3, quiet: true });
    all.kill = r;
    add('kill -9', `${r.rounds} kills of serve and Guard`, r.pass, `problems ${r.problemCount}${r.problems.length ? ` (${r.problems.slice(0, 3).join('; ')})` : ''}; leaks ${r.leaks + r.chestLeaks + r.finalLeaks}; ${r.calls} calls; start p50 ${r.startMs.p50} ms`);
  }
  const failed = lines.filter(l => !l.pass);
  console.log(`\n${lines.length - failed.length} of ${lines.length} checks passed in ${Math.round((Date.now() - t0) / 1000)} s (${quick ? 'quick' : 'full'} run); ${uptimeLine()}`);
  const out = arg('--out', '');
  if (out) fs.writeFileSync(out, JSON.stringify({ quick, lines, all }, null, 1));
  process.exit(failed.length ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(2); });
