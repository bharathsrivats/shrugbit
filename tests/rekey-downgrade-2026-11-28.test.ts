/**
 * Referee 2 on 44a5ab6 (2026-11-28): an old vault.json with its signature removed, plus the sealed copy (sentinel/vault-meta.json)
 * deleted, read as "a vault from before signatures" and the OLD passphrase opened the vault on a fresh start. Now every file and log
 * line sealed since signatures carries a "signed since" mark bound into its encryption; a record with no signature beside a marked file
 * is refused (damaged, locked). A genuine older vault (no marked file) still opens, is signed, and its files are sealed again with the
 * mark, crash-safe at every step. Made-up notes and passphrases only; passphrase unlock, never the Keychain.
 */
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as vfs from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';

beforeAll(() => { process.env.CI = '1'; });
const PASS = 'made up passphrase for rekey probe';
const NEW = 'a different made up passphrase 9';
const cleanup: string[] = [];
afterEach(() => { for (const d of cleanup.splice(0)) { vfs.forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const META = (r: string) => path.join(r, 'vault.json');
const COPY = (r: string) => path.join(r, 'sentinel', 'vault-meta.json');
function encryptedVault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-rekey-')); cleanup.push(root);
  vfs.registerRoot(root);
  addItem({ kind: 'note', text: 'Before: Zorblax clinic on Tuesday.', share: 'personal' }, root);
  vfs.encryptVault(root, { keychain: false, passphrase: PASS, snapshot: () => null });
  return root;
}
const tryUnlock = (root: string, secret: string): unknown => { try { return vfs.unlock(root, secret); } catch (e) { return `threw: ${(e as Error).message}`; } };

describe('an unsigned record is never accepted once the vault has been signed', () => {
  it("referee's probe V1: old vault.json, signature stripped, sealed copy deleted: the OLD passphrase is refused, damaged and locked", () => {
    const root = encryptedVault();
    const old = JSON.parse(fs.readFileSync(META(root), 'utf8'));
    expect(vfs.unlockForChanges(root, PASS)).toBe(true);
    vfs.setPassphrase(root, NEW);
    vfs.forgetRoot(root);
    const { mac: _m, ...unsigned } = old;
    fs.writeFileSync(META(root), JSON.stringify(unsigned, null, 2) + '\n');
    fs.rmSync(COPY(root));
    const r = tryUnlock(root, PASS);
    expect(r, 'old passphrase must not open the vault through an old record').not.toBe(true);
    expect(String(r)).toMatch(/signed before/);
    expect(vfs.vaultStatus(root)).toMatchObject({ encrypted: true, unlocked: false, damaged: true });
    expect(fs.existsSync(COPY(root)), 'nothing re-signed').toBe(false);
    expect(JSON.parse(fs.readFileSync(META(root), 'utf8')).mac, 'the stripped record is not signed again').toBeUndefined();
  });

  it("referee's probe V2: the current record edited, signature stripped, copy deleted: refused", () => {
    const root = encryptedVault();
    vfs.forgetRoot(root);
    const { mac: _m, ...unsigned } = JSON.parse(fs.readFileSync(META(root), 'utf8'));
    fs.writeFileSync(META(root), JSON.stringify({ ...unsigned, holds: [], signedSeals: undefined }, null, 2) + '\n');
    fs.rmSync(COPY(root));
    expect(tryUnlock(root, PASS)).not.toBe(true);
    expect(vfs.vaultStatus(root)).toMatchObject({ unlocked: false, damaged: true });
  });

  it('after a passphrase change or a new recovery key, every old vault.json copy with the old secret opens nothing current', () => {
    const root = encryptedVault();
    const old = JSON.parse(fs.readFileSync(META(root), 'utf8'));
    expect(vfs.unlockForChanges(root, PASS)).toBe(true);
    vfs.setPassphrase(root, NEW);
    const rk = vfs.newRecoveryKey(root);
    vfs.forgetRoot(root);
    const current = fs.readFileSync(META(root));
    const copy = fs.readFileSync(COPY(root));
    const { mac: _m, ...unsigned } = old;
    for (const [label, rec, keepCopy] of [['signed old record, current copy', old, true], ['unsigned old record, current copy', unsigned, true], ['unsigned old record, no copy', unsigned, false], ['signed old record, no copy', old, false]] as const) {
      fs.writeFileSync(META(root), JSON.stringify(rec, null, 2) + '\n');
      if (keepCopy) fs.writeFileSync(COPY(root), copy); else fs.rmSync(COPY(root), { force: true });
      expect(tryUnlock(root, PASS), label).not.toBe(true);
      expect(vfs.vaultStatus(root).unlocked, label).toBe(false);
      vfs.forgetRoot(root);
    }
    fs.writeFileSync(META(root), current); fs.writeFileSync(COPY(root), copy);
    expect(tryUnlock(root, PASS), 'the old passphrase on the current record').toBe(false);
    vfs.forgetRoot(root);
    expect(vfs.unlock(root, NEW), 'the new passphrase opens the current record').toBe(true);
    vfs.forgetRoot(root);
    expect(vfs.unlock(root, rk), 'the new recovery key opens it').toBe(true);
  });
});

const REPO = path.join(import.meta.dirname, '..');
const HELPER = path.join(REPO, 'tests', 'helpers', 'reseal-crash-child.ts');
const run = (mode: string, root: string, failpoint?: string) => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', HELPER, mode, root], { cwd: REPO, encoding: 'utf8', timeout: 120_000, env: { ...process.env, CI: '1', SHRUGBIT_FAILPOINT: failpoint ?? '' } });
  const line = r.stdout.split('\n').find(l => l.startsWith('RESULT '));
  return { killed: r.signal === 'SIGKILL' || r.status === 137, status: r.status, out: line ? JSON.parse(line.slice(7)) : null, err: r.stderr };
};

describe('a genuine vault from before signatures: opened, signed, sealed again with the mark, killed at every step', () => {
  it('opens with its passphrase, nothing lost; every crash point leaves a vault that opens and then refuses the strip', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-reseal-'));
    const seedRoot = path.join(base, 'seed'); fs.mkdirSync(seedRoot);
    const s = run('seed', seedRoot);
    expect(s.out, s.err.slice(-400)).not.toBeNull();
    const seed = s.out.snap;
    expect(seed).toMatchObject({ notes: 3, access: 4, damaged: null, chest: true });
    expect(s.out.forms.marked, 'the seed is a genuine older vault').toBe(0);
    expect(s.out.forms.unmarked).toBeGreaterThan(8);

    const check = (root: string, label: string) => {
      const c = run('check', root);
      expect(c.out, `${label}: check ran (${c.err.slice(-400)})`).not.toBeNull();
      const { atCrash, unlocked, snap, after, strip, stripStatus } = c.out;
      // Never a marked file beside an unsigned record (that would lock the owner out as a downgrade).
      if (atCrash.forms.marked > 0) expect(atCrash.signed, `${label}: marked files beside an unsigned record`).toBe(true);
      expect(atCrash.forms.bad, `${label}: a file that opens neither way`).toBe(0);
      expect(unlocked, label).toBe(true);
      expect(snap, `${label}: nothing lost`).toEqual(seed);
      expect(after, `${label}: signed and every file marked after one unlock`).toMatchObject({ signed: true, signedSeals: true, forms: { unmarked: 0, bad: 0 } });
      expect(strip, `${label}: the strip is refused`).not.toBe(true);
      expect(stripStatus, label).toMatchObject({ unlocked: false, damaged: true });
    };

    // No crash: the plain journey.
    const clean = path.join(base, 'clean'); fs.cpSync(seedRoot, clean, { recursive: true });
    check(clean, 'no crash');

    const cells: string[] = [];
    for (const fp of ['write:before-rename', 'write:after-rename', 'reseal:before-file', 'reseal:before-record']) {
      for (let n = 1; n < 120; n++) {
        const root = path.join(base, `${fp.replace(/\W/g, '')}-${n}`);
        fs.cpSync(seedRoot, root, { recursive: true });
        const r = run('unlock', root, `${fp}:${n}`);
        if (!r.killed) { expect(r.out?.ok, `${fp}:${n} ${r.err.slice(-300)}`).toBe(true); fs.rmSync(root, { recursive: true, force: true }); break; }
        cells.push(`${fp}:${n}`);
        check(root, `${fp}:${n}`);
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
    for (const fp of ['write:before-rename', 'write:after-rename', 'reseal:before-file']) expect(cells.filter(c => c.startsWith(fp)).length, fp).toBeGreaterThan(5);
    expect(cells.filter(c => c.startsWith('reseal:before-record')).length).toBe(1);
    console.log(`reseal crash cells: ${cells.length}`);
    fs.rmSync(base, { recursive: true, force: true });
  }, 270_000);
});
