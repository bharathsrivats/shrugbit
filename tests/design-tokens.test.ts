// The look is a system with rules a test can hold. Ink on paper: one accent for actions and links,
// colour otherwise meaning something, and every pair of text and background readable in both themes.
// 1. Every text colour on every surface it is used on is 4.5:1 or more; control edges and the focus ring are 3:1 or more (WCAG 2.2).
// 2. No glow, gradient fill or soft-shadow button returns to the shell or the Start page (the look this replaced).
// 3. Nothing that is read appears by animation: the Start page is complete the moment it loads.
// 5. The palette is data (src/ui/tokens.ts): layout.ts builds its themes from it and these tests read the objects.
// 6. One type scale: seven sizes in rem (12 13 14 16 20 28 40 px at the default), four weights (400 500 600 700), line height by role;
// no file under src/ui sets a size, weight or line height outside them. The three SVG share cards (receipt.ts) draw text by
// attribute on their own 1200 x 630 canvas, not in page pixels, so the CSS rules below do not reach them.
// 4. The shared cards put the product name and the line after it in one run of text, so a longer name can never sit on top of the line
// (found in the browser after the rename: the name overlapped "my receipt"); and one sentence is "1 sentence".
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { renderReceiptSvg, renderAppetiteSvg, renderImportCardSvg, type ReceiptData } from '../src/ui/receipt.js';
import { LIGHT, DARK, TYPE, WEIGHTS, cssVars, typeVars } from '../src/ui/tokens.js';
import { page } from '../src/ui/layout.js';

const layout = fs.readFileSync(path.resolve('src/ui/layout.ts'), 'utf8');
const welcome = fs.readFileSync(path.resolve('src/ui/welcome.ts'), 'utf8');

const tokens = (p: Record<string, string>) => p;
const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

const TEXT_PAIRS: Array<[string, string]> = [
  ['fg', 'bg'], ['fg', 'card'], ['fg', 'card2'], ['fg2', 'bg'], ['fg2', 'card'], ['fg2', 'card2'], ['fg3', 'bg'], ['fg3', 'card'], ['fg3', 'card2'], ['fg3', 'side'],
  ['accent-ink', 'bg'], ['accent-ink', 'card'], ['accent-fg', 'accent'], ['ok', 'ok-bg'], ['ok', 'card'], ['bad', 'bad-bg'], ['bad', 'card'], ['warn', 'warn-bg'], ['warn', 'card'],
  ['pub', 'pub-bg'], ['per', 'per-bg'], ['pri', 'pri-bg'],
  // The ink rail, the ink wells, and gold as text on paper.
  ['gold', 'bg'], ['gold', 'card'], ['gold', 'card2'], ['gold', 'gold-soft'],
  ['rail-fg', 'rail-bg'], ['rail-fg', 'rail-bg2'], ['rail-fg2', 'rail-bg'], ['rail-fg2', 'rail-bg2'], ['rail-fg3', 'rail-bg'], ['rail-fg3', 'rail-bg2'], ['rail-gold', 'rail-bg'], ['rail-gold', 'rail-bg2'],
  ['well-fg', 'well'], ['well-fg', 'well-2'], ['well-fg2', 'well'], ['well-fg2', 'well-2'], ['well-fg3', 'well'], ['well-fg3', 'well-2'], ['well-gold', 'well'], ['well-gold', 'well-2'], ['well-2', 'well-gold'],
  ['well-ok', 'well'], ['well-warn', 'well'], ['well-pub', 'well'], ['well-bad', 'well'], ['well-ok', 'well-2'], ['well-warn', 'well-2'], ['well-pub', 'well-2'], ['well-bad', 'well-2'], ['gold-1', 'well'],
];
const EDGE_PAIRS: Array<[string, string]> = [['field-border', 'card'], ['field-border', 'card2'], ['ring', 'bg'], ['ring', 'card'], ['accent', 'card'],
  ['rail-fg3', 'rail-bg2'], ['rail-ring', 'rail-bg'], ['well-fg3', 'well'], ['well-fg3', 'well-2'], ['rail-ring', 'well']];

describe.each([['light', tokens(LIGHT)], ['dark', tokens(DARK)]] as const)('the %s theme', (_name, t) => {
  it('defines every colour the pairs below use', () => {
    for (const k of new Set([...TEXT_PAIRS, ...EDGE_PAIRS].flat())) expect(t[k], `--${k}`).toMatch(/^#[0-9a-fA-F]{6}$/);
  });
  it.each(TEXT_PAIRS)('text --%s on --%s is 4.5:1 or more', (a, b) => { expect(ratio(t[a], t[b])).toBeGreaterThanOrEqual(4.5); });
  it.each(EDGE_PAIRS)('edge --%s on --%s is 3:1 or more', (a, b) => { expect(ratio(t[a], t[b])).toBeGreaterThanOrEqual(3); });
  it('white on the danger button is 4.5:1 or more', () => { expect(ratio('#ffffff', t.danger)).toBeGreaterThanOrEqual(4.5); });
});

describe('the look this replaced does not come back', () => {
  it('the shell has no glow, no gradient fill and no coloured button shadow', () => {
    expect(layout).not.toMatch(/--glow|radial-gradient/);
    const fills = [...layout.matchAll(/background(?:-image)?:\s*linear-gradient/g)];
    expect(fills).toEqual([]);
    expect(layout).not.toMatch(/\.btn-primary[^}]*box-shadow/);
  });
  it('the Start page has no gradient text and nothing that appears by animation', () => {
    expect(welcome).not.toMatch(/background-clip:\s*text|linear-gradient|@keyframes|animation:/);
  });
});

describe('the shared receipt card', () => {
  const d = { sentences: 5, ordinary: 4, locked: 1, secrets: 0, quarantined: 0, chest: 0, apps: 4, reads: 9, notesRead: 4, held: 1, chestBlocks: 0, weekOf: '2026-11-11', guard: { withheld: 0, held: 1, stopped: 0 } } as unknown as ReceiptData;
  const svg = renderReceiptSvg(d);
  it('puts the name and the line after it in one run of text, never two texts at fixed places', () => {
    expect(svg).toMatch(/<text x="56" y="30"[^>]*><tspan[^>]*>Shrugbit<\/tspan><tspan dx="14">my receipt/);
    expect(svg).not.toMatch(/<text x="150" y="30"/);
  });
  it('one sentence is "1 sentence"', () => {
    expect(svg).toContain('from 1 sentence I keep private');
    expect(renderReceiptSvg({ ...d, locked: 2 })).toContain('from 2 sentences I keep private');
  });
});

describe('one palette, read from one place (tokens.ts)', () => {
  const html = page({ title: 't', tab: 'start', body: '', nonce: 'n' });
  it('both themes define the same names', () => { expect(Object.keys(DARK)).toEqual(Object.keys(LIGHT)); });
  it('every colour is a six-digit hex', () => { for (const v of [...Object.values(LIGHT), ...Object.values(DARK)]) expect(v).toMatch(/^#[0-9a-f]{6}$/); });
  it('the page puts each theme into its:root block exactly as the objects say, light first and dark after the media query', () => {
    expect(html).toContain(cssVars(LIGHT));
    expect(html).toContain(cssVars(DARK));
    expect(html.indexOf(cssVars(LIGHT))).toBeLessThan(html.indexOf('prefers-color-scheme: dark'));
    expect(html.indexOf(cssVars(DARK))).toBeGreaterThan(html.indexOf('prefers-color-scheme: dark'));
  });
  it('layout.ts holds no palette colour by hand (hex only for the favicon, one white and the mark)', () => {
    const hex = layout.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    const allowed = new Set(['#fff', '#ffffff', '#000', '#111', '#e5e5e5']);
    expect(hex.filter(h => !allowed.has(h.toLowerCase())), 'palette colours typed into layout.ts').toEqual([]);
  });
});

describe('one type scale, four weights, line height by role', () => {
  const dir = path.resolve('src/ui');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.ts') && f !== 'tokens.ts');
  const text = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
  const html = page({ title: 't', tab: 'start', body: '', nonce: 'n' });

  it("the scale is seven steps in rem, so a person's own browser text size scales all of them", () => {
    expect(Object.keys(TYPE)).toEqual(['12', '13', '14', '16', '20', '28', '40']);
    for (const t of Object.values(TYPE)) expect(t.size).toMatch(/^[0-9.]+rem$/);
    expect(html).toContain(typeVars());
    expect([TYPE[12].size, TYPE[13].size, TYPE[14].size, TYPE[16].size, TYPE[20].size, TYPE[28].size, TYPE[40].size]).toEqual(['0.75rem', '0.8125rem', '0.875rem', '1rem', '1.25rem', '1.75rem', '2.5rem']);
  });
  it('line height by role: 1.5 for 14 and 16, 1.35 for 12 and 13, 1.2 for 20 and 28, 1.1 for 40', () => {
    expect([TYPE[12].line, TYPE[13].line, TYPE[14].line, TYPE[16].line, TYPE[20].line, TYPE[28].line, TYPE[40].line]).toEqual([1.35, 1.35, 1.5, 1.5, 1.2, 1.2, 1.1]);
  });
  it('the weights are 400, 500, 600 and 700 and nothing between', () => { expect([...WEIGHTS]).toEqual([400, 500, 600, 700]); });

  it.each(files)('%s sets no font size outside the scale', (f) => {
    const t = text(f);
    const bad: string[] = [];
    for (const m of t.matchAll(/font-size:\s*([^;"}`]+)/g)) {
      const v = m[1].trim();
      if (/^var\(--t-(12|13|14|16|20|28|40)\)$/.test(v) || v === 'inherit' || v === '0') continue;
      // the one em-relative rule: inline code inside running text follows the text around it
      if (v === '0.85em' && /code\s*\{[^}]*$/.test(t.slice(Math.max(0, m.index! - 40), m.index! + m[0].length))) continue;
      bad.push(v);
    }
    expect(bad).toEqual([]);
  });
  it.each(files)('%s sets no weight outside 400, 500, 600 and 700', (f) => {
    const bad = [...text(f).matchAll(/font-weight:\s*([^;"}`]+)/g)].map(m => m[1].trim()).filter(v => !/^(400|500|600|700|inherit)$/.test(v));
    expect(bad).toEqual([]);
  });
  it.each(files)('%s sets no line height outside the role tokens (sentence highlights keep 1.9)', (f) => {
    const bad = [...text(f).matchAll(/line-height:\s*([^;"}`]+)/g)].map(m => m[1].trim()).filter(v => !/^var\(--lh-(12|13|14|16|20|28|40)\)$/.test(v) && v !== '1.9' && v !== 'inherit');
    expect(bad).toEqual([]);
  });
  it('the body has no off-scale pixel size and uses the 16 step', () => { expect(layout).not.toMatch(/font-size:\s*15px/); expect(layout).toMatch(/body \{[^}]*font-size: var\(--t-16\)/); });
});

describe('the three share cards are drawn in the dark theme of the app (one system)', () => {
  const d = { sentences: 5, ordinary: 4, locked: 1, secrets: 0, quarantined: 0, chest: 1, apps: 4, reads: 9, notesRead: 4, held: 1, chestBlocks: 0, weekOf: '2026-11-12', guard: { withheld: 0, held: 1, stopped: 0 } } as unknown as ReceiptData;
  const cards: Array<[string, string]> = [
    ['receipt', renderReceiptSvg(d)],
    ['appetite', renderAppetiteSvg({ asked: 10, got: 6, days: 30, apps: [{ app: 'x', asked: 10, got: 6 }, { app: 'y', asked: 4, got: 0 }] } as never, { names: false, asOf: '2026-11-12' })],
    ['import', renderImportCardSvg({ source: 'ChatGPT', conversations: 12, secrets: 3, privateDetails: 2, instructions: 1, aiReplies: 40 })],
  ];
  const palette = new Set(Object.values(DARK).map(v => v.toLowerCase()));
  it.each(cards)('the %s card uses only colours of the dark palette', (_n, svg) => {
    const hex = [...new Set((svg.match(/#[0-9a-fA-F]{6}\b/g) ?? []).map(h => h.toLowerCase()))];
    expect(hex.filter(h => !palette.has(h))).toEqual([]);
  });
  it('the card colours mean what they mean in the app: reads --pub, kept private --ok, held back --warn, secrets stopped --bad', () => {
    expect(cards[0][1]).toContain(`fill="${DARK.pub}" font-weight="800"`);
    expect(cards[0][1]).toContain(`fill="${DARK.ok}" font-weight="800"`);
    expect(cards[0][1]).toContain(`fill="${DARK.warn}" font-weight="800"`);
    expect(cards[2][1]).toContain(`fill="${DARK.bad}" font-weight="800"`);
  });
  it.each([['fg', 'bg'], ['fg2', 'bg'], ['fg3', 'bg'], ['fg', 'card'], ['fg2', 'card'], ['fg3', 'card'], ['pub', 'card'], ['ok', 'card'], ['warn', 'card'], ['bad', 'card'], ['ok', 'border']])('card text --%s on --%s is 4.5:1 or more (3:1 for the bar against its track)', (a, b) => {
    expect(ratio(DARK[a as keyof typeof DARK], DARK[b as keyof typeof DARK])).toBeGreaterThanOrEqual(b === 'border' ? 3 : 4.5);
  });
});
