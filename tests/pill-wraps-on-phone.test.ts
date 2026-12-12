// A long pill on the Market page ("the merchant had seen this proof from you before") ran to 437 px on a 375 px phone and the
// whole page scrolled sideways. Pills keep one line on a computer, where they never reach the edge, and may wrap on a phone.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProfile } from '../src/market/market.js';
import { renderMarket } from '../src/ui/market.js';

const layout = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'layout.ts'), 'utf8');

describe('pills on a phone', () => {
  it('a pill may wrap and never be wider than its row below 520 px, and the computer layout is unchanged', () => {
    const phone = /@media \(max-width: 520px\) \{[^}]*\.pill \{([^}]*)\}/.exec(layout);
    expect(phone, 'a phone rule for .pill').not.toBeNull();
    expect(phone![1]).toMatch(/white-space:\s*normal/);
    expect(phone![1]).toMatch(/max-width:\s*100%/);
    expect(/\n\.pill \{[^}]*white-space: nowrap/.test(layout), 'the base rule keeps one line').toBe(true);
  });
  it('the Market page carries that rule', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pill-'));
    const html = renderMarket(loadProfile(root), { overall: 800, byCategory: {} }, 0, 'n');
    fs.rmSync(root, { recursive: true, force: true });
    expect(html).toMatch(/@media \(max-width: 520px\) \{ \.pill \{ white-space: normal; max-width: 100%; \} \}/);
  });
  it('no pill is made unwrappable anywhere else in the pages', () => {
    const dir = path.join(__dirname, '..', 'src', 'ui');
    const bad: string[] = [];
    for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.ts') && n !== 'layout.ts')) {
      fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((l, i) => { if (/pill[^\n]*white-space:\s*nowrap|class="pill[^"]*"[^>]*nowrap/.test(l)) bad.push(`${f}:${i + 1}`); });
    }
    expect(bad).toEqual([]);
  });
});
