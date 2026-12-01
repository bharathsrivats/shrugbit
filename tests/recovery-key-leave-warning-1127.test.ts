// Leaving the page while the recovery key is shown asks first; "I have saved it" lifts the warning (outside review 2026-11-27, bug 1).
import { describe, it, expect } from 'vitest';
import { renderVault } from '../src/ui/vault.js';
import { deviceChecks } from '../src/secure/device-check.js';
import { elementsWith, press, runPage } from './helpers/page-vm.js';

const html = renderVault({
  status: { encrypted: false, unlocked: true, methods: [], state: 'plain' } as never,
  keychainAvailable: false, notes: 2, busy: false,
  checks: deviceChecks({ root: '/nonexistent-shrugbit-test', encrypted: false, methods: ['passphrase'], touchIdOffered: false, leaseHours: 8, closeOnSleep: true, fileVault: true }),
}, 'n');

describe('the recovery key box', () => {
  it('warns before the page is left while the key is shown, and stops once it is saved', async () => {
    const page = runPage(html, { api: p => (p === '/api/vault/encrypt' ? { files: 2, databases: 1, recoveryKey: 'made-up-key' } : {}) });
    const ctx = page.ctx as any;
    expect(ctx.onbeforeunload ?? null).toBeNull();
    page.el('pass').value = page.el('pass2').value = 'four made up words here';
    await press(page, elementsWith(html, 'data-action', page).find(e => e.dataset.action === 'encrypt')!);
    expect(typeof ctx.onbeforeunload).toBe('function');
    const ev = { prevented: false, returnValue: undefined as unknown, preventDefault() { this.prevented = true; } };
    ctx.onbeforeunload(ev);
    expect(ev.prevented).toBe(true);
    await page.handlers['rk-done']();
    expect(ctx.onbeforeunload ?? null).toBeNull();
  });
});
