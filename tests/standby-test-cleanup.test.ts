// The standby test file removes the temp folders its worlds make (F8, army round 1, 2026-11-21; R1-T4). Each test builds a Mac vault and
// a server folder; nothing removed them, so every run left thirteen or more of each in the temp folder. Graded by running a slice of
// that file in its own process with its own TMPDIR and listing what is left there afterwards. Made-up data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO = path.join(import.meta.dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('tests/standby.test.ts leaves no world folder behind (F8)', () => {
  it('after a slice of the file runs in its own process, the temp folder holds no shrugbit-standby-* folder', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-cleanup-probe-')); made.push(tmp);
    // The suite's own setup removes the whole run's temp folder at the end (tests/helpers/global-setup.ts), which would hide a leak
    // here: this probe runs the file with a config that has no global setup, so only the file's own cleanup is measured.
    const cfg = path.join(tmp, 'vitest.probe.config.mjs');
    fs.writeFileSync(cfg, "export default { test: { include: ['tests/standby.test.ts'], testTimeout: 30000, hookTimeout: 120000 } };\n");
    const r = spawnSync(process.execPath, [path.join(REPO, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--config', cfg, '--root', REPO, 'tests/standby.test.ts', '-t', 'the planted fact is in it|ask is refused|removing a standby connection', '--maxWorkers=1', '--minWorkers=1'], { cwd: REPO, env: { ...process.env, TMPDIR: tmp }, encoding: 'utf8', timeout: 600_000 });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout + r.stderr).toMatch(/3 passed/); // the control: worlds really were built and used
    expect(fs.readdirSync(tmp).filter(n => n.startsWith('shrugbit-standby-'))).toEqual([]);
    expect(r.stdout + r.stderr).not.toMatch(/shrugbit-testrun-/); // the control: the suite's own setup was really out of the way
  }, 700_000);
});
