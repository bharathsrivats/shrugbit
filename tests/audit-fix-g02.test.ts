// Audit 2026-11-19, G-02 (SECURITY controls 19 and 20): when the cut of a long run-on sentence falls inside a spaced Iron Chest value,
// no character of the value reaches the app, and text far from the cut still goes.
import { describe, it, expect } from 'vitest';
import { needleFor, withoutPieces } from '../src/chest/match.js';
import { screenText } from '../src/guard/guard.js';

const needles = withoutPieces([needleFor({ id: 'p', kind: 'id', value: 'X4729183' })]);
const tail = 'y tengo mucho trabajo que hacer todos los dias '.repeat(8);
const lead = 'mi amiga dice que la escuela empieza pronto '.repeat(20);

describe('G-02: the cut falls inside a value', () => {
  it('no character of the passport survives at any cut position, in three spellings', () => {
    let runs = 0;
    for (const form of ['X 4729 183', 'X-4729-183', 'X 4 7 2 9 1 8 3']) {
      for (let len = 540; len <= 650; len++) {
        const r = screenText(`${lead.slice(0, len)} ${form} ${tail}`, needles).text;
        runs++;
        expect(r, `${form} at ${len}`).not.toMatch(/X/);
        expect(r, `${form} at ${len}`).not.toMatch(/\d/);
      }
    }
    expect(runs).toBe(111 * 3);
  });
  it('the words far from the cut still go: only the cut and the short tokens beside it are withheld', () => {
    const r = screenText(`${lead.slice(0, 595)} X 4729 183 ${tail}`, needles).text;
    expect(r).toContain('mi amiga dice que la escuela');
    expect(r).not.toMatch(/X/);
  });
  it('an ordinary long run-on sentence without the value is untouched', () => {
    const t = `${lead} ${tail}`;
    expect(screenText(t, needles).text).toBe(t);
  });
});
