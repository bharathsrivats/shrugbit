// A tag list read while the vault is locked is not remembered after it is opened again: the file's size and time do not
// change on unlock, so a remembered empty list would hide the person's tags from every analysis until the file next changed. Sample data.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTag, listTags } from '../src/context/tags.js';
import { encryptVault, lock, unlock } from '../src/secure/vault-fs.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('the tag list across a lock and an unlock', () => {
  it('after unlock the person\'s own tags are there again', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-tags-lock-')); roots.push(root);
    const t = createTag({ name: 'Boat', description: 'Repairs and trips on the boat.', silo: 'interests', examples: ['Sanded the hull.'] }, root);
    const key = encryptVault(root, { keychain: false }).recoveryKey;
    expect(listTags(root).some(x => x.id === t.id)).toBe(true);
    lock(root);
    try { listTags(root); } catch { /* a locked vault may refuse the read */ }
    expect(unlock(root, key)).toBe(true);
    expect(listTags(root).some(x => x.id === t.id)).toBe(true);
  });
});
