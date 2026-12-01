/**
 * Coverage audit "crypto" (2026-11-28). F-4: a vault.json with no list of unlock methods made status and unlock throw a raw TypeError;
 * it now reads as damaged and locked. F-5: the Keychain service and account in vault.json were trusted, so a changed vault.json could
 * make Shrugbit read, or on "turn off silent opening" delete, another program's Keychain item; only Shrugbit's own services (and this
 * vault's own account) are now touched. The Keychain tool is replaced by a recorder: nothing reaches the real Keychain. Made-up data.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const calls: string[][] = [];
vi.mock('node:child_process', async (orig) => {
  const real = await orig<typeof import('node:child_process')>();
  return { ...real, execFileSync: (cmd: string, args: string[], opts?: unknown) => {
    if (cmd === '/usr/bin/security') { calls.push(args); throw new Error('recorded, not run'); }
    return (real.execFileSync as (...a: unknown[]) => unknown)(cmd, args, opts);
  } };
});
const vfs = await import('../src/secure/vault-fs.js');
const kc = await import('../src/secure/keychain.js');
const { addItem } = await import('../src/context/vault.js');

const PASS = 'made up passphrase for f four';
const cleanup: string[] = [];
const realPlatform = process.platform;
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform });
  calls.length = 0;
  for (const d of cleanup.splice(0)) { vfs.forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); }
});
function encryptedVault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-f45-')); cleanup.push(root);
  vfs.registerRoot(root);
  addItem({ kind: 'note', text: 'Made-up: Thornbury dentist.', share: 'personal' }, root);
  vfs.encryptVault(root, { keychain: false, passphrase: PASS, snapshot: () => null });
  return root;
}

describe('F-5: only Shrugbit\'s own Keychain items are read or removed', () => {
  it('the Keychain functions refuse another program\'s service and touch nothing', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    expect(kc.keychainGet('acct-1', 'Some Other App')).toBeNull();
    expect(kc.keychainDelete('acct-1', 'Some Other App')).toBe(false);
    expect(calls, 'no call to the Keychain tool for a foreign service').toEqual([]);
    kc.keychainDelete('acct-1', kc.KEYCHAIN_SERVICE);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(a => a.includes(kc.KEYCHAIN_SERVICE) || kc.LEGACY_KEYCHAIN_SERVICES.some(s => a.includes(s)))).toBe(true);
  });

  it('a vault.json naming a foreign service or another account opens nothing from the Keychain at a fresh start', () => {
    const root = encryptedVault();
    vfs.forgetRoot(root);
    const f = path.join(root, 'vault.json');
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    fs.writeFileSync(f, JSON.stringify({ ...m, keychain: { service: 'Some Other App', account: 'someone-else' } }));
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    vfs.vaultStatus(root);
    expect(calls.filter(a => a.includes('Some Other App') || a.includes('someone-else'))).toEqual([]);
  });
});
