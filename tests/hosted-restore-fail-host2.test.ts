// Green audit H-6 (cov2, 2026-11-28): restoring a backup on a fresh server encrypts the new folder, then writes its files. A write that
// failed after the encryption (a full disk) left an encrypted part-copy with no recovery key, setup closed, and an answer saying "Nothing
// changed". Here the restore is made to fail exactly there. Fails on 2c174f5's server.ts. Made-up data, loopback, no Keychain.
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('../src/vault/backup.js', async orig => {
  const m = await orig<typeof import('../src/vault/backup.js')>();
  const vf = await import('../src/secure/vault-fs.js');
  return {
    ...m,
    // Encrypts the target as the real restore does, writes one file, then the disk "fills".
    restoreBackup: (_blob: Uint8Array, _pass: string, target: string, opts: { passphrase?: string }) => {
      vf.encryptVault(target, { keychain: false, passphrase: opts.passphrase, snapshot: () => null });
      throw new Error('ENOSPC: no space left on device, write');
    },
  };
});

const { vaultStatus } = await import('../src/secure/vault-fs.js');
const { cleanup, listen, req, tempDir, ORIGIN, CODE_HASH, SHOWN } = await import('./helpers/fix-hosted.js');
afterAll(cleanup);

const NEWPASS = 'copper violin glacier tundra ember';

describe('H-6: a restore that fails after encrypting puts the server back, and says so', () => {
  it('507 in plain words, not encrypted, setup page open, the part-copy set aside (not deleted), and setup then works', async () => {
    const dir = tempDir('h6');
    const root = path.join(dir, 'vault');
    fs.mkdirSync(path.join(root, 'context'), { recursive: true });
    const port = await listen(root, { publicUrl: ORIGIN, setupCodeSha256: CODE_HASH });
    const r = await req(port, 'POST', '/setup/restore', { headers: { 'X-Setup-Code': SHOWN }, body: { passphrase: NEWPASS, again: NEWPASS, accepted: true, backupPassphrase: 'made up backup passphrase', backup: Buffer.from('made-up backup').toString('base64') } });
    expect(r.status, r.text).toBe(507);
    expect(r.json().error).toMatch(/stopped partway/);
    expect(vaultStatus(root).encrypted).toBe(false);
    expect((await req(port, 'GET', '/setup')).status).toBe(200);
    expect(fs.readdirSync(dir).some(n => n.startsWith('vault.restore-failed-'))).toBe(true);
    const ok = await req(port, 'POST', '/setup', { body: { code: SHOWN, passphrase: NEWPASS, again: NEWPASS, accepted: true } });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.json().recoveryKey).toBeTruthy();
    expect(vaultStatus(root).encrypted).toBe(true);
  }, 60_000);
});
