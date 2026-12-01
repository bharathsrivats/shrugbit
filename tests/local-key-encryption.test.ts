// Found 2026-10-22 by "Check Shrugbit yourself": turning encryption on sealed the browser-key file, and Shrugbit then refused to
// start ("the local key file is damaged"). The key stays plain; a key file already sealed is set aside and replaced.
import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot, writeText } from '../src/secure/vault-fs.js';
import { ensureLocalKey, localKeyFile, readLocalKey } from '../src/secure/local-key.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lkey-')); dirs.push(d); return d; };

describe('the browser key and encryption', () => {
  it('turning encryption on leaves the browser key as it was, and Shrugbit can still read it', () => {
    const root = tmp();
    const key = ensureLocalKey(root);
    writeText(path.join(root, 'context', 'note.md'), 'a note');
    encryptVault(root, { passphrase: 'correct horse battery staple' });
    expect(fs.readFileSync(localKeyFile(root), 'utf8').trim()).toBe(key);
    expect(readLocalKey(root)).toBe(key);
    expect(ensureLocalKey(root)).toBe(key);
  });
  it('a key file that is not a key (sealed before this fix) is set aside and replaced, not a refusal to start', () => {
    const root = tmp();
    fs.writeFileSync(localKeyFile(root), 'SBV1 sealed bytes that are not a key');
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(localKeyFile(root), old, old);
    const key = ensureLocalKey(root);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(fs.readdirSync(root).some(n => n.startsWith('local-key.damaged-'))).toBe(true);
  });
});
