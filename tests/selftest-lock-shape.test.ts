// "Check Shrugbit yourself" and the one-server lock as Shrugbit writes it since 2026-10-29 (an instance and a hash of the
// computer's name). Gate round 21's demo journey found the self-check calling it "not encrypted, although encryption is
// on": it knew only the lock's old fields.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { acquireServeLock, LOCK_NAME } from '../src/serve-lock.js';
import { runSelftest } from '../src/selftest.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lock-shape-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const files = async () => (await runSelftest({ root, server: null, lsof: () => '', handles: () => [], configs: {}, synced: () => null })).results.find(r => r.id === 'files')!;

describe('the lock file in "Check Shrugbit yourself"', () => {
  it('the lock Shrugbit writes is plain by design; one holding a computer\'s name, or anything else, is not', async () => {
    encryptVault(root, { keychain: false, passphrase: 'lock shape passphrase, long enough' });
    const release = await acquireServeLock(root, 4877, async () => false);
    try {
      const ok = await files();
      expect(ok.verdict, ok.details.join('\n')).toBe('PASS');
      const lock = JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8'));
      fs.writeFileSync(path.join(root, LOCK_NAME), JSON.stringify({ ...lock, host: 'Someones-MacBook-Pro.local' }));
      expect((await files()).verdict).toBe('FAIL');
      fs.writeFileSync(path.join(root, LOCK_NAME), JSON.stringify({ ...lock, note: 'my private plan' }));
      expect((await files()).verdict).toBe('FAIL');
    } finally { release(); }
  });
});
