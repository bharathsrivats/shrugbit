// The Docs page (src/ui/docs.ts, 2026-11-27): the shipped documents read inside the app from this copy's own files, by a fixed
// list. Graded on what could go wrong: a path in the address, markup or a script inside a document, a remote picture, and
// a contextual "Learn more" link on the pages.
import { describe, it, expect } from 'vitest';
import { DOCS, docFor, readDoc, renderDocs, renderMarkdown } from '../src/ui/docs.js';
import { learnMore } from '../src/ui/layout.js';

describe('the Docs page', () => {
  it('lists the ten shipped documents, and every one is in this copy', () => {
    expect(DOCS.map(d => d.key)).toEqual(['START-HERE', 'README', 'ONE-PAGER', 'SECURITY', 'PHONE', 'FOR-APP-MAKERS', 'FOR-SHOPS', 'REWARDS', 'WHITEPAPER', 'SPEC']);
    for (const d of DOCS) expect(readDoc(d), d.file).not.toBeNull();
  });
  it('takes only a key from the list: paths, dots and other cases are not documents', () => {
    for (const k of ['../package.json', '..%2Fpackage', 'readme', 'README.md', '/etc/passwd', 'docs/SPEC', '', 'CHANGELOG', 'SPEC/../README']) expect(docFor(k), k).toBeNull();
    const page = renderDocs('../../etc/passwd', 'n');
    expect(page).toContain('<h1>Docs</h1>');
    expect(page).not.toContain('root:');
  });
  it('escapes everything a document holds and draws no picture, so the page asks nothing of any computer', () => {
    const r = renderMarkdown('# T <script>alert(1)</script>\n\nA <img src=x onerror=alert(1)> and ![chart](https://evil.example/x.png) and [x](javascript:alert(1)) and [ok](https://example.com) and [spec](docs/SPEC.md)\n\n```\n<b>raw</b>\n```');
    // No tag of any kind comes from the document: the angle brackets are escaped, so a handler's words are plain text and never an attribute.
    expect(r.html).not.toMatch(/<script|<img|<[^>]*\bonerror=|javascript:/i);
    expect(r.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(r.html).toContain('&lt;script&gt;');
    expect(r.html).not.toContain('evil.example');
    expect(r.html).toContain('[Picture: chart; not shown here]');
    expect(r.html).toContain('<a href="https://example.com" rel="noopener noreferrer" target="_blank">ok</a>');
    expect(r.html).toContain('<a href="/docs?d=SPEC">spec</a>');
    expect(r.html).toContain('&lt;b&gt;raw&lt;/b&gt;');
  });
  it('renders a real document with its headings and a contents list', () => {
    const page = renderDocs('SECURITY', 'n');
    expect(page).toContain('docs/SECURITY.md, read from this computer');
    expect(page).toContain('class="doc-toc"');
    expect(page).not.toMatch(/<img|src="http/);
  });
  it('gives each main page a "Learn more" link to the right document', () => {
    expect(learnMore('phone')).toContain('href="/docs?d=PHONE"');
    expect(learnMore('share')).toContain('href="/docs?d=FOR-APP-MAKERS"');
    expect(learnMore('chest')).toContain('href="/docs?d=SECURITY"');
    expect(learnMore('nowhere')).toBe('');
  });
});
