/**
 * Is it the antivirus? Opens of a log just changed against opens of a log left alone, while the CPU time of every
 * process on the machine is read before and after from `ps`. The process whose CPU time grows with the changed opens
 * (and not with the unchanged ones) is the one doing the work. Also times the tamper-evident log's lock and append.
 *
 * Usage: node --import tsx scripts/stress/scan-attribution.ts [--kb 780] [--n 400]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cleanup, machine, median, runDir, uptimeLine } from './lib.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const KB = Number(arg('--kb', '780'));
const N = Number(arg('--n', '400'));
const base = runDir('scan-attribution');

function cpuByProcess(): Map<string, number> {
  const out = execFileSync('ps', ['-axo', 'pid=,time=,comm='], { encoding: 'utf8', maxBuffer: 1 << 24 });
  const m = new Map<string, number>();
  for (const l of out.split('\n')) {
    const x = /^\s*(\d+)\s+(\d+):(\d+)\.(\d+)\s+(.*)$/.exec(l);
    if (!x) continue;
    m.set(`${x[1]} ${path.basename(x[5])}`, Number(x[2]) * 60 + Number(x[3]) + Number(`0.${x[4]}`));
  }
  return m;
}
const top = (a: Map<string, number>, b: Map<string, number>) => [...b].map(([k, v]) => [k, +(v - (a.get(k) ?? v)).toFixed(2)] as const).filter(([, d]) => d > 0.05).sort((x, y) => y[1] - x[1]).slice(0, 5);

async function main() {
  console.log(`machine: ${uptimeLine()}`);
  const line = `${'{"grantId":"g_0123456789ab","vendor":"Everything shareable","surface":"mcp-http","action":"search","ids":["n_a1b2"],"bytes":4123,"outcome":"ok"}'}\n`;
  const file = path.join(base, 'access-log.jsonl');
  fs.writeFileSync(file, line.repeat(Math.ceil(KB * 1024 / line.length)), { mode: 0o600 });
  // 1. Opens of a log that changed just before each open.
  let c0 = cpuByProcess();
  const changed: number[] = [];
  for (let i = 0; i < N; i++) {
    const fd = fs.openSync(file, 'a'); fs.writeSync(fd, line); fs.closeSync(fd);
    const t = performance.now(); fs.closeSync(fs.openSync(file, 'r')); changed.push(performance.now() - t);
  }
  let c1 = cpuByProcess();
  console.log(JSON.stringify({ cell: `open after a change, ${N} times, ${KB} KB log`, openP50ms: median(changed), cpuSecondsByProcess: top(c0, c1), ...machine() }));
  // 2. The same number of opens of a log left alone.
  c0 = cpuByProcess();
  const unchanged: number[] = [];
  for (let i = 0; i < N; i++) { const t = performance.now(); fs.closeSync(fs.openSync(file, 'r')); unchanged.push(performance.now() - t); }
  c1 = cpuByProcess();
  console.log(JSON.stringify({ cell: `open with no change, ${N} times`, openP50ms: median(unchanged), cpuSecondsByProcess: top(c0, c1), ...machine() }));
  // 3. The tamper-evident log: one entry, with its lock, on a log of the same size.
  const { appendChained } = await import('../../src/sentinel/chain.js');
  const { withFileLock } = await import('../../src/sentinel/chain.js');
  const chainFile = path.join(base, 'sentinel', 'egress.jsonl');
  fs.mkdirSync(path.dirname(chainFile), { recursive: true });
  for (let i = 0; i < 2000; i++) appendChained(chainFile, 'stress', { i, pad: 'x'.repeat(300) });
  const lockOnly: number[] = [], chained: number[] = [];
  for (let i = 0; i < N / 2; i++) { let t = performance.now(); withFileLock(`${chainFile}.lock`, () => 0); lockOnly.push(performance.now() - t); t = performance.now(); appendChained(chainFile, 'stress', { i }); chained.push(performance.now() - t); }
  console.log(JSON.stringify({ cell: `tamper-evident log, ${Math.round(fs.statSync(chainFile).size / 1024)} KB`, lockOnlyP50ms: median(lockOnly), appendChainedP50ms: median(chained), ...machine() }));
}

main().then(() => cleanup(base)).catch(e => { console.error(e); cleanup(base); process.exit(1); });
