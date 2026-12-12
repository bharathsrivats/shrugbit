// Each block fails on the commit before its change.
// 1. One shape: four radii and three control heights as tokens (src/ui/tokens.ts), and the shared styles use only them (defects 10, 15, 18).
// 2. Settings opens with one calm line, not a list of "not yet" stamps with nothing to press (defect 8).
// 3. One name per page, the same in both views: navigation, heading and browser tab agree (defects 2 and 20).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { RADIUS, CONTROL, shapeVars } from '../src/ui/tokens.js';
import { page, PAGE_NAMES, withAdvanced } from '../src/ui/layout.js';
import { openPractice, allPages, type Practice } from './helpers/ui-pages.js';
import { elements, find, mainColumn, wordsDrawn } from './helpers/html-view.js';

const layout = fs.readFileSync(path.resolve('src/ui/layout.ts'), 'utf8');
const css = layout.slice(layout.indexOf('const CSS = `'), layout.indexOf('`;', layout.indexOf('const CSS = `')));
const rule = (sel: string) => { const i = css.indexOf(`\n${sel} {`); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };

describe('1. one shape: four radii, three control heights, used by the shared styles', () => {
  it('the scale is the audit\'s: radii 6, 10, 14 and 999 px; heights 32, 44 and 48 px', () => {
    expect(RADIUS).toEqual({ sm: '6px', md: '10px', lg: '14px', pill: '999px' });
    expect(CONTROL).toEqual({ sm: '2rem', md: '2.75rem', lg: '3rem' });
    expect(page({ title: 't', tab: 'start', body: '', nonce: 'n' })).toContain(shapeVars());
  });
  it('the shared styles write no corner by hand: every radius is a token, a circle (50%) or none', () => {
    const bad = [...css.matchAll(/border-radius:\s*([^;}]+)/g)].map(m => m[1].trim())
      .filter(v => !/^var\(--(r-(sm|md|lg|pill)|radius|radius-sm)\)$/.test(v) && v !== '50%' && v !== '0');
    expect(bad).toEqual([]);
  });
  it('the older names point at the scale, so every page\'s own styles follow it', () => {
    expect(css).toContain('--radius: var(--r-lg); --radius-sm: var(--r-md);');
  });
  it('every button and field is one height (44 px); the one main action of a page is the large one (48 px)', () => {
    expect(rule('.btn, button')).toContain('min-height: var(--control-md)');
    expect(rule('.btn, button')).toContain('align-items: center');
    expect(css).toMatch(/input:not\(\[type\]\), input\[type=text\][^{]*\{[^}]*min-height: var\(--control-md\)/);
    expect(rule('.actions > .btn, .actions > button')).toContain('min-height: var(--control-lg)');
    expect(rule('details.more > summary')).toContain('min-height: var(--control-md)');
  });
  it('the status line, which wraps on a phone, is never a pill (it became a lozenge at 3 lines)', () => {
    // 2026-11-27 ledger line: a full-width hairline row with no box, so no radius at all (still never a pill).
    expect(rule('.status')).toContain('border-radius: 0');
    expect(rule('.status')).not.toContain('r-pill');
  });
});

describe('served pages (the practice vault)', () => {
  let p: Practice;
  let simple: Record<string, string>;
  let advanced: Record<string, string>;
  beforeAll(async () => {
    p = await openPractice();
    simple = await allPages(p);
    await p.post('/api/display/advanced', { on: true });
    advanced = await allPages(p);
  }, 120_000);
  afterAll(async () => { await p?.close(); });

  describe('2. Settings opens calm', () => {
    it('the simple view\'s heading says how much protection is on, not "how safe"; every thing not on yet stays drawn (no warning folded)', () => {
      const all = elements(simple['/vault']);
      const c = all.find(e => e.attrs.id === 'device-check');
      expect(c, 'the practice vault shows the Mac check card').toBeTruthy();
      const h2 = all.find(e => e.tag === 'h2' && e.parents.includes(c!))!;
      const drawn = all.filter(e => e.parents.includes(h2) && !e.foldedInSimple).map(e => e.text).join(' ');
      expect(drawn).toMatch(/^Protection on this Mac: \d of \d on$/);
      const [good, of] = /(\d) of (\d)/.exec(drawn)!.slice(1).map(Number);
      const rows = all.filter(e => e.parents.includes(c!) && e.attrs['data-state']);
      expect(rows.length).toBe(of);
      const notYet = rows.filter(e => e.attrs['data-state'] !== 'ok');
      expect(notYet.length).toBe(of - good);
      for (const row of notYet) expect(row.foldedInSimple).toBe(false);
    });
    it('Advanced draws the card as before: the old heading and every row', () => {
      const t = wordsDrawn(mainColumn(advanced['/vault']), 'advanced').join(' ');
      expect(t).toMatch(/How safe is this Mac: \d of \d/);
      expect(t).not.toContain('Protection on this Mac');
    });
  });

  describe('3. one name per page, the same in both views', () => {
    const ROUTE: Record<string, string> = { me: '/me', share: '/share', verify: '/verify', wishlist: '/wishlist', vault: '/vault', tags: '/tags', market: '/market', chest: '/chest', profile: '/profile', phone: '/phone' };
    const title = (html: string) => /<title>([^<]*)<\/title>/.exec(html)?.[1];
    const h1 = (html: string) => find(elements(html), 'h1')[0];
    const heading = (html: string) => { const all = elements(html); const h = h1(html); return [h.text, ...all.filter(e => e.parents.includes(h)).map(e => e.text)].join(' ').trim(); };
    const navWord = (html: string, route: string, label: string) => {
      const all = elements(html); const n = find(all, 'nav').find(e => e.attrs['aria-label'] === label)!;
      const a = all.find(e => e.tag === 'a' && e.attrs.href === route && e.parents.includes(n));
      return a && [a.text, ...all.filter(e => e.parents.includes(a) && e.tag === 'span' && !(e.attrs.class ?? '').includes('sr') && !(e.attrs.class ?? '').includes('pdot')).map(e => e.text)].join(' ').trim().split(',')[0];
    };
    it.each(Object.entries(PAGE_NAMES))('%s: heading, tab title and the full list use one word, with "Advanced features" off and on', (tab, name) => {
      const route = ROUTE[tab];
      for (const html of [simple[route], advanced[route]]) {
        expect(title(html)).toBe(`Shrugbit ${name}`);
        expect(heading(html)).toBe(name);
        expect(html).not.toContain('shrugbit-view-names');
      }
    });
    it('the five parts and Apps are called the same in the short navigation, and the two market pages differ', () => {
      const all = elements(simple['/']); const n = find(all, 'nav').find(e => e.attrs['aria-label'] === 'Parts')!;
      const words = all.filter(e => e.tag === 'a' && e.parents.includes(n)).map(e => e.text.split(',')[0].trim()).join('|') + '|' + all.filter(e => e.tag === 'span' && e.parents.includes(n)).map(e => e.text).join('|');
      for (const t of ['me', 'share', 'verify', 'wishlist', 'chest'] as const) expect(words).toContain(PAGE_NAMES[t]);
      expect(heading(simple['/market'])).toBe('Proof market');
      expect(heading(simple['/wishlist'])).toBe('Market');
    });
    it('the server\'s workspace prefix still fits the title', () => {
      const named = page({ title: 'Notes', tab: 'me', body: '', nonce: 'n' }).replace('<title>Shrugbit ', '<title>Work · Shrugbit ');
      expect(title(named)).toBe('Work · Shrugbit Notes');
      expect(withAdvanced(named, true).replace('<html lang="en" class="adv">', '<html lang="en">')).toBe(named);
    });
  });
});

describe('4. finish pass', () => {
  it('the sidebar\'s Lock reads from the left like the parts above it, though every other button centres its label', () => {
    expect(css).toMatch(/\n\.lock-btn \{ justify-content: flex-start; \}/);
  });
  it('the sidebar\'s colour and edge run the full height of a long page on a computer, under the sticky sidebar', () => {
    expect(css).toContain(".shell::before { content: ''; position: absolute; top: 0; bottom: 0; left: 0; width: 236px; background: var(--side); border-right: 1px solid var(--border); z-index: -1; pointer-events: none; }");
    expect(css).toMatch(/\.shell \{ display: grid; grid-template-columns: 236px /);
  });
});
