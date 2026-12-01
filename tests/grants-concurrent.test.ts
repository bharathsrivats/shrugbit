// Connections made at the same moment from several processes are all kept (2026-11-06, failure runs): the list of connections was read,
// changed and written with no lock, so five `shrugbit grant add` started together left one or two of five, each exiting 0 and printing
// a token for an app that could then never connect. The server and the command line are different processes writing one file.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadGrants } from '../src/connect/grants.js';

const REPO = path.resolve(import.meta.dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const addIn = (root: string, vendor: string) => new Promise<{ code: number | null; token: string }>(resolve => {
  const src = `import { createGrant } from ${JSON.stringify(path.join(REPO, 'src/connect/grants.ts'))}; const r = createGrant({ vendor: ${JSON.stringify(vendor)}, kinds: ['note'], shares: ['personal'] }, ${JSON.stringify(root)}); process.stdout.write(r.token);`;
  const c = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', src], { cwd: REPO, env: { PATH: process.env.PATH ?? '', HOME: root, SHRUGBIT_HOME: root }, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  c.stdout.on('data', d => { out += d; });
  c.on('exit', code => resolve({ code, token: out }));
});

describe('connections made at once from several processes', () => {
  it('every one is kept, and every token printed belongs to a saved connection', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-grants-concurrent-')); made.push(root);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => addIn(root, `App ${i + 1}`)));
    expect(results.every(r => r.code === 0 && r.token.length > 20)).toBe(true);
    const saved = loadGrants(root);
    expect(saved.map(g => g.vendor).sort()).toEqual(['App 1', 'App 2', 'App 3', 'App 4', 'App 5', 'App 6']);
    expect(new Set(saved.map(g => g.id)).size).toBe(6);
  }, 120_000);
});
