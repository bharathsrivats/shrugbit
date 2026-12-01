// Simple by default. Since 2026-11-20 the simple view shows the product's parts (tests/ui-simple-advanced.test.ts) and one switch,
// "Advanced features", in the foot of every page; the full list of seventeen pages below is what the advanced view draws, in the
// three groups it had (Everyday, Protect, Prove and shop; 2026-10-28) with the other seven under "Advanced" (2026-11-05). Every page
// still opens by its address in either view. The switch script must parse, change the page at once, ask Shrugbit to remember, and
// keep working when Shrugbit cannot (before 2026-11-20 the choice lived in the browser's own storage, under a button in the sidebar).
import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { page, type Tab } from '../src/ui/layout.js';

const render = (tab: Tab) => page({ title: 't', tab, body: '<p>x</p>', nonce: 'n' });
// Each page link: an icon, then its name (the sidebar, 2026-10-01).
// The current page's link also carries aria-current="page" (for screen readers); the checks below hold either way.
const tabsOf = (html: string) => [...html.matchAll(/<a class="tab([^"]*)" href="([^"]*)"( aria-current="page")?>(?:<svg[\s\S]*?<\/svg>)?<span>([^<]*)<\/span><\/a>/g)].map(m => ({ cls: m[1].trim().split(/\s+/).filter(Boolean), href: m[2], label: m[4], current: !!m[3] }));

describe('the full list of pages (the advanced view)', () => {
  const t = tabsOf(render('start'));
  it('ten pages in three groups, then eight under Advanced (2026-11-21: the Privacy report added after the Ledger; 2026-11-05: Profile, with "What must never reach an app", is everyday; the Market demo is advanced)', () => {
    expect(t.filter(x => !x.cls.includes('adv')).map(x => x.label)).toEqual(['Start here', 'Me', 'Import', 'Profile', 'Guard', 'Iron Chest', 'Vault', 'Share', 'Verify', 'Wishlist']);
    expect(t.filter(x => x.cls.includes('adv')).map(x => x.label)).toEqual(['See it work', 'Tags', 'Ask', 'Ledger', 'Privacy report', 'Market', 'Check Shrugbit yourself', 'Phone']);
    const html = render('start');
    const groups = [...html.matchAll(/<div class="nav-group( adv)?">([^<]*)<\/div>/g)].map(m => m[2]);
    expect(groups).toEqual(['Everyday', 'Protect', 'Prove and shop', 'Advanced']);
  });
  it('every page is still linked, so nothing is lost by being hidden', () => {
    // 18 since 2026-11-21: the Privacy report (/report) joined the list, under Advanced.
    expect(t.length).toBe(18);
    expect(new Set(t.map(x => x.href)).size).toBe(18);
  });
  it('the page you are on is marked in the list, and the whole list is drawn only with "Advanced features" on', () => {
    const on = tabsOf(render('ledger')).find(x => x.label === 'Ledger')!;
    expect(on.cls).toContain('active');
    const html = render('ledger');
    expect(html).toContain('html.adv .tab.adv, .tab.adv.active { display: flex; }');
    expect(html).toContain('.tab.adv, .nav-group.adv { display: none; }');
    expect(html).toContain('<nav class="tabs adv" aria-label="Pages">');
    expect(html).toContain('html:not(.adv) .adv:not(.show):not(:target) { display: none !important; }');
    expect(html).toContain('html.adv .basic { display: none !important; }');
  });
  it('the switch is a real checkbox in the foot of the page, off; the old sidebar button is gone', () => {
    const html = render('start');
    expect(html).toContain('<footer><div class="foot-row"><label class="switch adv-switch"><input type="checkbox" role="switch" data-adv-switch aria-checked="false"><span></span><span class="sw-text">Advanced features</span></label>');
    expect(html).not.toContain('id="more-tabs"');
    expect(html).not.toContain('Hide advanced');
  });
  /** The switch part of the page script, run against a tiny fake page. */
  const runSwitch = (o: { on?: boolean; stored?: string | null; storage?: 'blocked'; save?: 'refused' | 'down' } = {}) => {
    const html = render('start');
    const script = /<script nonce="n">([\s\S]*)<\/script>/.exec(html)![1];
    expect(() => new vm.Script(script)).not.toThrow();
    const cls = new Set<string>(o.on ? ['adv'] : []);
    const box = { checked: false, attrs: {} as Record<string, string>, hasAttribute: (k: string) => k === 'data-adv-switch', setAttribute(k: string, v: string) { this.attrs[k] = v; } };
    const listeners: Record<string, Array<(e: unknown) => void>> = {};
    const calls: Array<{ path: string; body: unknown }> = [];
    const toasts: string[] = [];
    const store = new Map<string, string>(o.stored == null ? [] : [['shrugbit-advanced', o.stored]]);
    const doc = {
      documentElement: { classList: { toggle: (c: string, v: boolean) => { if (v) cls.add(c); else cls.delete(c); }, contains: (c: string) => cls.has(c) } },
      querySelectorAll: (sel: string) => (sel === 'input[data-adv-switch]' ? [box] : []),
      addEventListener(t: string, f: (e: unknown) => void) { (listeners[t] ??= []).push(f); },
    };
    const blocked = () => { throw new Error('blocked'); };
    const ctx = {
      document: doc, setTimeout, clearTimeout, JSON, Error, Promise,
      toast: (m: string) => { toasts.push(m); },
      localStorage: o.storage === 'blocked' ? { getItem: blocked, setItem: blocked, removeItem: blocked } : { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } },
      fetch: async (p: string, init: { body: string }) => { if (o.save === 'down') throw new TypeError('Failed to fetch'); calls.push({ path: p, body: JSON.parse(init.body) }); return { ok: o.save !== 'refused' }; },
    };
    vm.runInNewContext(script.slice(0, script.indexOf('/** After closing the vault')), ctx);
    const press = async (checked: boolean) => { box.checked = checked; for (const f of listeners.change ?? []) f({ target: box }); for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
    return { cls, box, calls, toasts, store, press, settle: async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); } };
  };
  it('a press changes the page at once and asks Shrugbit to remember; another press puts it back', async () => {
    const p = runSwitch();
    expect(p.cls.has('adv')).toBe(false);
    expect(p.box.checked).toBe(false);
    await p.press(true);
    expect(p.cls.has('adv')).toBe(true);
    expect(p.box.attrs['aria-checked']).toBe('true');
    expect(p.calls).toEqual([{ path: '/api/display/advanced', body: { on: true } }]);
    await p.press(false);
    expect(p.cls.has('adv')).toBe(false);
    expect(p.box.attrs['aria-checked']).toBe('false');
    expect(p.calls[1]).toEqual({ path: '/api/display/advanced', body: { on: false } });
    expect(p.toasts).toEqual([]);
  });
  it('a page the server drew with the switch on starts with the box ticked', () => {
    const p = runSwitch({ on: true });
    expect(p.box.checked).toBe(true);
    expect(p.box.attrs['aria-checked']).toBe('true');
    expect(p.calls).toEqual([]);
  });
  it.each([['refuses', 'refused'], ['does not answer', 'down']] as const)('when Shrugbit %s, the page still changes and says the choice was not remembered', async (_n, save) => {
    const p = runSwitch({ save });
    await p.press(true);
    expect(p.cls.has('adv')).toBe(true);
    expect(p.toasts).toEqual(['Shown this way for now. Shrugbit could not remember the choice, so the next page starts in the simple view.']);
  });
  it('a browser that refuses storage changes nothing about the switch', async () => {
    const p = runSwitch({ storage: 'blocked' });
    await p.press(true);
    expect(p.cls.has('adv')).toBe(true);
    expect(p.calls.length).toBe(1);
  });
  it('a choice an earlier version kept in this browser is carried over once, then forgotten there', async () => {
    const was = runSwitch({ stored: '1' });
    await was.settle();
    expect(was.cls.has('adv')).toBe(true);
    expect(was.calls).toEqual([{ path: '/api/display/advanced', body: { on: true } }]);
    expect(was.store.has('shrugbit-advanced')).toBe(false);
    const off = runSwitch({ stored: '0' });
    await off.settle();
    expect(off.cls.has('adv')).toBe(false);
    expect(off.calls).toEqual([]);
    expect(off.store.has('shrugbit-advanced')).toBe(false);
  });
});
