// Three small things the 17-page walk of 2026-11-12 found (T42, D3 and D5), each held by a test:
//   - a message that only tells a person what to do (the browser refused the clipboard: press Command+C) is guidance, not a fault, so it
//     does not wear the red error look, though it stays as long on screen as an error;
//   - saving an empty field says "Cleared.", not "Removed." (nothing was removed: the field was emptied);
//   - every control is at least 24 px high (WCAG 2.2): the browser's own file and date fields and the Wishlist chips were 21 to 24,
//     and (2026-11-18) the closed summaries of the sections that open on Share were 21.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { page } from '../src/ui/layout.js';

const src = (f: string) => fs.readFileSync(path.resolve('src/ui', f), 'utf8');
const html = page({ title: 't', tab: 'start', body: '', nonce: 'n' });

describe('toast kinds', () => {
  const fn = /function toast\(msg, kind\) \{[\s\S]*?\n\}/.exec(html)?.[0] ?? '';
  const run = (...args: unknown[]) => {
    const el: { attrs: Record<string, string>; textContent: string; className: string; _t?: unknown; setAttribute(k: string, v: string): void } = { attrs: {}, textContent: '', className: '', setAttribute(k, v) { this.attrs[k] = v; } };
    const delays: number[] = [];
    // eslint-disable-next-line no-new-func
    new Function('toastEl', 'setTimeout', 'clearTimeout', `${fn}; toast(...arguments[3]);`).call(null, el, (_f: unknown, ms: number) => { delays.push(ms); return 1; }, () => {}, args);
    return { el, delays };
  };
  it('exists in the page script', () => { expect(fn).toContain('function toast(msg, kind)'); });
  it('an error is red, announced at once, and stays 9.6 s', () => {
    const { el, delays } = run('boom', true);
    expect(el.className).toBe('toast show error'); expect(el.attrs.role).toBe('alert'); expect(delays).toEqual([9600]);
  });
  it('guidance is the normal look, announced politely, and stays 9.6 s', () => {
    const { el, delays } = run('press Command+C', 'note');
    expect(el.className).toBe('toast show'); expect(el.attrs.role).toBe('status'); expect(delays).toEqual([9600]);
  });
  it('a plain message is the normal look and stays 3.2 s', () => {
    const { el, delays } = run('Saved.');
    expect(el.className).toBe('toast show'); expect(el.attrs.role).toBe('status'); expect(delays).toEqual([3200]);
  });
});

describe('where the clipboard refusal is only guidance', () => {
  it.each([['encrypt.ts', /press Command\+C to copy it\.', 'note'\)/], ['recall.ts', /Ctrl\+C on Windows\) to copy it\.', 'note'\)/], ['phone.ts', /press Command\+C to copy it\.', 'note'\)/],
    ['check.ts', /Ctrl\+C on Windows\) to copy them\.', 'note'\)/], ['share.ts', /Command\+C \(Ctrl\+C on Windows\)\.', 'note'\)/], ['share.ts', /copy it yourself\.', 'note'\)/]])('%s', (f, re) => {
    expect(src(f)).toMatch(re);
  });
  it('no "press Command+C" message is shown as an error any more', () => {
    for (const f of fs.readdirSync(path.resolve('src/ui')).filter(x => x.endsWith('.ts'))) expect(src(f), f).not.toMatch(/Command\+C[^\n]{0,60}', true\)/);
  });
});

describe('words', () => {
  it('saving an empty profile field says "Cleared."', () => {
    expect(src('profile.ts')).toContain(": 'Cleared.');");
    expect(src('profile.ts')).not.toMatch(/: 'Removed\.'\);/);
  });
});

describe('every control is at least 24 px high', () => {
  it('chips are 28 px, file and date fields 32 px', () => {
    expect(html).toMatch(/\.chip-btn \{[^}]*min-height: 28px/);
    expect(html).toContain('input[type=file], input[type=date] { min-height: 32px; }');
  });
  it('a section that opens (Share: one per AI company, For developers, Terms) is at least 24 px high when closed', () => {
    // 2026-11-18 walk of 18 pages x 2 widths x 2 themes: on Share the closed summaries were 21 px and stacked with no gap.
    expect(html).toMatch(/details\.explain summary, details\.ruled-out summary \{[^}]*min-height: 24px/);
  });
});

describe('no port number in what a person reads (E4: zero port numbers)', () => {
  it('the Verify page names the demo shop by a link, not by its address', () => {
    expect(src('verify.ts')).toContain('rel="noopener">its own page</a>');
    expect(src('verify.ts')).not.toMatch(/>\$\{esc\(v\.shopsUrl[^}]*\)\}<\/a>/);
  });
});

