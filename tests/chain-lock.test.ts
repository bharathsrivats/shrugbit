// The log's cross-process lock: a lock left by a process that stopped mid-way is taken over, so the log is never stuck.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { appendChained, readChain } from '../src/sentinel/chain.js';

describe('the log lock', () => {
  it('a stale lock (a crashed process) is taken over; the entry is written and the chain verifies', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chain-lock-'));
    const file = path.join(dir, 'egress.jsonl');
    appendChained(file, 'test', { n: 1 });
    fs.writeFileSync(`${file}.lock`, '');
    const old = (Date.now() - 20_000) / 1000;
    fs.utimesSync(`${file}.lock`, old, old);
    appendChained(file, 'test', { n: 2 });
    const c = readChain(file);
    expect(c.ok).toBe(true);
    expect(c.entries.map(e => e.seq)).toEqual([1, 2]);
    expect(fs.existsSync(`${file}.lock`)).toBe(false);
  });

  it('a fresh lock whose process has ended (killed mid-append) is taken over at once, not after seconds', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chain-dead-'));
    const file = path.join(dir, 'egress.jsonl');
    appendChained(file, 'test', { n: 1 });
    const gone = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
    fs.writeFileSync(`${file}.lock`, gone);
    const t0 = Date.now();
    appendChained(file, 'test', { n: 2 });
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(readChain(file).ok).toBe(true);
  });

  it('six processes appending at once: every entry is written once, numbered once, and the chain verifies', async () => {
    // Before 2026-10-03 a lock released between a waiter's two looks counted as stale, and the waiter removed whichever lock
    // was there by then: 53 duplicate entry numbers in 1,200 appends. A writer that waits past 5 s on an overloaded machine
    // refuses ("the log is busy"): safe; the writer tries again, as a person would, so all 600 must land. Until gate round 11
    // (2026-10-10, UTC+14 cell, load above 50) a refused writer stopped and the test asked only for more than 300: 203 got
    // through while every entry was still written once and numbered once. Any other error, a duplicate or a gap fails.
    const REPO = path.resolve(__dirname, '..');
    for (let round = 0; round < 3; round++) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chain-race-'));
      const file = path.join(dir, 'egress.jsonl');
      const code = `import { appendChained } from '${path.join(REPO, 'src/sentinel/chain.ts')}'; let n = 0; for (let i = 0; i < 100; ) { try { appendChained(process.env.LOG, 'race', { w: process.env.W, i }); n++; i++; } catch (e) { if (!/busy/.test(e.message)) throw e; } } process.stdout.write(String(n));`;
      const written = await Promise.all(Array.from({ length: 6 }, (_, w) => new Promise<number>((res, rej) => {
        const p = spawn(path.join(REPO, 'node_modules', '.bin', 'tsx'), ['-e', code], { env: { ...process.env, LOG: file, W: String(w) }, stdio: ['ignore', 'pipe', 'ignore'] });
        let out = '';
        p.stdout.on('data', d => { out += d; });
        p.on('exit', c => (c === 0 ? res(Number(out)) : rej(new Error(`writer ${w} failed`))));
      })));
      const total = written.reduce((a, b) => a + b, 0);
      const c = readChain(file);
      expect(c.ok, c.reason ?? '').toBe(true);
      expect(c.entries.map(e => e.seq)).toEqual(Array.from({ length: total }, (_, i) => i + 1));
      expect(total).toBe(600);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 240_000);

  it('a running holder\'s lock is never taken, however old its file looks (a clock that differs, as the life simulator\'s does)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chain-live-'));
    const file = path.join(dir, 'egress.jsonl');
    appendChained(file, 'test', { n: 1 });
    // A live process holds the lock; its file's time says an hour ago.
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
    try {
      fs.writeFileSync(`${file}.lock`, `${holder.pid}:abc`);
      const old = (Date.now() - 3_600_000) / 1000;
      fs.utimesSync(`${file}.lock`, old, old);
      expect(() => appendChained(file, 'test', { n: 2 })).toThrow(/busy/);
      expect(readChain(file).entries.map(e => e.seq)).toEqual([1]);
      expect(fs.readFileSync(`${file}.lock`, 'utf8')).toBe(`${holder.pid}:abc`);
    } finally { holder.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
  }, 20_000);
});

