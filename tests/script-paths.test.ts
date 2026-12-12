// A script finds its own file with fileURLToPath(import.meta.url), never with new URL(import.meta.url).pathname: the pathname
// keeps a space as "%20", so in a folder with a space a "run me when called directly" check was false and the script did
// nothing. Found 2026-11-19 from a full-suite run ("reproducible": two builds of one commit differed): scripts/export-filter.mjs
// silently skipped its rewrite when the copy sat in "second copy, deeper", so the release archive kept the labeller's name in a
// locked file's header and a hash that no longer matched; 20 more scripts (gate tools among them) found their folder wrongly.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('scripts find their own file in a folder with a space', () => {
  it('no script or source file uses new URL(import.meta.url).pathname', () => {
    const tracked = execFileSync('git', ['ls-files', 'scripts', 'src'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(f => /\.(m?[jt]s|mts|cts)$/.test(f));
    const offenders = tracked.filter(f => fs.readFileSync(path.join(ROOT, f), 'utf8').includes('new URL(import.meta.url).pathname'));
    expect(tracked.length).toBeGreaterThan(50);
    expect(offenders).toEqual([]);
  });
});
