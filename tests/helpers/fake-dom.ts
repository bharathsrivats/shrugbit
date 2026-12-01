/**
 * Just enough of a browser to run a built page's own script in Node and press its buttons: the elements the page's markup
 * names by id, the few DOM calls the page's controls make, timers the test runs by hand, and tripwires on every kind of
 * browser storage (local and session storage, IndexedDB, the Cache API, cookies) that record any touch. No network object
 * exists in the realm at all, so a script that reached for one would fail.
 *
 * It is not a browser: no layout, no HTML parsing beyond the start tags that carry an id. What it proves is what the
 * script does with the page (what it writes where, what it reads, what it touches); how the page looks is checked in a
 * real browser.
 */
import vm from 'node:vm';

type Listener = (e: { type: string; target: FakeElement; preventDefault: () => void }) => void;

export class FakeText {
  parent: FakeElement | null = null;
  constructor(public data: string) {}
  get textContent(): string { return this.data; }
}

export class FakeElement {
  children: Array<FakeElement | FakeText> = [];
  parent: FakeElement | null = null;
  attrs = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  dataset: Record<string, string> = {};
  className = '';
  value = '';
  checked = false;
  disabled = false;
  hidden = false;
  type = '';
  id = '';
  href = '';
  download = '';
  width = 0;
  height = 0;
  /** What a canvas's 2d context was asked to draw, in order, each with the fill colour in force at that moment. */
  ctxCalls: Array<{ name: string; args: unknown[]; fillStyle: unknown }> = [];
  clickHook: (() => void) | null = null;
  toBlobHook: ((cb: (b: unknown) => void) => void) | null = null;
  private ctx: unknown = null;
  constructor(public tagName: string) {}

  get textContent(): string { return this.children.map(c => c.textContent).join(''); }
  set textContent(t: string) { this.replaceChildren(); if (t !== '') this.append(new FakeText(String(t))); }
  append(...nodes: Array<FakeElement | FakeText | string>): void {
    for (const n of nodes) {
      const node = typeof n === 'string' ? new FakeText(n) : n;
      node.parent = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes: Array<FakeElement | FakeText | string>): void { this.children = []; this.append(...nodes); }
  setAttribute(k: string, v: string): void { if (k === 'id') this.id = v; this.attrs.set(k, String(v)); }
  getAttribute(k: string): string | null { return k === 'id' ? this.id || null : this.attrs.get(k) ?? null; }
  hasAttribute(k: string): boolean { return this.attrs.has(k); }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  addEventListener(type: string, fn: Listener): void { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  dispatch(type: string): void { for (const fn of this.listeners.get(type) ?? []) fn({ type, target: this, preventDefault: () => {} }); }
  click(): void { if (!this.disabled) { this.clickHook?.(); this.dispatch('click'); } }
  remove(): void { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
  /** A recording stand-in for a canvas's 2d context: every drawing call is kept, text is 8 pixels a character wide. */
  getContext(kind: string): unknown {
    if (kind !== '2d') return null;
    if (this.ctx) return this.ctx;
    const state: Record<string, unknown> = { fillStyle: '#000000' };
    const calls = this.ctxCalls;
    this.ctx = new Proxy(state, {
      get: (t, k: string) => (k in t ? t[k] : (...args: unknown[]) => { calls.push({ name: k, args, fillStyle: t.fillStyle }); return k === 'measureText' ? { width: String(args[0]).length * 8 } : undefined; }),
      set: (t, k: string, v) => { t[k] = v; return true; },
    });
    return this.ctx;
  }
  toBlob(cb: (b: unknown) => void): void { if (this.toBlobHook) this.toBlobHook(cb); else cb({ size: 1, type: 'image/png' }); }
  focus(): void {}
  select(): void {}
  scrollIntoView(): void {}
  /** Every element under this one, depth first. */
  all(): FakeElement[] { return this.children.flatMap(c => (c instanceof FakeElement ? [c, ...c.all()] : [])); }
}

export class FakeDocument {
  readyState = 'complete';
  body: FakeElement;
  documentElement = new FakeElement('html');
  touches: string[] = [];
  /** Every download link the page made and pressed: its address and the file name it asked for. */
  downloads: Array<{ href: string; name: string }> = [];
  /** The content of each security-policy meta element in the page's head. */
  constructor(public headPolicies: string[]) { this.body = new FakeElement('body'); }
  /** Only elements in the page are found by id, as in a browser: a removed element is not. */
  getElementById(id: string): FakeElement | null { return this.body.all().find(x => x.id === id) ?? null; }
  createElement(tag: string): FakeElement {
    const e = new FakeElement(tag.toLowerCase());
    if (e.tagName === 'a') e.clickHook = () => { if (e.download) this.downloads.push({ href: e.href, name: e.download }); };
    return e;
  }
  createTextNode(t: string): FakeText { return new FakeText(t); }
  querySelectorAll(sel: string): FakeElement[] {
    if (sel === 'head > meta[http-equiv="Content-Security-Policy"]') return this.headPolicies.map(c => { const m = new FakeElement('meta'); m.setAttribute('content', c); return m; });
    throw new Error(`the fake document does not know the selector ${sel}`);
  }
  addEventListener(): void {}
  get cookie(): string { this.touches.push('document.cookie read'); return ''; }
  set cookie(_v: string) { this.touches.push('document.cookie written'); }
}

/** A storage API that records any use of it. */
function tripwire(name: string, touches: string[]): unknown {
  return new Proxy(function () {}, {
    get(_t, k) { touches.push(`${name}.${String(k)}`); return tripwire(`${name}.${String(k)}`, touches); },
    set(_t, k) { touches.push(`${name}.${String(k)} set`); return true; },
    apply() { touches.push(`${name}()`); return undefined; },
    construct() { touches.push(`new ${name}`); return {}; },
  });
}

export interface FakePage { doc: FakeDocument; touches: string[]; api: unknown; flush: () => void; byId: (id: string) => FakeElement }

/**
 * Run a built page: its markup's elements with ids become fake elements (with the type, value, hidden and checked their
 * start tags give), then its one inline script runs in a fresh realm against them.
 */
export function runPage(html: string, script: string, globalName: string, extra: Record<string, unknown> = {}): FakePage {
  const head = /<head>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? '';
  const doc = new FakeDocument([...head.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/gi)].map(m => m[1]));
  const markup = html.replace(/<script>[\s\S]*?<\/script>/gi, '').replace(/<style>[\s\S]*?<\/style>/gi, '');
  for (const m of markup.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)\bid="([^"]+)"([^>]*)>/gi)) {
    const e = new FakeElement(m[1].toLowerCase());
    const attrs = `${m[2]} ${m[4]}`;
    e.id = m[3];
    e.type = /\btype="([^"]*)"/.exec(attrs)?.[1] ?? '';
    e.hidden = /\bhidden\b/.test(attrs);
    e.checked = /\bchecked\b/.test(attrs);
    doc.body.append(e);
  }
  let nextTimer = 1;
  const timers = new Map<number, () => void>();
  const touches = doc.touches;
  const sandbox: Record<string, unknown> = {
    document: doc,
    navigator: { onLine: true },
    performance: { now: () => performance.now() },
    setTimeout: (f: () => void) => { const id = nextTimer++; timers.set(id, f); return id; },
    clearTimeout: (id: number) => { timers.delete(id); },
    TextEncoder, TextDecoder, console,
    // Standard in every browser the pages support; Positive Pay's reader uses them since 2026-10-22.
    URL: class PageURL extends URL {
      static createObjectURL(_b: unknown): string { return 'blob:fake-download'; }
      static revokeObjectURL(_u: string): void {}
    },
    atob,
    addEventListener: () => {},
    localStorage: tripwire('localStorage', touches),
    sessionStorage: tripwire('sessionStorage', touches),
    indexedDB: tripwire('indexedDB', touches),
    caches: tripwire('caches', touches),
    openDatabase: tripwire('openDatabase', touches),
    cookieStore: tripwire('cookieStore', touches),
    ...extra,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(script, sandbox, { filename: 'page' });
  const flush = () => { while (timers.size) { const run = [...timers.values()]; timers.clear(); for (const f of run) f(); } };
  const byId = (id: string) => { const e = doc.getElementById(id); if (!e) throw new Error(`no #${id}`); return e; };
  return { doc, touches, api: sandbox[globalName], flush, byId };
}
