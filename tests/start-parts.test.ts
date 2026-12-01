// The Start page names every part of Shrugbit with a link to its page (2026-10-28): proofs and the private market were missing
// from the first screen, so a new person met only import and Guard.
import { describe, it, expect } from 'vitest';
import { renderWelcome } from '../src/ui/welcome.js';

describe('the Start page shows every part', () => {
  const html = renderWelcome({ notes: 0 }, 'n');
  const parts = /<div class="card" id="parts">[\s\S]*?<\/div>\s*<\/div>/.exec(html)?.[0] ?? '';
  it('links Guard, the Iron Chest, proofs and the private market, each to its own page', () => {
    const links = [...parts.matchAll(/<a class="part" href="([^"]+)"><b>([^<]+)<\/b>/g)].map(m => [m[1], m[2]]);
    expect(links).toEqual([['/guard', 'Guard'], ['/chest', 'Iron Chest'], ['/verify', 'Prove it without showing it'], ['/wishlist', 'Shop without being the product']]);
  });
  it('says what each one does in plain words, with no inline script', () => {
    expect(parts).toContain('never your birthday');
    expect(parts).toContain('sellers never learn who you are');
    expect(parts).not.toMatch(/\son(click|change|submit|load|error)=/i);
  });
});
