// The third red-team (2026-10-22) made four sentence rules take quadratic time: a 256 KB tool answer held Guard, and so
// all traffic, for 375 s. Each pump below took over a second at 64 KB before the fix; the whole set must now finish fast.
import { describe, expect, it } from 'vitest';
import { detectRanges, ruleSilos } from '../src/context/silo.js';

const rep = (u: string, n: number) => u.repeat(Math.ceil(n / u.length)).slice(0, n);
const PUMPS: Record<string, string> = {
  'sign-in token': rep('-eyJ', 256 * 1024),
  'foreign password word': rep('haslo:', 256 * 1024),
  'German password word': rep('passwort:', 256 * 1024),
  'login and password': rep('login=a/', 256 * 1024),
  'medical record number': 'MRN ' + rep('A', 256 * 1024),
};

describe('sentence rules run in linear time on hostile input', () => {
  for (const [name, text] of Object.entries(PUMPS)) it(`${name}: 256 KB in under 2 s`, () => {
    const t = performance.now();
    detectRanges(text);
    expect(performance.now() - t).toBeLessThan(2000);
  });
  it('still find what they found', () => {
    expect(ruleSilos('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dQw4w9WgXcQ7rT2mN8pL5vB1').secret).toBe(true);
    expect(ruleSilos('Moje hasło: Kot2024!').secret).toBe(true);
    expect(ruleSilos('login: maya / Tr0ub4dor&3').secret).toBe(true);
    expect(ruleSilos('MRN: 12345678 at the clinic').silos).toContain('health');
  });
});
