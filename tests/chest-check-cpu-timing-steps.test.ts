// The mechanism behind T3 (chest-check-cpu-timing.test.ts), checked without sampling: every check, hit or miss, fast work or slow, holds
// the event loop for a whole number of 2 ms steps and never less than one. performance.now is replaced by a clock that moves only when it
// is read (one tick) or when the work says so, so machine load and speed cannot change the result. Made-up values only.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { checkInSlice } from '../src/chest/chest.js';
import { findChest, needleFor } from '../src/chest/match.js';

const STEP = 2;
const TICK = 1 / 1024;
afterEach(() => { vi.restoreAllMocks(); });

describe('the after-reply Iron Chest check holds the event loop for whole 2 ms steps', () => {
  const question = 'is my account number 482916375 still on file?';
  const needles = { hit: [needleFor({ id: 'a', kind: 'account', value: '482916375' })], miss: [needleFor({ id: 'a', kind: 'account', value: '739154826' })] };
  // [time the work takes, steps the check must hold]; none sits on a step edge.
  const cases: Array<[number, number]> = [[0, 1], [0.25, 1], [0.5, 1], [1.9, 1], [2.1, 2], [3.9, 2], [4.5, 3], [11.3, 6]];
  for (const kind of ['hit', 'miss'] as const) {
    it.each(cases)(`${kind}: work of %s ms holds %s step(s)`, async (workMs, steps) => {
      let now = 0;
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += TICK));
      let found = -1;
      // Everything up to the first wait runs inside this call: that span is what another request has to wait for.
      const p = checkInSlice(() => { found = findChest(question, needles[kind]).length; now += workMs; return found; });
      const held = now;
      clock.mockRestore(); // the rest of the slice is waited out on the real clock
      expect(await p).toBe(kind === 'hit' ? 1 : 0);
      expect(held).toBeGreaterThanOrEqual(steps * STEP);
      // Past the step only the few clock reads around it.
      expect(held - steps * STEP).toBeLessThanOrEqual(8 * TICK);
    });
  }
});
