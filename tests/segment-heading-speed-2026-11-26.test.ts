// A "#" heading line is read in linear time (2026-11-26). The pattern that read it took 12.5 s on a heading of 100,000 "#"
// with a letter after them. The pattern is kept here as the reference: on short random lines the splitter must call exactly
// the same lines headings, at the same level, with the same words. All text is made up.
import { describe, it, expect } from 'vitest';
import { segment } from '../src/sentinel/segment.js';

const REFERENCE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

describe('heading lines', () => {
  it('reads 100,000 characters of hostile heading in time', () => {
    const n = 100_000;
    for (const line of [`# x${'#'.repeat(n)}y`, `## x${' #'.repeat(n / 2)}y`, `# ${' '.repeat(n)}x`, `# x${' '.repeat(n)}y`, `# x${'# '.repeat(n / 2)}`, `#${' '.repeat(n)}`, '#'.repeat(n), `# ${'#'.repeat(n)}y`]) {
      const t0 = performance.now();
      segment(`${line}\nThe pond is full.`);
      expect(performance.now() - t0, line.slice(0, 12)).toBeLessThan(1500);
    }
  });
  it('answers as the old pattern did on 20,000 seeded random lines', () => {
    let seed = 20261126;
    const next = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
    const parts = ['#', '#', '#', '##', '#######', ' ', ' ', '\t', '\r', '\u2028', '\u00a0', 'a', 'b', '.', '-'];
    let headings = 0;
    for (let k = 0; k < 20_000; k++) {
      let line = '#'.repeat(next(8)) + (next(4) ? ' ' : '');
      for (let i = next(12); i > 0; i--) line += parts[next(parts.length)];
      const m = REFERENCE.exec(line);
      const segs = segment(`${line}\nzz`);
      const found = segs.find(s => s.unit === 'heading');
      expect(!!found, JSON.stringify(line)).toBe(!!m);
      if (!m) continue;
      headings++;
      expect([found!.level, segs[segs.length - 1].path], JSON.stringify(line)).toEqual([m[1].length, [m[2].trim()]]);
    }
    expect(headings).toBeGreaterThan(3000);
  });
});
