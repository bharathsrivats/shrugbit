// "Lock now" holds for every Shrugbit process, not only the one that was asked: the stdio server Claude Desktop starts, a
// command line, an app started later. Found by the life simulator (2026-10-02, tests/sim-life-findings.test.ts finding 1).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { encryptVault, forgetRoot, isUnlocked, lock, unlock } from '../src/secure/vault-fs.js';

const REPO = path.join(import.meta.dirname, '..');
const PASS = 'a long enough passphrase for this test';
const made: string[] = [];
afterAll(() => { for (const d of made) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(`${d}.key`, { force: true }); } });

/** Each test its own encrypted vault, and a key file another process can open it with (as the stdio server does). */
function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lock-shared-'));
  made.push(root);
  addItem({ kind: 'note', text: 'A note to encrypt.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  fs.writeFileSync(`${root}.key`, PASS, { mode: 0o600 });
  return root;
}

/** Another Shrugbit process that opens the vault on its own, as the stdio server does (here with a key file). */
function otherProcessUnlocked(root: string): boolean {
  const out = execFileSync(path.join(REPO, 'node_modules', '.bin', 'tsx'), ['-e', `import { isUnlocked } from '${path.join(REPO, 'src/secure/vault-fs.ts')}'; console.log(isUnlocked(process.env.ROOT))`], { env: { ...process.env, ROOT: root, SHRUGBIT_VAULT_KEY_FILE: `${root}.key` }, encoding: 'utf8' });
  return out.trim().endsWith('true');
}

describe('the person\'s lock reaches every Shrugbit process', () => {
  it('a process started while the vault is locked stays locked; the passphrase opens it everywhere again', () => {
    const root = vault();
    expect(otherProcessUnlocked(root)).toBe(true);
    lock(root);
    expect(isUnlocked(root)).toBe(false);
    // Its key file would open it; the person's lock comes first.
    expect(otherProcessUnlocked(root)).toBe(false);
    expect(unlock(root, PASS)).toBe(true);
    expect(otherProcessUnlocked(root)).toBe(true);
  }, 60_000);

  it('a wrong passphrase leaves it locked everywhere', () => {
    const root = vault();
    lock(root);
    expect(unlock(root, 'not the passphrase at all')).toBe(false);
    expect(otherProcessUnlocked(root)).toBe(false);
    expect(unlock(root, PASS)).toBe(true);
  }, 60_000);
});
