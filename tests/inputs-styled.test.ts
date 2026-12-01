// Every text field takes the pages' own colours (2026-10-29): fields written without a type (the reward code on the
// Wishlist, the name fields on Tags and Profile) matched no rule, so dark mode drew them as pale browser boxes.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { page } from '../src/ui/layout.js';

describe('text fields', () => {
  it('the shared style covers a field with no type as a text field', () => {
    const css = /<style[^>]*>([\s\S]*?)<\/style>/.exec(page({ title: 't', tab: 'start', body: '', nonce: 'n' }))![1];
    const rule = css.split('}').find(r => r.includes('input[type=text]') && r.includes('background'))!;
    expect(rule).toContain('input:not([type])');
  });
  it('every field without a type in the pages\' source is a text field (not a checkbox or a button written loosely)', () => {
    const dir = path.resolve(import.meta.dirname, '../src/ui');
    const loose = fs.readdirSync(dir).filter(f => f.endsWith('.ts')).flatMap(f => [...fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/<input(?![^>]*\btype=)[^>]*>/g)].map(m => `${f}: ${m[0].slice(0, 60)}`));
    for (const l of loose) expect(l).not.toMatch(/checked|value="on"/);
  });
});
