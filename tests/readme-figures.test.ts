// The README's five figures (docs/figures/readme-*.svg) are drawn by one script in one house style. This holds the committed
// files to that script, keeps them self-contained and described, and keeps every box and label clear of the edges (two earlier
// figures drew boxes and a caption against the frame).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error the drawing script is plain JavaScript
import { FIGURES, WIDTH, MARGIN } from '../scripts/build-readme-figures.mjs';

const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const NAMES = ['hero', 'flow', 'sees', 'example', 'ecosystem'];
const attr = (tag: string, name: string) => Number(new RegExp(`\\s${name}="([\\d.]+)"`).exec(tag)?.[1] ?? NaN);

describe('README figures', () => {
  it('the five figures the script draws are the five in docs/figures, and the README shows each one', () => {
    expect(Object.keys(FIGURES as object)).toEqual(NAMES);
    expect(fs.readdirSync(path.join(ROOT, 'docs/figures')).filter(f => f.endsWith('.svg')).sort()).toEqual(NAMES.map(n => `readme-${n}.svg`).sort());
    for (const n of NAMES) expect(read('README.md') + read('docs/TECHNICAL.md')).toContain(`figures/readme-${n}.svg`); // the README shows the hero; docs/TECHNICAL.md the rest
  });
  for (const name of NAMES) {
    describe(name, () => {
      const file = read(`docs/figures/readme-${name}.svg`);
      const height = Number(/viewBox="0 0 \d+ (\d+)"/.exec(file)?.[1]);
      it('is the output of the script (redraw with node scripts/build-readme-figures.mjs)', () => {
        expect(file).toBe((FIGURES as Record<string, () => string>)[name]!());
      });
      it('is described, has a dark form, loads nothing from outside and has no dash that stands for a pause', () => {
        expect(file).toMatch(/role="img"/);
        expect(file).toMatch(/<title id="t">[^<]+<\/title>\n<desc id="d">[^<]+<\/desc>/);
        expect(file).toContain('prefers-color-scheme:dark');
        expect(file).not.toMatch(/<script|<image|@import|url\(|(?:href|src)=/i);
        expect(file).not.toMatch(/[–—]/);
      });
      it('keeps every box and every line of words clear of the edges', () => {
        const boxes = (file.match(/<rect [^>]+>/g) ?? []).filter(r => !/class="bg"/.test(r) && !/class="navy"/.test(r) || attr(r, 'width') < WIDTH - 30);
        expect(boxes.length).toBeGreaterThan(0);
        for (const r of boxes) {
          const x = attr(r, 'x'), y = attr(r, 'y');
          expect(Math.min(x, y, WIDTH - x - attr(r, 'width'), height - y - attr(r, 'height')), r).toBeGreaterThanOrEqual(MARGIN);
        }
        for (const t of file.match(/<text [^>]+>[^<]*<\/text>/g) ?? []) {
          const words = t.replace(/<[^>]+>/g, ''), size = attr(t, 'font-size'), x = attr(t, 'x'), y = attr(t, 'y');
          const wide = words.length * size * 0.5; // a low estimate of the drawn width: a label that fails this certainly runs out
          const left = /text-anchor="middle"/.test(t) ? x - wide / 2 : x;
          expect(left, t).toBeGreaterThanOrEqual(MARGIN);
          expect(left + wide, t).toBeLessThanOrEqual(WIDTH - MARGIN);
          expect(y, t).toBeLessThanOrEqual(height - 16);
        }
      });
    });
  }
});
