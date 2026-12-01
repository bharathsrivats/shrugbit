// LOG-5 (2026-11-28): cutting the newest entry of the egress log and deleting egress.anchor with it read as a whole log (a log
// from before anchors). The egress log's anchor is now recorded in vault.json once written; a missing one is then a break, and
// the next append keeps the break on record, as the access log does.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { anchorFile, appendChained, readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('egress log: newest entry cut and anchor deleted (LOG-5)', () => {
  it('is reported as a break, and stays reported after the next append', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-egress-anchor-'));
    roots.push(root);
    encryptVault(root, { keychain: false, passphrase: 'egress anchor held test passphrase' });
    const file = sentinelPaths(root).egress;
    for (let i = 1; i <= 5; i++) appendChained(file, 'egress', { n: i });
    expect(readChain(file).ok).toBe(true);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    fs.writeFileSync(file, `${lines.slice(0, 4).join('\n')}\n`);
    fs.rmSync(anchorFile(file));
    const c = readChain(file);
    expect(c.ok).toBe(false);
    expect(c.brokenAt).toBe(5);
    expect(c.reason).toMatch(/egress\.anchor\) is missing/);
    appendChained(file, 'egress', { n: 'after' });
    const d = readChain(file);
    expect(d.ok).toBe(false);
    expect(d.reason).toMatch(/was missing when entry 5 was written/);
  });
});
