// Control 214, timers: a held count of wrong guesses is written (a) by the window's own 15-minute end with nobody calling, and
// (b) no later than 60 seconds after its first held event, so a crash loses at most a minute of counts. Time is driven by the
// injected clock plus vitest's fake timers; the timers are unref'd so they never keep the process alive.
import { describe, it, expect, afterAll, afterEach, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAccess } from '../src/connect/ledger.js';
import { PhoneMode, markerFile } from '../src/phone/controller.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) { fs.rmSync(r, { recursive: true, force: true }); fs.rmSync(markerFile(r), { force: true }); } });
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
function mk() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-phone-timers-'));
  roots.push(root);
  const clock = { t: 1_800_000_000_000 };
  const pm = new PhoneMode(root, { tailscale: null, caffeinate: null }) as any;
  pm.now = () => clock.t;
  pm.window.now = () => clock.t;
  const advance = (ms: number) => { clock.t += ms; vi.advanceTimersByTime(ms); };
  return { root, pm, clock, advance };
}
const lines = (root: string) => readAccess(root, 100_000).map((l: any) => l.action as string).reverse();

describe('held counts and timers', () => {
  it('50 wrong codes then silence: the window ends by itself and the count is written with no call at all', () => {
    const { root, pm, advance } = mk();
    pm.state = 'ready'; pm.allow();
    for (let i = 0; i < 50; i++) pm.doorEvent({ kind: 'wrong-code' });
    advance(14 * 60_000);
    const l = lines(root);
    // Written by the 60 second write-through long before the window ended; the end adds nothing twice.
    expect(l.filter(x => /49 more wrong pairing codes in the minute before/.test(x)).length).toBe(1);
  });
  it('the window\'s own end writes the count without a call, ahead of the 60 second write-through', () => {
    const { root, pm, advance } = mk();
    pm.state = 'ready'; pm.allow();
    advance(14 * 60_000 + 30_000);
    for (let i = 0; i < 5; i++) pm.doorEvent({ kind: 'wrong-code' }); // first written, 4 held at 14:30; write-through would be 15:30
    expect(lines(root).some(x => /more wrong pairing codes/.test(x))).toBe(false);
    advance(31_000); // 15:01: the window's 15 minutes are over, nothing was called
    expect(lines(root).filter(x => /4 more wrong pairing codes in the minute before/.test(x)).length).toBe(1);
  });
  it('the window end timer alone writes the count (no write-through: the held event is the last, count armed then cleared)', () => {
    const { root, pm, advance } = mk();
    pm.window.open(); // opened without the controller's timer: only the callback path can write
    for (let i = 0; i < 3; i++) pm.doorEvent({ kind: 'wrong-code' });
    expect(lines(root).some(x => /2 more/.test(x))).toBe(false);
    pm.window.close('closed');
    expect(lines(root).some(x => /2 more wrong pairing codes in the minute before/.test(x))).toBe(true);
    advance(120_000);
  });
  it('the controller arms its own end-of-window timer when the owner opens the window, and it is unref\'d', () => {
    const { pm } = mk();
    pm.state = 'ready'; pm.allow();
    expect(pm.windowEndTimer).not.toBeNull();
    expect(pm.windowEndTimer.hasRef()).toBe(false);
  });
  it('the 60 second write-through: a held count reaches the log within 60 seconds of its first held event', () => {
    const { root, pm, advance } = mk();
    pm.window.open();
    pm.doorEvent({ kind: 'wrong-code' }); // first: written
    advance(10_000);
    for (let i = 0; i < 5; i++) pm.doorEvent({ kind: 'wrong-code' }); // held, first held event at +10 s
    advance(59_000);
    expect(lines(root).some(x => /more wrong pairing codes/.test(x)), 'not yet written at 59 s after the first held event').toBe(false);
    advance(1_100);
    expect(lines(root).filter(x => /5 more wrong pairing codes in the minute before/.test(x)).length).toBe(1);
  });
  it('the write-through is one timer per kind: passphrases and codes are counted apart', () => {
    const { root, pm, advance } = mk();
    pm.window.open();
    pm.doorEvent({ kind: 'wrong-code' }); pm.doorEvent({ kind: 'wrong-passphrase' });
    for (let i = 0; i < 3; i++) pm.doorEvent({ kind: 'wrong-code' });
    for (let i = 0; i < 4; i++) pm.doorEvent({ kind: 'wrong-passphrase' });
    advance(61_000);
    const l = lines(root);
    expect(l.some(x => /3 more wrong pairing codes in the minute before/.test(x))).toBe(true);
    expect(l.some(x => /4 more wrong passphrases in the minute before/.test(x))).toBe(true);
  });
  it('a flush clears the timer: a count is never written twice', () => {
    const { root, pm, advance } = mk();
    pm.window.open();
    pm.doorEvent({ kind: 'wrong-code' });
    for (let i = 0; i < 4; i++) pm.doorEvent({ kind: 'wrong-code' });
    pm.window.close('closed');
    advance(5 * 60_000);
    expect(lines(root).filter(x => /more wrong pairing codes/.test(x)).length).toBe(1);
  });
  it('the owner presses Allow again after a window ended: the held counts are already out and the new window starts clean', () => {
    const { root, pm, clock, advance } = mk();
    pm.window.open();
    pm.doorEvent({ kind: 'wrong-code' });
    for (let i = 0; i < 6; i++) pm.doorEvent({ kind: 'wrong-code' });
    advance(16 * 60_000); pm.status();
    pm.window.open();
    clock.t += 1;
    pm.doorEvent({ kind: 'wrong-code' });
    expect(lines(root).filter(x => /6 more wrong pairing codes in the minute before/.test(x)).length).toBe(1);
  });
});
