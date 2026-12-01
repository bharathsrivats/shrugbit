// The determinism matrix has two layouts of the same levels (scripts/determinism-matrix.sh): a covering one (several levels
// per cell) and one factor at a time. Neither may quietly lose a level: every level is named once, as a variable, and both
// layouts must use every one of them.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts/determinism-matrix.sh');
const text = fs.readFileSync(SCRIPT, 'utf8');
const levels = [...text.matchAll(/^((?:TZ|LOCALE|FILES|ORDER|ONE)_[A-Z0-9_]+)=/gm)].map(m => m[1]);
const split = text.indexOf('if [ "$MODE" = one-at-a-time ]');
const end = text.indexOf('\nfi\n', split);
const oneAtATime = text.slice(split, end);
const covering = text.slice(end);

describe('the determinism matrix', () => {
  it('names six time zones, the German locale, three file orders, two test orders and one worker', () => {
    expect(levels.filter(l => l.startsWith('TZ_')).length).toBe(6);
    expect(levels.filter(l => l.startsWith('FILES_')).length).toBe(3);
    expect(levels.filter(l => l.startsWith('ORDER_')).length).toBe(2);
    expect(levels).toContain('LOCALE_DE');
    expect(levels).toContain('ONE_WORKER');
  });
  it('runs every level in a cell of its own in both layouts (in a cell, not only in the lines that explain a failure)', () => {
    const cells = (part: string) => part.split('\n').filter(l => /^\s*(?:cell |for z in |set -- )/.test(l)).join('\n');
    for (const l of levels) {
      expect(cells(covering), `covering layout: ${l}`).toContain('$' + l);
      expect(cells(oneAtATime), `one at a time: ${l}`).toContain('$' + l);
    }
  });
  it('both layouts start and end with a plain run, and the script is valid shell', () => {
    for (const part of [covering, oneAtATime]) {
      expect(part).toMatch(/cell default-1 \$V\n/);
      expect(part).toMatch(/cell default-2 \$V\n/);
    }
    expect(spawnSync('sh', ['-n', SCRIPT]).status).toBe(0);
  });
  it('a failed covering cell is run again one level at a time, and the summary names the level that breaks it', () => {
    // Stand-ins for npx and node: a run fails exactly when the time zone is UTC, and names the file that "failed".
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-matrix-'));
    const stub = '#!/bin/sh\nif [ "${TZ:-}" = UTC ]; then echo " FAIL  tests/made-up.test.ts > a test"; echo "      Tests  1 failed | 2 passed (3)"; exit 1; fi\necho "      Tests  3 passed (3)"; exit 0\n';
    for (const n of ['npx', 'node']) fs.writeFileSync(path.join(dir, n), stub, { mode: 0o755 });
    const out = path.join(dir, 'out');
    // The stand-in fails exactly when TZ is UTC, so the test must not inherit its own: the real matrix runs this file with TZ=UTC in one cell, and
    // "default" then failed too (round 49, 2026-11-19). A zone the stand-in never fails on is set for both runs.
    const base = { ...process.env, TZ: 'Pacific/Honolulu', PATH: `${dir}:/usr/bin:/bin` };
    const r = spawnSync('sh', [SCRIPT, out], { env: base, encoding: 'utf8' });
    const summary = fs.readFileSync(path.join(out, 'summary.txt'), 'utf8');
    expect(r.status).toBe(1);
    const lines = summary.split('\n');
    expect(lines.filter(l => /^\S/.test(l)).length).toBe(8);
    expect(lines.filter(l => /^\S.* FAIL /.test(l)).map(l => l.split(/\s+/)[0])).toEqual(['tz-utc+locale-de+files-shuffled-1234']);
    expect(summary).toMatch(/^ {4}default\s+pass /m);
    expect(summary).toMatch(/^ {4}tz-utc\s+FAIL /m);
    expect(summary).toMatch(/^ {4}locale-de\s+pass /m);
    // One factor at a time: 15 cells, the same one failing level.
    const out2 = path.join(dir, 'out2');
    const r2 = spawnSync('sh', [SCRIPT, out2, '--one-at-a-time'], { env: base, encoding: 'utf8' });
    const s2 = fs.readFileSync(path.join(out2, 'summary.txt'), 'utf8').split('\n').filter(Boolean);
    expect(r2.status).toBe(1);
    expect(s2.length).toBe(15);
    expect(s2.filter(l => / FAIL /.test(l)).map(l => l.split(/\s+/)[0])).toEqual(['tz-utc']);
  });
});
