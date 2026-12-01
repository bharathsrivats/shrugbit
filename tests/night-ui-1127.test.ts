import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { renderMarkdown } from '../src/ui/docs.js';
import { renderPhone } from '../src/ui/phone.js';

describe('night UI pass 2026-11-27', () => {
  it('Docs: an HTML link keeps its target, checked like a Markdown link', () => {
    expect(renderMarkdown('<a href="#install"><b>Install</b></a>').html).toContain('<a href="#install">Install</a>');
    expect(renderMarkdown('<a href="docs/SPEC.md">Spec</a>').html).toContain('<a href="/docs?d=SPEC">Spec</a>');
    const bad = renderMarkdown('<a href="javascript:alert(1)">bad</a> ok').html;
    expect(bad).not.toMatch(/<a\s/);
    expect(bad).not.toContain('javascript');
  });
  it('Docs: a quoted link is escaped once, with quotes percent-encoded', () => {
    const h = renderMarkdown('See [a](https://x.example/?q="b"&c=1) now').html;
    expect(h).toContain('href="https://x.example/?q=%22b%22&amp;c=1"');
    expect(h).not.toContain('&amp;quot;');
  });
  it('Docs: a grid of pictures becomes one paragraph per cell, and a picture whose caption repeats its words is not read twice', () => {
    const md = '<table>\n<tr><td><img src="a.png" alt="Home: the start page."><br><b>Home.</b> The start page.</td><td><img src="b.png" alt="A cat"><br>Notes here.</td></tr>\n</table>';
    const h = renderMarkdown(md).html;
    expect(h.match(/start page/g)?.length).toBe(1);
    expect(h).toContain('A cat');
    expect(h.match(/<p>/g)?.length).toBe(2);
    expect(h).not.toContain('\u0001');
  });
  it('Phone: no summary claims the internet reaches only sign-in and reads; the list names the writes and the set-up pages', () => {
    const off = { state: 'off', closing: false, steps: [], problem: null, note: null, passphraseNeeded: false, url: null, connector: null, keepAwake: { available: false, on: false }, faceid: { readable: true, enrolling: null, passkeys: [] } };
    const h = renderPhone({ phone: off, unavailable: 'x', workspace: null, practice: false, fingerOnMac: false } as never, 'n');
    expect(h).toContain('What the internet can reach');
    expect(h).not.toContain('In short');
    expect(h).not.toMatch(/the sign-in and the reads you approve/);
    for (const w of ['its own notebook about you', 'notes it suggests (they wait for your review)', 'requests for more access or for a proof', 'the Face ID set-up page (', 'adding a phone needs the code shown on this Mac', 'register an app', 'sign it out', 'one for each lane']) expect(h).toContain(w);
  });
  it('Chest: only the masked dots stay on one line; a shown value wraps', () => {
    const src = fs.readFileSync(path.resolve('src/ui/chest.ts'), 'utf8');
    expect(src).toContain('.val.shown { white-space: normal; overflow-wrap: anywhere; }');
    expect(src).toContain("cell.textContent = r.value; cell.classList.add('shown');");
  });
  it('Notes: the example in the quick-add field is neutral', () => {
    const src = fs.readFileSync(path.resolve('src/ui/me.ts'), 'utf8');
    expect(src).not.toContain('harbour ferry timetables');
  });
  it('Docs: layout tags inside a quote, a table, a list item or a heading stay in place', () => {
    expect(renderMarkdown('> <p>Never share this.</p>').html).toMatch(/^<blockquote><p>\s*Never share this\.\s*<\/p><\/blockquote>$/);
    expect(renderMarkdown('| a | b |\n|---|---|\n| <p>x</p> | y |').html).toContain('<td>x</td><td>y</td>');
    expect(renderMarkdown('- item <div>inner</div> end').html).toMatch(/<li>item\s+inner\s+end<\/li>/);
    expect(renderMarkdown('## Head <p>words</p>').html).toMatch(/<h3[^>]*>Head\s+words<\/h3>/);
  });
  it('Docs: a commented-out link, an empty link, a link across a blank line and an href inside a title never show raw Markdown or the wrong target', () => {
    for (const t of ['<a href="#x">a\n\nb</a> text', '<a href="#x"></a> t', '<!-- <a href="#h"> -->\nSee <b>this</b></a> ok']) {
      const h = renderMarkdown(t).html;
      expect(h).not.toContain('](');
      expect(h).not.toMatch(/\[\]/);
    }
    expect(renderMarkdown(`<a title="x href='#evil'" href="#good">G</a>`).html).toContain('<a href="#good">G</a>');
  });
  it('Docs: a picture keeps its words unless its caption repeats all of them', () => {
    const h = renderMarkdown('<table><tr><td><img src="a.png" alt="Home: the start page shows apps"><br><b>Home.</b> The start page shows nothing else at all.</td></tr></table>').html;
    expect(h).toContain('the start page shows apps');
  });
  it('dates of a phone, a passkey and a thanks code are shown as the viewer\'s own day, not the UTC day', () => {
    for (const f of ['phone.ts', 'vault.ts', 'verify.ts']) {
      const src = fs.readFileSync(path.resolve('src/ui', f), 'utf8');
      expect(src).not.toMatch(/(created|lastUsed|t\.at)\.slice\(0, 10\)/);
    }
  });
});
