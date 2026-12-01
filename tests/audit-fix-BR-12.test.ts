// BR-12 (audit 2026-11-19): two DIFFERENT backups restored into one new folder at the same moment could both pass the "is the folder
// empty" check and be written side by side, a mixed vault. The race is forced as the audit did: the second restore runs inside the
// first one's making of the folder. One restore now claims the folder; the other is refused in plain words. The same backup run twice
// (a double click) still goes through once, whole, with no leftovers.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { forgetRoot, registerRoot } from '../src/secure/vault-fs.js';
import { addItem, forgetParsed, listContext } from '../src/context/vault.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'made-up backup words for a test';
const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `sb-fix-br12-${tag}-`)); made.push(d); return d; };
afterEach(() => { vi.restoreAllMocks(); for (const d of made.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const bodies = (root: string) => { forgetParsed(root); return listContext(root).map(f => f.body).sort().join('\n'); };
const realMkdir = fs.mkdirSync;

function vaultWith(text: string): string {
  const root = tmp('src');
  registerRoot(root);
  addItem({ kind: 'note', text, share: 'personal' }, root);
  return root;
}
/** Runs `inner` right after the folder is made, inside the first restore: the window between the check and the writes. */
function atFolderMade(target: string, inner: () => void): void {
  let fired = false;
  vi.spyOn(fs, 'mkdirSync').mockImplementation(((...a: unknown[]) => {
    const r = (realMkdir as (...x: unknown[]) => unknown).apply(fs, a);
    if (!fired && path.resolve(String(a[0])) === path.resolve(target)) { fired = true; inner(); }
    return r;
  }) as never);
}

describe('BR-12: two restores into one new folder at the same moment', () => {
  it.each([['a new folder', false], ['an empty folder made beforehand', true]])('two different backups into %s: never mixed, and the one refused says so', (_what, premade) => {
    const blobA = makeBackup(vaultWith('ALPHA made-up note.'), PASS, { kdf: FAST }).blob;
    const blobB = makeBackup(vaultWith('BRAVO made-up note.'), PASS, { kdf: FAST }).blob;
    const target = path.join(tmp('to'), 'restored');
    if (premade) fs.mkdirSync(target);
    let errB = '';
    atFolderMade(target, () => { try { restoreBackup(blobB, PASS, target); } catch (e) { errB = (e as Error).message; } });
    let errA = '';
    try { restoreBackup(blobA, PASS, target); } catch (e) { errA = (e as Error).message; }
    vi.restoreAllMocks();
    const text = bodies(target);
    expect(text.includes('ALPHA') && text.includes('BRAVO'), `mixed vault; first said "${errA}", second said "${errB}"`).toBe(false);
    expect(errA || errB).toMatch(/Another restore is writing into this folder|new, empty folder/);
  });

  it('the same backup twice at the same moment (a double click): both finish, the notes are there once', () => {
    const root = vaultWith('CHARLIE made-up note.');
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    const target = path.join(tmp('to2'), 'restored');
    let second: ReturnType<typeof restoreBackup> | null = null;
    atFolderMade(target, () => { second = restoreBackup(blob, PASS, target); });
    const first = restoreBackup(blob, PASS, target);
    vi.restoreAllMocks();
    expect(second).not.toBeNull();
    expect(first.written).toBe(second!.written);
    expect(bodies(target)).toBe(bodies(root));
    expect(fs.readdirSync(path.join(target, 'context')).length).toBe(1);
  });

  it('the claim: an encrypted restore leaves none; a plain one keeps only a checksum, which a backup of the restored vault never carries', () => {
    const plain = path.join(tmp('to4'), 'restored');
    restoreBackup(makeBackup(vaultWith('FOXTROT made-up note.'), PASS, { kdf: FAST }).blob, PASS, plain);
    expect(fs.readFileSync(path.join(plain, 'restore.lock'), 'utf8')).toMatch(/^\{"backup":"[0-9a-f]{64}"\}\n$/);
    expect(makeBackup(plain, PASS, { kdf: FAST }).manifest.files.map(f => f.path)).not.toContain('restore.lock');
    const enc = path.join(tmp('to5'), 'restored');
    restoreBackup(makeBackup(vaultWith('GOLF made-up note.'), PASS, { kdf: FAST }).blob, PASS, enc, { encrypt: true });
    expect(fs.existsSync(path.join(enc, 'restore.lock'))).toBe(false);
  });

  it('one after the other, a second backup into the restored folder is refused as before', () => {
    const target = path.join(tmp('to3'), 'restored');
    restoreBackup(makeBackup(vaultWith('DELTA made-up note.'), PASS, { kdf: FAST }).blob, PASS, target);
    expect(() => restoreBackup(makeBackup(vaultWith('ECHO made-up note.'), PASS, { kdf: FAST }).blob, PASS, target)).toThrow(/new, empty folder/);
    expect(bodies(target)).toBe('DELTA made-up note.');
  });
});
