// An encrypted vault whose vault.json is missing stays locked; it never turns plain (2026-10-10). vault.json is the one plain
// file in an encrypted vault and says how to unlock it. When it was missing (a partial copy, a sync tool that had not
// downloaded it yet, a slip in Finder) Shrugbit read the folder as a plain vault: the sealed notes looked absent, and every new
// note, grant and log line was written unencrypted beside them. Now sealed files without vault.json mean "locked, restore
// vault.json": nothing is read or written until it is back, and a plain vault is still plain. Found by the red-team lens of
// the 2026-10-10 improvement pass.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot, lock, unlock, vaultStatus } from '../src/secure/vault-fs.js';
import { addItem, listContext } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { sqliteSnapshot } from '../src/understand/store.js';
import { renderUnlock } from '../src/ui/vault.js';

const PASS = 'correct horse battery staple 2026';
/** Every file under the vault that is not sealed, as relative paths: vault.json and the lock mark (a random id and a time) aside. */
function plainFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const n of fs.readdirSync(dir)) {
      const f = path.join(dir, n);
      const st = fs.lstatSync(f);
      if (st.isDirectory()) { walk(f); continue; }
      const rel = path.relative(root, f);
      if (rel === 'vault.json' || rel === '.locked' || n.endsWith('.sbe') || st.size === 0) continue;
      const head = fs.readFileSync(f).subarray(0, 4).toString('latin1');
      if (head !== 'SBE1' && !head.startsWith('e1.')) out.push(rel);
    }
  };
  walk(root);
  return out;
}

describe('an encrypted vault without vault.json', () => {
  it('stays locked, writes nothing in the clear, and opens again once vault.json is restored', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-meta-missing-'));
    addItem({ kind: 'note', title: 'Plans', text: 'Planning to leave the job in spring.', share: 'personal' }, root);
    createGrant({ vendor: 'Trip app', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root);
    encryptVault(root, { keychain: false, passphrase: PASS, snapshot: sqliteSnapshot });
    expect(plainFiles(root)).toEqual([]);
    const meta = fs.readFileSync(path.join(root, 'vault.json'));
    lock(root);
    fs.rmSync(path.join(root, 'vault.json'));
    // A fresh start, as after a restore or a sync: nothing cached from before.
    forgetRoot(root);
    expect(vaultStatus(root)).toMatchObject({ encrypted: true, unlocked: false, methods: [], id: 'missing' });
    expect(() => addItem({ kind: 'note', title: 'New', text: 'A brand new private line.', share: 'personal' }, root)).toThrow();
    expect(() => listContext(root)).toThrow();
    expect(unlock(root, PASS)).toBe(false);
    // Exactly one plain file: '.locked-last', the lock-time mark written by design (stale expectation fixed 2026-11-26, referee on
    // ee04835). It holds when the vault was last locked and a random lock id, nothing from the vault.
    expect(plainFiles(root)).toEqual(['.locked-last']);
    const mark = JSON.parse(fs.readFileSync(path.join(root, '.locked-last'), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(mark).sort()).toEqual(['at', 'id']);
    expect(typeof mark.at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(mark.at) && Number.isFinite(Date.parse(mark.at))).toBe(true);
    expect(mark.id).toMatch(/^[0-9a-f]{32}$/);
    // The page says what is wrong and what to do; there is no passphrase box that cannot work.
    const page = renderUnlock(vaultStatus(root), 'n');
    expect(page).toContain('vault.json, the file that says how to unlock them, is missing');
    expect(page).not.toContain('type="password"');
    // vault.json back: locked as before, and the passphrase opens it with every note there.
    fs.writeFileSync(path.join(root, 'vault.json'), meta);
    forgetRoot(root);
    expect(vaultStatus(root)).toMatchObject({ encrypted: true, unlocked: false });
    expect(unlock(root, PASS)).toBe(true);
    expect(listContext(root).map(f => f.title)).toEqual(['Plans']);
  });

  it('a vault that was never encrypted is still a plain vault', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-meta-plain-'));
    addItem({ kind: 'note', title: 'Groceries', text: 'Oat milk and lemons.', share: 'personal' }, root);
    forgetRoot(root);
    expect(vaultStatus(root)).toMatchObject({ encrypted: false, unlocked: true });
    expect(listContext(root).map(f => f.title)).toEqual(['Groceries']);
  });
});
