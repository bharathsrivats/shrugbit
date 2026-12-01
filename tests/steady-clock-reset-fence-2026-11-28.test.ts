// 63c5c6f note (2026-11-28): resetSteadyClock lets the steady clock forget the latest time it saw, so a date moved back would be
// believed again. It is for tests only and now refuses outside the test runner.
import { describe, it, expect, afterEach } from 'vitest';
import { resetSteadyClock } from '../src/secure/steady-clock.js';

const saved = process.env.VITEST;
afterEach(() => { if (saved === undefined) delete process.env.VITEST; else process.env.VITEST = saved; });

describe('resetSteadyClock is test-only', () => {
  it('refuses when the test runner flag is not set', () => {
    delete process.env.VITEST;
    expect(() => resetSteadyClock()).toThrow(/tests only/);
  });
  it('works under the test runner', () => {
    process.env.VITEST = 'true';
    expect(() => resetSteadyClock()).not.toThrow();
  });
});
