/**
 * Benchmark Book, performance: how long `shrugbit serve` takes from the start of the process to its first healthy answer (/healthz),
 * on a fresh empty practice vault, repeated. Ports 4890 and 4891 (and 4892 and 4893 on later runs), never any other. Nothing leaves the computer.
 *   npx tsx scripts/bench-book-startup.ts [--runs 5]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
const runs = Number((process.argv[process.argv.indexOf('--runs') + 1]) || 5);
const REPO = path.resolve(import.meta.dirname, '..');
const q = (xs: number[], p: number) => xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
const times: number[] = [];
for (let i = 0; i < runs; i++) {
  const port = 4890 + (i % 5) * 2;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-startup-'));
  const t0 = performance.now();
  const p = spawn(path.join(REPO, 'node_modules/.bin/tsx'), ['src/index.ts', 'serve', String(port), '--mcp-port', String(port + 1)], { cwd: REPO, env: { ...process.env, SHRUGBIT_HOME: home, SHRUGBIT_PRACTICE: '1' }, stdio: 'ignore' });
  let ms = NaN;
  while (performance.now() - t0 < 60000) {
    try { const r = await fetch(`http://127.0.0.1:${port}/healthz`); if (r.ok) { ms = performance.now() - t0; break; } } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 50));
  }
  p.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 1500));
  if (!p.killed || p.exitCode === null) p.kill('SIGKILL');
  fs.rmSync(home, { recursive: true, force: true });
  console.log(`run ${i + 1}: ${Number.isNaN(ms) ? 'no healthy answer in 60 s' : `${ms.toFixed(0)} ms`} (port ${port})`);
  if (!Number.isNaN(ms)) times.push(ms);
}
console.log(`start to first healthy answer, ${times.length} of ${runs} runs: p50 ${times.length ? q(times, 0.5).toFixed(0) : 'n/a'} ms, max ${times.length ? Math.max(...times).toFixed(0) : 'n/a'} ms, first (cold disk cache) ${times.length ? times[0].toFixed(0) : 'n/a'} ms`);
process.exit(0);
