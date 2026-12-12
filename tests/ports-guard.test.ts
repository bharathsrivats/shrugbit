import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { BLOCK_COUNT, BLOCK_SIZE, PORT_RANGE_START, STRIDE, blockFor, currentWorkerId, freePort } from './helpers/ports.js';

/**
 * Ports for tests. A helper that binds port 0, reads the port and closes it lets another test file take that port
 * before the first server binds; CI run 47191687294 failed that way ("expected 404 to be 200"). Every test gets its port from
 * tests/helpers/ports.ts, where each vitest worker owns a block no other worker is handed.
 */
const TESTS = path.resolve(__dirname);
const HELPERS = new Set(['helpers/ports.ts']);

function testFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'fixtures') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) testFiles(p, out);
    else if (/\.(m?ts)$/.test(e.name)) out.push(p);
  }
  return out;
}

// Bind to port 0, read the port from address, close the server: the pick-and-close shape, however it is spelled.
const PICK_AND_CLOSE = /listen\(\s*0\b[^;]{0,80}=>\s*\{\s*const \w+ = [^;]{0,120}\.address\(\)[^;]{0,80};\s*\w+\.close\(/;
// A local port helper of any kind: the one helper is imported, never defined.
const OWN_HELPER = /(?:function\s+freePort\b|(?:const|let|var)\s+freePort\b)/;

describe('one port helper for every test', () => {
  const files = testFiles(TESTS).map(f => ({ f, rel: path.relative(TESTS, f).split(path.sep).join('/') }));

  it('scans the whole tests folder', () => { expect(files.length).toBeGreaterThan(100); });

  it('no test file picks a port by binding port 0 and closing', () => {
    const bad = files.filter(({ f, rel }) => !HELPERS.has(rel) && rel !== 'ports-guard.test.ts' && PICK_AND_CLOSE.test(fs.readFileSync(f, 'utf8'))).map(x => x.rel);
    expect(bad, 'use freePort from tests/helpers/ports.ts').toEqual([]);
  });

  it('no test file defines its own freePort', () => {
    const bad = files.filter(({ f, rel }) => !HELPERS.has(rel) && rel !== 'ports-guard.test.ts' && OWN_HELPER.test(fs.readFileSync(f, 'utf8'))).map(x => x.rel);
    expect(bad, 'import freePort from tests/helpers/ports.ts').toEqual([]);
  });

  it('the patterns do catch the old definitions', () => {
    const old = "const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });";
    expect(PICK_AND_CLOSE.test(old)).toBe(true);
    expect(OWN_HELPER.test(old)).toBe(true);
    expect(PICK_AND_CLOSE.test("await new Promise<void>(r => entry.listen(0, '127.0.0.1', () => r()));")).toBe(false);
  });
});

describe('worker port blocks', () => {
  const blocks = Array.from({ length: BLOCK_COUNT }, (_, i) => blockFor(i + 1));

  it('no two workers share a port, and every block sits inside 20000 to 32767', () => {
    for (let i = 0; i < blocks.length; i++) {
      expect(blocks[i]!.last - blocks[i]!.first + 1).toBe(BLOCK_SIZE);
      expect(blocks[i]!.first).toBeGreaterThanOrEqual(PORT_RANGE_START);
      expect(blocks[i]!.last).toBeLessThan(32768);
      if (i > 0) expect(blocks[i]!.first).toBeGreaterThan(blocks[i - 1]!.last);
    }
  });

  it('no block touches a port the person\'s own Shrugbit or its demo uses', () => {
    const reserved = [3456, 3470, 3471, 3472, 8771, 4800, 4801];
    for (const b of blocks) {
      for (const r of reserved) expect(r >= b.first && r <= b.last).toBe(false);
      expect(b.first >= 47000 && b.first < 48000).toBe(false);
    }
  });

  it('a worker number outside the blocks gets none', () => {
    expect(() => blockFor(0)).toThrow();
    expect(() => blockFor(BLOCK_COUNT + 1)).toThrow();
  });

  it('the worker number comes from the pool id, then the worker id', () => {
    expect(currentWorkerId({ VITEST_POOL_ID: '7', VITEST_WORKER_ID: '3' }, 1)).toBe(7);
    expect(currentWorkerId({ VITEST_WORKER_ID: '3' }, 1)).toBe(3);
    expect(currentWorkerId({}, 130)).toBeGreaterThanOrEqual(1);
  });

  it('this worker is handed distinct ports from its own block, spaced so port + 1 stays free', async () => {
    const mine = blockFor(currentWorkerId());
    const got: number[] = [];
    for (let i = 0; i < 20; i++) got.push(await freePort());
    expect(new Set(got).size).toBe(got.length);
    for (const p of got) {
      expect(p).toBeGreaterThanOrEqual(mine.first);
      expect(p + 1).toBeLessThanOrEqual(mine.last);
      expect((p - mine.first) % STRIDE).toBe(0);
    }
  });
});
