// A script finds its own file with fileURLToPath(import.meta.url), never with new URL(import.meta.url).pathname: the pathname
// keeps a space as "%20", so in a folder with a space a "run me when called directly" check was false and the script did
// nothing. Found 2026-11-19 from gate rounds 46 and 49 ("reproducible": two builds of one commit differed): scripts/export-filter.mjs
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

  it('the export filter, run as a command from a folder with a space and a comma, rewrites the locked header and its hash', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit paths, a b-'));
    made.push(base);
    const out = path.join(base, 'exported copy');
    fs.mkdirSync(path.join(base, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(out, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(out, 'bench', 'sets'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'scripts/export-filter.mjs'), path.join(base, 'scripts/export-filter.mjs'));
    fs.copyFileSync(path.join(ROOT, 'scripts/bench-profile-intents-v4.ts'), path.join(out, 'scripts/bench-profile-intents-v4.ts'));
    fs.copyFileSync(path.join(ROOT, 'bench/sets/profile-v4.sha256'), path.join(out, 'bench/sets/profile-v4.sha256'));
    const before = fs.readFileSync(path.join(out, 'scripts/bench-profile-intents-v4.ts'), 'utf8');
    expect(before).toMatch(/One labell?er \((?!an AI agent)[^)]+\)/);
    const r = spawnSync(process.execPath, ['scripts/export-filter.mjs', 'exported copy'], { cwd: base, encoding: 'utf8' });
    expect(r.status).toBe(0);
    const after = fs.readFileSync(path.join(out, 'scripts/bench-profile-intents-v4.ts'));
    expect(after.toString('utf8')).toContain('One labeller (an AI agent)');
    const hash = fs.readFileSync(path.join(out, 'bench/sets/profile-v4.sha256'), 'utf8');
    expect(hash.split(/\s+/)[0]).toBe(crypto.createHash('sha256').update(after).digest('hex'));
  });
});
