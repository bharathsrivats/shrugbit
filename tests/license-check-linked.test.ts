// The license gate failed in gate rounds 46, 52 and 53: a frozen copy links node_modules to another install, npm then listed hundreds of
// packages as extraneous, the output overflowed the buffer and the check died before reading a licence. It now reads the production closure
// from the lock file (2026-11-21). This runs the real script in a copy whose node_modules is a link, as the frozen copy's is.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO = path.resolve(import.meta.dirname, '..');

describe('the license check in a copy whose node_modules is a link', () => {
  it('finds the production packages and exits 0', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-license-'));
    try {
      for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(REPO, f), path.join(dir, f));
      fs.mkdirSync(path.join(dir, 'scripts'));
      fs.copyFileSync(path.join(REPO, 'scripts', 'license-check.mjs'), path.join(dir, 'scripts', 'license-check.mjs'));
      fs.symlinkSync(fs.realpathSync(path.join(REPO, 'node_modules')), path.join(dir, 'node_modules'));
      const r = spawnSync(process.execPath, ['scripts/license-check.mjs'], { cwd: dir, encoding: 'utf8', timeout: 120_000 });
      // The licence's own name lives in the legal files only (tests/docs-licence-neutral.test.ts): read it from package.json.
      const licence = (JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { license: string }).license.replace(/-(?:only|or-later)$/, '');
      expect(r.stdout + r.stderr).toContain(` with a license that fits ${licence}.`);
      expect(r.stdout + r.stderr).toMatch(/\d+ production packages; \d+ with a license that fits /);
      expect(Number(/(\d+) production packages/.exec(r.stdout)?.[1] ?? 0)).toBeGreaterThan(30);
      expect(r.status, r.stdout + r.stderr).toBe(0);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }, 180_000);
});
