// Audit GA3-1 (2026-11-28): deleting an Iron Chest item left its value in the wallet: the proof log keys and the pending
// questions hold the app's guess, and a guess that was allowed and true IS the value. Now deleting the item rewrites every
// record that names it, and the append-only egress chain records a chest question without what it asked. The first cell fails
// on the code before (a460c7b).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, deleteChestItem, listChest, setChestAsk } from '../src/chest/chest.js';
import { appRequest, decide, loadWallet, walletSummary } from '../src/verify/holder.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';

const roots: string[] = [];
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-wallet-')); roots.push(r); encryptVault(r, { keychain: false, passphrase: 'a long enough passphrase for this test' }); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const g = { id: 'g_probe00000000001', vendor: 'ProbeApp' };

describe('deleting an Iron Chest item (GA3-1)', () => {
  it('leaves neither the text value nor the number, nor a pair of thresholds that pins it, in the wallet', () => {
    const root = vault();
    const t = addChestItem({ label: 'Diagnosis', kind: 'text', value: 'Zorbinax syndrome' }, root);
    setChestAsk(t.id, { name: 'condition', limit: 5 }, root);
    const m = addChestItem({ label: 'Income', kind: 'money', value: '187345' }, root);
    setChestAsk(m.id, { name: 'income', limit: 5 }, root);
    const p1 = appRequest(root, g, [{ type: 'chest', ask: 'condition', op: 'inSet', set: ['Zorbinax syndrome'] }], 'probe');
    decide(root, p1.id, 'allow');
    const p2 = appRequest(root, g, [{ type: 'chest', ask: 'income', op: 'atLeast', min: 187345 }], 'probe');
    decide(root, p2.id, 'allow');
    const before = JSON.stringify(loadWallet(root)).toLowerCase();
    expect(before).toContain('zorbinax syndrome');
    expect(before).toContain('187345');
    const historyBefore = walletSummary(root).history.length;
    expect(deleteChestItem(t.id, root)).toBe(true);
    expect(deleteChestItem(m.id, root)).toBe(true);
    expect(listChest(root).length).toBe(0);
    const after = JSON.stringify(loadWallet(root)).toLowerCase();
    expect(after).not.toContain('zorbinax');
    expect(after).not.toContain('187345');
    // The person's record that a question was answered stays; only what it said about the value goes.
    expect(walletSummary(root).history.length).toBe(historyBefore);
    expect(JSON.stringify(walletSummary(root).history).toLowerCase()).not.toContain('zorbinax');
    // The append-only egress chain cannot be rewritten, so it never held the question's content.
    const chain = JSON.stringify(readChain(sentinelPaths(root).egress)).toLowerCase();
    expect(chain).toContain('chest:condition:inset');
    expect(chain).not.toContain('zorbinax');
    expect(chain).not.toContain('187345');
  });
  it('an item that was never asked about, and another item\'s records, are untouched', () => {
    const root = vault();
    const a = addChestItem({ label: 'Pet', kind: 'text', value: 'Mr Whiskerton the cat' }, root);
    setChestAsk(a.id, { name: 'pet', limit: 5 }, root);
    const b = addChestItem({ label: 'Hobby', kind: 'text', value: 'Origami cranes' }, root);
    setChestAsk(b.id, { name: 'hobby', limit: 5 }, root);
    const p = appRequest(root, g, [{ type: 'chest', ask: 'hobby', op: 'inSet', set: ['Origami cranes'] }], 'probe');
    decide(root, p.id, 'allow');
    deleteChestItem(a.id, root);
    expect(JSON.stringify(loadWallet(root)).toLowerCase()).toContain('origami cranes');
  });
});
