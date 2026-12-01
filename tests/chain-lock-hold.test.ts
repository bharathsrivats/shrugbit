// The tamper-evident log's lock is held for a time that does not grow with the log, and readers never take it (benchmark
// section 57). Before 2026-11-15 every append made after another process had written re-checked the whole chain while
// holding the lock: about 4 ms at 1,000 entries and 470 ms at 100,000 on this computer, so on a loaded computer appends queued
// behind those holds past the lock's five seconds and an app's read was refused. Two real processes take turns here.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { appendChainedMany, appendChained, lockStats, readChain, resetLockStats } from '../src/sentinel/chain.js';

const REPO = path.join(import.meta.dirname, '..');
const HELPER = path.join(REPO, 'tests', 'helpers', 'chain-other-process.ts');

class Other {
  private child: ChildProcess;
  private buf = '';
  private waiters: Array<(line: string) => void> = [];
  private lines: string[] = [];
  constructor(file: string) {
    this.child = spawn(process.execPath, ['--import', 'tsx', HELPER, file], { cwd: REPO, stdio: ['pipe', 'pipe', 'inherit'] });
    this.child.stdout!.setEncoding('utf8');
    this.child.stdout!.on('data', (d: string) => {
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf('\n')) >= 0) { const l = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1); const w = this.waiters.shift(); if (w) w(l); else this.lines.push(l); }
    });
  }
  next(): Promise<string> { const l = this.lines.shift(); return l !== undefined ? Promise.resolve(l) : new Promise(r => this.waiters.push(r)); }
  async send(cmd: string): Promise<string> { this.child.stdin!.write(`${cmd}\n`); return this.next(); }
  close(): Promise<void> { return new Promise(r => { if (this.child.exitCode !== null) return r(); this.child.once('exit', () => r()); this.child.stdin!.write('exit\n'); }); }
}

const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const dirs: string[] = [];
const logOf = (entries: number): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lockhold-'));
  dirs.push(dir);
  const f = path.join(dir, 'sentinel', 'egress.jsonl');
  for (let done = 0; done < entries; done += 5000) appendChainedMany(f, Array.from({ length: Math.min(5000, entries - done) }, (_, i) => ({ type: 'fill', data: { i: done + i, pad: 'x'.repeat(300) } })));
  return f;
};
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

/**
 * The time this process holds the lock for one append made right after another process appended, on two logs at once, turn by
 * turn in alternating order, so a change in the machine's load during the measurement weighs on both alike.
 */
async function holdsAfterTheOther(files: string[], turns: number): Promise<number[][]> {
  const others = files.map(f => new Other(f));
  try {
    for (const o of others) expect(await o.next()).toBe('ready');
    const out: number[][] = files.map(() => []);
    for (let t = 0; t < turns; t++) {
      const order = t % 2 ? [1, 0] : [0, 1];
      for (const i of order) {
        expect(await others[i].send('append')).toMatch(/^ok \d+$/);
        resetLockStats();
        appendChained(files[i], 'mine', { t });
        out[i].push(lockStats()['egress.jsonl.lock'].holdMs);
      }
    }
    return out;
  } finally { for (const o of others) await o.close(); }
}

describe('the lock is held for a time that does not grow with the log', () => {
  let small: number[] = [], large: number[] = [];
  let fSmall = '', fLarge = '';
  beforeAll(async () => {
    fSmall = logOf(1_000);
    fLarge = logOf(100_000);
    [small, large] = await holdsAfterTheOther([fSmall, fLarge], 21);
  }, 600_000);

  it('an append after another process wrote holds the lock about as long at 100,000 entries as at 1,000', () => {
    const m1 = median(small), m100 = median(large);
    console.log(`lock hold after the other process appended: 1,000 entries median ${m1.toFixed(2)} ms (max ${Math.max(...small).toFixed(2)}); 100,000 entries median ${m100.toFixed(2)} ms (max ${Math.max(...large).toFixed(2)}); ratio ${(m100 / m1).toFixed(2)}`);
    // Near 1, with room for a loaded machine: never more than three times as long, or 5 ms more.
    expect(m100).toBeLessThanOrEqual(Math.max(3 * m1, m1 + 5));
  });

  it('both logs are whole after the turns, numbered without a gap or a repeat', () => {
    for (const [f, n] of [[fSmall, 1_000], [fLarge, 100_000]] as const) {
      const c = readChain(f);
      expect(c.ok).toBe(true);
      expect(c.entries.length).toBe(n + 42);
      expect(c.entries.every((e, i) => e.seq === i + 1)).toBe(true);
    }
  }, 60_000);
});

describe('readers never take the lock and never see an append half-written', () => {
  it('a reader finishes while another process holds the lock mid-append, takes no lock, and reports nothing cut off', async () => {
    const f = logOf(50);
    const other = new Other(f);
    try {
      expect(await other.next()).toBe('ready');
      expect(await other.send('hold 3000 {"seq":51,"ts":"2026-11-15T')).toBe('held');
      resetLockStats();
      const t0 = performance.now();
      const c = readChain(f);
      const ms = performance.now() - t0;
      expect(ms).toBeLessThan(1_500);
      expect(lockStats()).toEqual({});
      expect(c.ok).toBe(true);
      expect(c.entries.length).toBe(50);
      expect(c.torn).toBe(false);
      expect(c.skipped).toBe(0);
      expect(await other.next()).toBe('released');
    } finally { await other.close(); }
    // Once no process holds the lock, the same cut-off piece is a stop mid-write, as before.
    const after = readChain(f);
    expect(after.ok).toBe(true);
    expect(after.torn).toBe(true);
  }, 60_000);

  it('a reader running beside another process appending 400 entries always reads a whole, gapless prefix', async () => {
    const f = logOf(10);
    const other = new Other(f);
    try {
      expect(await other.next()).toBe('ready');
      const done = other.send('burst 400');
      let finished = false;
      void done.then(() => { finished = true; });
      resetLockStats();
      let reads = 0, last = 0;
      const bad: string[] = [];
      while (!finished) {
        const c = readChain(f);
        reads++;
        if (!c.ok) bad.push(`broken: ${c.reason}`);
        if (c.torn || c.skipped) bad.push(`torn ${c.torn}, skipped ${c.skipped}`);
        if (!c.entries.every((e, i) => e.seq === i + 1)) bad.push('numbers not contiguous');
        if (c.entries.length < last) bad.push(`went back from ${last} to ${c.entries.length}`);
        last = c.entries.length;
        await new Promise(r => setImmediate(r));
      }
      expect(await done).toBe('done 410');
      expect(bad).toEqual([]);
      expect(reads).toBeGreaterThan(5);
      expect(lockStats()).toEqual({});
      expect(readChain(f).entries.length).toBe(410);
    } finally { await other.close(); }
  }, 600_000);
});
