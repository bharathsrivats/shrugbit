// Referee F2 (2026-11-28): deleting an Iron Chest item scrubbed the wallet by every name it ever had, so the records of another item that
// uses one of those names now were rewritten too, and the rule that two true answers must not meet (GA3-2) forgot them. Records are now
// told apart by the item's id. Cells marked [old] take the ids off first, as a wallet from before them would be.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, writeText } from '../src/secure/vault-fs.js';
import { addChestItem, deleteChestItem, setChestAsk } from '../src/chest/chest.js';
import { appRequest, decide, loadWallet, pendingById } from '../src/verify/holder.js';

const roots: string[] = [];
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-two-')); roots.push(r); encryptVault(r, { keychain: false, passphrase: 'a long enough passphrase for this test' }); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const g = { id: 'g_probe00000000001', vendor: 'ProbeApp' };
const g2 = { id: 'g_probe00000000002', vendor: 'OtherApp' };
const atLeast = (root: string, min: number, who = g) => appRequest(root, who, [{ type: 'chest', ask: 'figure', op: 'atLeast', min }], 'probe');
const atMost = (root: string, max: number, who = g) => appRequest(root, who, [{ type: 'chest', ask: 'figure', op: 'atMost', max }], 'probe');

/** A was "figure", asked and answered, with one question left waiting; then A is renamed (or closed) and B is "figure", the same. */
function setUp(root: string, then: 'renamed' | 'closed') {
  const a = addChestItem({ label: 'Income', kind: 'money', value: '187345' }, root);
  setChestAsk(a.id, { name: 'figure', limit: 9 }, root);
  decide(root, atLeast(root, 187345).id, 'allow');
  decide(root, atLeast(root, 187345).id, 'allow', new Date(), { always: true });
  const aWaits = atMost(root, 187999);
  setChestAsk(a.id, then === 'renamed' ? { name: 'pay', limit: 9 } : null, root);
  const b = addChestItem({ label: 'Savings', kind: 'money', value: '250417' }, root);
  setChestAsk(b.id, { name: 'figure', limit: 9 }, root);
  decide(root, atLeast(root, 250417, g2).id, 'allow');
  decide(root, atLeast(root, 250417, g2).id, 'allow', new Date(), { always: true });
  const bWaits = atMost(root, 251999, g2);
  expect(loadWallet(root).rules?.length).toBe(2);
  return { a, b, aWaits, bWaits };
}
/** The wallet as one saved before ids were kept with each question. */
function older(root: string) {
  const w = loadWallet(root);
  for (const x of [...w.log, ...Object.values(w.pending), ...(w.rules ?? [])] as Array<{ chestOf?: unknown }>) delete x.chestOf;
  writeText(path.join(root, 'verify', 'wallet.json'), JSON.stringify(w));
}

describe('deleting an item whose old question name another item uses now (referee F2)', () => {
  for (const then of ['renamed', 'closed'] as const) it(`${then}: A's records lose the value, B's are untouched, and B's range rule still holds`, () => {
    const root = vault();
    const { a, bWaits } = setUp(root, then);
    expect(deleteChestItem(a.id, root)).toBe(true);
    const w = loadWallet(root);
    const all = JSON.stringify(w);
    expect(all).not.toContain('187345');
    expect(all).not.toContain('187999');
    expect(w.log.filter(e => e.keys.includes('chest:figure:atLeast:250417')).length).toBe(2);
    expect(w.rules?.map(r => r.shape)).toEqual(['chest:figure:atLeast:250417']);
    expect(pendingById(root, bWaits.id)?.status).toBe('pending');
    // "At least 250,417" was proven: a true "at most 250,417" would say B's number exactly.
    const exact = decide(root, atMost(root, 250417, g2).id, 'allow');
    expect(exact.status).toBe('failed');
    expect(exact.response).toBeUndefined();
  });
  it('[old] with no ids kept, the log still tells the answered records apart', () => {
    const root = vault();
    const { a, bWaits } = setUp(root, 'renamed');
    older(root);
    expect(deleteChestItem(a.id, root)).toBe(true);
    const w = loadWallet(root);
    expect(JSON.stringify(w)).not.toContain('187345');
    expect(w.log.filter(e => e.keys.includes('chest:figure:atLeast:250417')).length).toBe(2);
    expect(w.rules?.map(r => r.shape)).toEqual(['chest:figure:atLeast:250417']);
    expect(pendingById(root, bWaits.id)?.status).toBe('pending');
    expect(decide(root, atMost(root, 250417, g2).id, 'allow').status).toBe('failed');
  });
  it('[old] with no ids and no other item using the name, every record under it goes, as before', () => {
    const root = vault();
    const a = addChestItem({ label: 'Income', kind: 'money', value: '187345' }, root);
    setChestAsk(a.id, { name: 'figure', limit: 9 }, root);
    decide(root, atLeast(root, 187345).id, 'allow');
    atMost(root, 187999);
    setChestAsk(a.id, null, root);
    older(root);
    expect(deleteChestItem(a.id, root)).toBe(true);
    const all = JSON.stringify(loadWallet(root));
    expect(all).not.toContain('187345');
    expect(all).not.toContain('187999');
  });
  it('deleting B, the one that uses the name now, leaves A\'s records', () => {
    const root = vault();
    const { b, aWaits } = setUp(root, 'renamed');
    expect(deleteChestItem(b.id, root)).toBe(true);
    const w = loadWallet(root);
    expect(JSON.stringify(w)).not.toContain('250417');
    expect(w.log.filter(e => e.keys.includes('chest:figure:atLeast:187345')).length).toBe(2);
    expect(pendingById(root, aWaits.id)?.status).toBe('pending');
  });
});
