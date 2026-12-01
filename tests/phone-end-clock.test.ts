// The end time the Phone page shows is one stable moment while the clocks agree, and the earlier one when the wall clock was
// moved (suite run 2026-11-18: two reads 1 ms apart gave two different end times, because the monotonic clock and the wall
// clock tick apart between calls).
import { describe, it, expect } from 'vitest';
import { EndClock } from '../src/phone/end-time.js';

describe('the phone end time as shown', () => {
  it('reads the same moment on every call while the two clocks agree within a second', () => {
    let wall = 1_000_000, mono = 5_000;
    const c = new EndClock(() => wall, () => mono);
    c.set(3_600_000);
    const first = c.at();
    for (let i = 1; i <= 50; i++) { wall += 1; mono += (i % 2 ? 2 : 0); expect(c.at()).toBe(first); }
  });
  it('shows the earlier time when the wall clock was moved back, and the end still comes by the earlier clock', () => {
    let wall = 1_000_000, mono = 5_000;
    const c = new EndClock(() => wall, () => mono);
    c.set(3_600_000);
    wall -= 600_000;
    expect(c.at()).toBe(wall + 3_600_000);
    mono += 3_600_000;
    expect(c.due()).toBe(true);
  });
});
