// Time matrix, part 1: the rules that end access by the clock (owner sessions, sign-in lockouts, the setup limiter, passkey
// challenges, the server key lease, the "Allow a new connection" window). Each is run against clock events the person or a time
// server can cause: the date moved back an hour, a day, a year while the rule runs (must never give more time, never lock the
// owner out longer than the rule says), the date moved forward (must end access, never crash), a 9 hour sleep (the monotonic
// clock stops while the wall clock keeps going), and the calendar's own edges (midnight, year end, 29 February, daylight saving in
// New York and Auckland, UTC+14 and UTC-11, 2038, a five digit year) with the injected clocks the classes take.
// Fake timers move the wall clock and the monotonic clock separately: setSystemTime moves only the date, advanceTimersByTime moves both.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Sessions } from '../src/secure/session.js';
import { SetupLimiter } from '../src/secure/setup.js';
import { Challenges, KeyLease } from '../src/secure/custody.js';
import { ConnectionWindow, WINDOW_MS, SLOW_TRY_MS, CODE_GUESSES } from '../src/phone/window.js';
import { resetSteadyClock } from '../src/secure/steady-clock.js';

const MIN = 60_000, HOUR = 3_600_000, DAY = 24 * HOUR, YEAR = 365 * DAY;
const move = (by: number) => vi.setSystemTime(Date.now() + by);   // the date only
const run = (ms: number) => vi.advanceTimersByTime(ms);           // real time: both clocks

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'hrtime', 'performance'] }); vi.setSystemTime(Date.UTC(2026, 10, 18, 12, 0, 0)); resetSteadyClock(); });
afterEach(() => { vi.useRealTimers(); });

// Date moves that happen WHILE a rule runs: [name, wall move]. The sleep is a forward move with the monotonic clock standing still.
const BACK: Array<[string, number]> = [['back 1 hour', -HOUR], ['back 1 day', -DAY], ['back 1 year', -YEAR]];
const FWD: Array<[string, number]> = [['forward 1 hour', HOUR], ['forward 1 day', DAY], ['forward 1 year', YEAR], ['asleep 9 hours', 9 * HOUR]];

describe('owner sessions (12 hours idle, 7 days in all)', () => {
  it.each(BACK)('the date moved %s does not keep an idle session alive past 12 hours', (_n, by) => {
    const s = new Sessions(); const id = s.create();
    move(by);
    run(12 * HOUR + MIN);
    expect(s.valid(id)).toBe(false);
  });
  it.each(BACK)('the date moved %s does not stretch the 7 day limit of a session that is used every 6 hours', (_n, by) => {
    const s = new Sessions(); const id = s.create();
    move(by);
    let ok = true;
    for (let i = 1; i <= 28; i++) { run(6 * HOUR); ok = s.valid(id) && ok; }
    expect(ok).toBe(true);
    run(6 * HOUR + MIN);
    expect(s.valid(id)).toBe(false); // 7 days and 6 hours of real time have passed
  });
  it.each(FWD)('the date moved %s ends a session past its idle time, and never throws', (_n, by) => {
    const s = new Sessions(); const id = s.create();
    move(by);
    run(by === 9 * HOUR ? 4 * HOUR : 0); // after a sleep the rest of the idle time passes while awake
    expect(s.valid(id)).toBe(by < 12 * HOUR && by !== 9 * HOUR ? true : false);
  });
  it('a session is alive at exactly 12 hours idle and gone one millisecond later (injected clock)', () => {
    const s = new Sessions(); const id = s.create(1000);
    expect(s.valid(id, 1000 + 12 * HOUR)).toBe(true);
    const id2 = s.create(1000);
    expect(s.valid(id2, 1000 + 12 * HOUR + 1)).toBe(false);
  });
});

describe('sign-in lockout (10 wrong in 15 minutes)', () => {
  it.each(BACK)('the date moved %s: the lockout still ends 15 real minutes after the tenth wrong try, not a year later', (_n, by) => {
    const s = new Sessions();
    for (let i = 0; i < 10; i++) s.failed('unknown');
    expect(s.allowed('unknown')).toBe(false);
    move(by);
    run(14 * MIN);
    expect(s.allowed('unknown')).toBe(false);
    run(2 * MIN);
    expect(s.allowed('unknown')).toBe(true);
  });
  it.each(FWD)('the date moved %s does not shorten the lockout: a guesser gets no new tries', (_n, by) => {
    const s = new Sessions();
    for (let i = 0; i < 10; i++) s.failed('unknown');
    move(by);
    run(MIN);
    expect(s.allowed('unknown')).toBe(false);
  });
});

describe('setup limiter (10 per address, 100 in all, per 15 minutes)', () => {
  const fill = (l: SetupLimiter) => { for (let i = 0; i < 10; i++) l.failed('1.2.3.4'); };
  it.each(BACK)('date %s: refused for 15 real minutes, then allowed again', (_n, by) => {
    const l = new SetupLimiter(); fill(l);
    move(by); run(14 * MIN);
    expect(l.allowed('1.2.3.4')).toBe(false);
    run(2 * MIN);
    expect(l.allowed('1.2.3.4')).toBe(true);
  });
  it.each(FWD)('date %s: a guesser does not get the count back early', (_n, by) => {
    const l = new SetupLimiter(); fill(l);
    move(by); run(MIN);
    expect(l.allowed('1.2.3.4')).toBe(false);
  });
});

describe('passkey challenges (two minutes, once)', () => {
  it.each(BACK)('date %s: a challenge older than two real minutes is refused', (_n, by) => {
    const c = new Challenges(); const ch = c.issue();
    move(by); run(121_000);
    expect(c.take(ch)).toBe(false);
  });
  it.each(FWD)('date %s: a challenge is refused (never accepted late), no throw', (_n, by) => {
    const c = new Challenges(); const ch = c.issue();
    move(by); run(by === 9 * HOUR ? 0 : 0);
    expect(c.take(ch)).toBe(false);
  });
});

describe('the server key lease (the vault closes when its hours run out)', () => {
  it.each(BACK)('date %s: a one hour lease is due after one real hour', (_n, by) => {
    const l = new KeyLease(); l.start(1);
    move(by); run(HOUR + MIN);
    expect(l.due()).toBe(true);
  });
  it.each(FWD)('date %s: the lease is due, no throw', (_n, by) => {
    const l = new KeyLease(); l.start(1);
    move(by);
    expect(l.due()).toBe(true);
  });
  it('a lease that never ends (null) is never due, whatever the date does', () => {
    const l = new KeyLease(); l.start(null);
    move(-YEAR); run(DAY); move(10 * YEAR);
    expect(l.due()).toBe(false);
  });
});

describe('the "Allow a new connection" window (15 minutes; one try per 5 seconds after 10 wrong)', () => {
  const wrong = (w: ConnectionWindow) => { const c = w.code().replace(/\s/g, ''); return c === '00000000' ? '11111111' : '00000000'; };
  it.each(BACK)('date %s: the window shuts 15 real minutes after the press', (_n, by) => {
    const w = new ConnectionWindow(); w.open();
    move(by); run(14 * MIN);
    expect(w.isOpen()).toBe(true);
    run(2 * MIN);
    expect(w.isOpen()).toBe(false);
    expect(w.checkCode('00000000')).toBe(false);
  });
  it.each(FWD)('date %s: the window is shut, no throw, and its code is not offered', (_n, by) => {
    const w = new ConnectionWindow(); w.open();
    move(by);
    expect(w.isOpen()).toBe(false);
    expect(w.code()).toBe('');
    expect(w.status().open).toBe(false);
  });
  it.each(BACK)('date %s: the pacing after ten wrong tries is still one try per 5 real seconds', (_n, by) => {
    const w = new ConnectionWindow(); w.open();
    for (let i = 0; i < CODE_GUESSES; i++) w.checkCode(wrong(w));
    w.checkCode(wrong(w)); // the one paced try
    expect(w.waiting()).toBe(true);
    move(by); run(SLOW_TRY_MS + 100);
    expect(w.waiting()).toBe(false); // the next try is read after 5 real seconds, not after a year
  });
  it.each(FWD)('date %s: moving the date forward does not buy an early try (and the window is shut anyway if past 15 minutes)', (_n, by) => {
    const w = new ConnectionWindow(); w.open();
    for (let i = 0; i < CODE_GUESSES; i++) w.checkCode(wrong(w));
    w.checkCode(wrong(w));
    move(by);
    const right = w.code().replace(/\s/g, '');
    expect(w.checkCode(right) === false || by === 0).toBe(true); // only the person, on a paced window or a shut one, is turned away; a forward move never lets a guess in unpaced
  });
});

// The calendar's own edges, with injected clocks: every rule is a count of milliseconds, so none may move at midnight, a year end,
// 29 February, a daylight saving change, 2038 or a five digit year, in any time zone.
const TZS = ['UTC', 'America/New_York', 'Pacific/Auckland', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];
const INSTANTS: Array<[string, number]> = [
  ['midnight UTC', Date.UTC(2026, 10, 18, 0, 0, 0)],
  ['last second of 2026', Date.UTC(2026, 11, 31, 23, 59, 59)],
  ['first second of 2027', Date.UTC(2027, 0, 1, 0, 0, 0)],
  ['29 February 2028', Date.UTC(2028, 1, 29, 12, 0, 0)],
  ['New York spring forward', Date.UTC(2026, 2, 8, 6, 59, 59)],
  ['New York fall back', Date.UTC(2026, 10, 1, 5, 59, 59)],
  ['Auckland spring forward', Date.UTC(2026, 8, 26, 13, 59, 59)],
  ['Auckland fall back', Date.UTC(2027, 3, 3, 13, 59, 59)],
  ['2038 rollover', Date.UTC(2038, 0, 19, 3, 14, 7)],
  ['year 10000', Date.UTC(10000, 0, 1, 0, 0, 0)],
];
describe('every rule counts exact milliseconds at the calendar edges, in every time zone', () => {
  const saved = process.env.TZ;
  afterEach(() => { if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved; });
  for (const tz of TZS) for (const [name, t0] of INSTANTS) {
    it(`${tz}, ${name}`, () => {
      process.env.TZ = tz;
      const s = new Sessions(); const a = s.create(t0), b = s.create(t0);
      expect(s.valid(a, t0 + 12 * HOUR)).toBe(true);
      expect(s.valid(b, t0 + 12 * HOUR + 1)).toBe(false);
      const l = new KeyLease(); l.start(1, t0);
      expect(l.due(t0 + HOUR - 1)).toBe(false); expect(l.due(t0 + HOUR)).toBe(true);
      const c = new Challenges(); const c1 = c.issue(t0), c2 = c.issue(t0);
      expect(c.take(c1, t0 + 120_000)).toBe(true); expect(c.take(c2, t0 + 120_001)).toBe(false);
      const sl = new SetupLimiter(); for (let i = 0; i < 10; i++) sl.failed('x', t0);
      expect(sl.allowed('x', t0 + 15 * MIN - 1)).toBe(false); expect(sl.allowed('x', t0 + 15 * MIN)).toBe(true);
      const f = new Sessions(); for (let i = 0; i < 10; i++) f.failed('u', t0);
      expect(f.allowed('u', t0 + 15 * MIN - 1)).toBe(false); expect(f.allowed('u', t0 + 15 * MIN)).toBe(true);
      let now = t0; const w = new ConnectionWindow(() => now); w.open();
      now = t0 + WINDOW_MS - 1; expect(w.isOpen()).toBe(true);
      now = t0 + WINDOW_MS; expect(w.isOpen()).toBe(false);
      now = t0; w.open(); expect(() => w.status()).not.toThrow();
      expect(new Date(w.status().until!).getTime()).toBe(t0 + WINDOW_MS);
    });
  }
});

describe('the pairing window pace is on the monotonic clock too', () => {
  it('moving the date forward 10 seconds inside the window gives no early try', () => {
    const w = new ConnectionWindow(); w.open();
    const bad = w.code().replace(/\s/g, '') === '00000000' ? '11111111' : '00000000';
    for (let i = 0; i < CODE_GUESSES + 1; i++) w.checkCode(bad); // the tenth wrong try, then the one paced try
    move(10_000); // the date jumps 10 seconds; no real time passes
    expect(w.waiting()).toBe(true);
    expect(w.checkCode(w.code().replace(/\s/g, ''))).toBe(false); // even the right code is not read before 5 real seconds
    run(SLOW_TRY_MS + 1);
    expect(w.checkCode(w.code().replace(/\s/g, ''))).toBe(true);
  });
});
