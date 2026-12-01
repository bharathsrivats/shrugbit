/**
 * Runs a page's whole script (the sidebar switch, the shared helpers, the page's own code) in Node against a lenient fake
 * page, so a test can press its buttons and read what it wrote (2026-10-27). Every element is a stub: an id the markup
 * names gets one stub, and any property a script reaches for that the stub does not have is a fresh stub too, so the page's
 * code runs without a browser. Calls to Shrugbit go through `api` (the page's own fetch). It is not a browser: no layout and
 * no HTML parsing beyond the attributes copied from the markup; how a page looks is checked in a real browser.
 */
import vm from 'node:vm';

type Fn = (...a: any[]) => any;

export interface Stub {
  [k: string]: any;
}

let made = 0;
/** Names a test runner or printer asks objects for: never made up (a made-up one sent the printer round forever). */
const NOT_MADE = new Set(['then', 'toJSON', 'constructor', 'nodeType', 'asymmetricMatch', 'length', 'inspect', 'toString', 'valueOf', 'prototype']);
export function stub(init: Record<string, unknown> = {}, page?: FakePage, depth = 0): Stub {
  const listeners: Record<string, Fn[]> = {};
  const attrs = new Map<string, string>();
  const base: Record<string, unknown> = {
    _n: ++made, innerHTML: '', textContent: '', hidden: false, disabled: false, value: '', checked: false, open: false,
    id: '', tagName: 'DIV', dataset: {} as Record<string, string>, style: {}, title: '', name: '', options: [], selectedIndex: 0,
    classList: { _s: new Set<string>(), add(c: string) { this._s.add(c); }, remove(c: string) { this._s.delete(c); }, toggle(c: string, v?: boolean) { if (v ?? !this._s.has(c)) this._s.add(c); else this._s.delete(c); }, contains(c: string) { return this._s.has(c); } },
    listeners,
    addEventListener(t: string, f: Fn) { (listeners[t] ??= []).push(f); },
    dispatchEvent(e: { type: string }) { for (const f of listeners[e.type] ?? []) f(e); return true; },
    setAttribute(k: string, v: string) { attrs.set(k, String(v)); },
    getAttribute(k: string) { return attrs.has(k) ? attrs.get(k)! : null; },
    hasAttribute(k: string) { return attrs.has(k); },
    removeAttribute(k: string) { attrs.delete(k); },
    focused: false,
    focus() { (base as any).focused = true; if (page) page.document.activeElement = proxy; },
    select() {}, click() {}, reset() {}, scrollIntoView() {},
    getBoundingClientRect() { return { top: 10, bottom: 30, left: 0, right: 10, width: 10, height: 20 }; },
    getClientRects() { return [{}]; },
    closest() { return null; },
    querySelector() { return stub({}, page); },
    querySelectorAll() { return []; },
    contains() { return false; },
  };
  Object.assign(base, init);
  const proxy: Stub = new Proxy(base, {
    get(t, k) {
      if (typeof k === 'symbol' || NOT_MADE.has(k) || k.startsWith('$$') || k.startsWith('@@')) return (t as any)[k];
      // A few levels of made-up children are enough for any page; deeper, a property is simply missing.
      if (!(k in t)) { if (depth >= 4) return undefined; (t as any)[k] = stub({}, page, depth + 1); }
      return (t as any)[k];
    },
  });
  return proxy;
}

export interface FakePage {
  document: Stub;
  byId: Map<string, Stub>;
  /** Elements answered for a selector (querySelectorAll on the document). */
  query: Map<string, Stub[]>;
  ctx: vm.Context;
  calls: Array<{ path: string; body: any; headers?: Record<string, string> }>;
  toasts: Array<{ msg: string; error: boolean }>;
  storage: Map<string, string>;
  confirms: string[];
  handlers: Record<string, Fn>;
  el(id: string): Stub;
  /** Lets the page's promises run. */
  settle(): Promise<void>;
}

export interface PageOptions {
  /** What Shrugbit answers, by path; throw to fail. A missing path answers {}. */
  api?: (path: string, body: any) => unknown;
  /** fetch itself fails (Shrugbit is not there). */
  down?: boolean;
  path?: string;
  /** The part of the address after #, as a page opened from a link with one sees it ('#memory'). */
  hash?: string;
  navType?: string;
  storage?: Record<string, string>;
  /** Ids that do not exist on the page. */
  missing?: string[];
  confirm?: boolean;
  /** Elements for document.querySelectorAll, by selector. */
  query?: Record<string, Stub[]>;
}

/** Reads `<tag ... id="x" ...>` start tags and copies hidden, checked, disabled and data-* onto the stubs. */
function seed(html: string, page: FakePage) {
  for (const m of html.matchAll(/<([a-z]+)\s([^>]*\bid="([^"]+)"[^>]*)>/g)) {
    const [, tag, attrs, id] = m;
    const s = page.el(id);
    s.tagName = tag.toUpperCase();
    s.id = id;
    s.hidden = /\shidden(\s|=|$)|^hidden/.test(attrs);
    s.checked = /\schecked(\s|$)|^checked/.test(` ${attrs}`);
    s.disabled = /\sdisabled(\s|$)/.test(` ${attrs}`);
    for (const d of attrs.matchAll(/data-([a-z-]+)="([^"]*)"/g)) s.dataset[d[1].replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = unescape(d[2]);
  }
}
const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Stubs for every element with the given attribute in the markup (`data-quick-app`, `data-action`), in order. */
export function elementsWith(html: string, attr: string, page: FakePage): Stub[] {
  return [...html.matchAll(new RegExp(`<([a-z]+)\\s([^>]*\\b${attr}="[^"]*"[^>]*)>([^<]*)`, 'g'))].map(m => {
    const s = stub({ tagName: m[1].toUpperCase(), textContent: m[3] }, page);
    for (const d of m[2].matchAll(/data-([a-z-]+)="([^"]*)"/g)) s.dataset[d[1].replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = unescape(d[2]);
    for (const a of m[2].matchAll(/([a-z-]+)="([^"]*)"/g)) s.setAttribute(a[1], unescape(a[2]));
    s.closest = (sel: string) => (sel === '[data-action]' && s.dataset.action ? s : null);
    return s;
  });
}

export function runPage(html: string, o: PageOptions = {}): FakePage {
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (!script) throw new Error('no page script');
  const byId = new Map<string, Stub>();
  const query = new Map<string, Stub[]>(Object.entries(o.query ?? {}));
  const page = {} as FakePage;
  const missing = new Set(o.missing ?? []);
  const storage = new Map(Object.entries(o.storage ?? {}));
  const calls: FakePage['calls'] = [];
  const toasts: FakePage['toasts'] = [];
  const confirms: string[] = [];
  const docListeners: Record<string, Fn[]> = {};
  const document = stub({
    documentElement: stub({}),
    activeElement: null,
    body: stub({}),
    getElementById: (id: string) => (missing.has(id) ? null : page.el(id)),
    querySelectorAll: (sel: string) => query.get(sel) ?? [],
    querySelector: (sel: string) => (query.get(sel) ?? [])[0] ?? null,
    addEventListener: (t: string, f: Fn) => { (docListeners[t] ??= []).push(f); },
    createRange: () => ({ selectNodeContents() {} }),
    listeners: docListeners,
  });
  Object.assign(page, {
    document, byId, query, calls, toasts, storage, confirms,
    el(id: string) { let s = byId.get(id); if (!s) { s = stub({ id }, page); byId.set(id, s); } return s; },
    settle: async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); },
  });
  seed(html, page);
  const toastEl = page.el('toast');
  Object.defineProperty(toastEl, 'textContent', { set(v: string) { toasts.push({ msg: String(v), error: false }); this._t = v; }, get() { return this._t ?? ''; } });
  const fetch = async (path: string, init: { body?: string; headers?: Record<string, string> }) => {
    if (o.down) throw new TypeError('Failed to fetch');
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : init?.body;
    calls.push({ path, body, headers: init?.headers });
    try {
      const out = o.api ? await o.api(path, body) : {};
      return { ok: true, status: 200, json: async () => out ?? {} };
    } catch (e) {
      return { ok: false, status: 400, json: async () => ({ error: (e as Error).message }) };
    }
  };
  const ctx = vm.createContext({
    document, fetch, console,
    history: { replaced: [] as unknown[][], replaceState(...a: unknown[]) { this.replaced.push(a); (ctx as any).location.hash = ''; } },
    location: { pathname: o.path ?? '/', search: '', hash: o.hash ?? '', href: `http://localhost${o.path ?? '/'}${o.hash ?? ''}`, reload() { (page as any).reloaded = ((page as any).reloaded ?? 0) + 1; } },
    sessionStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, String(v)); }, removeItem: (k: string) => { storage.delete(k); } },
    localStorage: { getItem: () => null, setItem() {} },
    performance: { getEntriesByType: () => [{ type: o.navType ?? 'navigate' }] },
    navigator: { clipboard: { writeText: async (t: string) => { (page as any).copied = t; } } },
    confirm: (m: string) => { confirms.push(m); return o.confirm ?? true; },
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    setTimeout: (f: Fn) => { (page as any).timers = ((page as any).timers ?? 0) + 1; void f; return 0; },
    clearTimeout() {}, setInterval() { return 0; },
    innerHeight: 900, scrollY: 0, window: {} as Record<string, unknown>,
    Event: class { constructor(public type: string) {} },
    URLSearchParams, Promise, JSON, Math, Date, Number, String, Array, Object, Map, Set, RegExp, Error, TypeError, Uint8Array, Blob: class {},
  });
  (ctx as any).window = ctx;
  vm.runInContext(`${script}\n;globalThis.__handlers = handlers;`, ctx);
  // Toasts: the shared toast() writes textContent and className; errors set className 'toast show error'.
  Object.defineProperty(toastEl, 'className', { set(v: string) { if (toasts.length && String(v).includes('error')) toasts[toasts.length - 1].error = true; }, get() { return ''; } });
  page.ctx = ctx;
  page.handlers = (ctx as any).__handlers;
  return page;
}

/** Presses an element as the page's own click listener sees it. */
export async function press(page: FakePage, el: Stub): Promise<void> {
  for (const f of page.document.listeners.click ?? []) await f({ target: el, preventDefault() {} });
  for (const f of el.listeners.click ?? []) await f({ target: el, preventDefault() {} });
  await page.settle();
}
