/**
 * Docs (2026-11-27, lux pass): the shipped documents, read inside the app from the files in this copy of Shrugbit. Owner-only, on
 * this computer: the route lives in the app's own server, and the phone door (src/phone/public-entry.ts) answers 404 for it like
 * every other address of the app.
 *
 * Safety, by construction: the document is chosen from a fixed allow-list by its key (never a path from the address, so no
 * traversal); the file is read from the package's own folder; every character of it is escaped before any markup is added; the
 * small renderer below knows headings, paragraphs, lists, quotes, code, tables, emphasis and links, and nothing else; no image
 * is ever drawn (its words are shown instead), so the page makes no request of any kind; a link leaves only when the person
 * clicks it, and only to http(s) or to another document on this list.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, page } from './layout.js';

import { DOCS, type DocEntry } from './docs-list.js';
export { DOCS, LEARN, type DocEntry } from './docs-list.js';

const byKey = new Map(DOCS.map(d => [d.key, d]));
/** The entry for a key, or null: anything not on the list (a path, a dot, a different case) is not a document. */
export function docFor(key: string | null | undefined): DocEntry | null {
  return typeof key === 'string' && /^[A-Z-]{2,20}$/.test(key) ? byKey.get(key) ?? null : null;
}

/** The package's own folder: src/ui or dist/ui, two levels down. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** The text of a listed document, or null when this copy does not carry the file. Never follows anything but the list. */
export function readDoc(d: DocEntry, root = ROOT): string | null {
  try {
    const f = path.join(root, d.file);
    // A symbolic link is never followed (night audit C-3): the page reads the shipped file itself, not whatever a link leads to.
    if (fs.lstatSync(f).isSymbolicLink()) return null;
    return fs.readFileSync(f, 'utf8');
  } catch { return null; }
}

/** Where a link inside a document goes: another listed document stays in the app; http(s) leaves on a click; anything else is text. */
function linkTarget(href: string): string | null {
  const h = href.trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(h)) return h;
  const m = /^(?:\.{0,2}\/)*(?:docs\/)?([A-Za-z-]+)\.md(#[a-z0-9-]*)?$/.exec(h);
  if (m) { const d = docFor(m[1].toUpperCase()); if (d) return `/docs?d=${d.key}${m[2] ?? ''}`; }
  if (/^#[a-z0-9-]+$/i.test(h)) return h;
  return null;
}

/** Inline markup on text that is ALREADY escaped: code, images (words only), links, bold, italics. */
function inline(raw: string): string {
  const codes: string[] = [];
  let s = esc(raw).replace(/`([^`]+)`/g, (_m, c: string) => { codes.push(`<code>${c}</code>`); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g, (_m, alt: string) => `<span class="doc-img">[Picture${alt ? `: ${alt}` : ''}; not shown here]</span>`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_m, text: string, href: string) => {
    // The text is escaped already: undo that once, so esc() below escapes once; quotes and angle brackets go percent-encoded.
    const to = linkTarget(href.replace(/&quot;/g, '%22').replace(/&#39;/g, '%27').replace(/&lt;/g, '%3C').replace(/&gt;/g, '%3E').replace(/&amp;/g, '&'));
    if (!to) return text;
    const out = /^https?:/i.test(to);
    return `<a href="${esc(to)}"${out ? ' rel="noopener noreferrer" target="_blank"' : ''}>${text}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>').replace(/(^|[^\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => codes[Number(i)] ?? '');
}

const slug = (t: string) => t.toLowerCase().replace(/<[^>]*>/g, '').replace(/&[a-z#0-9]+;/g, '').replace(/[^a-z0-9 -]/g, '').trim().replace(/\s+/g, '-').slice(0, 60);

/**
 * Layout markup a document carries for other readers: comments and a fixed list of tags are taken out, the words inside stay and
 * a picture becomes its alt text. Code (fenced or inline) is left as it is. A tag counts only when every attribute value is
 * quoted; anything else stays as text, and all that stays is escaped afterwards.
 */
const HTML_BITS = /(`(?:[^`\n]|\n(?![ \t]*\n))+`)|<!--[\s\S]*?-->|<\/?(p|div|span|img|picture|source|table|thead|tbody|tr|td|th|br|a|b|i|em|strong|sub|sup|h[1-6]|details|summary|kbd)(?=[\s/>])((?:\s+[A-Za-z_:][\w:.-]*(?:\s*=\s*(?:"[^"]*"|'[^']*')))*)\s*\/?>/gi;
const HTML_LINK = /(`(?:[^`\n]|\n(?![ \t]*\n))+`)|(<!--[\s\S]*?-->)|<a((?:\s+[A-Za-z_:][\w:.-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*>((?:(?!<\/?a[\s>])(?!\n[ \t]*\n)[\s\S])*?)<\/a\s*>/gi;
/** The href of a tag's attributes, read attribute by attribute, so an href inside another attribute's value never counts. */
function hrefOf(attrs: string): string | null {
  for (const m of attrs.matchAll(/\s+([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) if (m[1].toLowerCase() === 'href') return m[2] ?? m[3] ?? null;
  return null;
}
function dropLayoutHtml(md: string): string {
  const out: string[] = [];
  let text: string[] = []; let fenced = false;
  const flush = () => {
    if (!text.length) return;
    // An HTML link keeps where it goes: it becomes a Markdown link, which the renderer checks like any other (2026-11-27).
    // Comments go first, so a commented-out link never pairs with a later one; a link with no words, or words across a blank line, stays as it was.
    const linked = text.join('\n').replace(HTML_LINK, (m, code?: string, comment?: string, attrs?: string, inner?: string) => {
      if (code) return code;
      if (comment) return '';
      const href = hrefOf(attrs ?? '');
      const words = (inner ?? '').trim();
      return href && /^[^\s()]+$/.test(href) && words && !/[[\]]/.test(words) ? `[${words}](${href})` : m;
    });
    out.push(linked.replace(HTML_BITS, (_m, code: string | undefined, tag: string | undefined, attrs: string | undefined, at: number, all: string) => {
      if (code) return code;
      if (!tag) return '';
      const name = tag.toLowerCase();
      if (name === 'img') { const alt = /\salt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs ?? ''); return ` \u0001${(alt?.[1] ?? alt?.[2] ?? '').replace(/\u0001/g, '')}\u0001 `; }
      // A table cell or row of layout becomes its own paragraph, so a grid of pictures does not run into one block of text.
      // Only on a line that is HTML from its start: inside a quote, a Markdown table, a list item or a heading it stays a space.
      const lineStart = all.lastIndexOf('\n', at - 1) + 1;
      const htmlLine = /^\s*</.test(all.slice(lineStart, at + 1));
      return /^(a|b|i|em|strong|sub|sup|span|kbd)$/.test(name) ? '' : htmlLine && /^(td|th|tr|table|p|div)$/.test(name) ? '\n\n' : ' ';
    })
      // A picture's words are dropped when its caption, right after it, says the same thing (they were shown twice).
      .replace(/\u0001([^\u0001]*)\u0001(\s*)([^\n\u0001]*)/g, (_m, alt: string, sp: string, next: string) => {
        const letters = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
        const a = letters(alt);
        return (a && letters(next).startsWith(a) ? '' : alt + sp) + next;
      }).replace(/\u0001/g, ''));
    text = [];
  };
  for (const l of md.split('\n')) {
    if (/^\s*(?:>\s?)*```/.test(l)) { flush(); fenced = !fenced; out.push(l); }
    else if (fenced) out.push(l);
    else text.push(l);
  }
  flush();
  return out.join('\n');
}

/** A small Markdown renderer: escapes everything, then adds a fixed set of tags. Returns the body and the headings for the contents. */
export function renderMarkdown(md: string): { html: string; toc: Array<{ level: number; text: string; id: string }> } {
  const lines = dropLayoutHtml(md.replace(/\r\n?/g, '\n')).split('\n');
  const out: string[] = [];
  const toc: Array<{ level: number; text: string; id: string }> = [];
  const used = new Set<string>();
  let i = 0;
  const isBlockStart = (l: string) => /^(#{1,6}\s|```|>\s?|\s*[-*+]\s|\s*\d+[.)]\s|\|)/.test(l) || /^\s*(-{3,}|\*{3,})\s*$/.test(l);
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const fence = /^```/.exec(l);
    if (fence) {
      const body: string[] = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push(`<pre class="doc-code"><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (h) {
      const level = h[1].length; const text = inline(h[2]);
      let id = slug(text) || `part-${out.length}`; while (used.has(id)) id += '-x'; used.add(id);
      if (level >= 2 && level <= 3) toc.push({ level, text: text.replace(/<[^>]*>/g, ''), id });
      out.push(`<h${Math.min(level + 1, 6)} id="${id}">${text}</h${Math.min(level + 1, 6)}>`);
      i++; continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/^>\s?/.test(l)) {
      const body: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${renderMarkdown(body.join('\n')).html}</blockquote>`);
      continue;
    }
    if (/^\|/.test(l) && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const head = cells(l); i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<div class="table-wrap"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m) { items.push((m[1].length >= 2 ? '\u0001' : '') + m[3]); i++; continue; }
        if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) { items[items.length - 1] += ' ' + lines[i].trim(); i++; continue; }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map(t => t.startsWith('\u0001') ? `<li class="sub">${inline(t.slice(1))}</li>` : `<li>${inline(t)}</li>`).join('')}</${tag}>`);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !(para.length && isBlockStart(lines[i]))) para.push(lines[i++]);
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return { html: out.join('\n'), toc };
}

const CSS = `
.docs-grid { display: grid; gap: var(--s-3); grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr)); margin-top: var(--s-4); }
.doc-tile { display: grid; gap: var(--s-1); padding: var(--s-4); border: 1px solid var(--border); border-radius: var(--r-lg); background: var(--card); color: var(--fg2); text-decoration: none; font-size: var(--t-14); line-height: var(--lh-14); box-shadow: var(--shadow); transition: border-color var(--dur-1) var(--ease), transform var(--dur-1) var(--ease); }
.doc-tile b { color: var(--fg); font-size: var(--t-16); line-height: var(--lh-16); font-weight: 600; }
.doc-tile small { color: var(--fg3); font-size: var(--t-12); line-height: var(--lh-12); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.doc-tile:hover { border-color: var(--gold); transform: translateY(-1px); }
.doc-tile.missing { opacity: 0.6; }
.doc-wrap { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s-6); }
@media (min-width: 1180px) { html.adv .doc-wrap, .doc-wrap { grid-template-columns: minmax(0, 1fr) 13rem; } }
.doc-toc { position: sticky; top: 5rem; align-self: start; font-size: var(--t-13); line-height: var(--lh-13); display: grid; gap: var(--s-1); max-height: calc(100vh - 7rem); overflow-y: auto; }
.doc-toc b { font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg3); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; margin-bottom: var(--s-1); }
.doc-toc a { color: var(--fg2); text-decoration: none; padding: 2px 0 2px var(--s-2); border-left: 2px solid var(--border); }
.doc-toc a.l3 { padding-left: var(--s-4); }
.doc-toc a:hover { color: var(--fg); border-left-color: var(--gold); }
@media (max-width: 1179px) { .doc-toc { display: none; } }
.doc { font-size: var(--t-16); line-height: var(--lh-16); color: var(--fg); overflow-wrap: anywhere; }
.doc > * + * { margin-top: var(--s-3); }
.doc h2 { font-size: var(--t-28); line-height: var(--lh-28); margin: 0 0 var(--s-4); }
.doc h3 { font-size: var(--t-20); line-height: var(--lh-20); color: var(--fg); margin-top: var(--s-6); padding-top: var(--s-3); border-top: 1px solid var(--border); }
.doc h4, .doc h5, .doc h6 { font-size: var(--t-16); line-height: var(--lh-16); color: var(--fg); margin-top: var(--s-5); }
.doc p, .doc li { color: var(--fg2); }
.doc ul, .doc ol { padding-left: 1.4rem; display: grid; gap: var(--s-1); }
.doc li.sub { margin-left: 1.2rem; list-style-type: circle; }
.doc blockquote { border-left: 3px solid var(--gold); padding: var(--s-1) 0 var(--s-1) var(--s-4); color: var(--fg2); }
.doc pre.doc-code { background: var(--card2); border: 1px solid var(--border); border-radius: var(--r-md); padding: var(--s-3) var(--s-4); overflow-x: auto; white-space: pre; }
.doc code { background: var(--card2); padding: 1px 5px; border-radius: var(--r-sm); }
.doc pre code { background: none; padding: 0; }
.doc hr { border: 0; border-top: 1px solid var(--border); margin: var(--s-5) 0; }
.doc .doc-img { color: var(--fg3); font-style: italic; }
.doc table { margin: var(--s-2) 0; min-width: 34rem; overflow-wrap: normal; word-break: normal; }
.doc table code { overflow-wrap: anywhere; }
.doc th, .doc td { overflow-wrap: break-word; }
html:not(.adv) .container:has(.doc-wrap), .container:has(.doc-wrap) { max-width: 1120px; }
.doc.card { padding: var(--s-6); }
@media (max-width: 640px) { .doc.card { padding: var(--s-4); } }
.doc-bar { display: flex; flex-wrap: wrap; gap: var(--s-2); align-items: center; justify-content: space-between; margin-bottom: var(--s-4); font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg3); }
`;

/** The Docs page: the list, or one document read from this copy of Shrugbit. */
export function renderDocs(key: string | null, nonce: string, root?: string): string {
  const d = docFor(key);
  if (!d) {
    const tiles = DOCS.map(x => {
      const here = readDoc(x, root) !== null;
      return `<a class="doc-tile${here ? '' : ' missing'}" href="/docs?d=${x.key}"><b>${esc(x.title)}</b><span>${esc(x.line)}</span><small>${esc(x.file)}</small></a>`;
    }).join('');
    const body = `<style>${CSS}</style>
<div class="page-head"><div><h1>Docs</h1><p class="lead">The documents that ship with Shrugbit, read here from the files on this computer. Nothing is fetched from the internet.</p></div></div>
<div class="docs-grid">${tiles}</div>`;
    return page({ title: 'Docs', tab: 'docs', body, nonce });
  }
  const text = readDoc(d, root);
  const r = text === null ? null : renderMarkdown(text);
  // A heading's text was escaped when the document was rendered (its tags, added here, are stripped for the list), so it is written as it is.
  const toc = r && r.toc.length > 2 ? `<nav class="doc-toc" aria-label="In this document"><b>In this document</b>${r.toc.slice(0, 40).map(t => `<a class="l${t.level}" href="#${t.id}">${t.text}</a>`).join('')}</nav>` : '';
  const body = `<style>${CSS}</style>
<div class="doc-bar"><a href="/docs">All documents</a><span>${esc(d.file)}, read from this computer</span></div>
<div class="doc-wrap"><article class="doc card">${r ? r.html : `<h2>${esc(d.title)}</h2><p>This copy of Shrugbit does not carry <code>${esc(d.file)}</code>. Nothing was fetched to replace it.</p>`}</article>${toc}</div>`;
  return page({ title: d.title, tab: 'docs', body, nonce });
}
