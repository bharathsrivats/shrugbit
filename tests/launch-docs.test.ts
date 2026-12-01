// The launch documents (docs/launch): a white paper and a one-pager, each built from docs/launch/src by
// scripts/build-launch-docs.mjs into one self-contained HTML file and a PDF. This test holds what a reader and the house rules need:
// the committed HTML is the build of its sources, nothing loads from outside, no promise words, no dashes, every
// footnote record exists and is cited, and every document carries its Limits box. It reads files only (it prints no PDF).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error the builder is plain JavaScript
import { assemble, DOCS } from '../scripts/build-launch-docs.mjs';

const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const NAMES = Object.keys(DOCS as Record<string, { out: string }>);
const strip = (html: string) => html.replace(/<span class="pg">\d+<\/span>/g, '<span class="pg">00</span>');
const records = JSON.parse(read('docs/launch/src/records.json')) as Record<string, string>;

describe('launch documents', () => {
  for (const name of NAMES) {
    const out = (DOCS as Record<string, { out: string }>)[name]!.out;
    describe(name, () => {
      const html = read(`docs/launch/${out}.html`);
      it('the committed HTML is the build of its sources (rebuild with node scripts/build-launch-docs.mjs)', () => {
        expect(strip(html)).toBe(strip(assemble(name).html));
      });
      it('loads nothing from outside: no http address in an attribute or a style, no import, no script', () => {
        expect(html).not.toMatch(/(?:src|href|action)\s*=\s*["']https?:/i);
        expect(html).not.toMatch(/url\(\s*["']?https?:/i);
        expect(html).not.toMatch(/@import|<script|<link\b/i);
      });
      it('has no dash that stands for a pause and no promise word (product and company names are held by scripts/publish-check.sh)', () => {
        const text = html.replace(/<span class="patent-status">Patent pending<\/span>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ');
        expect(html).not.toMatch(/[–—]/);
        expect(text).not.toMatch(/guarantee|unhackable|unbreakable|impenetrable|\bperfect|100% secure|\baudited\b|patent/i);
      });
      it('says it is alpha, Mac only, with no outside audit, with answers off by default and previews simulated: a Limits box is present', () => {
        expect(html).toMatch(/<h3>Limits<\/h3>/);
        const box = /<div class="limits">[\s\S]*?<\/div>/.exec(html)![0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        for (const s of [/Alpha/, /Mac only/, /No outside audit/, /off by default/, /simulated/]) expect(box).toMatch(s);
      });
      it('has an accessible shape: a language, a title, a skip link, one main, one h1, and a text alternative on each figure', () => {
        expect(html).toMatch(/<html lang="en">/);
        expect(html).toMatch(/<title>[^<]+<\/title>/);
        expect(html).toMatch(/class="skip" href="#main"/);
        expect((html.match(/<main\b/g) ?? []).length).toBe(1);
        expect((html.match(/<h1\b/g) ?? []).length).toBe(1);
        for (const svg of (html.match(/<svg[\s\S]*?<\/svg>/g) ?? []).filter(x => !x.includes('aria-hidden="true"'))) { expect(svg).toMatch(/role="img"/); expect(svg).toMatch(/<title\b/); expect(svg).toMatch(/<desc\b/); }
      });
      it('the PDF is there and is a PDF', () => {
        const b = fs.readFileSync(path.join(ROOT, `docs/launch/${out}.pdf`));
        expect(b.subarray(0, 5).toString()).toBe('%PDF-');
        expect(b.length).toBeGreaterThan(20_000);
      });
      it('the PDF holds no file:// link (Chrome prints a link to a sibling document with this computer\'s folder path in it)', () => {
        expect(fs.readFileSync(path.join(ROOT, `docs/launch/${out}.pdf`)).toString('latin1')).not.toContain('file://');
      });
    });
  }
  it('every footnote record is cited by some document, and every path a record names is in the repository (askeval/ is kept outside it)', () => {
    const used = new Set<string>();
    for (const name of NAMES) for (const m of read(`docs/launch/src/${(DOCS as Record<string, { src: string }>)[name]!.src}`).matchAll(/<fn k="([\w.-]+)"/g)) used.add(m[1]!);
    expect([...Object.keys(records)].filter(k => !used.has(k))).toEqual([]);
    for (const [k, text] of Object.entries(records)) for (const m of text.matchAll(/<code>([^<]+)<\/code>/g)) {
      const p = m[1]!.split(/[\s(]/)[0]!.replace(/[.,;:]+$/, '');
      if (!/^(?:docs|tests|bench|scripts|src|site)\//.test(p)) continue;
      expect(fs.existsSync(path.join(ROOT, p)), `${k}: ${p}`).toBe(true);
    }
  });
  it('no byline is kept: the author is a token that is empty unless LAUNCH_AUTHOR is set, so no person\'s name is in the repository or the release', () => {
    for (const name of NAMES) {
      const d = (DOCS as Record<string, { src: string; out: string }>)[name]!;
      expect(read(`docs/launch/src/${d.src}`)).not.toMatch(/<dt>Author<\/dt>/);
      expect(read(`docs/launch/${d.out}.html`)).not.toMatch(/<dt>Author<\/dt>/);
    }
    expect(read('docs/launch/src/whitepaper.html')).toContain('{{AUTHOR}}');
  });
});
