// R8J-2 (2026-11-29): caretaker-preferences.txt came back as backed up, so words the person removed since were served to the caretaker app
// again. Now the restored vault has what the vault in use says, or nothing when it has none or cannot be read. Made-up data.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { readPreferences, setCaretaker, writePreferences } from '../src/connect/caretaker.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { encryptVault, forgetRoot, lock, registerRoot } from '../src/secure/vault-fs.js';

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-r8j2-')); made.push(d); return d; };
const PW = 'made up backup words here';
const OLD = 'Words the person later removed about a made-up cousin.';
const NEW = 'Sort work notes as work.';

function vault(encrypted = false) {
  const root = path.join(tmp(), 'vault');
  fs.mkdirSync(root, { recursive: true });
  registerRoot(root);
  if (encrypted) encryptVault(root, { keychain: false, passphrase: 'made up vault words', snapshot: () => null });
  addItem({ kind: 'note', share: 'personal', title: 'Made-up note', text: 'A made-up note.' }, root);
  setCaretaker(true, root);
  writePreferences(OLD, root);
  return { root, blob: makeBackup(root, PW, { kdf: { t: 1, m: 8192, p: 1 } }).blob };
}
const restore = (blob: Uint8Array, current: string | null, passphrase?: string) => {
  const to = path.join(tmp(), 'r');
  const r = restoreBackup(blob as never, PW, to, { current, encrypt: false, ...(passphrase ? { passphrase } : {}) });
  return { to, said: [...r.strict.tightened, ...r.strict.mayLoosen].join('\n') };
};

describe('R8J-2: the caretaker preferences never come back with words removed since the backup', () => {
  it('changed since: the words in use now', () => {
    const { root, blob } = vault();
    writePreferences(NEW, root);
    const { to, said } = restore(blob, root);
    expect(readPreferences(to)).toBe(NEW);
    expect(said).toMatch(/sorting preferences are the ones you have now/);
    expect(said).not.toContain('cousin');
  });
  it('emptied since: empty', () => {
    const { root, blob } = vault();
    writePreferences('', root);
    expect(readPreferences(restore(blob, root).to)).toBe('');
  });
  it('the file removed since: none', () => {
    const { root, blob } = vault();
    fs.rmSync(path.join(root, 'caretaker-preferences.txt'));
    const { to } = restore(blob, root);
    expect(readPreferences(to)).toBe('');
    expect(fs.existsSync(path.join(to, 'caretaker-preferences.txt'))).toBe(false);
  });
  it('the vault in use locked: empty, and the result says why', () => {
    const { root, blob } = vault(true);
    writePreferences(NEW, root);
    lock(root);
    const { to, said } = restore(blob, root, 'made up vault words');
    expect(readPreferences(to)).toBe('');
    expect(said).toMatch(/left empty, because those of the Shrugbit you use now could not be read/);
  });
  it('the copy in use cannot be read: empty', () => {
    const { root, blob } = vault();
    fs.rmSync(path.join(root, 'caretaker-preferences.txt'));
    fs.mkdirSync(path.join(root, 'caretaker-preferences.txt'));
    expect(readPreferences(restore(blob, root).to)).toBe('');
  });
  it('unchanged: kept as they are; a fresh computer keeps the backup copy (nothing to compare, the switch comes back off)', () => {
    const { root, blob } = vault();
    expect(readPreferences(restore(blob, root).to)).toBe(OLD);
    expect(readPreferences(restore(blob, null).to)).toBe(OLD);
  });
});
