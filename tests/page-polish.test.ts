// Three small things the 17-page walk of 2026-11-12 found, each held by a test:
// - a message that only tells a person what to do (the browser refused the clipboard: press Command+C) is guidance, not a fault, so it
// does not wear the red error look, though it stays as long on screen as an error;
// - saving an empty field says "Cleared.", not "Removed." (nothing was removed: the field was emptied);
// - every control is at least 24 px high (WCAG 2.2): the browser's own file and date fields and the Wishlist chips were 21 to 24,
// and the closed summaries of the sections that open on Share were 21.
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

describe('a time in a page is markup, never escaped into text', () => {
  it('no page passes the <time> element of when or day through esc again', () => {
    // The Settings end time and the Ledger filing log showed "<time datetime=...>" as text to the person.
    for (const f of fs.readdirSync(path.resolve('src/ui')).filter(x => x.endsWith('.ts'))) expect(src(f), f).not.toMatch(/esc\((?:when|day)\(/);
  });
});

describe('every control is at least 24 px high', () => {
  it('chips are the small control height (32 px), file and date fields 32 px', () => {
    // Chips take --control-sm from the shape tokens instead of a typed 28px.
    // The rule names the token, the page defines it, and the token is still at least 24 px at the browser's 16 px root.
    expect(html).toMatch(/\.chip-btn \{[^}]*min-height: var\(--control-sm\)/);
    const sm = /--control-sm: ([\d.]+)rem;/.exec(html);
    expect(sm, 'the page defines --control-sm in rem').toBeTruthy();
    expect(Number(sm![1]) * 16).toBeGreaterThanOrEqual(24);
    expect(html).not.toMatch(/html \{[^}]*font-size|:root \{[^}]*font-size/);
    expect(html).toContain('input[type=file], input[type=date] { min-height: 32px; }');
  });
  it('a section that opens (Share: one per AI company, For developers, Terms) is at least 24 px high when closed', () => {
    // 2026-11-18 walk of 18 pages x 2 widths x 2 themes: on Share the closed summaries were 21 px and stacked with no gap.
    expect(html).toMatch(/details\.explain summary, details\.ruled-out summary \{[^}]*min-height: 24px/);
  });
});

describe('no port number in what a person reads (E4: zero port numbers)', () => {
  it('the Proofs page names the demo shop by a link, not by its address', () => {
    expect(src('verify.ts')).toContain('rel="noopener">its own page</a>');
    expect(src('verify.ts')).not.toMatch(/>\$\{esc\(v\.shopsUrl[^}]*\)\}<\/a>/);
  });
});

