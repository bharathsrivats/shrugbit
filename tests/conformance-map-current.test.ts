import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

// The conformance map (docs/conformance.json) names, for every rule in docs/SPEC.md, the sentence it quotes, the test that
// enforces it and the exact code text its mutation edits. When the code or the specification moves, those names go stale and
// the conformance gate failed only at release time: rounds 46, 52 and 53 (2026-11-21), the third time the same defect came
// back. This runs the same check inside the ordinary suite, so a change that makes the map stale fails here, the day it is made.
describe('the conformance map still matches the specification and the code', () => {
  it('every quoted sentence, named test and mutation text still exists (conformance.ts --strict)', () => {
    const root = path.resolve(__dirname, '..');
    let out = '', code = 0;
    try {
      out = execFileSync(process.execPath, [path.join(root, 'node_modules/tsx/dist/cli.mjs'), 'scripts/conformance.ts', '--strict'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
    } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      code = err.status ?? 1; out = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    }
    expect(code, out).toBe(0);
    expect(out).toMatch(/Untested: none/);
  }, 90_000);
});
