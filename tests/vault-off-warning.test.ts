// Turning encryption off writes every file back in plain form, the Iron Chest's values included. The page says so beside the button
// and in the confirmation that stands between the click and the change.
import { describe, it, expect } from 'vitest';
import { renderVault } from '../src/ui/vault.js';

const SENTENCE = 'Iron Chest values';
describe('turning encryption off', () => {
  const html = renderVault({ status: { encrypted: true, unlocked: true, methods: ['passphrase'], state: 'ready' } as never, keychainAvailable: true, notes: 2, busy: false }, 'n');
  it('the card beside the button says the Iron Chest values are written to disk in plain text while it is off', () => {
    const card = html.slice(html.indexOf('<h2>Turn encryption off</h2>'), html.indexOf('data-action="decrypt"'));
    expect(card).toContain('your Iron Chest values are written to disk in plain text');
  });
  it('the confirmation says it before anything is changed', () => {
    // 2026-11-23 (UX final audit, reviewed): asked in the page (askFirst, layout.ts) instead of the browser's confirm(); same sentence, same order.
    const confirmCall = /askFirst\('([^']*)'/.exec(html.slice(html.indexOf('handlers.decrypt')))?.[1] ?? '';
    expect(confirmCall).toContain(SENTENCE);
    expect(confirmCall).toContain('written to disk in plain text');
    // the confirmation comes before the call that turns encryption off
    const at = html.indexOf('handlers.decrypt');
    expect(html.indexOf("askFirst('", at)).toBeGreaterThan(at);
    expect(html.indexOf("askFirst('", at)).toBeLessThan(html.indexOf("/api/vault/decrypt'", at));
  });
});
