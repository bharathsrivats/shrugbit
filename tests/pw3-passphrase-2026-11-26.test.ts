// Audit round 2 of 4b0c4c3: a passphrase of plain words after the label, and "pass" with no colon on a login line. Made-up values.
import { describe, it, expect } from 'vitest';
import { outgoingPasswordLines, cutPasswordLines } from '../src/guard/line-rule.js';
import { passwordLines } from '../src/context/password-lines.js';

const held = (t: string) => { const o: { start: number; end: number }[] = []; passwordLines(t, o as never); return o.length > 0; };

describe('a passphrase of words, and "pass" on a login line', () => {
  const lines = ['passphrase: correct horse battery staple', 'Password: correct horse battery staple', 'login admin / pass Zq8!vT2m', 'username kofi pass 7t!Rwq9a'];
  for (const t of lines) {
    it(`held on every path: ${t}`, () => {
      expect(held(t)).toBe(true);
      expect(cutPasswordLines(t).text).not.toMatch(/staple|Zq8|7t!R/);
      expect(outgoingPasswordLines({ text: t })).toBe(true);
    });
  }
  it('"pass" outside a login line, and a single plain word after the label, stay as before', () => {
    expect(held('please pass Zq8!vT2m to the next stage')).toBe(false);
    expect(held('the tests pass on CI')).toBe(false);
  });
  it('linear on 100k characters of hostile input', () => {
    for (const unit of ['pass ', 'login pass ', 'passphrase: a b ', 'password\n']) {
      const t0 = performance.now(); held(unit.repeat(Math.ceil(50_000 / unit.length))); const a = performance.now() - t0;
      const t1 = performance.now(); held(unit.repeat(Math.ceil(100_000 / unit.length))); const b = performance.now() - t1;
      expect(b).toBeLessThan(Math.max(4 * a, 400));
    }
    const pieces = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`k${i}`, i % 2 ? 'password' : 'plain words here x']));
    const t2 = performance.now(); outgoingPasswordLines(pieces); expect(performance.now() - t2).toBeLessThan(3000);
  });
});

