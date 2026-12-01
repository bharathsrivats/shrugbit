// Audit cov2 V-1b (2026-11-28): deleting an Iron Chest item scrubbed the wallet only by the item's CURRENT question name. After
// the person turned questions off or renamed the question, the delete left the allowed threshold (the value), the waiting
// questions and the standing answer in the wallet. Now the item remembers every name it had. Each cell fails on bcf1fc5.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, deleteChestItem, listChest, setChestAsk } from '../src/chest/chest.js';
import { appRequest, decide, loadWallet } from '../src/verify/holder.js';

const roots: string[] = [];
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-renamed-')); roots.push(r); encryptVault(r, { keychain: false, passphrase: 'a long enough passphrase for this test' }); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const g = { id: 'g_probe00000000001', vendor: 'ProbeApp' };

/** Allowed twice (the second time "always", making a standing answer), then one more question left waiting. */
function setUp(root: string): string {
  const m = addChestItem({ label: 'Income', kind: 'money', value: '187345' }, root);
  setChestAsk(m.id, { name: 'income', limit: 5 }, root);
  const ask = () => appRequest(root, g, [{ type: 'chest', ask: 'income', op: 'atLeast', min: 187345 }], 'probe');
  decide(root, ask().id, 'allow');
  const second = ask();
  if (second.status === 'pending') decide(root, second.id, 'allow', new Date(), { always: true });
  appRequest(root, g, [{ type: 'chest', ask: 'income', op: 'atMost', max: 187999 }], 'probe');
  const w = JSON.stringify(loadWallet(root));
  expect(w).toContain('187345');
  expect(w).toContain('187999');
  expect(loadWallet(root).rules?.length ?? 0).toBeGreaterThan(0);
  return m.id;
}

describe('deleting an Iron Chest item whose question name changed (V-1b)', () => {
  it('questions turned off, then deleted: neither the value nor the threshold stays, nor the standing answer', () => {
    const root = vault();
    const id = setUp(root);
    setChestAsk(id, null, root);
    expect(deleteChestItem(id, root)).toBe(true);
    expect(listChest(root).length).toBe(0);
    const w = JSON.stringify(loadWallet(root));
    expect(w).not.toContain('187345');
    expect(w).not.toContain('187999');
    expect(loadWallet(root).rules ?? []).toEqual([]);
  });
  it('renamed, then deleted: the same', () => {
    const root = vault();
    const id = setUp(root);
    setChestAsk(id, { name: 'pay', limit: 5 }, root);
    setChestAsk(id, { name: 'salary', limit: 5 }, root);
    expect(deleteChestItem(id, root)).toBe(true);
    const w = JSON.stringify(loadWallet(root));
    expect(w).not.toContain('187345');
    expect(w).not.toContain('187999');
    expect(loadWallet(root).rules ?? []).toEqual([]);
  });
});
