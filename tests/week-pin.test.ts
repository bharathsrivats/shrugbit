// The clock under every test that talks to a board stays inside one ISO week (2026-11-08, gate round 44: the Auckland determinism cell
// started 9 s before Sunday 00:00 UTC and demand F02 failed with "signals are for the current week").
//   1. midWeek() is Wednesday 12:00 UTC of the same ISO week for every instant, including the seconds around the week turn.
//   2. The failure itself, staged: with the real clock 0.3 s before the turn, an unpinned clock changes week mid-test, a pinned one does not.
//   3. The rule: every test file that starts a board pins the week (or says why it need not, with a `week-pin: exempt <reason>` line).
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';
import { isoWeek } from '../src/demand/protocol.js';
import { midWeek, pinToMidWeek } from './helpers/mid-week.js';

afterEach(() => { vi.useRealTimers(); });

const SUNDAY_BEFORE_TURN = Date.UTC(2026, 10, 8, 23, 59, 59, 700); // Sunday 2026-11-08, 0.3 s before ISO week 46 begins
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('the week pin', () => {
  it('midWeek is Wednesday 12:00 UTC of the same ISO week, for instants across the week turn and the year turn', () => {
    const instants = [SUNDAY_BEFORE_TURN, SUNDAY_BEFORE_TURN + 301, Date.UTC(2026, 10, 9, 0, 0, 0, 0), Date.UTC(2026, 11, 31, 23, 59, 59), Date.UTC(2027, 0, 1, 0, 0, 0), Date.UTC(2024, 11, 30, 12), Date.UTC(2026, 10, 11, 12)];
    for (const t of instants) {
      const m = new Date(midWeek(t));
      expect(isoWeek(m), `week of ${new Date(t).toISOString()}`).toBe(isoWeek(new Date(t)));
      expect([m.getUTCDay(), m.getUTCHours(), m.getUTCMinutes()]).toEqual([3, 12, 0]);
    }
  });

  it('(the failure, staged) an unpinned clock 0.3 s before the week turn is in another week 0.4 s later', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(SUNDAY_BEFORE_TURN);
    const before = isoWeek();
    await sleep(400);
    expect(isoWeek()).not.toBe(before);
  });

  it('pinned, the same moment stays in one week for the whole wait', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(SUNDAY_BEFORE_TURN);
    pinToMidWeek(Date.now());
    const before = isoWeek();
    await sleep(400);
    expect(isoWeek()).toBe(before);
    expect(isoWeek()).toBe(isoWeek(new Date(SUNDAY_BEFORE_TURN)));
  });
});

describe('the rule', () => {
  const dir = __dirname;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.test.ts') && f !== 'week-pin.test.ts');
  const startsBoard = files.filter(f => /\bstartBoard\(/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  it('finds the test files that start a board (so the rule below cannot pass by finding none)', () => {
    expect(startsBoard.length).toBeGreaterThanOrEqual(7);
  });
  it.each(startsBoard)('%s pins the week', f => {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const pins = /from '\.\/helpers\/mid-week\.js'/.test(src) && /beforeEach\(\s*\(\)\s*=>\s*(\{\s*)?pinToMidWeek\(\)/.test(src);
    const exempt = /week-pin: exempt \S/.test(src);
    expect(pins || exempt, `${f} starts a board without pinToMidWeek() in a beforeEach`).toBe(true);
  });
});
