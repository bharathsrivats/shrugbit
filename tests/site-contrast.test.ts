// The static pages (the site, the playgrounds, X-ray, the proof page) and their share cards keep text readable in both themes.
// 2026-11-18 walk of the 6 site pages in light and dark: the third ink (labels, notes, footers, table heads) was 3.3 to 4.4 to 1 on
// the light paper, under the 4.5 to 1 floor for normal text (WCAG 2.2, 1.4.3). The palette is written out in several sources and
// built into several pages, so this test reads every copy, light and dark, and checks every ink against every paper it sits on.
// A new copy with a weak ink fails here, wherever it is.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8');

/** Sources and built pages that carry the site palette (paper, sheet, ink, ink-2, ink-3). */
const PALETTE_FILES = [
  'site/index.html',
  'src/guard-playground/page.css', 'src/xray/page.css', 'site/play/src/page.css', 'scripts/build-proof-page.ts',
  'site/guard/index.html', 'site/guard/artifact.html', 'site/play/index.html', 'site/play/artifact.html',
  'site/xray/index.html', 'site/xray/artifact.html', 'site/proof/index.html',
];

const lum = (hex: string) => {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** Every block that defines --paper, with the colours it defines (a light block, a dark media block, a dark data-theme block). */
function palettes(text: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const m of text.matchAll(/\{([^{}]*--paper\s*:[^{}]*)\}/g)) {
    const vars: Record<string, string> = {};
    for (const v of m[1].matchAll(/--(paper|sheet|ink|ink-2|ink-3)\s*:\s*(#[0-9a-fA-F]{6})/g)) vars[v[1]] = v[2].toLowerCase();
    out.push(vars);
  }
  return out;
}

describe('site palette: every ink is at least 4.5 to 1 on every paper, in light and dark', () => {
  it.each(PALETTE_FILES)('%s', f => {
    const blocks = palettes(read(f));
    expect(blocks.length, `${f} defines its palette`).toBeGreaterThanOrEqual(2);
    for (const b of blocks) {
      for (const ink of ['ink', 'ink-2', 'ink-3'] as const) {
        if (!b[ink]) continue;
        for (const ground of ['paper', 'sheet'] as const) {
          if (!b[ground]) continue;
          const r = ratio(b[ink], b[ground]);
          expect(r, `${f}: --${ink} ${b[ink]} on --${ground} ${b[ground]} is ${r.toFixed(2)} to 1`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});

describe('share cards: the third ink on the card paper is at least 4.5 to 1', () => {
  it.each(['src/xray/card.ts', 'src/guard-playground/card.ts'])('%s', f => {
    const t = read(f);
    const ink3 = /const INK3 = '(#[0-9a-fA-F]{6})'/.exec(t)?.[1];
    const paper = /const PAPER = '(#[0-9a-fA-F]{6})'/.exec(t)?.[1];
    expect(ink3 && paper, `${f} names INK3 and PAPER`).toBeTruthy();
    const r = ratio(ink3!, paper!);
    expect(r, `${f}: INK3 ${ink3} on PAPER ${paper} is ${r.toFixed(2)} to 1`).toBeGreaterThanOrEqual(4.5);
  });
});
