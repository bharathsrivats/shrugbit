// After encryption is turned on in Settings, the checks card at the top is drawn again from the server without a reload
// (2026-11-27: it kept saying "Your notes are plain files" while the recovery key showed).
import { describe, it, expect } from 'vitest';
import { renderVault } from '../src/ui/vault.js';
import { deviceChecks } from '../src/secure/device-check.js';
import { elementsWith, press, runPage } from './helpers/page-vm.js';

const html = (encrypted: boolean) => renderVault({
  status: { encrypted, unlocked: true, methods: encrypted ? ['passphrase'] : [], state: encrypted ? 'ready' : 'plain' } as never,
  keychainAvailable: false, notes: 2, busy: false,
  checks: deviceChecks({ root: '/nonexistent-shrugbit-test', encrypted, methods: ['passphrase'], touchIdOffered: false, leaseHours: 8, closeOnSleep: true, fileVault: true }),
}, 'n');

async function turnOn(pageAnswers: boolean) {
  const page = runPage(html(false), { api: p => (p === '/api/vault/encrypt' ? { files: 2, databases: 1, recoveryKey: 'made-up-key' } : {}) });
  const apiFetch = (page.ctx as any).fetch;
  (page.ctx as any).fetch = async (path: string, init: unknown) => (path !== '/vault' ? apiFetch(path, init)
    : { ok: pageAnswers, status: pageAnswers ? 200 : 500, text: async () => html(true) });
  // Stands in for the browser's parser: the card is the markup from its id to the next card.
  (page.ctx as any).DOMParser = class {
    parseFromString(s: string) {
      return { getElementById: (id: string) => { const at = s.indexOf(`id="${id}"`); return at < 0 ? null : { html: s.slice(at, s.indexOf('Encryption of your files', at)) }; } };
    }
  };
  const card = page.el('device-check');
  const swapped: Array<{ html: string }> = [];
  card.replaceWith = (n: { html: string }) => { swapped.push(n); };
  page.el('pass').value = page.el('pass2').value = 'four made up words here';
  const button = elementsWith(html(false), 'data-action', page).find(e => e.dataset.action === 'encrypt')!;
  await press(page, button);
  return { page, card, swapped };
}

describe('the top card after turning encryption on', () => {
  it('is replaced with the card of the encrypted vault, without a reload', async () => {
    expect(html(false)).toContain('Your notes are plain files. Turn on encryption below.');
    const { page, swapped } = await turnOn(true);
    expect(page.calls.map(c => c.path)).toContain('/api/vault/encrypt');
    expect(swapped).toHaveLength(1);
    expect(swapped[0].html).toContain('data-check="vault" data-state="ok"');
    expect(swapped[0].html).not.toContain('plain files');
    expect((page as any).reloaded).toBeUndefined();
  });
  it('is hidden, not left saying "plain files", when the page cannot be fetched', async () => {
    const { card, swapped } = await turnOn(false);
    expect(swapped).toHaveLength(0);
    expect(card.hidden).toBe(true);
  });
});
