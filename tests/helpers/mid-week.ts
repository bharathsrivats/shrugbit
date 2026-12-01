// Tests that talk to a board must not run across the turn of the ISO week (2026-11-08, gate round 44).
// isoWeek() in src/demand/protocol.ts is UTC, and both the holder and the board refuse a signal "for the current week" the instant it
// is no longer the current week. Round 44's Auckland determinism cell started 9 seconds before Sunday 00:00 UTC, the week turned
// mid-test, and one test failed: the product refused correctly, the test was at the mercy of the real clock.
// pinToMidWeek() moves Date (only Date; timers stay real) to Wednesday 12:00 UTC of the current ISO week and lets it advance with real
// time, so no test can straddle a week turn unless it runs for more than three days. Call it in a beforeEach; undo with vi.useRealTimers().
import { vi } from 'vitest';

/** Wednesday 12:00 UTC of the ISO week that contains `now` (ms since the epoch). */
export function midWeek(now: number = Date.now()): number {
  const d = new Date(now);
  const day = d.getUTCDay() || 7; // Monday = 1 ... Sunday = 7
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - (day - 1));
  return monday + 2 * 86_400_000 + 12 * 3_600_000;
}

export function pinToMidWeek(now: number = Date.now()): void {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(midWeek(now));
}
