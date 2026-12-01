// Red team 2026-11-15, F3: the minimum a seller's report keeps (at least K_MIN people, K_MIN x SLOTS signals) was decided on
// the exact count, so a row appeared exactly when the last signal needed arrived. Someone who sends all but one of the
// signals a cell needs (with made-up people, say) learns from the report whether one more person wished for it that week.
// The decision is now made on the noisy count: shown when the count plus its Laplace noise reaches the minimum, never when
// the count itself is under it, with the noise drawn once per finished week and cell, so it cannot be drawn again.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Board } from '../src/demand/board.js';
import * as protocol from '../src/demand/protocol.js';
import { K_MIN, SLOTS, cellId, previousIsoWeek, sha256 } from '../src/demand/protocol.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-rt1115-noisy-'));
const keyOf = (i: number) => createHash('sha256').update(`noise key ${i}`).digest('hex');
const MIN_SIGNALS = K_MIN * SLOTS;

function boardWith(n: number, noiseKey: string, dir = tmp()): Board {
  const board = new Board({ port: 0, dir });
  board.s.noiseKey = noiseKey;
  const cell = cellId({ cat: 'furniture', kind: 'sofa', region: 'oakland', band: 250, week: previousIsoWeek() });
  for (let i = 0; i < n; i++) board.s.signals.push({ cell, claimHash: sha256(`p${i}`), tag: `t${i}`, context: 'c', ts: new Date().toISOString() });
  return board;
}
const row = (b: Board) => b.report('furniture', 'sofa', 'Oakland').rows.find(r => r.band === 250)!.count;

describe('the minimum is decided on the noisy count, not the exact one', () => {
  it('a cell with exactly the minimum is shown about half the time across boards and weeks, not every time', () => {
    const dir = tmp();
    let shown = 0;
    const N = 120;
    for (let i = 0; i < N; i++) { const b = boardWith(MIN_SIGNALS, keyOf(i), path.join(dir, String(i))); if (row(b) !== null) shown++; }
    console.log(`[evidence F3] exactly ${MIN_SIGNALS} signals: shown on ${shown} of ${N} boards`);
    expect(shown).toBeGreaterThan(N * 0.3);
    expect(shown).toBeLessThan(N * 0.7);
  }, 60_000);

  it('the one signal that completes the minimum does not decide whether the row appears', () => {
    // An attacker fills a cell to one short of the minimum; whether a real person adds the last one, the row reads the same
    // for most boards (here: as often hidden with it as without it, for a good share of noise keys).
    const dir = tmp();
    let same = 0;
    const N = 60;
    for (let i = 0; i < N; i++) {
      const without = row(boardWith(MIN_SIGNALS - 1, keyOf(i), path.join(dir, `a${i}`)));
      const withIt = row(boardWith(MIN_SIGNALS, keyOf(i), path.join(dir, `b${i}`)));
      expect(without, 'under the minimum is never shown').toBeNull();
      if (withIt === null) same++;
    }
    expect(same).toBeGreaterThan(N * 0.25);
  }, 60_000);

  it('the noise is drawn once per week and cell: asked again it is the same, and one more signal moves the shown count by exactly one', () => {
    const key = keyOf(7);
    let seen = 0;
    for (let n = MIN_SIGNALS; n < MIN_SIGNALS + 40; n++) {
      const a = row(boardWith(n, key));
      const b = row(boardWith(n + 1, key));
      if (a !== null && b !== null) { expect(b - a).toBe(1); seen++; }
      const board = boardWith(n, key);
      expect(new Set(Array.from({ length: 5 }, () => row(board))).size).toBe(1);
    }
    expect(seen).toBeGreaterThan(20);
  }, 60_000);

  it('with the red team\'s numbers (board key of sevens, question "q"): nothing under the minimum, and a shown count never reads under it', () => {
    const release = (protocol as unknown as { releaseClosedCount: (n: number, k: Buffer, q: string, min?: number) => number | null }).releaseClosedCount;
    expect(typeof release).toBe('function');
    const key = Buffer.alloc(32, 7);
    // Before: releaseCount gave null, null, 4, 3 for 3, 4, 5 and 6: the fifth signal made the row appear, reading "4".
    const got = [3, 4, 5, 6].map(n => release(n, key, 'q'));
    expect(got.slice(0, 2)).toEqual([null, null]);
    for (const x of got) if (x !== null) expect(x).toBeGreaterThanOrEqual(K_MIN);
    let low = 0;
    for (let i = 0; i < 400; i++) for (const n of [K_MIN, K_MIN + 1, K_MIN + 2]) { const x = release(n, key, `q${i}`); if (x !== null && x < K_MIN) low++; }
    expect(low).toBe(0);
    // A key too short to be the board's secret releases nothing (fail closed).
    expect(release(100, Buffer.alloc(0), 'q')).toBeNull();
  });
});
