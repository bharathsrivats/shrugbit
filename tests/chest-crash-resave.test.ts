// A stop in the middle of an Iron Chest save, then another save that also stops, must leave a chest the vault can read
// (found by scripts/crash-test.ts --points --depth 6, encrypted vault, trial 10, on 2026-11-15). A save writes three steps:
// the record names the content about to be written, the chest is written, the record names it alone. A save that stopped
// after the chest was written, before the last step, leaves the record saying "about to write X" with X in place: X is the
// chest, and reads as such. The next save took the record's old value (no chest yet) as the chest in place instead of X, so
// if it too stopped after its first step, the record no longer named X, and every read refused with "there is an Iron Chest
// file this vault never saved": nothing shared, but the vault could not go on until restored from a backup.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { addChestItem, listChest, chestDigest } from '../src/chest/chest.js';
import { chestRecord, chestRecordCopy, encryptVault, forgetRoot, readText, registerRoot, unlock } from '../src/secure/vault-fs.js';

const REPO = path.join(import.meta.dirname, '..');
const HELPER = path.join(REPO, 'tests', 'helpers', 'chest-crash-child.ts');
const PASS = 'chest crash resave passphrase';
const roots: string[] = [];
afterAll(() => { for (const r of roots) { try { forgetRoot(r); } catch { /* gone */ } fs.rmSync(r, { recursive: true, force: true }); } });

/** One save in another process, killed at the given point (or run to the end with none). */
const saveIn = (root: string, label: string, value: string, failpoint?: string) => spawnSync(process.execPath, ['--import', 'tsx', HELPER, root, PASS, label, value], {
  cwd: REPO, encoding: 'utf8', timeout: 120_000, env: { ...process.env, ...(failpoint ? { SHRUGBIT_FAILPOINT: failpoint } : {}) },
});
/** The vault as a fresh Shrugbit process would see it. */
const reopen = (root: string) => { forgetRoot(root); registerRoot(root); expect(unlock(root, PASS)).toBe(true); };
const chestHash = (root: string) => chestDigest(readText(path.join(root, 'chest', 'chest.json')));

describe('an Iron Chest save that stops, then another that stops', () => {
  // A save's renames since the vault record is signed with a sealed copy (2026-11-28): 1 sealed copy naming both signatures, 2 vault.json
  // (the record names the content about to be written), 3 sealed copy with the new signature alone, 4 the record's second copy,
  // 5 the chest file. (They were 1 vault.json, 2 record copy, 3 chest file.) Save A stops after step 5, save B after step 2 (the
  // old "after its first step") and, as a new cell, after step 1 (the sealed copy written, vault.json not yet).
  it.each([
    ['the first save of a chest, B stops after vault.json', 0, 2],
    ['a later save, B stops after vault.json', 1, 2],
    ['the first save of a chest, B stops after the sealed copy', 0, 1],
    ['a later save, B stops after the sealed copy', 1, 1],
  ])('%s: the chest stays readable with every finished item', (_name, before, bStop) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-resave-'));
    roots.push(root);
    registerRoot(root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    for (let i = 0; i < before; i++) addChestItem({ label: `Kept ${i}`, kind: 'account', value: `44400${i}1234567` }, root);
    forgetRoot(root);

    // Save A stops right after the chest file is in place (the last of 5 steps that touch the chest): the record still says "about to write".
    const a = saveIn(root, 'Account A', '5550001234567', 'write:after-rename:5');
    expect(a.signal).toBe('SIGKILL');
    reopen(root);
    const rec = chestRecord(root)!;
    expect(rec.next).toBe(chestHash(root));
    expect(chestRecordCopy(root)).toEqual(rec);
    expect(listChest(root).map(x => x.label)).toContain('Account A');
    forgetRoot(root);

    // Save B stops after step 2 (the record in vault.json names B's content; the copy beside it not yet) or after step 1.
    const b = saveIn(root, 'Account B', '5550007654321', `write:after-rename:${bStop}`);
    expect(b.signal).toBe('SIGKILL');
    reopen(root);
    // The chest in place is A's, and it must read as such: nothing lost, nothing refused.
    expect(listChest(root).map(x => x.label).sort()).toEqual([...Array.from({ length: before }, (_, i) => `Kept ${i}`), 'Account A'].sort());

    // And the next save goes through.
    addChestItem({ label: 'Account C', kind: 'account', value: '5550009999999' }, root);
    expect(listChest(root).map(x => x.label)).toContain('Account C');
  }, 300_000);
});
