// `shrugbit open` when no Shrugbit has started with the vault it looks in (2026-10-20): it said "Shrugbit has not started here yet"
// while the demo ran with its own folder, so a person running the demo was told it was not running. It now names the folder it checked
// and the demo's own command, and still opens nothing.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

describe('shrugbit open, with no Shrugbit started for that vault', () => {
  it('names the folder it looked in and how to open the demo, and fails', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-open-'));
    const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'open', '3999', '--print'], { env: { ...process.env, SHRUGBIT_HOME: home }, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stdout).not.toMatch(/open\?k=/);
    expect(r.stderr).toContain(home);
    expect(r.stderr).toContain('shrugbit demo');
    fs.rmSync(home, { recursive: true, force: true });
  }, 30_000);
});
