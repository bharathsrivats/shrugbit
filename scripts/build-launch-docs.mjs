#!/usr/bin/env node
// Builds the launch documents (docs/launch/): a white paper and a one-pager, each as ONE self-contained
// HTML file (inline CSS and SVG, no external asset, light and dark, print CSS) and a PDF printed from that HTML with headless Chrome.
// Sources are in docs/launch/src: <doc>.html (body), style.css, fig-*.svg, records.json (every footnote). Tokens in a body:
//   <fn k="key"/>      a numbered footnote that cites records.json[key]; numbers follow first use in the document
//   {{fig:name}}       the inline SVG docs/launch/src/fig-<name>.svg
//   {{toc}}            the table of contents, built from the <h2 id="..."> headings (page numbers in the PDF come from a first pass)
//   {{sources}}        the footnote list
//   {{PATENT_STATUS}}  empty unless PATENT_STATUS is set in the environment (his to set once he files; no patent wording otherwise)
//   {{AUTHOR}}         empty unless LAUNCH_AUTHOR is set in the environment: no name of a person is kept in the repository or the release
//                      archive (tests/verify-2026-10-27/release-personal-data.test.ts); a byline is added only to a copy built for publishing
// Usage: node scripts/build-launch-docs.mjs [--no-pdf] [--only whitepaper|onepager]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'docs/launch/src');
const OUT = path.join(ROOT, 'docs/launch');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const args = process.argv.slice(2);
const noPdf = args.includes('--no-pdf');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;

export const DOCS = {
  whitepaper: { src: 'whitepaper.html', out: 'Shrugbit-White-Paper', title: 'Shrugbit White Paper', header: 'White Paper | Shrugbit keeps what AI knows about you on your Mac' },
  onepager: { src: 'onepager.html', out: 'Shrugbit-One-Pager', title: 'Shrugbit on one page', header: 'One-Pager | Shrugbit', pages: 1, shortSources: true },
};

export const PENDING = {
};
const read = (p) => fs.readFileSync(p, 'utf8');
// The patent status has one source: the slots that scripts/set-patent-status.mjs fills in README.md and the other documents. With
// PATENT_STATUS unset, the launch documents carry the README's value (empty when the slots are empty).
export function patentFromSlots() {
  const m = /<!-- \{\{PATENT_STATUS\}\} --><p class="patent-status" align="center"><em>([^<]+)<\/em><\/p><!-- \{\{\/PATENT_STATUS\}\} -->/.exec(read(path.join(ROOT, 'README.md')));
  return m ? `<span class="patent-status">${m[1]}</span>` : '';
}
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function assemble(name, tocPages = {}) {
  const d = DOCS[name];
  const records = JSON.parse(read(path.join(SRC, 'records.json')));
  let body = read(path.join(SRC, d.src));
  // footnotes, numbered by first use
  const order = [];
  // On one page the sources are the record paths alone, and two notes with the same paths share one number.
  const note = (k) => d.shortSources ? ([...records[k].matchAll(/<code>[^<]+<\/code>(?: section [\d.]+)?/g)].map(m => m[0]).join(', ') || records[k]) : records[k];
  body = body.replace(/<fn k="([\w.-]+)"\s*\/>/g, (_, key) => {
    if (!records[key]) throw new Error(`${d.src}: footnote key "${key}" is not in records.json`);
    const k = d.shortSources ? (order.find(o => note(o) === note(key)) ?? key) : key;
    let n = order.indexOf(k) + 1;
    if (!n) { order.push(k); n = order.length; }
    return `<sup class="fn"><a href="#fn-${n}" id="fnref-${n}" aria-label="Source ${n}">${n}</a></sup>`;
  });
  // two footnotes side by side read as one number without a comma
  body = body.replace(/(<sup class="fn"><a href="#fn-(\d+)"[^>]*>\d+<\/a><\/sup>)(?:<sup class="fn"><a href="#fn-\2"[^>]*>\d+<\/a><\/sup>)+/g, '$1');
  body = body.replaceAll('</a></sup><sup class="fn">', '</a></sup><sup class="fn">,</sup><sup class="fn">');
  const sources = `<section class="sources" aria-label="Sources and records"><ol>${order.map((k, i) => `<li id="fn-${i + 1}">${note(k)} <a href="#fnref-${i + 1}" aria-label="Back to the text">&#8617;</a></li>`).join('')}</ol></section>`;
  // figures
  // each figure has a drawing for wide screens and print, and the same words as stacked cards (fig-<name>.phone.html) for a phone
  body = body.replace(/\{\{fig:([\w-]+)\}\}/g, (_, f) => `<div class="figwide">${read(path.join(SRC, `fig-${f}.svg`)).replace(/<\?xml[^>]*>/, '').trim()}</div><div class="figphone">${read(path.join(SRC, `fig-${f}.phone.html`)).trim()}</div>`);
  // contents
  const heads = [...body.matchAll(/<h2 id="([\w-]+)"[^>]*>([\s\S]*?)<\/h2>/g)].map(m => ({ id: m[1], text: m[2].replace(/<span class="preview">[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, '').trim() }));
  const toc = `<nav class="toc" aria-label="Contents"><h2 style="font-size:1.05rem">Contents</h2><ol>${heads.map(h => `<li><a href="#${h.id}">${h.text}</a><span class="dots" aria-hidden="true"></span><span class="pg">${tocPages[h.id] ?? '00'}</span></li>`).join('')}</ol></nav>`;
  body = body.replace('{{toc}}', toc).replace('{{sources}}', sources);
  body = body.replaceAll('{{PATENT_STATUS}}', process.env.PATENT_STATUS ?? patentFromSlots());
  body = body.replaceAll('{{AUTHOR}}', process.env.LAUNCH_AUTHOR ? `<dt>Author</dt><dd>${esc(process.env.LAUNCH_AUTHOR)}</dd>` : '');
  // What is not in yet shows as a marked box. A value may be passed in the environment only when it is copied from the record the footnote names.
  for (const [token, words] of Object.entries(PENDING)) body = body.replaceAll(`{{${token}}}`, process.env[token] ?? `<mark class="pending">${words}</mark>`);
  if (/\{\{[a-zA-Z:_-]+\}\}/.test(body)) throw new Error(`${d.src}: an unresolved {{token}} is left`);
  const css = read(path.join(SRC, 'style.css')).replace('string(doctitle)', JSON.stringify(d.header));
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="description" content="${esc(d.title)}. Alpha. Sample data. No outside audit.">
<title>${esc(d.title)}</title>
<style>
${css}
</style>
</head>
<body>
<a class="skip" href="#main">Skip to the text</a>
<main class="doc" id="main">
${body}
</main>
</body>
</html>
`;
  return { html, heads, footnotes: order };
}

function pdfPages(file) {
  const info = execFileSync('pdfinfo', [file], { encoding: 'utf8' });
  return Number(/Pages:\s+(\d+)/.exec(info)[1]);
}
const norm = (s) => s.replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

// A heading is a line of its own. A line of the contents holds the same words but ends in a page number, so it is passed over.
const pageLines = (file, p) => execFileSync('pdftotext', ['-f', String(p), '-l', String(p), '-layout', file, '-'], { encoding: 'utf8' }).split('\n').map(norm).filter(Boolean);
const isHeadingOn = (lines, text) => { const h = norm(text).slice(0, 28); return lines.some(l => l.startsWith(h) && l.length <= norm(text).length + 16 && !/\d$/.test(l)); };

// A link to another launch document ("Shrugbit-White-Paper.html#status") is printed by Chrome as file://<this computer's folder>/..., which
// put the home folder's path and the account name into the PDF. The PDF is printed from a copy where such a link is plain text, and a PDF
// that still holds a file:// address is refused.
export const unlinkLocal = (html) => html.replace(/<a href="(?![#a-z][a-z0-9+.-]*:|#)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi, '$1');
function printPdf(htmlFile, pdfFile) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'launch-chrome-'));
  const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'launch-print-'));
  const printable = path.join(copyDir, path.basename(htmlFile));
  fs.writeFileSync(printable, unlinkLocal(fs.readFileSync(htmlFile, 'utf8')));
  try {
    execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--use-mock-keychain', '--no-pdf-header-footer', `--user-data-dir=${profile}`, `--print-to-pdf=${pdfFile}`, `file://${printable}`], { stdio: 'pipe', timeout: 120000 });
  } finally { fs.rmSync(profile, { recursive: true, force: true }); fs.rmSync(copyDir, { recursive: true, force: true }); }
  if (fs.readFileSync(pdfFile).toString('latin1').includes('file://')) { fs.rmSync(pdfFile); throw new Error(`${pdfFile}: a file:// link would name this computer's folders`); }
}

function build(name) {
  const d = DOCS[name];
  const htmlFile = path.join(OUT, `${d.out}.html`), pdfFile = path.join(OUT, `${d.out}.pdf`);
  let { html, heads } = assemble(name);
  fs.writeFileSync(htmlFile, html);
  if (noPdf) return { name, html: htmlFile };
  printPdf(htmlFile, pdfFile);
  let pages = pdfPages(pdfFile);
  if (heads.length && !d.pages) {
    // second pass: find the page each heading sits on, write the numbers into the contents, print again
    const found = {};
    for (let p = 2; p <= pages; p++) {
      const lines = pageLines(pdfFile, p);
      for (const h of heads) if (!found[h.id] && isHeadingOn(lines, h.text)) found[h.id] = p;
    }
    const again = assemble(name, found);
    fs.writeFileSync(htmlFile, again.html);
    printPdf(htmlFile, pdfFile);
    const check = {};
    const n2 = pdfPages(pdfFile);
    for (let p = 2; p <= n2; p++) {
      const lines = pageLines(pdfFile, p);
      for (const h of heads) if (!check[h.id] && isHeadingOn(lines, h.text)) check[h.id] = p;
    }
    const lost = heads.filter(h => !found[h.id]).map(h => h.id);
    if (lost.length) throw new Error(`${name}: no page found for the contents entries: ${lost.join(', ')}`);
    const bad = heads.filter(h => check[h.id] !== found[h.id]).map(h => h.id);
    if (bad.length) throw new Error(`${name}: contents page numbers moved on the second pass: ${bad.join(', ')}`);
    pages = n2;
  }
  if (d.pages && pages !== d.pages) throw new Error(`${name}: expected ${d.pages} page(s), got ${pages}`);
  return { name, html: htmlFile, pdf: pdfFile, pages };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const name of Object.keys(DOCS)) {
    if (only && only !== name) continue;
    const r = build(name);
    console.log(`${name}: ${r.pdf ? `${r.pages} pages` : 'html only'}`);
  }
}
