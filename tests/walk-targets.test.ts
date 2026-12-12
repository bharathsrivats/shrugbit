// 
// 1. Tab moved focus to a control hidden under the fixed bottom bar on a phone (focus obscured): the page now keeps room for the bar.
// 2. The header's Search button was squeezed to 19 px wide in the Advanced view on a phone.
// 3. The footer "Docs" link was 16 px tall, and the "include app connections" checkbox row 18 px.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', f), 'utf8');
const layout = src('layout.ts'), palette = src('palette.ts');
const phoneBlock = (s: string) => { const i = s.indexOf('@media (max-width: 900px) {'); return s.slice(i, s.indexOf('\n}\n', i)); };

describe('walk 2026-12-11 target and focus fixes', () => {
  it('a phone keeps scroll room for the fixed bottom bar and the sticky header, so a Tab stop is never under them', () => {
    const b = phoneBlock(layout);
    expect(b).toMatch(/html\s*\{[^}]*scroll-padding-bottom:\s*[\d.]+rem/);
    expect(b).toMatch(/html\s*\{[^}]*scroll-padding-top:\s*[\d.]+rem/);
  });
  it('the Search button keeps its 40 px width on a phone', () => {
    expect(phoneBlock(palette)).toMatch(/\.find-btn \{[^}]*flex:\s*none/);
  });
  it('the footer Docs link and the checkbox row are at least 24 px tall', () => {
    expect(layout).toMatch(/\.side-foot \.side-docs \{[^}]*min-height:\s*24px/);
    expect(src('share.ts')).toMatch(/<label class="hint m-0" style="[^"]*min-height:24px"><input type="checkbox" name="conn">/);
  });
  it('the Search button comes first in Tab order, where it is drawn (above the page names)', () => {
    expect(layout.indexOf('  ${PALETTE_BUTTON}\n  <nav class="pnav')).toBeGreaterThan(0);
  });
  it('Advanced on a phone: the page names get a full row of their own', () => {
    expect(phoneBlock(layout)).toMatch(/html\.adv \.side \{[^}]*flex-wrap:\s*wrap/);
    expect(phoneBlock(layout)).toMatch(/html\.adv \.side > \.tabs \{[^}]*flex:\s*1 0 100%/);
  });
  it('the phone header fits 375 px with the Search button at its full width (it measured 376)', () => {
    const b = phoneBlock(layout);
    expect(b).toMatch(/\.side > \.theme-pick \{[^}]*margin-left:\s*0/);
    expect(b).toMatch(/\.side \.theme-pick > label \{[^}]*width:\s*30px/);
  });
});
