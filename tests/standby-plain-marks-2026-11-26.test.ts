/**
 * Audit A of ba8ea05 (2026-11-26), two findings:
 * (1) after a failed background standby send, an encrypted vault held the plain `standby.send-failed` mark at its root; a backup read it
 *     as a damaged sealed file, so every backup said a damaged file was not in it. Every plain mark standby writes is enumerated here
 *     from the source, so a new one cannot be added without being treated as plain.
 * (2) `shrugbit doctor` on a computer with no vault made the vault folder (standbySendTrouble -> ensureHome) while saying it would be
 *     made on first use. The doctor's standby check must create nothing.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot, isStandbyPlainMark, STANDBY_PLAIN_MARKS, writeBytes } from '../src/secure/vault-fs.js';
import { ensureHome } from '../src/home.js';
import { makeBackup } from '../src/vault/backup.js';
import { noteSendFailure, standbySendTrouble, standbyTellAtNextOpening } from '../src/standby/sync.js';

const tmp = () => fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'sb-marks-'));
const KDF = { t: 1, m: 1024, p: 1 };

describe('standby plain marks', () => {
  it('every plain mark src/standby/sync.ts writes is in the list', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'standby', 'sync.ts'), 'utf8');
    const named = [...src.matchAll(/export const STANDBY_[A-Z_]+ = '([^']+)'/g)].map(m => m[1]).sort();
    expect(named).toEqual([...STANDBY_PLAIN_MARKS].sort());
    // Each plain writer in sync.ts writes one of those marks (through a temporary file): a new plain write must be listed too.
    expect((src.match(/fs\.writeFileSync\(/g) ?? []).length).toBe(STANDBY_PLAIN_MARKS.length);
    for (const m of STANDBY_PLAIN_MARKS) {
      expect(isStandbyPlainMark(m)).toBe(true);
      expect(isStandbyPlainMark(`${m}.0123456789ab.tmp`)).toBe(true);
      expect(isStandbyPlainMark(`${m}x`)).toBe(false);
      expect(isStandbyPlainMark(`context/${m}`)).toBe(false);
    }
  });

  it('a backup of an encrypted vault with every standby mark reports no damaged file, and the failure mark is not in it', () => {
    const base = tmp();
    const root = path.join(base, 'v');
    try {
      ensureHome(root);
      writeBytes(path.join(root, 'context', 'a.md'), '# A\nplanted fact zebra-41\n');
      encryptVault(root, { passphrase: 'probe passphrase that is long 9x!' });
      noteSendFailure(root, 'probe failure');
      standbyTellAtNextOpening(root);
      for (const m of STANDBY_PLAIN_MARKS) expect(fs.existsSync(path.join(root, m))).toBe(true);
      const r = makeBackup(root, 'backup passphrase long 12', { kdf: KDF });
      expect(r.manifest.unreadable).toEqual([]);
      const paths = r.manifest.files.map(f => f.path);
      expect(paths).not.toContain('standby.send-failed');
      expect(paths.some(f => f.startsWith('context/'))).toBe(true);
      // The mark stays readable as plain text: the doctor and the pages read it with the vault locked.
      expect(standbySendTrouble(root)).toMatch(/^Standby: the last send/);
    } finally { forgetRoot(root); fs.rmSync(base, { recursive: true, force: true }); }
  });

  it('encrypting a vault that already holds the failure mark leaves it plain', () => {
    const base = tmp();
    const root = path.join(base, 'v');
    try {
      ensureHome(root);
      noteSendFailure(root, 'before encryption');
      encryptVault(root, { passphrase: 'probe passphrase that is long 9x!' });
      expect(standbySendTrouble(root)).toMatch(/^Standby: the last send/);
    } finally { forgetRoot(root); fs.rmSync(base, { recursive: true, force: true }); }
  });

  it('a file with a mark name in a subfolder is the person\'s: sealed by encryption and in a backup (referee of 9654254)', () => {
    const base = tmp();
    const root = path.join(base, 'v');
    try {
      ensureHome(root);
      const names = [...STANDBY_PLAIN_MARKS, ...STANDBY_PLAIN_MARKS.map(m => `${m}.0123456789ab.tmp`)];
      for (const n of names) fs.writeFileSync(path.join(root, 'inbox', n), 'planted fact okapi-77\n');
      encryptVault(root, { passphrase: 'probe passphrase that is long 9x!' });
      for (const n of names) expect(fs.readFileSync(path.join(root, 'inbox', n), 'utf8')).not.toContain('okapi-77');
      const r = makeBackup(root, 'backup passphrase long 12', { kdf: KDF });
      expect(r.manifest.unreadable).toEqual([]);
      const paths = r.manifest.files.map(f => f.path);
      for (const n of names) expect(paths).toContain(`inbox/${n}`);
    } finally { forgetRoot(root); fs.rmSync(base, { recursive: true, force: true }); }
  });

  it("the doctor's standby check on a computer with no vault creates nothing", () => {
    const base = tmp();
    const root = path.join(base, 'never-made');
    try {
      expect(standbySendTrouble(root)).toBeNull();
      expect(fs.existsSync(root)).toBe(false);
      // The doctor calls exactly this function for its standby check.
      expect(fs.readFileSync(path.join(__dirname, '..', 'src', 'doctor.ts'), 'utf8')).toMatch(/standbySendTrouble\(root\)/);
    } finally { fs.rmSync(base, { recursive: true, force: true }); }
  });
});

describe('a failed log pull and a failed send (R4B-5, 2026-11-28)', () => {
  it('a failed pull never replaces the words about a failed send, an unreadable mark included; a failed send replaces those about the log', () => {
    const base = tmp();
    const root = path.join(base, 'v');
    const at = (m: number) => new Date(Date.parse('2026-11-28T09:00:00Z') + m * 60_000);
    try {
      ensureHome(root);
      noteSendFailure(root, 'the list did not go', at(0));
      const before = fs.readFileSync(path.join(root, 'standby.send-failed'), 'utf8');
      noteSendFailure(root, 'the log did not come back', at(1), { pull: true });
      expect(standbySendTrouble(root, at(1))).not.toMatch(/still kept up to date/);
      expect(standbySendTrouble(root, at(1))).toMatch(/can hold what you have since taken out/);
      expect(fs.readFileSync(path.join(root, 'standby.send-failed'), 'utf8')).toBe(before);
      fs.writeFileSync(path.join(root, 'standby.send-failed'), '{ not json');
      noteSendFailure(root, 'the log did not come back', at(2), { pull: true });
      expect(standbySendTrouble(root, at(2))).toMatch(/may be serving an old copy/);
      fs.rmSync(path.join(root, 'standby.send-failed'));
      noteSendFailure(root, 'the log did not come back', at(3), { pull: true });
      expect(standbySendTrouble(root, at(3))).toMatch(/still kept up to date/);
      noteSendFailure(root, 'the list did not go', at(4));
      expect(standbySendTrouble(root, at(4))).not.toMatch(/still kept up to date/);
    } finally { fs.rmSync(base, { recursive: true, force: true }); }
  });
});
