// Audit cov2 V-4 and V-3 (2026-11-28). V-4: the range-pin rule (GA3-2) treated a chest number as open at both ends, so one true
// "at most 0" proved a value of exactly 0 (and "at least the top" the top). V-3: a damaged Verify wallet made every Iron Chest
// delete fail with a raw file-format sentence; it still fails closed, now in plain words. Each cell fails on bcf1fc5.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, deleteChestItem, listChest, setChestAsk } from '../src/chest/chest.js';
import { appRequest, assess, loadWallet } from '../src/verify/holder.js';
import { CHEST_BITS } from '../src/verify/protocol.js';

const roots: string[] = [];
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-edges-')); roots.push(r); encryptVault(r, { keychain: false, passphrase: 'a long enough passphrase for this test' }); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const g = { id: 'g_probe00000000001', vendor: 'ProbeApp' };

describe('range pin at the edges of the value (V-4)', () => {
  it('value 0: "at most 0" is not proven; "at most 10" still is', () => {
    const root = vault();
    const m = addChestItem({ label: 'Debts', kind: 'number', value: '0000' }, root);  // a value of 0 (the chest needs 4 characters)
    setChestAsk(m.id, { name: 'debts', limit: 5 }, root);
    const a = assess(root, appRequest(root, g, [{ type: 'chest', ask: 'debts', op: 'atMost', max: 0 }], 'probe')).items[0];
    expect(a.can).toBe(false);
    expect(a.why).toMatch(/exact/);
    expect(assess(root, appRequest(root, g, [{ type: 'chest', ask: 'debts', op: 'atMost', max: 10 }], 'probe')).items[0].can).toBe(true);
  });
  it('the top value: "at least the top" is not proven', () => {
    const root = vault();
    const top = 2 ** CHEST_BITS - 1;
    const m = addChestItem({ label: 'Count', kind: 'number', value: String(top) }, root);
    setChestAsk(m.id, { name: 'count', limit: 5 }, root);
    const a = assess(root, appRequest(root, g, [{ type: 'chest', ask: 'count', op: 'atLeast', min: top }], 'probe')).items[0];
    expect(a.can).toBe(false);
  });
});

describe('deleting an Iron Chest item with a damaged Verify wallet (V-3)', () => {
  it('fails closed, the item stays, and the message says so in plain words', () => {
    const root = vault();
    const a = addChestItem({ label: 'Pet', kind: 'text', value: 'Mr Whiskerton the cat' }, root);
    loadWallet(root);
    fs.writeFileSync(path.join(root, 'verify', 'wallet.json'), '{not json');
    let msg = '';
    try { deleteChestItem(a.id, root); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/not deleted and stays in your Iron Chest/);
    expect(msg).toMatch(/Verify wallet file/);
    expect(msg).not.toMatch(/encrypted Shrugbit file|JSON|damaged$/);
    expect(listChest(root).map(x => x.id)).toContain(a.id);
  });
});
