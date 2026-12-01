// Two processes appending to one connection's slice lose nothing (2026-11-28, audit G2-1). The append read the slice, built the new text
// and committed with no lock, so two Shrugbit processes (the window and the phone door) each read the same version and one append
// replaced the other, both answering "Saved": 2 x 50 appends left about half. Now read, check and commit run under one lock.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { readSlice, sliceVersions } from '../src/connect/slices.js';

const REPO = path.resolve(import.meta.dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const worker = (root: string, id: string, who: string, n: number) => new Promise<{ code: number | null; out: string }>(resolve => {
  const src = `import { loadGrants } from ${JSON.stringify(path.join(REPO, 'src/connect/grants.ts'))}; import { appendSlice } from ${JSON.stringify(path.join(REPO, 'src/connect/slices.ts'))};
const g = loadGrants(${JSON.stringify(root)}).find(x => x.id === ${JSON.stringify(id)}); let ok = 0;
for (let i = 0; i < ${n}; i++) { appendSlice(g, ${JSON.stringify(who)} + '-line-' + i, ${JSON.stringify(root)}); ok++; }
process.stdout.write(String(ok));`;
  const c = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', src], { cwd: REPO, env: { PATH: process.env.PATH ?? '', HOME: root, SHRUGBIT_HOME: root }, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  c.stdout.on('data', d => { out += d; });
  c.on('exit', code => resolve({ code, out }));
});

describe('a slice written by two processes at once', () => {
  it('2 processes x 50 appends leave 100 lines, 100 versions, every one the app was told "Saved" for', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-slice-2proc-')); made.push(root);
    const { grant } = createGrant({ vendor: 'MadeUpApp', kinds: ['note'], shares: ['personal'], allowSlice: true }, root);
    expect(loadGrants(root).some(g => g.id === grant.id)).toBe(true);
    const [a, b] = await Promise.all([worker(root, grant.id, 'A', 50), worker(root, grant.id, 'B', 50)]);
    expect([a.code, a.out, b.code, b.out]).toEqual([0, '50', 0, '50']);
    const lines = readSlice(grant.id, root)!.content.split('\n').filter(Boolean);
    expect(lines.length).toBe(100);
    expect(new Set(lines).size).toBe(100);
    expect(sliceVersions(grant.id, root).length).toBe(100);
  }, 120_000);
});
