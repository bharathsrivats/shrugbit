/**
 * Q7 (2026-11-21): the command palette (src/ui/palette.ts), on the real practice vault for the titles, and in a small page model for
 * the keys, the focus and the roles. Every test builds its own page.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FUZZY_JS, paletteNotes } from '../src/ui/palette.js';
import { page } from '../src/ui/layout.js';
import { miniPage, type Mini } from './helpers/mini-dom.js';
import { openPractice, type Practice } from './helpers/ui-pages.js';

const score = new Function(`${FUZZY_JS}; return palScore;`)() as (q: string, s: string) => number;

const NOTES = [{ t: 'Trip to Lisbon in May', href: '/note/a' }, { t: 'Allergies and medicines', href: '/note/b' }];
const signedIn = (path = '/me', body = '<h1>Me</h1><button id="here" type="button">Here</button>') => page({ title: 'Me', tab: 'me', nonce: 'n', body });
const locked = () => page({ title: 'Locked', tab: 'vault', nonce: 'n', sideLock: false, body: '<h1>Shrugbit is locked</h1><form id="unlock"><input id="pw" type="password" name="secret"></form>' });

function open(m: Mini, mods = { metaKey: true }) { const e = m.doc.key('k', mods); return e; }
const q = (m: Mini) => m.doc.getElementById('pal-q')!;
const opts = (m: Mini) => m.doc.querySelectorAll('[role=option]');
const type = async (m: Mini, text: string) => { q(m).value = text; q(m).dispatch('input'); await m.settle(); };
const texts = (m: Mini) => opts(m).map(o => o.children[0].textContent);

describe('the match', { timeout: 60_000 }, () => {
  it('ranks a word as typed first, finds letters in order, and finds nothing for letters that are not there', () => {
    expect(score('imp', 'Import')).toBeGreaterThan(score('imp', 'Open Review'));
    expect(score('chst', 'Iron Chest')).toBeGreaterThan(0);
    expect(score('iron ch', 'Iron Chest')).toBeGreaterThan(0);
    expect(score('zzq', 'Iron Chest')).toBe(0);
    expect(score('lis', 'Trip to Lisbon in May')).toBeGreaterThan(score('lis', 'Allergies and medicines'));
  });
});

describe('the titles it searches', () => {
  it('each note by its own title and its own page; at most 2,000, each title at most 120 characters', () => {
    const many = Array.from({ length: 2100 }, (_, i) => ({ id: `n${i}`, title: 'x'.repeat(200) }));
    const out = paletteNotes(many, id => `r-${id}`);
    expect(out.length).toBe(2000);
    expect(out[0]).toEqual({ t: 'x'.repeat(120), href: '/note/r-n0' });
  });

  let p: Practice;
  beforeAll(async () => { p = await openPractice(); }, 300_000);
  afterAll(async () => { await p?.close(); });

  it('the practice vault answers with its note titles, each to a page that opens; another site is refused', async () => {
    const r = await p.post('/api/palette/notes', {});
    expect(r.status).toBe(200);
    const notes = r.json.notes as Array<{ t: string; href: string }>;
    expect(notes.length).toBeGreaterThan(0);
    const me = (await p.get('/me')).text;
    for (const n of notes) expect(me).toContain(n.href.replace('/note/', ''));
    expect((await p.get(notes[0].href)).status).toBe(200);
    expect((await p.post('/api/palette/notes', {}, { Origin: 'http://evil.example' })).status).toBe(403);
  }, 60_000);
});

describe('the palette on a page', { timeout: 60_000 }, () => {
  it('every page has the quiet Search button, with the shortcut for this computer', () => {
    const m = miniPage(signedIn(), { platform: 'MacIntel' });
    const b = m.doc.querySelector('[data-palette]')!;
    expect(b.getAttribute('aria-keyshortcuts')).toBe('Meta+K Control+K');
    expect(b.getAttribute('aria-haspopup')).toBe('dialog');
    expect(b.querySelector('.find-kbd')!.textContent).toBe('⌘K');
    const w = miniPage(signedIn(), { platform: 'Win32' });
    expect(w.doc.querySelector('.find-kbd')!.textContent).toBe('Ctrl K');
    const lockedPage = miniPage(locked());
    expect(lockedPage.doc.querySelector('[data-palette]')).not.toBeNull();
  });

  it('each page is listed once, by its simple-view word (Chest), and found by its other name too (Iron Chest)', async () => {
    const m = miniPage(signedIn());
    open(m);
    const pages = opts(m).filter(o => o.children[1].textContent === 'Page').map(o => o.children[0].textContent);
    expect(new Set(pages).size).toBe(pages.length);
    expect(pages).toContain('Chest');
    expect(pages).not.toContain('Iron Chest');
    await type(m, 'iron chest');
    expect(texts(m)).toContain('Chest');
  });

  it('Cmd-K opens it as a dialog: a combobox over a listbox, focus in the search field; Ctrl-K too', () => {
    const m = miniPage(signedIn(), { api: () => ({ notes: NOTES }) });
    const e = open(m);
    expect(e.defaultPrevented).toBe(true);
    const d = m.doc.getElementById('pal')!;
    expect(d.tagName).toBe('DIALOG');
    expect(d.open).toBe(true);
    expect(q(m).getAttribute('role')).toBe('combobox');
    expect(q(m).getAttribute('aria-controls')).toBe('pal-list');
    expect(m.doc.getElementById('pal-list')!.getAttribute('role')).toBe('listbox');
    expect(m.doc.activeElement).toBe(q(m));
    const w = miniPage(signedIn());
    open(w, { ctrlKey: true } as never);
    expect(w.doc.getElementById('pal')!.open).toBe(true);
  });

  it('the sidebar button opens it as well', () => {
    const m = miniPage(signedIn());
    m.doc.querySelector('[data-palette]')!.click();
    expect(m.doc.getElementById('pal')!.open).toBe(true);
  });

  it('arrows move the choice (aria-selected and the active option); it wraps; Enter opens a page', async () => {
    const m = miniPage(signedIn());
    open(m);
    await type(m, 'import');
    expect(texts(m)[0]).toBe('Import');
    expect(opts(m)[0].getAttribute('aria-selected')).toBe('true');
    expect(q(m).getAttribute('aria-activedescendant')).toBe(opts(m)[0].id);
    q(m).focus();
    m.doc.key('ArrowDown');
    expect(opts(m)[1]?.getAttribute('aria-selected') ?? 'true').toBe('true');
    m.doc.key('ArrowUp');
    m.doc.key('ArrowUp');
    expect(opts(m)[opts(m).length - 1].getAttribute('aria-selected')).toBe('true');
    m.doc.key('Home');
    m.doc.key('Enter');
    expect(m.href).toBe('/import');
    expect(m.doc.getElementById('pal')!.open).toBe(false);
  });

  it('Escape closes it and gives the focus back to where it was; Tab stays inside', async () => {
    const m = miniPage(signedIn());
    const here = m.doc.getElementById('here')!;
    here.focus();
    open(m);
    const tab = m.doc.key('Tab');
    expect(tab.defaultPrevented).toBe(true);
    expect(m.doc.activeElement).toBe(q(m));
    m.doc.key('Escape');
    expect(m.doc.getElementById('pal')!.open).toBe(false);
    expect(m.doc.activeElement).toBe(here);
  });

  it('the person\'s own note titles are asked for once, from this Shrugbit, and found by a few letters', async () => {
    const m = miniPage(signedIn(), { api: (path) => (path === '/api/palette/notes' ? { notes: NOTES } : {}) });
    open(m);
    await m.settle();
    m.doc.key('Escape');
    open(m);
    await type(m, 'lisb');
    expect(m.calls.filter(c => c.path === '/api/palette/notes').length).toBe(1);
    expect(texts(m)[0]).toBe('Trip to Lisbon in May');
    expect(opts(m)[0].children[1].textContent).toBe('Note');
    m.doc.key('Enter');
    expect(m.href).toBe('/note/a');
  });

  it('nothing found is said in words', async () => {
    const m = miniPage(signedIn(), { api: () => ({ notes: NOTES }) });
    open(m);
    await type(m, 'qqqzzz');
    expect(opts(m).length).toBe(0);
    expect(m.doc.getElementById('pal-none')!.hidden).toBe(false);
  });

  it('Pause all apps and lock goes through the sidebar\'s own handler: its confirmation is asked, and a No sends nothing', async () => {
    const m = miniPage(signedIn(), { confirm: false, api: () => ({ notes: [] }) });
    open(m);
    await type(m, 'pause all');
    expect(texts(m)[0]).toBe('Pause all apps and lock');
    m.doc.key('Enter');
    await m.settle();
    // 2026-11-23 (UX final audit, reviewed): the question is asked in the page (askFirst, layout.ts), not by the browser's own confirm();
    // the property held here is the same: it is asked, and a No (Cancel) sends nothing.
    const d = (m.doc as unknown as { modal: { className: string; textContent: string; querySelectorAll(s: string): Array<{ textContent: string; click(): void }> } | null }).modal;
    expect(d?.className).toBe('ask-first');
    expect(d!.textContent).toContain('Pause every connected app now');
    const cancel = d!.querySelectorAll('button').find(b => b.textContent === 'Cancel')!;
    cancel.click();
    await m.settle();
    expect(m.calls.some(c => c.path === '/api/panic')).toBe(false);
  });

  it('the actions are all there: Lock, Pause all apps, Add to Iron Chest, Connect an app, Import, Open Review', async () => {
    const m = miniPage(signedIn(), { api: () => ({ notes: [] }) });
    open(m);
    await m.settle();
    const all = texts(m);
    for (const a of ['Pause all apps and lock', 'Add to Iron Chest', 'Connect an app', 'Import', 'Open Review']) expect(all).toContain(a);
    await type(m, 'lock');
    expect(texts(m)[0]).toBe('Pause all apps and lock');
  });

  it('a locked vault: the pages and Unlock only; no titles are asked for; Unlock puts the focus in the passphrase field', async () => {
    const m = miniPage(locked(), { api: () => ({ notes: NOTES }) });
    open(m);
    await m.settle();
    expect(m.calls.length).toBe(0);
    const kinds = opts(m).map(o => o.children[1].textContent);
    expect(kinds.filter(k => k === 'Action')).toEqual(['Action']);
    expect(kinds).not.toContain('Note');
    expect(texts(m)[0]).toBe('Unlock');
    m.doc.key('Enter');
    expect(m.doc.activeElement).toBe(m.doc.getElementById('pw'));
  });
});
