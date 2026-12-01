// The stress, soak and chaos harness (scripts/stress/run-all.ts --quick, about 5 minutes) as a test, for the release gates.
// Heavy (real serve, stdio and Guard processes; kill -9; a forced full model hang), so it runs only when asked:
//   SHRUGBIT_STRESS=1 npx vitest run tests/stress-quick.test.ts
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

describe.runIf(process.env.SHRUGBIT_STRESS)('stress, soak and chaos (quick)', () => {
  it('every check passes: no leak, no unlogged read, fail-closed under damage, one server per vault', () => {
    const repo = path.resolve(__dirname, '..');
    const r = spawnSync(process.execPath, ['--import', 'tsx', path.join(repo, 'scripts', 'stress', 'run-all.ts'), '--quick'], { cwd: repo, encoding: 'utf8', timeout: 15 * 60_000, env: { ...process.env, TMPDIR: process.env.SHRUGBIT_STRESS_BASE ?? process.env.TMPDIR } });
    const failed = (r.stdout ?? '').split('\n').filter(l => l.startsWith('FAIL'));
    expect(failed, r.stdout?.slice(-4000) ?? String(r.error)).toEqual([]);
    expect(r.status).toBe(0);
  }, 16 * 60_000);
});
