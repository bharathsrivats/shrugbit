// S-2 (2026-11-28): a missing closed-areas.json read as "nothing closed", so a sync tool, a partial copy or a deletion that dropped
// the file reopened every area the person closed. The first save now records in vault.json that the list exists; a missing file
// after that closes every area.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { closeAreas, closedAreas, closedView } from '../src/context/closed.js';
import { SILOS } from '../src/context/silo.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-closed-missing-')); roots.push(r); return r; };

describe('closed areas when the file goes missing (S-2)', () => {
  it('an encrypted vault that closed an area and then lost closed-areas.json closes every area', () => {
    const root = tmp();
    encryptVault(root, { keychain: false, passphrase: 'closed areas missing file test passphrase' });
    expect(closedAreas(root)).toEqual([]);                      // a vault that never closed anything: nothing closed
    closeAreas(['health'], 'never share anything medical', root);
    expect(closedAreas(root)).toEqual(['health']);
    fs.rmSync(path.join(root, 'closed-areas.json'));
    expect(closedAreas(root)).toEqual([...SILOS]);
    expect(closedView(root).damaged).toBe(true);
    expect(() => closeAreas(['money'], 'and money', root)).toThrow(/cannot be read/);
  });
  it('a plain vault (no vault.json) keeps the old reading: a missing file is no list (stated limit)', () => {
    const root = tmp();
    closeAreas(['health'], 'never share anything medical', root);
    fs.rmSync(path.join(root, 'closed-areas.json'));
    expect(closedAreas(root)).toEqual([]);
  });
});
