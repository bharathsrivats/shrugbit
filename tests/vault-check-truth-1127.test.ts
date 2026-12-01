// Settings never reads as if a protection were on while it is off (UI final pass 2026-11-27, item 1). Before, the simple view drew
// "not yet · Your vault is encrypted." with the fix folded: the title of the check, stated as a fact, beside a small pill. Now a
// check that is not on is named in the simple view as the task that turns it on, with its fix in full; Advanced keeps its words.
import { describe, it, expect } from 'vitest';
import { renderVault } from '../src/ui/vault.js';
import { deviceChecks } from '../src/secure/device-check.js';
import { read, find, viewText } from './helpers/html-view.js';

const status = (encrypted: boolean) => ({ encrypted, unlocked: true, methods: ['passphrase'], state: 'ready' }) as never;
function card(encrypted: boolean, debuggerClosed: boolean) {
  const checks = deviceChecks({ root: '/nonexistent-shrugbit-test', encrypted, methods: ['passphrase'], touchIdOffered: false, leaseHours: 8, closeOnSleep: true, fileVault: true, debuggerClosed });
  const seen = read(renderVault({ status: status(encrypted), keychainAvailable: false, notes: 2, busy: false, checks }, 'n'));
  const c = find(seen.els, '#device-check')[0];
  return { simple: viewText(seen, c, 'simple'), advanced: viewText(seen, c, 'advanced') };
}

describe('the Settings checks say what is off as a task, never as a fact', () => {
  it('encryption off: the simple view says "Encrypt your vault." with its fix, and never "Your vault is encrypted"', () => {
    const { simple, advanced } = card(false, true);
    expect(simple).not.toContain('Your vault is encrypted');
    expect(simple).toContain('Encrypt your vault.');
    expect(simple).toContain('Your notes are plain files. Turn on encryption below.');
    // Advanced keeps the check's own words and its state beside them, as before.
    expect(advanced).toMatch(/not yet\s+Your vault is encrypted\./i);
  });
  it('a debugger door left open: the task is "Start Shrugbit from its app", and the risk is drawn in the simple view', () => {
    const { simple } = card(true, false);
    expect(simple).not.toContain('No program can open a debugger into it');
    expect(simple).toContain('Start Shrugbit from its app.');
    expect(simple).toContain('any program running as you can open a debugger into Shrugbit and read an open vault');
  });
  it('encryption on: the check is a fact again, drawn in Advanced only (unchanged)', () => {
    const { simple, advanced } = card(true, true);
    expect(simple).not.toContain('Encrypt your vault');
    expect(advanced).toContain('Your vault is encrypted.');
  });
});
