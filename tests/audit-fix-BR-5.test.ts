// BR-5 (audit 2026-11-19): a hand-made or damaged backup whose structure is off (a manifest without its list of files, a null entry,
// a file body that is a number) showed the person an engine message ("Cannot read properties of undefined") after "That backup could
// not be opened:". Every shape is now checked first and refused with "The backup is damaged: ..." and nothing is written.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { forgetRoot, registerRoot } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { makeBackup, restoreBackup, verifyBackup } from '../src/vault/backup.js';
import { sealPayload } from '../src/vault/seal.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'made-up backup words for a test';
const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `sb-fix-br5-${tag}-`)); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const message = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as Error).message; } return '<<did not throw>>'; };

describe('BR-5: a backup whose structure is off is refused in plain words', () => {
  const sealed = (payload: unknown) => sealPayload(payload, PASS, FAST);
  const base = { format: 'shrugbit-backup', version: 2, created: new Date(0).toISOString(), sourceEncrypted: false, withConnections: false, unreadable: [] };
  const entry = { path: 'context/a.md', bytes: 1, sha256: 'x' };
  const shapes: Array<[string, Uint8Array]> = [
    ['no list of files in the manifest', sealed({ version: 2, manifest: { format: 'shrugbit-backup' }, files: [] })],
    ['a manifest entry is null', sealed({ version: 2, manifest: { ...base, files: [null] }, files: [] })],
    ['a manifest entry with no path', sealed({ version: 2, manifest: { ...base, files: [{ bytes: 1, sha256: 'x' }] }, files: [] })],
    ['a file body is a number', sealed({ version: 2, manifest: { ...base, files: [entry] }, files: [{ path: 'context/a.md', b64: 12345 }] })],
    ['a file entry is null', sealed({ version: 2, manifest: { ...base, files: [] }, files: [null] })],
    ['the list of damaged files is not a list', sealed({ version: 2, manifest: { ...base, unreadable: 5, files: [] }, files: [] })],
    ['the date is not text', sealed({ version: 2, manifest: { ...base, created: 7, files: [] }, files: [] })],
    ['the payload is a list', sealed([1, 2, 3])],
    ['the payload is null', sealed(null)],
  ];
  it.each(shapes)('%s', (_what, blob) => {
    const engine = /Cannot read|undefined|is not iterable|must be of type|is not a function|null/;
    const target = path.join(tmp('to'), 'restored');
    for (const m of [message(() => restoreBackup(blob, PASS, target)), message(() => verifyBackup(blob, PASS))]) {
      expect(m).not.toBe('<<did not throw>>');
      expect(m).not.toMatch(engine);
      expect(m).toMatch(/The backup is damaged|not a whole-vault backup/);
    }
    expect(fs.existsSync(target), 'nothing written').toBe(false);
  });

  it('a real backup still checks and restores (control)', () => {
    const root = tmp('src');
    registerRoot(root);
    addItem({ kind: 'note', text: 'A made-up note for the control.', share: 'personal' }, root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    expect(verifyBackup(blob, PASS).counts.notes).toBe(1);
    expect(restoreBackup(blob, PASS, path.join(tmp('ok'), 'restored')).counts.notes).toBe(1);
  });
});
