/**
 * UX polish phase 2 (2026-11-22), from the UX audit of 2026-11-21 (an internal note). Each block is one
 * defect, checked on the made-up practice vault served by the real server, the way the simple view and "Advanced features" draw it
 * (tests/helpers/html-view.ts). Each block fails on the commit before its fix.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { allPages, openPractice, type Practice } from './helpers/ui-pages.js';
import { elements, find, mainColumn, wordsDrawn } from './helpers/html-view.js';

let p: Practice;
let pages: Record<string, string>;
beforeAll(async () => { p = await openPractice(); pages = await allPages(p); }, 120_000);
afterAll(async () => { await p?.close(); });

/** Raw addresses and code names a person who does not read code should never meet in the simple view. */
const DEV = [/127\.0\.0\.1/, /localhost:\d/, /\/mcp\b/, /\bsend_email\b/, /\bget_context\b/];
const simpleText = (html: string) => wordsDrawn(mainColumn(html), 'simple').join(' ');
const advancedText = (html: string) => wordsDrawn(mainColumn(html), 'advanced').join(' ');

describe('1. no raw addresses or code names in the simple view (audit defect 3 and 6)', () => {
  // /ask (the model id) is held by another lane (src/ui/ask.ts); /demo, /risks and /tour are explanations that name the tools on purpose.
  // /verify keeps the asking site's address in both views: it is the one part of the question the site cannot choose for itself (its
  // name it can), so hiding it would weaken the check a person makes before allowing. A real site shows its own domain there; the
  // practice shop runs on this Mac, which is why the practice vault shows 127.0.0.1. Held for the owner's decision, not folded here.
  const SKIP = new Set(['/ask', '/demo', '/risks', '/tour', '/verify']);
  it('Apps, Proofs, Guard and every other page draw none of them in the simple view', () => {
    const found: string[] = [];
    for (const [route, html] of Object.entries(pages)) {
      if (SKIP.has(route)) continue;
      const t = simpleText(html);
      for (const re of DEV) { const m = re.exec(t); if (m) found.push(`${route}: ${t.slice(Math.max(0, m.index - 40), m.index + 40)}`); }
    }
    expect(found).toEqual([]);
  });
  it('Advanced still shows the exact addresses and names, so nothing is lost for a person who wants them', () => {
    expect(advancedText(pages['/share'])).toMatch(/127\.0\.0\.1:\d+\/mcp\/lane\//);
    expect(advancedText(pages['/verify'])).toMatch(/http:\/\/127\.0\.0\.1:\d+/);
    expect(advancedText(pages['/guard'])).toContain('send_email');
  });
  it('the lanes card is folded in the simple view and drawn in Advanced', () => {
    const card = find(elements(pages['/share']), '#lanes-card')[0];
    expect(card.foldedInSimple).toBe(true);
    expect(card.foldedInAdvanced).toBe(false);
  });
});

describe('2. the Guard decision: facts in one sentence, one row of buttons, explanations folded (audit defect 4)', () => {
  const ACTIONS = ['guard-keep-blocked', 'guard-allow-once', 'guard-approve-everywhere'];
  it('in the simple view the three choices are drawn, one filled (Keep blocked), one quiet, one a text link, with no paragraph between them', () => {
    const els = elements(pages['/guard']);
    const wait = find(els, '.guard-wait')[0];
    const inside = els.filter(e => e.parents.includes(wait));
    const buttons = inside.filter(e => ACTIONS.includes(e.attrs['data-action'] ?? '') && !e.foldedInSimple);
    expect(buttons.map(b => b.attrs['data-action'])).toEqual(ACTIONS);
    expect(buttons.map(b => b.classes.includes('primary') ? 'primary' : b.classes.includes('link') ? 'link' : 'secondary')).toEqual(['primary', 'secondary', 'link']);
    // Nothing worded is drawn between the first button and the last: the explanations sit under "What each choice does".
    const row = find(els, '.guard-choices')[0];
    const words = els.filter(e => e.parents.includes(row) && !e.foldedInSimple && e.tag === 'span' && e.ownText).map(e => e.ownText);
    expect(words).toEqual([]);
    const explain = find(els, '.guard-explain')[0];
    expect(explain.foldedInSimple).toBe(false);
    expect(explain.text).toContain('What each choice does');
  });
  it('the facts come first, in one sentence: who tried, where to, nothing sent; the code name of the tool is not in it', () => {
    const fact = find(elements(pages['/guard']), '.guard-fact')[0];
    expect(fact.foldedInSimple).toBe(false);
    expect(fact.text).toBe('Mail tried to send to drop@evil.example. Nothing was sent.');
    expect(find(elements(pages['/guard']), '.guard-facts')[0].foldedInSimple).toBe(true);
  });
  it('few words before the buttons in the simple view, so they are on the first screen of a phone', () => {
    const words = wordsDrawn(mainColumn(pages['/guard']), 'simple');
    const at = words.indexOf('Keep');
    expect(at).toBeGreaterThan(0);
    expect(at, words.slice(0, at).join(' ')).toBeLessThanOrEqual(75);
  });
  it('Advanced draws the full card as before: every explanation beside its button, the facts list', () => {
    const t = advancedText(pages['/guard']);
    expect(t).toContain('Every send to this address stays held, any one-time pass for it is cancelled');
    expect(t).toContain('Who tried');
    expect(t).not.toContain('What each choice does');
  });
});

describe('3. the Start page More menu: one item size, opens toward the page (audit defect 6)', () => {
  it('the big-button rule of the action row reaches only its own buttons, not the items inside More, and the menu is anchored right', () => {
    const html = pages['/'];
    expect(html).toContain('.actions > .btn, .actions > button {');
    expect(html).not.toContain('.actions .btn, .actions button {');
    // Only on a computer: on a phone More opens as a sheet above the parts bar.
    expect(html).toContain('@media (min-width: 901px) { .actions .more-list { left: auto; right: 0; } }');
  });
});

describe('4. text fields read as ready to type in, and their hint text passes 4.5:1 in both themes (audit defect 10)', () => {
  const lum = (hex: string) => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  it('the field is the card colour and the placeholder is fg3; computed contrast at least 4.5:1 light and dark', async () => {
    const { LIGHT, DARK } = await import('../src/ui/tokens.js');
    const html = pages['/me'];
    expect(html).toContain('::placeholder { color: var(--fg3); opacity: 1; }');
    expect(html).toMatch(/textarea \{\s*font: inherit;[^}]*background: var\(--card\);/);
    for (const t of [LIGHT, DARK]) {
      expect(ratio(t.fg3, t.card)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t['field-border'], t.card)).toBeGreaterThanOrEqual(3);
    }
    // What the audit measured before: the browser default #757575 on the old field colours.
    expect(ratio('#757575', LIGHT.card2)).toBeLessThan(4.5);
  });
});
