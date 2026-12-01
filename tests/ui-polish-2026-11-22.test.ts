// Launch polish, simple view (2026-11-22), from the UX audit of 2026-11-21 (an internal note), the items its
// phase 2 left open. Each block fails on the commit before its change.
//   1. One shape: four radii and three control heights as tokens (src/ui/tokens.ts), and the shared styles use only them (defects 10, 15, 18).
//   2. Settings opens with one calm line, not a list of "not yet" stamps with nothing to press (defect 8).
//   3. One name per page in each view: navigation, heading and browser tab agree (defects 2 and 20).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { RADIUS, CONTROL, shapeVars } from '../src/ui/tokens.js';
import vm from 'node:vm';
import { page, VIEW_NAMES, withAdvanced, NAV_JS } from '../src/ui/layout.js';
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

  describe('3. one name per page in each view', () => {
    const ROUTE: Record<string, string> = { me: '/me', share: '/share', verify: '/verify', wishlist: '/wishlist', vault: '/vault', tags: '/tags', market: '/market', chest: '/chest' };
    const title = (html: string) => /<title>([^<]*)<\/title>/.exec(html)?.[1];
    const h1 = (html: string, view: 'simple' | 'advanced') => {
      const all = elements(html);
      const h = find(all, 'h1')[0];
      return all.filter(e => e.parents.includes(h) && !(view === 'simple' ? e.foldedInSimple : e.foldedInAdvanced) && e.tag === 'span').map(e => e.text).join(' ') || h.text;
    };
    it.each(Object.entries(VIEW_NAMES))('%s: the heading is the simple word in the simple view and the Advanced word in Advanced; the head names both for the tab title', (tab, names) => {
      const [adv, basic] = names!;
      const route = ROUTE[tab];
      expect(title(simple[route])).toBe(`Shrugbit ${basic}`);
      expect(h1(simple[route], 'simple')).toBe(basic);
      expect(h1(advanced[route], 'advanced')).toBe(adv);
      // The page is sent the same in both views; the switch's script reads these names to set the tab title (block below).
      expect(simple[route]).toContain(`<meta name="shrugbit-view-names" content="${basic}|${adv}">`);
    });
    it('the switch\'s script sets the tab title from those names: Advanced word on load with Advanced on, back on a press', () => {
      const run = (adv: boolean, t: string) => {
        const doc: Record<string, unknown> = { title: t };
        const cls = new Set<string>(adv ? ['adv'] : []);
        const boxes: Array<{ checked: boolean; setAttribute: () => void; hasAttribute: (k: string) => boolean }> = [{ checked: adv, setAttribute: () => {}, hasAttribute: (k: string) => k === 'data-adv-switch' }];
        let onChange: (e: unknown) => void = () => {};
        Object.assign(doc, {
          documentElement: { classList: { contains: (c: string) => cls.has(c), toggle: (c: string, v: boolean) => (v ? cls.add(c) : cls.delete(c)) } },
          querySelector: (q: string) => (q.includes('shrugbit-view-names') ? { getAttribute: () => 'Notes|Me' } : null),
          querySelectorAll: () => boxes,
          addEventListener: (_t: string, f: (e: unknown) => void) => { onChange = f; },
        });
        vm.runInNewContext(NAV_JS, { document: doc, localStorage: { getItem: () => null, removeItem: () => {} }, fetch: () => Promise.resolve({ ok: true }), JSON, Promise });
        return { doc, press: (v: boolean) => { boxes[0].checked = v; onChange({ target: boxes[0] }); } };
      };
      const a = run(true, 'Shrugbit Notes');
      expect(a.doc.title).toBe('Shrugbit Me');
      a.press(false);
      expect(a.doc.title).toBe('Shrugbit Notes');
      const w = run(true, 'Work · Shrugbit Notes');
      expect(w.doc.title).toBe('Work · Shrugbit Me');
      expect(run(false, 'Shrugbit Notes').doc.title).toBe('Shrugbit Notes');
    });
    it('the simple names are the navigation\'s words, and Market is one page (the proof market demo has its own name)', () => {
      const nav = (html: string) => { const all = elements(html); const n = find(all, 'nav').find(e => e.attrs['aria-label'] === 'Parts')!; return all.filter(e => e.tag === 'a' && e.parents.includes(n)).map(e => e.text.split(',')[0].trim()); };
      const words = nav(simple['/']);
      for (const t of ['me', 'share', 'verify', 'wishlist']) expect(words).toContain(VIEW_NAMES[t as 'me']![1]);
      expect(h1(simple['/market'], 'simple')).toBe('Proof market');
      expect(h1(simple['/wishlist'], 'simple')).toBe('Market');
    });
    it('a page whose title is not a view name keeps it and has no names to swap; the server\'s workspace prefix still fits', () => {
      const ask = page({ title: 'Ask', tab: 'ask', body: '', nonce: 'n' });
      expect(title(ask)).toBe('Shrugbit Ask');
      expect(ask).not.toContain('<meta name="shrugbit-view-names"');
      const named = page({ title: 'Me', tab: 'me', body: '', nonce: 'n' }).replace('<title>Shrugbit ', '<title>Work · Shrugbit ');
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
