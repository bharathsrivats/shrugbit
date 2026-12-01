/**
 * A wall clock that never runs behind what this process has already seen (2026-11-18, time matrix).
 *
 * The date on the Mac can be moved: a time server's correction, a person's change, a resumed virtual machine, or someone who wants
 * more time on a session, a window or a lease. A rule that counts "now minus when it began" with the raw date gives that person the
 * time they moved back (a session meant to end in 12 hours lasts a year if the date goes back a year), and one that counts a lockout
 * from stamps in the future holds the owner out for as long as the date stays behind.
 *
 * steadyNow() answers with the later of two readings: the wall clock, and the last answer plus the time the monotonic clock has run
 * since. Moving the date back therefore changes nothing (time keeps going at the real rate); moving it forward is believed, and
 * only ends things sooner. After a sleep (the monotonic clock pauses) the wall clock is the later one and is used.
 * Nothing here ever returns an earlier time than before, so a rule built on it can only become stricter than the raw date.
 * The cost, stated: if the date jumps far forward by mistake and is corrected back, the process keeps the later time until it restarts,
 * so limits that count from "now" end early (never late).
 */
const mono = (): number => Number(process.hrtime.bigint() / 1_000_000n);

let last: { wall: number; mono: number } | null = null;

export function steadyNow(): number {
  const wall = Date.now();
  const m = mono();
  if (last === null) { last = { wall, mono: m }; return wall; }
  const byMono = last.wall + (m - last.mono);
  const t = Math.max(wall, byMono);
  last = { wall: t, mono: m };
  return t;
}

/** The monotonic clock in milliseconds (it stops while the Mac sleeps and ignores the date). */
export const monoNow = mono;

/**
 * A count of recent events (wrong passwords, wrong codes) that must not shrink because the date moved forward. An event stays in the
 * count while EITHER clock says it is inside the window: the date (steady) or the monotonic clock. So a guesser, or a clock that jumps,
 * gets no tries back early. When the caller supplies its own `now` (a test, or code replaying a record) only that clock is used.
 */
export interface Stamp { t: number; m: number | null }
export function stampNow(now?: number): Stamp { return now === undefined ? { t: steadyNow(), m: mono() } : { t: now, m: null }; }
/** Whether the stamped event still counts in a window of `windowMs` at `now` (the caller's own, or both real clocks). */
export function stillCounts(s: Stamp, windowMs: number, now?: number): boolean {
  const t = now === undefined ? steadyNow() : now;
  if (t - s.t < windowMs) return true;
  return now === undefined && s.m !== null && mono() - s.m < windowMs;
}

/**
 * For tests only: forget what was seen. Forgetting lets a date moved back be believed again, so it refuses unless the test runner
 * set its flag (vitest sets VITEST); product code that called it by mistake fails loudly instead of loosening every clock rule.
 */
export function resetSteadyClock(): void {
  if (process.env.VITEST !== 'true') throw new Error('resetSteadyClock is for tests only');
  last = null;
}
