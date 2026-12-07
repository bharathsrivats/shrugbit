// Time matrix, part 5: the once-a-minute limit on the lines the phone door writes for wrong pairing codes. The limit only decides what is
// logged; it must still write a line a real minute later when the date was moved back (it used to stay silent for as long as the date
// stayed behind), and a flood after a move must stay bounded (a few lines, not one per try). The counts held back are never lost.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PhoneMode, markerFile } from '../src/phone/controller.js';
import { readAccess } from '../src/connect/ledger.js';
import { resetSteadyClock } from '../src/secure/steady-clock.js';

const HOUR = 3_600_000, DAY = 24 * HOUR, YEAR = 365 * DAY;
let root = '';
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-timelog-'));
  vi.useFakeTimers({ toFake: ['Date', 'hrtime', 'performance'] });
  vi.setSystemTime(Date.UTC(2026, 10, 18, 12, 0, 0));
  resetSteadyClock();
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(markerFile(root), { force: true }); });

const lines = (r: string) => readAccess(r, 100_000).filter((l: any) => /wrong pairing code/.test(JSON.stringify(l))).length;

describe('the wrong-code log limit when the date moves', () => {
  it.each([['back 1 hour', -HOUR], ['back 1 day', -DAY], ['back 1 year', -YEAR], ['forward 1 day', DAY]] as const)('date %s: the first wrong code is written, a real minute later the next is written too', (_n, by) => {
    const pm = new PhoneMode(root, { tailscale: null, caffeinate: null }) as any;
    pm.window.open();
    pm.doorEvent({ kind: 'wrong-code' });
    expect(lines(root)).toBe(1);
    vi.setSystemTime(Date.now() + by);
    vi.advanceTimersByTime(61_000);
    pm.doorEvent({ kind: 'wrong-code' });
    expect(lines(root)).toBe(2);
  });
  it.each([['back 1 day', -DAY], ['back 1 year', -YEAR]] as const)('date %s: a flood of 500 wrong codes inside one real second adds at most two lines', (_n, by) => {
    const pm = new PhoneMode(root, { tailscale: null, caffeinate: null }) as any;
    pm.window.open();
    pm.doorEvent({ kind: 'wrong-code' });
    vi.setSystemTime(Date.now() + by);
    for (let i = 0; i < 500; i++) pm.doorEvent({ kind: 'wrong-code' });
    expect(lines(root)).toBeLessThanOrEqual(3);
  });
});

import { LaneSessions } from '../src/connect/lanes.js';
describe('lane sessions are forgotten a day after their last use', () => {
  const MIN = 60_000;
  it.each([['back 1 hour', -HOUR], ['back 1 day', -DAY], ['back 1 year', -YEAR]] as const)('date %s: a session unused for a real day is gone', (_n, by) => {
    const s = new LaneSessions(); s.create('a', 'g');
    vi.setSystemTime(Date.now() + by);
    vi.advanceTimersByTime(DAY + MIN);
    expect(s.get('a', 'g')).toBeNull();
  });
  it.each([['forward 1 day', DAY], ['forward 1 year', YEAR]] as const)('date %s: gone, no throw', (_n, by) => {
    const s = new LaneSessions(); s.create('a', 'g');
    vi.setSystemTime(Date.now() + by + MIN);
    expect(s.get('a', 'g')).toBeNull();
  });
  it('a session used an hour ago is live', () => {
    const s = new LaneSessions(); s.create('a', 'g');
    vi.advanceTimersByTime(HOUR);
    expect(s.get('a', 'g')).not.toBeNull();
  });
});
