// The theme control (2026-11-22, launch polish). A person can pick System, Light or Dark from the header of every page, in the simple
// view and with "Advanced features" on. The choice:
//   1. is on every page the app serves (21 routes, both views), as one group named "Theme" of three radio buttons, each named;
//   2. wins over this Mac's own setting both ways: :root[data-theme="dark"] and :root[data-theme="light"] carry the same token objects the
//      contrast tests check (tests/design-tokens.test.ts), and come after the media query, so they outrank it;
//   3. is drawn from the first frame with no script in the head: the browser keeps it in one first-party cookie (exactly "light" or "dark"),
//      and the server marks the page's root with a constant per choice. One script per page, the Content-Security-Policy unchanged; a
//      hostile or malformed cookie gives no mark and appears nowhere in the page;
//   4. is a convenience of this browser only: a cookie that cannot be set leaves the page changed for now, and the control's script
//      makes no request.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import vm from 'node:vm';
import { page, THEME_JS, THEME_KEY, THEME_COOKIE, themeFromCookie, withTheme, type Tab } from '../src/ui/layout.js';
import { LIGHT, DARK, cssVars } from '../src/ui/tokens.js';
import { openPractice, allPages, type Practice } from './helpers/ui-pages.js';
import { elements } from './helpers/html-view.js';

const TABS: Tab[] = ['start', 'me', 'ask', 'share', 'market', 'vault', 'ledger', 'verify', 'import', 'demo', 'tags', 'wishlist', 'chest', 'profile', 'guard', 'check', 'phone'];

/** The theme control of a page, read from its markup: the group's name and each radio's value and spoken word. */
function control(html: string) {
  const all = elements(html);
  const groups = all.filter(e => e.tag === 'fieldset' && e.classes.includes('theme-pick'));
  const g = groups[0];
  const legend = g ? all.find(e => e.tag === 'legend' && e.parents.includes(g))?.text : undefined;
  const radios = g ? all.filter(e => e.tag === 'input' && e.parents.includes(g)).map(e => {
    const label = e.parents[e.parents.length - 1];
    const word = all.find(x => x.tag === 'span' && x.classes.includes('sr') && x.parents.includes(label))?.text;
    return { type: e.attrs.type, name: e.attrs.name, value: e.attrs.value, word, checked: 'checked' in e.attrs, inLabel: label?.tag === 'label' };
  }) : [];
  return { count: groups.length, foldedInSimple: !!g?.foldedInSimple, foldedInAdvanced: !!g?.foldedInAdvanced, legend, radios };
}

const WANT = [
  { type: 'radio', name: THEME_KEY, value: 'system', word: 'System', checked: true, inLabel: true },
  { type: 'radio', name: THEME_KEY, value: 'light', word: 'Light', checked: false, inLabel: true },
  { type: 'radio', name: THEME_KEY, value: 'dark', word: 'Dark', checked: false, inLabel: true },
];

describe('1. the control is in the header of every page', () => {
  it.each(TABS)('a page drawn for %s has one Theme group of three named radio buttons, drawn in both views', (tab) => {
    const c = control(page({ title: 't', tab, body: '', nonce: 'n' }));
    expect(c.count).toBe(1);
    expect(c.legend).toBe('Theme');
    expect(c.radios).toEqual(WANT);
    expect(c.foldedInSimple).toBe(false);
    expect(c.foldedInAdvanced).toBe(false);
  });
  it('the pages shown while locked or signed out have it too (a theme needs no vault)', () => {
    expect(control(page({ title: 't', tab: 'start', body: '', nonce: 'n', sideLock: false })).count).toBe(1);
  });
  it('it sits in the sidebar (the top bar on a phone), outside the page column, so it adds no words to a page', () => {
    const html = page({ title: 't', tab: 'me', body: '<p>x</p>', nonce: 'n' });
    const all = elements(html);
    const g = all.find(e => e.tag === 'fieldset' && e.classes.includes('theme-pick'))!;
    expect(g.parents.some(p => p.tag === 'aside')).toBe(true);
    expect(g.parents.some(p => p.tag === 'main')).toBe(false);
  });

  describe('as served: all 21 pages of the practice vault, simple view and Advanced', () => {
    let p: Practice;
    let simple: Record<string, string>;
    let advanced: Record<string, string>;
    let csp = '';
    let html = '';
    beforeAll(async () => {
      p = await openPractice();
      simple = await allPages(p);
      const r = await fetch(p.origin + '/me', { headers: { Cookie: p.cookie } });
      csp = r.headers.get('content-security-policy') ?? '';
      html = await r.text();
      await p.post('/api/display/advanced', { on: true });
      advanced = await allPages(p);
    }, 120_000);
    afterAll(async () => { await p?.close(); });

    it('every page, in both views, carries the control once', () => {
      expect(Object.keys(simple).length).toBe(21);
      const missing: string[] = [];
      for (const [view, pages] of [['simple', simple], ['advanced', advanced]] as const) {
        for (const [route, h] of Object.entries(pages)) {
          const c = control(h);
          if (c.count !== 1 || c.legend !== 'Theme' || JSON.stringify(c.radios) !== JSON.stringify(WANT)) missing.push(`${view} ${route}`);
        }
      }
      expect(missing).toEqual([]);
    });
    it('one script per page, carrying the nonce the Content-Security-Policy names; the policy allows no inline script without it', () => {
      const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1];
      expect(nonce).toBeTruthy();
      expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
      expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/);
      expect(csp).toMatch(/default-src 'none'/);
      expect(csp).toMatch(/connect-src 'self'/);
      const tags = [...html.matchAll(/<script\b([^>]*)>/g)].map(m => m[1]);
      expect(tags).toEqual([` nonce="${nonce}"`]);
      expect(html.match(/<\/script>/g)?.length).toBe(1);
      expect(html.slice(0, html.indexOf('</head>'))).not.toContain('<script');
    });
    const served = async (cookie: string) => (await fetch(p.origin + '/guard', { headers: { Cookie: `${p.cookie}; ${cookie}` } })).text();
    it('the server marks the root for exactly "dark" or "light", in the simple view and with Advanced on', async () => {
      expect((await served(`${THEME_COOKIE}=dark`)).slice(0, 80)).toContain('<html lang="en" data-theme="dark" class="adv">');
      expect((await served(`${THEME_COOKIE}=light`)).slice(0, 80)).toContain('<html lang="en" data-theme="light" class="adv">');
      await p.post('/api/display/advanced', { on: false });
      expect((await served(`${THEME_COOKIE}=dark`)).slice(0, 80)).toContain('<html lang="en" data-theme="dark">');
      await p.post('/api/display/advanced', { on: true });
    });
    it('a hostile, unknown, doubled or empty value gives no mark, and the value appears nowhere in the page', async () => {
      for (const c of [`${THEME_COOKIE}=dark"><script>x()</script>`, `${THEME_COOKIE}=DARK`, `${THEME_COOKIE}=red`, `${THEME_COOKIE}=dark; ${THEME_COOKIE}=light`, `${THEME_COOKIE}=`, `${THEME_COOKIE}`, 'x=1']) {
        const h = await served(c);
        expect(h.slice(0, h.indexOf('>', 20) + 1), c).toBe('<!DOCTYPE html>\n<html lang="en" class="adv">');
        expect(h, c).not.toContain('x()');
        expect(h.match(/<\/script>/g)?.length, c).toBe(1);
      }
    });
    it('no cookie: no mark (the page follows the computer)', () => {
      expect(advanced['/guard'].slice(0, 80)).not.toContain('data-theme');
    });
  });
});

describe('2. the choice wins over the system setting, both ways, with the tested tokens', () => {
  const html = page({ title: 't', tab: 'start', body: '', nonce: 'n' });
  const media = html.indexOf('@media (prefers-color-scheme: dark)');
  const block = (sel: string) => { const i = html.indexOf(`${sel} {`); return i < 0 ? null : { at: i, text: html.slice(i, html.indexOf('}', i)) }; };
  it('a dark choice: :root[data-theme="dark"] holds every dark token, after the media query', () => {
    const b = block(':root[data-theme="dark"]');
    expect(b).not.toBeNull();
    expect(b!.text).toContain(cssVars(DARK));
    expect(b!.text).toContain('color-scheme: dark');
    expect(b!.at).toBeGreaterThan(media);
  });
  it('a light choice: :root[data-theme="light"] holds every light token, after the media query, so it beats a dark Mac', () => {
    const b = block(':root[data-theme="light"]');
    expect(b).not.toBeNull();
    expect(b!.text).toContain(cssVars(LIGHT));
    expect(b!.text).toContain('color-scheme: light');
    expect(b!.at).toBeGreaterThan(media);
  });
  it('with no choice the media query still decides (the system setting), as before the control existed', () => {
    expect(media).toBeGreaterThan(0);
    expect(html.slice(media, media + 2000)).toContain(cssVars(DARK));
  });
});

describe('3. the server reads the cookie strictly', () => {
  it('exactly light or dark; anything else, two of them, a long header or no header is System', () => {
    expect(themeFromCookie(`${THEME_COOKIE}=dark`)).toBe('dark');
    expect(themeFromCookie(`a=1; ${THEME_COOKIE}=light; b=2`)).toBe('light');
    expect(themeFromCookie(` ${THEME_COOKIE} = dark `)).toBe('dark');
    for (const h of [undefined, null, 42, '', `${THEME_COOKIE}=Dark`, `${THEME_COOKIE}=dark2`, `${THEME_COOKIE}="dark"`, `${THEME_COOKIE}=dark; ${THEME_COOKIE}=dark`, `x${THEME_COOKIE}=dark`, `${THEME_COOKIE}=dark;`.padEnd(9000, ' ')]) {
      expect(themeFromCookie(h), String(h).slice(0, 40)).toBeNull();
    }
  });
  it('the mark is a constant per choice, placed only on the page\'s own opening tag', () => {
    const html = page({ title: 't', tab: 'me', body: '<p>&lt;html lang="en"&gt;</p>', nonce: 'n' });
    expect(withTheme(html, 'dark').startsWith('<!DOCTYPE html>\n<html lang="en" data-theme="dark">')).toBe(true);
    expect(withTheme(html, 'light').startsWith('<!DOCTYPE html>\n<html lang="en" data-theme="light">')).toBe(true);
    expect(withTheme(html, null)).toBe(html);
    expect(withTheme(html, 'dark').replace(' data-theme="dark"', '')).toBe(html);
    expect(withTheme('<p>not a page</p>', 'dark')).toBe('<p>not a page</p>');
    expect(withTheme(html, 'evil" onload="x' as never)).toBe(html);
  });
  it('a page drawn has one script, at the end of the body; nothing runs in the head', () => {
    const html = page({ title: 't', tab: 'me', body: '', nonce: 'N1' });
    expect(html.match(/<\/script>/g)?.length).toBe(1);
    expect(html.indexOf('<script')).toBeGreaterThan(html.indexOf('<body>'));
  });
  it('the control\'s script asks nothing of the network', () => {
    expect(THEME_JS).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|import\(|src=/);
  });
});

/** A root element with the attribute calls the script uses. */
function fakeRoot() {
  const attrs = new Map<string, string>();
  return { attrs, getAttribute: (k: string) => attrs.get(k) ?? null, setAttribute: (k: string, v: string) => { attrs.set(k, String(v)); }, removeAttribute: (k: string) => { attrs.delete(k); } };
}

describe('4. the control in the page', () => {
  /** Runs the control's script with a fake page: three radios, a change listener, and a cookie jar (or one that throws). */
  function control(opts: { theme?: string; https?: boolean; cookieThrows?: boolean } = {}) {
    const root = fakeRoot();
    if (opts.theme) root.setAttribute('data-theme', opts.theme);
    const radios = ['system', 'light', 'dark'].map(value => ({ name: THEME_KEY, value, checked: false }));
    let onChange: (e: unknown) => void = () => {};
    const set: string[] = [];
    const document = {
      documentElement: root, querySelectorAll: () => radios, addEventListener: (_t: string, f: (e: unknown) => void) => { onChange = f; },
      set cookie(v: string) { if (opts.cookieThrows) throw new Error('blocked'); set.push(v); },
      get cookie() { return ''; },
    };
    vm.runInNewContext(THEME_JS, { document, location: { protocol: opts.https ? 'https:' : 'http:' } });
    const press = (v: string) => { const r = radios.find(x => x.value === v)!; for (const x of radios) x.checked = x === r; onChange({ target: r }); };
    return { root, radios, press, set };
  }

  it('the radio that matches the page\'s mark is the one checked when the page opens', () => {
    expect(control().radios.find(r => r.checked)?.value).toBe('system');
    expect(control({ theme: 'dark' }).radios.find(r => r.checked)?.value).toBe('dark');
  });
  it('a press changes the page at once and sets the cookie (Path=/, SameSite=Strict, a year); System removes it', () => {
    const c = control();
    c.press('dark');
    expect(c.root.attrs.get('data-theme')).toBe('dark');
    expect(c.set.pop()).toBe(`${THEME_COOKIE}=dark; Path=/; SameSite=Strict; Max-Age=31536000`);
    c.press('light');
    expect(c.root.attrs.get('data-theme')).toBe('light');
    expect(c.set.pop()).toBe(`${THEME_COOKIE}=light; Path=/; SameSite=Strict; Max-Age=31536000`);
    c.press('system');
    expect(c.root.attrs.has('data-theme')).toBe(false);
    expect(c.set.pop()).toBe(`${THEME_COOKIE}=; Path=/; SameSite=Strict; Max-Age=0`);
  });
  it('over HTTPS (a vault on a server) the cookie is Secure', () => {
    const c = control({ https: true });
    c.press('dark');
    expect(c.set.pop()).toBe(`${THEME_COOKIE}=dark; Path=/; SameSite=Strict; Max-Age=31536000; Secure`);
  });
  it('a cookie that cannot be set: the page still changes and nothing throws', () => {
    const c = control({ cookieThrows: true });
    expect(() => c.press('dark')).not.toThrow();
    expect(c.root.attrs.get('data-theme')).toBe('dark');
  });
  it('a page whose document lacks what the script uses still runs (the control is extra, never a dependency)', () => {
    expect(() => vm.runInNewContext(THEME_JS, { document: {} })).not.toThrow();
  });
});
