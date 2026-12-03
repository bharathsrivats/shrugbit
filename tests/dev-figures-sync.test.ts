// One place for the five-person accuracy figures (2026-11-21). Pages carry each figure in a marker, <!--fig:small.right-->66<!--/fig-->, and
// docs/claims.json holds the value once in "devFigures". When the answer checker changes and the figures move, one registry update plus
// `node scripts/sync-dev-figures.mjs` moves every page; this test fails when a page, or the registry's own pairs, disagree. It reads files only.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error a plain .mjs script with no types
import { PAGES, syncText, syncRegistry, lookup } from '../scripts/sync-dev-figures.mjs';

const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const raw = read('docs/claims.json');
const figures = JSON.parse(raw).devFigures;

describe('the five-person figures on every page are the registry\'s', () => {
  for (const p of PAGES as string[]) {
    it(`${p}: every marker holds the registry's value, and the page has markers`, () => {
      const text = read(p);
      expect(text).toMatch(/<!--fig:/);
      expect(syncText(text, figures).drift).toEqual([]);
    });
  }
  it('the registry\'s ask.dev5 pairs are written from devFigures', () => { expect(syncRegistry(raw).drift).toEqual([]); });
  it('running the script would change no file (the sync is idempotent)', () => {
    for (const p of PAGES as string[]) expect(syncText(read(p), figures).text === read(p), p).toBe(true);
    expect(syncRegistry(raw).text === raw).toBe(true);
  });
  it('every devFigures value the pages name exists (an unknown marker fails)', () => {
    for (const p of PAGES as string[]) for (const m of read(p).matchAll(/<!--fig:([A-Za-z0-9_.]+)-->/g)) expect(() => lookup(figures, m[1]), `${p}: ${m[1]}`).not.toThrow();
    expect(() => lookup(figures, 'small.nonsense')).toThrow();
  });
  it('the check bites: one registry number changed makes every page that states it drift, and a page edited by hand drifts too', () => {
    const moved = JSON.parse(JSON.stringify(figures)); moved.small.right += 1; moved.strong.right -= 1;
    const readme = syncText(read('docs/TECHNICAL.md'), moved);
    expect(readme.drift.some((d: string) => d.startsWith('small.right'))).toBe(true);
    expect(readme.drift.some((d: string) => d.startsWith('strong.right'))).toBe(true);
    expect(syncText(readme.text, moved).drift).toEqual([]); // the script's own output is in step
    const edited = read('docs/TECHNICAL.md').replace(`<!--fig:small.right-->${figures.small.right}<!--/fig-->`, `<!--fig:small.right-->${figures.small.right + 5}<!--/fig-->`);
    expect(edited).not.toBe(read('docs/TECHNICAL.md'));
    expect(syncText(edited, figures).drift.length).toBeGreaterThan(0);
    const movedReg = JSON.stringify({ ...JSON.parse(raw), devFigures: moved }, null, 1);
    expect(movedReg).not.toBe(raw);
  });
});
