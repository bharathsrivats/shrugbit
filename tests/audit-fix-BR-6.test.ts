// BR-6 (audit 2026-11-19): a restore target that is a link pointing nowhere gave the system's own error ("ENOENT ... mkdir"), since
// the "is something there" check followed the link. It is now refused with the same plain sentence as any other name already taken,
// and nothing is written at the place the link points to.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { forgetRoot, registerRoot } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'made-up backup words for a test';
const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `sb-fix-br6-${tag}-`)); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const message = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as Error).message; } return '<<did not throw>>'; };

describe.skipIf(process.platform === 'win32')('BR-6: a restore target that is a link', () => {
  it('a link to nowhere is refused in plain words, and nothing appears where it points', () => {
    const root = tmp('src');
    registerRoot(root);
    addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    const base = tmp('dangling');
    const dangling = path.join(base, 'dangling');
    fs.symlinkSync(path.join(base, 'nowhere-yet'), dangling);
    const m = message(() => restoreBackup(blob, PASS, dangling));
    expect(m).toBe('Restore goes into a new folder; that name is taken by a file.');
    expect(fs.existsSync(path.join(base, 'nowhere-yet'))).toBe(false);
    // A link to an empty folder is refused the same way (unchanged).
    fs.mkdirSync(path.join(base, 'empty'));
    const toFolder = path.join(base, 'to-folder');
    fs.symlinkSync(path.join(base, 'empty'), toFolder);
    expect(message(() => restoreBackup(blob, PASS, toFolder))).toBe('Restore goes into a new folder; that name is taken by a file.');
  });
});
