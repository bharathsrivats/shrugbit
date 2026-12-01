// Closing the vault forgets the data key too (2026-11-06, from the facts check of 19940a3). Opening with the
// passphrase or the recovery key holds the data key for the session, so the ways the vault opens can be changed. Closing
// cleared the derived keys, names and cache, but not that key: only turning encryption off did. Started from a terminal
// (no hard lock ending the process), the key stayed in memory after closing, and the functions that use it still worked
// on a closed vault. The routes all ask for the passphrase again first, so no page could use it; this closes it at the source.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { addPasskeyWrap, encryptVault, lock, newRecoveryKey, setPassphrase, unlockForChanges, vaultStatus } from '../src/secure/vault-fs.js';

const PASS = 'closed key test passphrase';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

function vault(): { root: string; recovery: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-closed-key-'));
  roots.push(root);
  addItem({ kind: 'note', text: 'Ordinary note about the allotment.', share: 'personal' }, root);
  const { recoveryKey } = encryptVault(root, { keychain: false, passphrase: PASS });
  return { root, recovery: recoveryKey };
}

describe('closing the vault', () => {
  for (const how of ['passphrase', 'recovery key'] as const) {
    it(`opened with the ${how}: once closed, nothing that needs the data key works until it is opened again`, () => {
      const { root, recovery } = vault();
      expect(unlockForChanges(root, how === 'passphrase' ? PASS : recovery)).toBe(true);
      lock(root);
      expect(vaultStatus(root).unlocked).toBe(false);
      const meta = fs.readFileSync(path.join(root, 'vault.json'), 'utf8');
      expect(() => newRecoveryKey(root)).toThrow(/unlock/);
      expect(() => addPasskeyWrap(root, 'a-passkey-id', randomBytes(32))).toThrow(/unlock/);
      expect(() => setPassphrase(root, 'a phrase chosen while it was closed')).toThrow();
      // Nothing about how it opens changed while it was closed.
      expect(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')).toBe(meta);
      expect(unlockForChanges(root, PASS)).toBe(true);
      expect(unlockForChanges(root, recovery)).toBe(true);
    });
  }

  it('opened again with the passphrase, the person can change how it opens, as before', () => {
    const { root } = vault();
    expect(unlockForChanges(root, PASS)).toBe(true);
    lock(root);
    expect(unlockForChanges(root, PASS)).toBe(true);
    expect(newRecoveryKey(root)).toMatch(/^SHRUGBIT-/);
  });
});
