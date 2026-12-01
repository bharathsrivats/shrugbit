/**
 * Audit G4-2 (2026-11-28, green audit 4): vault.json was plain and unchecked. Replacing it with a well-formed "encrypted": false
 * record (the shape Shrugbit writes when encryption is turned off) turned an encrypted vault plain with no refusal, and new notes
 * were written in plain text beside the sealed ones. Now: a plain record beside sealed files is refused (damaged, locked); an
 * encrypted record is signed under the vault key and checked at every unlock and whenever it changes while open; an older signed
 * copy put back is refused by the sealed second copy. Checked on a running process and on a fresh start (the vault forgotten and
 * read again from disk). Made-up notes and passphrases only; passphrase unlock, never the Keychain.
 */
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vfs from '../src/secure/vault-fs.js';
import { deriveKeys, isSealed, LINE_PREFIX, openFileMarked, openLineMarked, sealFileUnmarked, sealLineUnmarked, unwrapDataKey } from '../src/secure/crypto.js';
import { addItem } from '../src/context/vault.js';
import { addChestItem } from '../src/chest/chest.js';
import { renderVault } from '../src/ui/vault.js';

beforeAll(() => { process.env.CI = '1'; });
const PASS = 'made up passphrase for g4 two';
const cleanup: string[] = [];
afterEach(() => { for (const d of cleanup.splice(0)) { vfs.forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });

const META = (root: string) => path.join(root, 'vault.json');
const readMetaJson = (root: string) => JSON.parse(fs.readFileSync(META(root), 'utf8'));
const tick = () => new Promise(r => setTimeout(r, 25));
function filesHolding(root: string, needle: string): string[] {
  const hits: string[] = [];
  const walk = (d: string) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, n.name); if (n.isDirectory()) walk(f); else if (fs.readFileSync(f).includes(needle)) hits.push(path.relative(root, f)); } };
  walk(root);
  return hits;
}
function encryptedVault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-g42-')); cleanup.push(root);
  vfs.registerRoot(root);
  addItem({ kind: 'note', text: 'Before: Zorblax clinic on Tuesday.', share: 'personal' }, root);
  vfs.encryptVault(root, { keychain: false, passphrase: PASS, snapshot: () => null });
  expect(vfs.vaultStatus(root)).toMatchObject({ encrypted: true, unlocked: true });
  return root;
}
/** Puts a closed vault into the genuine form from before signatures: every file and line sealed without the "signed since" mark, the record unsigned. */
function makeOlder(root: string): void {
  const { mac: _m, signedSeals: _s, ...unsigned } = readMetaJson(root);
  const keys = deriveKeys(unwrapDataKey(unsigned.wraps, unsigned.id, PASS)!, unsigned.id);
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk(root)) {
    const rel = path.relative(root, f).split(path.sep).join('/');
    const raw = fs.readFileSync(f);
    if (f.endsWith('.jsonl')) fs.writeFileSync(f, raw.toString('utf8').split('\n').map(l => l.startsWith(LINE_PREFIX) ? sealLineUnmarked(keys, unsigned.id, rel, openLineMarked(keys, unsigned.id, rel, l)!.line) : l).join('\n'));
    else if (isSealed(raw)) fs.writeFileSync(f, sealFileUnmarked(keys, unsigned.id, rel, openFileMarked(keys, unsigned.id, rel, raw)!.plain));
  }
  fs.writeFileSync(META(root), JSON.stringify(unsigned, null, 2) + '\n');
}
/** The audit's edit: the same record set to encrypted false, as Shrugbit writes after a genuine turn-off. */
function downgrade(root: string): void {
  const m = readMetaJson(root);
  const { mac: _m, ...rest } = m;
  fs.writeFileSync(META(root), JSON.stringify({ ...rest, encrypted: false, wraps: [], keychain: null, keyCheck: '', state: 'ready' }, null, 2) + '\n');
}
function refusesNewNote(root: string, needle: string): void {
  expect(() => addItem({ kind: 'note', text: `After: ${needle} prescription 40mg.`, share: 'personal' }, root)).toThrow();
  expect(filesHolding(root, needle), 'no file may hold the new note in plain text').toEqual([]);
}

describe('G4-2: a vault.json saying "not encrypted" beside sealed files is refused', () => {
  it('running process: the edit leaves it damaged and locked; a new note and an Iron Chest value are refused, nothing plain on disk', async () => {
    const root = encryptedVault();
    await tick(); downgrade(root);
    const st = vfs.vaultStatus(root);
    expect(st).toMatchObject({ encrypted: true, unlocked: false, damaged: true });
    expect(vfs.protectionWords(st)).toMatch(/^damaged, locked/);
    refusesNewNote(root, 'Quillwort');
    expect(() => addChestItem({ label: 'Made-up card', kind: 'card', value: '4000 1234 5678 9010' }, root)).toThrow();
    expect(filesHolding(root, '4000 1234 5678 9010')).toEqual([]);
    expect(vfs.unlock(root, PASS), 'the downgraded record holds no way in').toBe(false);
    expect(fs.readdirSync(path.join(root, 'context')).filter(n => n.endsWith('.sbe')).length).toBe(1);
  });

  it('fresh start: the same edit made while Shrugbit was not running is refused the same way', () => {
    const root = encryptedVault();
    vfs.forgetRoot(root);
    downgrade(root);
    const st = vfs.vaultStatus(root);
    expect(st).toMatchObject({ encrypted: true, unlocked: false, damaged: true });
    refusesNewNote(root, 'Quillwort');
    expect(() => addChestItem({ label: 'Made-up card', kind: 'card', value: '4000 1234 5678 9010' }, root)).toThrow();
    expect(filesHolding(root, '4000 1234 5678 9010')).toEqual([]);
  });

  it('the Vault page says "damaged, locked", never "not encrypted" or "off"', () => {
    const root = encryptedVault();
    vfs.forgetRoot(root); downgrade(root);
    const html = renderVault({ status: vfs.vaultStatus(root), keychainAvailable: false, notes: 1, busy: false }, 'n0nce');
    expect(html).toContain('damaged, locked');
    expect(html).not.toMatch(/pill-warn">off</);
    expect(html).not.toMatch(/plain files on this Mac/);
  });

  it('control: a genuine turn-off still works and leaves a consistently plain vault, running and after a fresh start', () => {
    const root = encryptedVault();
    vfs.decryptVault(root, { restoreDb: (f, d) => fs.writeFileSync(f, d) });
    expect(vfs.vaultStatus(root)).toMatchObject({ encrypted: false, unlocked: true, state: 'plain' });
    expect(fs.existsSync(path.join(root, 'sentinel', 'vault-meta.json'))).toBe(false);
    addItem({ kind: 'note', text: 'Plain on purpose: Fennelbrook.', share: 'personal' }, root);
    vfs.forgetRoot(root);
    const st = vfs.vaultStatus(root);
    expect(st).toMatchObject({ encrypted: false, state: 'plain' });
    expect(st.damaged).toBeUndefined();
    expect(readMetaJson(root).mac).toBeUndefined();
    // And it can be encrypted again, and opens after a fresh start.
    vfs.encryptVault(root, { keychain: false, passphrase: PASS, snapshot: () => null });
    vfs.forgetRoot(root);
    expect(vfs.unlock(root, PASS)).toBe(true);
    expect(vfs.vaultStatus(root)).toMatchObject({ encrypted: true, unlocked: true });
    expect(vfs.vaultStatus(root).damaged).toBeUndefined();
  });
});

describe('G4-2: an encrypted vault.json is signed and checked', () => {
  it('an older genuine vault.json copied back is refused (running process and fresh start), and the old passphrase does not open it', async () => {
    const root = encryptedVault();
    const old = fs.readFileSync(META(root));
    vfs.unlockForChanges(root, PASS);
    vfs.setPassphrase(root, 'a different made up passphrase 2');
    expect(fs.readFileSync(META(root)).equals(old)).toBe(false);
    await tick(); fs.writeFileSync(META(root), old);
    expect(vfs.vaultStatus(root)).toMatchObject({ encrypted: true, unlocked: false, damaged: true });
    refusesNewNote(root, 'Brindlewort');
    vfs.forgetRoot(root);
    expect(() => vfs.unlock(root, PASS)).toThrow(/older copy/);
    expect(vfs.vaultStatus(root)).toMatchObject({ unlocked: false, damaged: true });
    refusesNewNote(root, 'Brindlewort');
  });

  it('F-1: an older vault.json put back with its sealed copy removed is refused too, and the old passphrase does not open it', () => {
    const root = encryptedVault();
    const old = fs.readFileSync(META(root));
    vfs.unlockForChanges(root, PASS);
    vfs.setPassphrase(root, 'a different made up passphrase 3');
    vfs.forgetRoot(root);
    fs.writeFileSync(META(root), old);
    fs.rmSync(path.join(root, 'sentinel', 'vault-meta.json'));
    expect(() => vfs.unlock(root, PASS)).toThrow(/lost its sealed copy/);
    expect(vfs.vaultStatus(root)).toMatchObject({ unlocked: false, damaged: true });
    refusesNewNote(root, 'Marrowfen');
  });

  it('a hand edit of any field (the holds, the chest record) is refused at unlock', () => {
    const root = encryptedVault();
    vfs.forgetRoot(root);
    const m = readMetaJson(root);
    fs.writeFileSync(META(root), JSON.stringify({ ...m, holds: [] }, null, 2) + '\n');
    expect(() => vfs.unlock(root, PASS)).toThrow(/changed outside Shrugbit/);
    expect(vfs.vaultStatus(root)).toMatchObject({ unlocked: false, damaged: true });
    fs.writeFileSync(META(root), JSON.stringify(m, null, 2) + '\n');
    vfs.forgetRoot(root);
    expect(vfs.unlock(root, PASS), 'the right record put back opens it').toBe(true);
  });

  it('a signature stripped while its sealed copy is there is refused; a vault from before signatures is signed at unlock', () => {
    const root = encryptedVault();
    vfs.forgetRoot(root);
    const { mac, ...unsigned } = readMetaJson(root);
    expect(typeof mac).toBe('string');
    fs.writeFileSync(META(root), JSON.stringify(unsigned, null, 2) + '\n');
    expect(() => vfs.unlock(root, PASS)).toThrow(/lost its signature/);
    // The copy removed too, on a vault sealed since signatures: a downgrade, refused (stricter since the rekey fix of 2026-11-28).
    fs.rmSync(path.join(root, 'sentinel', 'vault-meta.json'));
    vfs.forgetRoot(root);
    expect(() => vfs.unlock(root, PASS)).toThrow(/has been signed before/);
    expect(vfs.vaultStatus(root)).toMatchObject({ unlocked: false, damaged: true });
    // Before signatures: no signature, no copy, and every file sealed in the form used then.
    makeOlder(root);
    vfs.forgetRoot(root);
    expect(vfs.unlock(root, PASS)).toBe(true);
    expect(typeof readMetaJson(root).mac).toBe('string');
    expect(fs.existsSync(path.join(root, 'sentinel', 'vault-meta.json'))).toBe(true);
  });

  it('a locked process cannot write an unsigned encrypted record', () => {
    const root = encryptedVault();
    vfs.lock(root);
    expect(() => vfs.markVaultHeld(root, 'g42-test')).toThrow(/locked/);
    expect(readMetaJson(root).holds ?? []).not.toContain('g42-test');
  });
});
