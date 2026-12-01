/**
 * A very small page model for the toast and palette tests (2026-11-21): real parent and child elements, attributes, classes, focus,
 * events that bubble, a native-like <dialog>, and an innerHTML that reads the plain markup those scripts write. It is not a browser
 * (no layout, no CSS); how the page looks is checked in a real browser. Only the selectors the scripts use are understood:
 * #id, .class, tag, [attr], [attr=value], tag[attr=value], and a :not([type=hidden]) suffix, comma-separated.
 */
import vm from 'node:vm';

type Fn = (e: any) => any;

export class El {
  tagName: string;
  parentNode: El | null = null;
  children: El[] = [];
  attrs = new Map<string, string>();
  listeners: Record<string, Fn[]> = {};
  text = '';
  disabled = false;
  value = '';
  type = '';
  open = false;
  _t: unknown;
  [k: string]: any;
  constructor(public doc: Doc, tag: string) { this.tagName = tag.toUpperCase(); }
  get id() { return this.attrs.get('id') ?? ''; }
  set id(v: string) { this.attrs.set('id', v); }
  get className() { return this.attrs.get('class') ?? ''; }
  set className(v: string) { this.attrs.set('class', v); }
  get classList() { const el = this; return { contains: (c: string) => el.className.split(/\s+/).includes(c), add: (c: string) => { if (!el.classList.contains(c)) el.className = (el.className + ' ' + c).trim(); }, remove: (c: string) => { el.className = el.className.split(/\s+/).filter(x => x !== c).join(' '); }, toggle() {} }; }
  get hidden() { return this.attrs.has('hidden'); }
  set hidden(v: boolean) { if (v) this.attrs.set('hidden', ''); else this.attrs.delete('hidden'); }
  get dataset() { const o: Record<string, string> = {}; for (const [k, v] of this.attrs) if (k.startsWith('data-')) o[k.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = v; return o; }
  get textContent(): string { return this.children.length ? this.children.map(c => c.textContent).join('') : this.text; }
  set textContent(v: string) { this.children = []; this.text = String(v); }
  get firstChild() { return this.children[0] ?? null; }
  get firstElementChild() { return this.children[0] ?? null; }
  get isContentEditable() { return false; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); if (k === 'type') this.type = String(v); }
  getAttribute(k: string) { return this.attrs.has(k) ? this.attrs.get(k)! : null; }
  hasAttribute(k: string) { return this.attrs.has(k); }
  removeAttribute(k: string) { this.attrs.delete(k); }
  appendChild(c: El) { if (c.parentNode) c.remove(); c.parentNode = this; this.children.push(c); return c; }
  removeChild(c: El) { this.children = this.children.filter(x => x !== c); c.parentNode = null; return c; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  addEventListener(t: string, f: Fn) { (this.listeners[t] ??= []).push(f); }
  dispatch(type: string, init: Record<string, unknown> = {}) {
    let stopped = false;
    const e = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }, ...init };
    for (let n: El | Doc | null = this; n && !stopped; n = n instanceof El ? (n.parentNode ?? (n.doc.root === n ? n.doc : null)) : null) {
      for (const f of (n.listeners[type] ?? []).slice()) f(e);
    }
    return e;
  }
  click() { if (!this.disabled) this.dispatch('click', { detail: 1 }); }
  focus() { if (this.doc.activeElement && this.doc.activeElement !== this) this.doc.activeElement.dispatch('focusout'); this.doc.activeElement = this; this.dispatch('focusin'); }
  scrollIntoView() {}
  getClientRects() { return this.hidden ? [] : [{}]; }
  contains(x: El | null): boolean { for (let n = x; n; n = n.parentNode) if (n === this) return true; return false; }
  closest(sel: string): El | null { for (let n: El | null = this; n; n = n.parentNode) if (matches(n, sel)) return n; return null; }
  querySelectorAll(sel: string): El[] { const out: El[] = []; const walk = (e: El) => { for (const c of e.children) { if (matches(c, sel)) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel: string): El | null { return this.querySelectorAll(sel)[0] ?? null; }
  set innerHTML(html: string) { this.children = []; this.text = ''; for (const c of parse(this.doc, html)) this.appendChild(c); }
  get innerHTML() { return ''; }
  showModal() { this.open = true; this.attrs.set('open', ''); this.doc.modal = this; }
  close() { this.open = false; this.attrs.delete('open'); if (this.doc.modal === this) this.doc.modal = null; }
}

function matches(el: El, sel: string): boolean {
  return sel.split(',').map(s => s.trim()).some(s => {
    let rest = s;
    const not = /:not\(\[type=hidden\]\)/.test(rest); rest = rest.replace(/:not\([^)]*\)/g, '');
    if (not && el.getAttribute('type') === 'hidden') return false;
    const m = /^([a-z]*)((?:[#.][\w-]+)*)((?:\[[^\]]+\])*)$/i.exec(rest);
    if (!m) return false;
    if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
    for (const p of m[2].match(/[#.][\w-]+/g) ?? []) { if (p[0] === '#' && el.id !== p.slice(1)) return false; if (p[0] === '.' && !el.classList.contains(p.slice(1))) return false; }
    for (const a of m[3].match(/\[[^\]]+\]/g) ?? []) {
      const [k, v] = a.slice(1, -1).split('=');
      if (!el.hasAttribute(k)) return false;
      if (v !== undefined && el.getAttribute(k) !== v.replace(/^["']|["']$/g, '')) return false;
    }
    return true;
  });
}

const VOID = new Set(['input', 'br', 'img']);
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
function parse(doc: Doc, html: string): El[] {
  const top = new El(doc, 'frag');
  const stack: El[] = [top];
  const re = /<\/([a-z0-9]+)\s*>|<([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi;
  for (const m of html.matchAll(re)) {
    const cur = stack[stack.length - 1];
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    if (m[4]) { const t = new El(doc, '#text'); t.text = unesc(m[4]); cur.appendChild(t); continue; }
    const el = new El(doc, m[2]);
    for (const a of (m[3] ?? '').matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) el.setAttribute(a[1], unesc(a[2] ?? ''));
    cur.appendChild(el);
    if (!VOID.has(m[2].toLowerCase())) stack.push(el);
  }
  const out = top.children.slice();
  for (const c of out) c.parentNode = null;
  return out;
}

export class Doc {
  listeners: Record<string, Fn[]> = {};
  root: El;
  body: El;
  activeElement: El | null = null;
  modal: El | null = null;
  documentElement: El;
  constructor() { this.root = new El(this, 'html'); this.documentElement = this.root; this.body = this.root.appendChild(new El(this, 'body')); }
  addEventListener(t: string, f: Fn) { (this.listeners[t] ??= []).push(f); }
  createElement(t: string) { return new El(this, t); }
  getElementById(id: string) { return this.root.querySelector(`#${id}`); }
  querySelector(s: string) { return this.root.querySelector(s); }
  querySelectorAll(s: string) { return this.root.querySelectorAll(s); }
  contains(x: El | null) { return this.root.contains(x); }
  /** A key pressed where the focus is (or on the page). */
  key(key: string, mods: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean } = {}) {
    const t = this.activeElement ?? this.body;
    return t.dispatch('keydown', { key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });
  }
}

export interface Mini {
  doc: Doc;
  calls: Array<{ path: string; body: any; headers: Record<string, string> }>;
  storage: Map<string, string>;
  timers: Array<{ f: () => void; ms: number; done: boolean }>;
  reloads: number;
  href: string;
  confirms: string[];
  ctx: vm.Context;
  settle(): Promise<void>;
  /** Runs every timer that is due within `ms`. */
  tick(ms: number): void;
}

/** Builds the page from its markup (the body's elements) and runs its script. */
export function miniPage(html: string, o: { api?: (path: string, body: any) => unknown; path?: string; storage?: Record<string, string>; platform?: string; now?: () => number; confirm?: boolean } = {}): Mini {
  const doc = new Doc();
  const body = /<body>([\s\S]*?)<script nonce/.exec(html)?.[1] ?? '';
  for (const c of parse(doc, body.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<style[\s\S]*?<\/style>/g, ''))) doc.body.appendChild(c);
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
  const calls: Mini['calls'] = [];
  const storage = new Map(Object.entries(o.storage ?? {}));
  const timers: Mini['timers'] = [];
  let clock = 0;
  const mini = { doc, calls, storage, timers, reloads: 0, href: `http://localhost${o.path ?? '/'}`, confirms: [] as string[] } as Mini;
  const fetch = async (path: string, init: { body?: string; headers?: Record<string, string> }) => {
    const b = init?.body ? JSON.parse(init.body) : {};
    calls.push({ path, body: b, headers: init?.headers ?? {} });
    try { const out = o.api ? await o.api(path, b) : {}; return { ok: true, status: 200, json: async () => out ?? {} }; }
    catch (e) { return { ok: false, status: (e as { status?: number }).status ?? 400, json: async () => ({ error: (e as Error).message }) }; }
  };
  const location = {
    pathname: o.path ?? '/', search: '', hash: '',
    get href() { return mini.href; }, set href(v: string) { mini.href = v; },
    reload() { mini.reloads++; },
  };
  const ctx = vm.createContext({
    document: doc, fetch, console, location,
    sessionStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, String(v)); }, removeItem: (k: string) => { storage.delete(k); } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    performance: { getEntriesByType: () => [{ type: 'navigate' }] },
    navigator: { platform: o.platform ?? 'MacIntel', userAgent: '' },
    confirm: (m: string) => { mini.confirms.push(m); return o.confirm ?? false; },
    setTimeout: (f: () => void, ms = 0) => { timers.push({ f, ms: clock + ms, done: false }); return timers.length; },
    clearTimeout: (n: number) => { if (timers[n - 1]) timers[n - 1].done = true; },
    setInterval: () => 0,
    innerHeight: 900, URL, Date: o.now ? class extends Date { static now() { return o.now!(); } } : Date,
    Promise, JSON, Math, Number, String, Array, Object, Map, Set, RegExp, Error, TypeError, Uint8Array, Blob: class {},
  });
  (ctx as any).window = ctx;
  vm.runInContext(script, ctx);
  mini.ctx = ctx;
  mini.settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)); };
  mini.tick = (ms: number) => { clock += ms; for (const t of timers.slice()) if (!t.done && t.ms <= clock) { t.done = true; t.f(); } };
  return mini;
}
