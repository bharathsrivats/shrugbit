/**
 * H7-2 (2026-11-29): removing a passkey had no check that another way in is left. Every caller asks for the passphrase first, so it was
 * not reachable; now the function itself refuses. Made-up passphrase only; never the Keychain.
 */
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addPasskeyWrap, encryptVault, forgetRoot, registerRoot, removePasskeyWrap, unlockForChanges, unlockWithPasskey, vaultStatus } from '../src/secure/vault-fs.js';

beforeAll(() => { process.env.CI = '1'; });
const PASS = 'made up passphrase for last way in';
const KEK = new Uint8Array(32).fill(5);
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p2x-last-')); dirs.push(root);
  registerRoot(root);
  encryptVault(root, { keychain: false, passphrase: PASS, snapshot: () => null });
  expect(unlockForChanges(root, PASS)).toBe(true);
  addPasskeyWrap(root, 'only-key', KEK);
  return root;
}
/** The same vault as one from before signatures (no file in it is sealed), with only the given kinds of way in. */
function leaveOnly(root: string, keep: (w: { type: string }) => boolean): void {
  forgetRoot(root);
  const f = path.join(root, 'vault.json');
  const { mac: _m, signedSeals: _s, ...m } = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.rmSync(path.join(root, 'sentinel', 'vault-meta.json'), { force: true });
  fs.writeFileSync(f, JSON.stringify({ ...m, wraps: m.wraps.filter(keep) }, null, 2) + '\n');
  registerRoot(root);
  expect(unlockWithPasskey(root, 'only-key', KEK)).toBe(true);
}
const creds = (root: string) => JSON.parse(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')).wraps.map((w: { cred?: string }) => w.cred);

describe('H7-2: the last way in is never removed', () => {
  it('only a passkey left: removing it is refused and it still opens the vault', () => {
    const root = vault();
    leaveOnly(root, w => w.type === 'passkey');
    expect(() => removePasskeyWrap(root, 'only-key')).toThrow(/no other way to open this vault/);
    expect(creds(root)).toEqual(['only-key']);
    forgetRoot(root); registerRoot(root);
    expect(unlockWithPasskey(root, 'only-key', KEK)).toBe(true);
  });

  it('another way in is left (a passphrase): it is removed', () => {
    const root = vault();
    removePasskeyWrap(root, 'only-key');
    expect(creds(root)).not.toContain('only-key');
    expect(vaultStatus(root).methods).toContain('passphrase');
  });

  it('two passkeys and nothing else: the first goes, the second is refused', () => {
    const root = vault();
    addPasskeyWrap(root, 'second-key', new Uint8Array(32).fill(6));
    leaveOnly(root, w => w.type === 'passkey');
    removePasskeyWrap(root, 'second-key');
    expect(() => removePasskeyWrap(root, 'only-key')).toThrow(/no other way to open this vault/);
  });
});
