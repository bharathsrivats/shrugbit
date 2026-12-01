/**
 * Turning encryption off (and on) killed at every write, both directions (2026-11-26, audit lens "rest", three P1s). Before the
 * journal, a stop part-way left vault.json saying "encrypted, ready" over plain notes, Iron Chest values and logs (also after Lock),
 * a retry emptied the access and egress logs, and a stop after the decisions journal was written plain left a vault that could
 * never finish and could not read any "keep private". For every crash point this checks: the vault never says "encrypted, ready"
 * while a made-up secret is plain on disk (at start, after unlock, after Lock); one unlock brings back every note, log line,
 * decision, chest value and connection; a retry of "turn off" then finishes with nothing lost and no sealed file left.
 * Made-up data only, in a temporary folder; each crash is a real SIGKILL of a child process (SHRUGBIT_FAILPOINT).
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO = path.join(import.meta.dirname, '..');
const HELPER = path.join(REPO, 'tests', 'helpers', 'decrypt-crash-child.ts');
const run = (mode: string, root: string, failpoint?: string) => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', HELPER, mode, root], {
    cwd: REPO, encoding: 'utf8', timeout: 120_000, env: { ...process.env, SHRUGBIT_FAILPOINT: failpoint ?? '' },
  });
  const line = r.stdout.split('\n').find(l => l.startsWith('RESULT '));
  return { killed: r.signal === 'SIGKILL' || r.status === 137, status: r.status, out: line ? JSON.parse(line.slice(7)) : null, err: r.stderr };
};
const copyVault = (from: string, to: string) => { fs.cpSync(from, to, { recursive: true }); fs.copyFileSync(`${from}.token`, `${to}.token`); };

type Snap = Record<string, unknown>;
function checkAfterCrash(root: string, seed: Snap, label: string): void {
  const c = run('check', root);
  expect(c.out, `${label}: check ran (${c.err.slice(-400)})`).not.toBeNull();
  const { atStart, unlocked, afterUnlock, afterLock, afterRetry } = c.out;
  // Never a state that claims more protection than the disk has.
  if (atStart.encrypted && atStart.state === 'ready') expect(atStart.plain, `${label}: says encrypted+ready at start`).toEqual([]);
  if (!atStart.encrypted) expect(atStart.sbe, `${label}: says plain at start`).toEqual([]);
  expect(unlocked, label).toBe(true);
  expect(afterUnlock.snap, `${label}: nothing lost after unlock`).toEqual(seed);
  if (afterUnlock.encrypted) { expect(afterUnlock.state, label).toBe('ready'); expect(afterUnlock.plain, `${label}: plain after unlock`).toEqual([]); }
  else expect(afterUnlock.sbe, label).toEqual([]);
  if (afterLock.encrypted) expect(afterLock.plain, `${label}: plain after Lock`).toEqual([]);
  expect(afterRetry.encrypted, `${label}: retry finished (${JSON.stringify(afterRetry.retry)})`).toBe(false);
  expect(afterRetry.sbe, label).toEqual([]);
  expect(afterRetry.snap, `${label}: nothing lost after retry`).toEqual(seed);
}

describe('turning encryption off or on, killed at every write', () => {
  it('every crash point in both directions leaves an honest, whole vault that finishes on retry', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-deccrash-'));
    const seedRoot = path.join(base, 'seed');
    fs.mkdirSync(seedRoot);
    const s = run('seed', seedRoot);
    expect(s.out, s.err.slice(-400)).not.toBeNull();
    const seed = s.out.snap as Snap;
    expect(seed).toMatchObject({ notes: 4, access: 5, egress: 3, damaged: null, chest: true, auth: true });
    // The plain baseline for the other direction.
    const plainRoot = path.join(base, 'plain');
    copyVault(seedRoot, plainRoot);
    expect(run('decrypt', plainRoot).out?.r?.files).toBeGreaterThan(0);

    const cells: string[] = [];
    for (const [mode, from] of [['decrypt', seedRoot], ['encrypt', plainRoot]] as const) {
      for (const fp of ['write:before-rename', 'write:after-rename']) {
        for (let n = 1; n < 200; n++) {
          const root = path.join(base, `${mode}-${fp.replace(/\W/g, '')}-${n}`);
          copyVault(from, root);
          const r = run(mode, root, `${fp}:${n}`);
          if (!r.killed) { expect(r.status, `${mode} ${fp}:${n} ${r.err.slice(-300)}`).toBe(0); fs.rmSync(root, { recursive: true, force: true }); break; }
          cells.push(`${mode} ${fp}:${n}`);
          checkAfterCrash(root, seed, `${mode} ${fp}:${n}`);
          fs.rmSync(root, { recursive: true, force: true });
        }
      }
    }
    // The matrix really covered every step: each direction and failpoint was killed several times.
    for (const prefix of ['decrypt write:before', 'decrypt write:after', 'encrypt write:before', 'encrypt write:after']) {
      expect(cells.filter(c => c.startsWith(prefix)).length, prefix).toBeGreaterThan(5);
    }
    fs.rmSync(base, { recursive: true, force: true });
  }, 900_000);
});
