// Audit GA3-2 (2026-11-28): two range questions at the same number (at least N, at most N), both true, pin an Iron Chest
// value exactly; the one that would close the range is not proven. Each cell fails on the code before (a460c7b).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, setChestAsk } from '../src/chest/chest.js';
import { appRequest, assess, decide } from '../src/verify/holder.js';

const roots: string[] = [];
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-wallet-')); roots.push(r); encryptVault(r, { keychain: false, passphrase: 'a long enough passphrase for this test' }); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const g = { id: 'g_probe00000000001', vendor: 'ProbeApp' };

describe('two range questions at the same number (GA3-2)', () => {
  it('with the default limit, the second one that would pin the value cannot be proven', () => {
    const root = vault();
    const m = addChestItem({ label: 'Income', kind: 'money', value: '187345' }, root);
    setChestAsk(m.id, { name: 'income', limit: 2 }, root);
    const p1 = appRequest(root, g, [{ type: 'chest', ask: 'income', op: 'atLeast', min: 187345 }], 'probe');
    expect(assess(root, p1).items[0].can).toBe(true);
    decide(root, p1.id, 'allow');
    const p2 = appRequest(root, g, [{ type: 'chest', ask: 'income', op: 'atMost', max: 187345 }], 'probe');
    const a = assess(root, p2).items[0];
    expect(a.can).toBe(false);
    expect(a.why).toMatch(/exact/);
    // A different, wider second question is still fine.
    const p3 = appRequest(root, g, [{ type: 'chest', ask: 'income', op: 'atMost', max: 250000 }], 'probe');
    expect(assess(root, p3).items[0].can).toBe(true);
  });
  it('both asked in one request: the second is the one refused', () => {
    const root = vault();
    const m = addChestItem({ label: 'Income', kind: 'money', value: '187345' }, root);
    setChestAsk(m.id, { name: 'income', limit: 2 }, root);
    const p = appRequest(root, g, [{ type: 'chest', ask: 'income', op: 'atLeast', min: 187345 }, { type: 'chest', ask: 'income', op: 'atMost', max: 187345 }], 'probe');
    const it = assess(root, p).items;
    expect(it.map(x => x.can)).toEqual([true, false]);
  });
});
