// BR-2 (audit 2026-11-19): a lock mark that has no id of its own (empty, spaces, garbage, a list, an id that is not a word) or that
// cannot be read reads as one fixed word. Until this fix, after the person unlocked past one such mark, the next identical mark
// equalled the one this process had gone past and was ignored: the lock failed open. Only a real mark (a JSON object with its own
// random id, as `lock` writes) may be remembered as gone past; a bad mark locks every time it appears.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot, lock, registerRoot, unlock, vaultStatus } from '../src/secure/vault-fs.js';
import { addItem, listContext } from '../src/context/vault.js';

const NOTE = 'Made-up note: the bike lock code is 4417.';
const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });

function encryptedVault() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-fix-br2-'));
  made.push(root);
  registerRoot(root);
  addItem({ kind: 'note', text: NOTE, share: 'personal' }, root);
  const { recoveryKey } = encryptVault(root, { keychain: false });
  return { root, key: recoveryKey };
}

describe('BR-2: the same bad lock mark written twice locks both times', () => {
  it.each([
    ['', 'an empty mark'],
    ['   \n', 'spaces only'],
    ['\u0000 not json at all', 'garbage'],
    ['[1,2,3]', 'a list'],
    ['{"id":""}', 'an empty id'],
    ['{"id":7}', 'an id that is a number'],
    ['2026-10-01T10:00:00.000Z', 'a time alone (a mark from before 2026-10-09)'],
  ])('%j (%s)', junk => {
    const { root, key } = encryptedVault();
    const mark = path.join(root, '.locked');
    fs.writeFileSync(mark, junk);
    registerRoot(root);
    expect(vaultStatus(root).unlocked).toBe(false);
    expect(unlock(root, key)).toBe(true);
    expect(fs.existsSync(mark)).toBe(false);
    expect(vaultStatus(root).unlocked).toBe(true);
    fs.writeFileSync(mark, junk);
    registerRoot(root);
    expect(vaultStatus(root).unlocked, 'the same bad mark a second time').toBe(false);
    expect(() => listContext(root)).toThrow(/locked/);
  });

  it.skipIf(process.platform === 'win32' || (typeof process.getuid === 'function' && process.getuid() === 0))('a mark that cannot be read (mode 000), twice', () => {
    const { root, key } = encryptedVault();
    const mark = path.join(root, '.locked');
    for (const id of ['x', 'y']) {
      fs.writeFileSync(mark, JSON.stringify({ id }));
      fs.chmodSync(mark, 0o000);
      registerRoot(root);
      expect(vaultStatus(root).unlocked, `unreadable mark ${id}`).toBe(false);
      expect(() => listContext(root)).toThrow(/locked/);
      expect(unlock(root, key)).toBe(true);
      expect(fs.existsSync(mark)).toBe(false);
    }
  });

  it('a real lock and unlock still work as before, and a fresh real lock after an unlock still locks', () => {
    const { root, key } = encryptedVault();
    lock(root);
    expect(vaultStatus(root).unlocked).toBe(false);
    expect(unlock(root, key)).toBe(true);
    expect(listContext(root).map(f => f.body).join('\n')).toContain(NOTE);
    fs.writeFileSync(path.join(root, '.locked'), JSON.stringify({ id: 'a-real-random-id', at: new Date().toISOString() }));
    registerRoot(root);
    expect(vaultStatus(root).unlocked).toBe(false);
  });
});
