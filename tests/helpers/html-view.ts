/**
 * Reads a served page the way the two views draw it (2026-11-20), for the tests of the simple view and "Advanced features".
 *
 * The pages mark a block `adv` (drawn only with "Advanced features" on) or `basic` (drawn only in the simple view); the page
 * root carries the class `adv` when the person turned the switch on (src/ui/layout.ts). This walks the markup the server sent,
 * element by element, and says for each one whether a view draws it. It is not a browser: it knows the two classes and the
 * `hidden` attribute, nothing about a page's own script or other styles. What a script draws later is checked in a real browser
 * (the evidence run), not here.
 */
export interface Seen {
  tag: string;
  classes: string[];
  attrs: Record<string, string>;
  /** The text directly inside this element (not inside its children), joined. */
  ownText: string;
  /** Every word inside this element, children included. */
  text: string;
  parents: Seen[];
  /** Not drawn in the simple view: it, or something around it, is marked adv (and was not opened with `show`). */
  foldedInSimple: boolean;
  /** Not drawn with "Advanced features" on: it, or something around it, is marked basic. */
  foldedInAdvanced: boolean;
  /** Carries the hidden attribute, or sits inside something that does: the page's own script decides when it shows. */
  waiting: boolean;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TOKEN = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/([a-zA-Z][a-zA-Z0-9]*)\s*>|<([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*(\/?)>|([^<]+)|</g;
const ATTR = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;

const decode = (s: string) => s.replace(/&nbsp;/g, ' ').replace(/&larr;/g, '←').replace(/&middot;/g, '·').replace(/&ldquo;|&rdquo;|&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** One piece of text, in the order a person reads the page, with the element it sits in. */
export interface Run { text: string; el: Seen }

/** Every element of the page, in the order written, each with what is around it. */
export function elements(html: string): Seen[] { return read(html).els; }

/** The elements and the pieces of text between them, both in the order written. */
export function read(html: string): { els: Seen[]; runs: Run[] } {
  const out: Seen[] = [];
  const runs: Run[] = [];
  const stack: Seen[] = [];
  for (const m of html.matchAll(TOKEN)) {
    const [, , closing, opening, rawAttrs, selfClose, text] = m;
    if (opening) {
      const attrs: Record<string, string> = {};
      for (const a of (rawAttrs ?? '').matchAll(ATTR)) attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
      const classes = (attrs.class ?? '').split(/\s+/).filter(Boolean);
      const parent = stack[stack.length - 1];
      const el: Seen = {
        tag: opening.toLowerCase(), classes, attrs, ownText: '', text: '', parents: [...stack],
        foldedInSimple: !!parent?.foldedInSimple || (classes.includes('adv') && !classes.includes('show')),
        foldedInAdvanced: !!parent?.foldedInAdvanced || classes.includes('basic'),
        waiting: !!parent?.waiting || 'hidden' in attrs,
      };
      out.push(el);
      if (!selfClose && !VOID.has(el.tag)) stack.push(el);
    } else if (closing) {
      const tag = closing.toLowerCase();
      const at = stack.map(e => e.tag).lastIndexOf(tag);
      if (at >= 0) stack.length = at;
    } else if (text !== undefined) {
      const t = decode(text);
      const el = stack[stack.length - 1];
      if (el) { el.ownText += t; if (t.trim()) runs.push({ text: t.replace(/\s+/g, ' ').trim(), el }); }
      for (const e of stack) e.text += t;
    }
  }
  for (const e of out) { e.ownText = e.ownText.replace(/\s+/g, ' ').trim(); e.text = e.text.replace(/\s+/g, ' ').trim(); }
  return { els: out, runs };
}

/** The part of a page inside its main column (what the person reads), without the sidebar and the page's script. */
export function mainColumn(html: string): string {
  const a = html.indexOf('<main');
  const b = html.lastIndexOf('</main>');
  return a >= 0 && b > a ? html.slice(a, b) : html;
}

/**
 * The words a view draws, in order: every piece of text whose element that view does not fold. `all` takes every word in the markup,
 * whatever any view folds (the page as it was before there were two views).
 */
export function wordsDrawn(html: string, view: 'simple' | 'advanced' | 'all'): string[] {
  const words: string[] = [];
  for (const { text, el } of read(html).runs) {
    if (view === 'simple' && el.foldedInSimple) continue;
    if (view === 'advanced' && el.foldedInAdvanced) continue;
    if (el.tag === 'title' || el.tag === 'option' || el.tag === 'optgroup') continue;
    words.push(...text.split(' ').filter(Boolean));
  }
  return words;
}

/** The first place where `want` stops being found, in order, inside `have`: null when every word of `want` is there in order. */
export function missingInOrder(want: string[], have: string[]): { at: number; word: string; around: string } | null {
  let j = 0;
  for (let i = 0; i < want.length; i++) {
    while (j < have.length && have[j] !== want[i]) j++;
    if (j >= have.length) return { at: i, word: want[i], around: want.slice(Math.max(0, i - 6), i + 7).join(' ') };
    j++;
  }
  return null;
}

/** Elements matching a small selector: a class (".notice"), an attribute ("[role=alert]", "[data-adv-switch]") or a tag ("footer"). */
export function find(els: Seen[], selector: string): Seen[] {
  const attr = /^\[([a-z-]+)(?:=([^\]]*))?\]$/.exec(selector);
  if (selector.startsWith('.')) return els.filter(e => e.classes.includes(selector.slice(1)));
  if (selector.startsWith('#')) return els.filter(e => e.attrs.id === selector.slice(1));
  if (attr) return els.filter(e => attr[1] in e.attrs && (attr[2] === undefined || e.attrs[attr[1]] === attr[2].replace(/^"|"$/g, '')));
  return els.filter(e => e.tag === selector);
}

/**
 * The words of one element as one view draws them: with "Advanced features" on (blocks marked basic are not drawn) or in the simple view
 * (blocks marked adv are not drawn). `text` of an element joins both, so a block that carries a simple and an advanced wording reads as
 * both together; this joins only what the view shows, in the order a person reads it.
 */
export function viewText(read_: { runs: Run[] }, within: Seen | undefined, view: 'simple' | 'advanced'): string {
  if (!within) return '';
  return read_.runs
    .filter(r => (r.el === within || r.el.parents.includes(within)) && !(view === 'advanced' ? r.el.foldedInAdvanced : r.el.foldedInSimple))
    .map(r => r.text).reduce((out, t) => (out === '' ? t : /^[,.;:!?)]/.test(t) ? out + t : out + ' ' + t), '').replace(/\s+/g, ' ').trim();
}
