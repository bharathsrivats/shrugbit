// The pairing window after ten wrong codes. It used to shut itself, which let anyone who found the public address keep the
// owner's window shut by sending ten wrong codes. It now stays open and takes one try every five seconds for the whole window,
// whoever sends them: about 180 tries in the 15 minutes against 10^8 codes. A try that arrives too soon is refused without being
// compared, so it tells the sender nothing, not even about the right code.
import { describe, it, expect } from 'vitest';
import { ConnectionWindow, CODE_GUESSES, SLOW_TRY_MS, WINDOW_MS } from '../src/phone/window.js';

const open = () => { let t = 1_000_000; const w = new ConnectionWindow(() => t); w.open(); return { w, tick: (ms: number) => { t += ms; } }; };
const wrongOf = (code: string) => (code === '00000000' ? '11111111' : '00000000');

describe('the pairing window after ten wrong codes', () => {
  it('stays open: ten wrong tries do not shut it', () => {
    const { w } = open(); const bad = wrongOf(w.code().replace(/\s/g, ''));
    for (let i = 0; i < CODE_GUESSES; i++) expect(w.checkCode(bad)).toBe(false);
    expect(w.isOpen()).toBe(true);
    expect(w.status().closedBecause).toBeNull();
  });
  it('the first ten tries are taken as fast as they come; the eleventh and later one every five seconds', () => {
    const { w, tick } = open(); const bad = wrongOf(w.code().replace(/\s/g, ''));
    for (let i = 0; i < CODE_GUESSES; i++) w.checkCode(bad);
    expect(w.waiting()).toBe(false);
    w.checkCode(bad);                       // the eleventh is compared and starts the pace
    expect(w.waiting()).toBe(true);
    tick(SLOW_TRY_MS - 1); expect(w.waiting()).toBe(true);
    tick(1); expect(w.waiting()).toBe(false);
  });
  it('a try inside the five seconds is refused without being compared: the right code is refused too, and the pace is not reset by it', () => {
    const { w, tick } = open(); const code = w.code().replace(/\s/g, ''); const bad = wrongOf(code);
    for (let i = 0; i <= CODE_GUESSES; i++) w.checkCode(bad);
    expect(w.checkCode(code)).toBe(false);
    tick(SLOW_TRY_MS - 1); expect(w.checkCode(code)).toBe(false);
    tick(1); expect(w.checkCode(code)).toBe(true);
  });
  it('the pace holds for the whole window and counts every sender together: at most one compared try per five seconds', () => {
    const { w, tick } = open(); const code = w.code().replace(/\s/g, ''); const bad = wrongOf(code);
    for (let i = 0; i < CODE_GUESSES; i++) w.checkCode(bad);
    let compared = 0;
    for (let ms = 0; ms < WINDOW_MS - 1000; ms += 250) {
      tick(250);
      const was = w.waiting();
      w.checkCode(bad);
      if (!was) compared++;
    }
    expect(compared).toBeLessThanOrEqual(Math.ceil(WINDOW_MS / SLOW_TRY_MS) + 1);
    expect(compared).toBeGreaterThan(100);
  });
  it('a new press of Allow gives a new code and starts the count and the pace again; closing and expiry still shut it', () => {
    const { w, tick } = open(); const bad = wrongOf(w.code().replace(/\s/g, ''));
    for (let i = 0; i <= CODE_GUESSES; i++) w.checkCode(bad);
    expect(w.waiting()).toBe(true);
    w.open();
    expect(w.waiting()).toBe(false);
    expect(w.checkCode(w.code().replace(/\s/g, ''))).toBe(true);
    const b = open();
    b.w.close('closed'); expect(b.w.isOpen()).toBe(false);
    const c = open(); c.tick(WINDOW_MS + 1); expect(c.w.isOpen()).toBe(false); expect(c.w.status().closedBecause).toBe('expired');
    void tick;
  });
  // A stated limit, not a property to hold: the pace is shared by everyone because a phone that has never signed in cannot be told apart
  // from a stranger. A sender whose wrong try arrives inside every slot keeps the owner's tries from ever being compared, for as long as
  // they keep sending. It cannot find the code and cannot shut the window for good. (docs/PHONE.md and the risk list say so.)
  it('limit: a stranger sending one wrong try every few seconds keeps the owner from pairing while they keep sending, and nothing more', () => {
    const { w, tick } = open(); const code = w.code().replace(/\s/g, ''); const bad = wrongOf(code);
    for (let i = 0; i < CODE_GUESSES; i++) w.checkCode(bad);
    let ownerOk = 0, compared = 0;
    for (let ms = 0; ms < WINDOW_MS - 6000; ms += 100) {
      tick(100);
      if (ms % 5000 === 0) { const was = w.waiting(); w.checkCode(bad); if (!was) compared++; }   // the stranger takes each slot as it opens
      else if (ms % 7000 === 0 && w.checkCode(code)) ownerOk++;                                       // the owner tries in between
    }
    expect(ownerOk).toBe(0);
    expect(w.isOpen()).toBe(true);
    expect(compared).toBeLessThanOrEqual(Math.ceil(WINDOW_MS / SLOW_TRY_MS) + 1);
  });
});
