// IC-8 (audit 2026-11-19): a restore asked for `encrypt: false` wrote every file in plain text, the Iron Chest included, while the chest
// lives only in an encrypted vault (docs/SPEC.md section 10; SECURITY.md control 19). A backup that holds the chest is now refused
// unless it is restored encrypted, before anything is written; the command line restores such a backup encrypted by itself.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { encryptVault, forgetRoot, registerRoot } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { addChestItem } from '../src/chest/chest.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { sealPayload } from '../src/vault/seal.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'made-up backup words for a test';
const VALUE = 'Z98765432';
const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `sb-fix-ic8-${tag}-`)); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function chestBackup(): Uint8Array {
  const root = tmp('src');
  registerRoot(root);
  encryptVault(root, { keychain: false });
  addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, root);
  addChestItem({ label: 'Made-up passport', kind: 'id', value: VALUE }, root);
  return makeBackup(root, PASS, { kdf: FAST }).blob;
}
/** A backup that says it came from a plain vault and still holds a chest file (a vault decrypted by hand, or a hand-made file). */
function plainBackupWithChest(): Uint8Array {
  const note = Buffer.from('---\nshrugbit:\n  share: personal\n---\nA made-up note.\n');
  const chest = Buffer.from(JSON.stringify({ items: [{ label: 'Made-up passport', value: VALUE }] }));
  const files = [{ path: 'chest/chest.json', data: chest }, { path: 'context/a.md', data: note }];
  const manifest = { format: 'shrugbit-backup', version: 2, created: new Date().toISOString(), sourceEncrypted: false, withConnections: false, unreadable: [],
    files: files.map(f => ({ path: f.path, bytes: f.data.length, sha256: sha(f.data) })) };
  return sealPayload({ version: 2, manifest, files: files.map(f => ({ path: f.path, b64: f.data.toString('base64') })) }, PASS, FAST);
}
function bytesUnder(dir: string): Buffer[] {
  return (fs.readdirSync(dir, { recursive: true }) as string[]).map(n => path.join(dir, n)).filter(f => fs.statSync(f).isFile()).map(f => fs.readFileSync(f));
}

describe('IC-8: a backup holding the Iron Chest is never restored in plain text', () => {
  it.each([['an encrypted backup', chestBackup], ['a plain backup holding a chest file', plainBackupWithChest]])('%s asked for encrypt: false is refused in plain words, and no folder is made', (_what, make) => {
    const blob = make();
    const target = path.join(tmp('to'), 'restored');
    expect(() => restoreBackup(blob, PASS, target, { encrypt: false })).toThrow(/Iron Chest.*only in an encrypted vault/);
    expect(fs.existsSync(target)).toBe(false);
  });

  it('a plain backup holding a chest file, with nothing asked, is refused too (the default follows the source, which was plain)', () => {
    const target = path.join(tmp('to2'), 'restored');
    expect(() => restoreBackup(plainBackupWithChest(), PASS, target)).toThrow(/Iron Chest/);
    expect(fs.existsSync(target)).toBe(false);
  });

  it('restored encrypted, the chest is sealed: its value is nowhere on disk (control)', () => {
    const target = path.join(tmp('to3'), 'restored');
    const r = restoreBackup(chestBackup(), PASS, target);
    expect(r.encrypted).toBe(true);
    for (const b of bytesUnder(target)) expect(b.includes(Buffer.from(VALUE))).toBe(false);
  });

  it('the command line restores a plain backup holding a chest encrypted, without --encrypt, and the value is nowhere on disk', async () => {
    const file = path.join(tmp('files'), 'plain-with-chest.sbv');
    fs.writeFileSync(file, plainBackupWithChest());
    const home = tmp('home');
    const target = path.join(tmp('to4'), 'restored');
    const repo = path.resolve(import.meta.dirname, '..');
    const r = await new Promise<{ code: number | null; out: string; err: string }>(resolve => {
      const child = spawn(process.execPath, ['--import', 'tsx', path.join(repo, 'src', 'index.ts'), 'restore', file, '--to', target], {
        cwd: repo,
        env: { ...process.env, HOME: home, SHRUGBIT_HOME: path.join(home, 'vault'), SHRUGBIT_VAULT_KEY_FILE: '', SHRUGBIT_DEBUG: '', SHRUGBIT_BACKUP_PASSPHRASE: PASS },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let out = ''; let err = '';
      child.stdout.on('data', d => { out += String(d); });
      child.stderr.on('data', d => { err += String(d); });
      child.stdin.on('error', () => { /* gone */ });
      child.stdin.end('\n'); // Enter: the recovery key only
      const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
      child.on('exit', code => { clearTimeout(timer); resolve({ code, out, err }); });
    });
    expect(r.code, `${r.out}\n${r.err}`).toBe(0);
    expect(r.out).toMatch(/recovery key/);
    expect(JSON.parse(fs.readFileSync(path.join(target, 'vault.json'), 'utf8')).encrypted).toBe(true);
    for (const b of bytesUnder(target)) expect(b.includes(Buffer.from(VALUE))).toBe(false);
  }, 120_000);
});
