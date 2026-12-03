/**
 * 2026-12-03 (audit 3, P2): `shrugbit helper locked on` turned the locked-areas switch on with no one at a terminal, unlike the other
 * loosening commands. On now needs a terminal and a typed yes; off never asks. The command itself is run without a terminal too.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { commandHelperLocked, helperLockedOn, setHelperLocked } from '../src/connect/helper.js';

const REPO = path.resolve(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'helper-locked-'));

describe('helper locked on needs a yes at a terminal', () => {
  it('no terminal, or anything but yes, changes nothing; yes turns it on; off never asks', async () => {
    const root = tmp();
    try {
      const asked: string[] = [];
      const ask = (a: string) => async (q: string) => { asked.push(q); return a; };
      expect((await commandHelperLocked(true, { tty: false, ask: ask('yes') }, root)).ok).toBe(false);
      expect(asked).toEqual([]);
      expect(helperLockedOn(root)).toBe(false);
      expect((await commandHelperLocked(true, { tty: true, ask: ask('y') }, root)).ok).toBe(false);
      expect(helperLockedOn(root)).toBe(false);
      expect((await commandHelperLocked(true, { tty: true, ask: ask(' YES ') }, root)).ok).toBe(true);
      expect(helperLockedOn(root)).toBe(true);
      asked.length = 0;
      expect((await commandHelperLocked(false, { tty: false, ask: ask('no') }, root)).ok).toBe(true);
      expect(asked).toEqual([]);
      expect(helperLockedOn(root)).toBe(false);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('the command run with its input from a pipe (no terminal) refuses on, even with yes piped in, and still turns off', () => {
    const home = tmp();
    try {
      const run = (word: string, input: string) => spawnSync(path.join(REPO, 'node_modules', '.bin', 'tsx'), [path.join(REPO, 'src/index.ts'), 'helper', 'locked', word], { env: { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR, SHRUGBIT_HOME: home, NODE_NO_WARNINGS: '1' }, input, encoding: 'utf8', timeout: 60_000 });
      const on = run('on', 'yes\n');
      expect(on.status, on.stderr).toBe(1);
      expect(on.stderr).toMatch(/needs your yes at a terminal/);
      expect(helperLockedOn(home)).toBe(false);
      setHelperLocked(true, home);
      const off = run('off', '');
      expect(off.status, off.stderr).toBe(0);
      expect(helperLockedOn(home)).toBe(false);
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  }, 120_000);
});
