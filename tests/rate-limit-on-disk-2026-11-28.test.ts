// Audit G2-2 (2026-11-28): the 600 calls an hour and 120 asks an hour were counted in memory, so a restart (or the
// second door) gave a connection a fresh count. Now the count is a file per connection, under the file lock, and a file
// that cannot be read refuses the call. Each cell fails on the code before (a460c7b).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ensureHome } from '../src/home.js';
import { ASKS_PER_HOUR, resetRateLimits, withinAskRate, withinRate } from '../src/connect/mcp.js';

const REPO = path.resolve(__dirname, '..');
const roots: string[] = [];
const tmp = (tag: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-rate-${tag}-`)); roots.push(r); return r; };
afterAll(() => { resetRateLimits(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

function process1(root: string, name: string, kind: 'calls' | 'asks', n: number): Promise<number> {
  const file = path.join(root, `${name}.mts`);
  fs.writeFileSync(file, `import { withinRate, withinAskRate } from ${JSON.stringify(path.join(REPO, 'src', 'connect', 'mcp.ts'))};
const f = process.env.KIND === 'asks' ? withinAskRate : withinRate;
let ok = 0;
for (let i = 0; i < Number(process.env.N); i++) if (f('g_same', undefined, process.env.ROOT)) ok++;
process.stdout.write(String(ok));`);
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', 'tsx', file], { env: { ...process.env, ROOT: root, KIND: kind, N: String(n) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => code === 0 ? resolve(Number(out)) : reject(new Error(err || `exit ${code}`)));
  });
}

describe('the hourly limits are kept on disk, per connection', () => {
  it('two processes on one connection together get at most 600 calls', async () => {
    const root = tmp('calls'); ensureHome(root);
    const [a, b] = await Promise.all([process1(root, 'a', 'calls', 400), process1(root, 'b', 'calls', 400)]);
    expect(a + b).toBeLessThanOrEqual(600);
    expect(a + b).toBeGreaterThan(400);   // they did count: more than one alone could have been given
    // A third process, started later, finds the count full.
    expect(await process1(root, 'c', 'calls', 50)).toBe(0);
  }, 120_000);

  it('two processes on one connection together get at most 120 asks', async () => {
    const root = tmp('asks'); ensureHome(root);
    const [a, b] = await Promise.all([process1(root, 'a', 'asks', 80), process1(root, 'b', 'asks', 80)]);
    expect(a + b).toBeLessThanOrEqual(ASKS_PER_HOUR);
    expect(a + b).toBeGreaterThan(80);
    expect(await process1(root, 'c', 'asks', 10)).toBe(0);
  }, 120_000);

  it('a count that cannot be read refuses the call, never starts again from zero', () => {
    const root = tmp('bad'); ensureHome(root);
    expect(withinRate('g_bad', Date.now(), root)).toBe(true);
    expect(withinAskRate('g_bad', Date.now(), root)).toBe(true);
    const dir = path.join(root, 'guard');
    const files = fs.readdirSync(dir).filter(n => /^rate-.*\.json$/.test(n));
    expect(files.length).toBe(1);
    fs.writeFileSync(path.join(dir, files[0]), '{ not json');
    expect(withinRate('g_bad', Date.now(), root)).toBe(false);
    expect(withinAskRate('g_bad', Date.now(), root)).toBe(false);
    // A count that parses but is not one of ours is refused too.
    fs.writeFileSync(path.join(dir, files[0]), JSON.stringify({ grant: 'someone-else', calls: [], asks: [] }));
    expect(withinRate('g_bad', Date.now(), root)).toBe(false);
    // Other connections are not affected.
    expect(withinRate('g_other', Date.now(), root)).toBe(true);
  });

  it('resetRateLimits clears the counts a process made', () => {
    const root = tmp('reset'); ensureHome(root);
    for (let i = 0; i < 600; i++) withinRate('g_r', Date.now(), root);
    expect(withinRate('g_r', Date.now(), root)).toBe(false);
    resetRateLimits();
    expect(withinRate('g_r', Date.now(), root)).toBe(true);
  });
});
