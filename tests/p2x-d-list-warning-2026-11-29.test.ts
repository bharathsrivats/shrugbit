// R5D-1 (2026-11-29): a yes to "is it one of these" about an Iron Chest item can say the value itself. The card said "reveals at most one
// yes or no" and "never the values"; it now says plainly, before Allow, what a yes gives away. Cells marked [fix] fail on 01e4a46f.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot } from '../src/secure/vault-fs.js';
import { addChestItem, setChestAsk } from '../src/chest/chest.js';
import { appRequest, assess, decide, loadWallet, walletSummary } from '../src/verify/holder.js';
import { renderVerify } from '../src/ui/verify.js';
import { rewardCounts } from '../src/demand/rewards-ledger.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) { forgetRoot(r); fs.rmSync(r, { recursive: true, force: true }); } });
function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-list-warning-'));
  roots.push(root);
  encryptVault(root, { keychain: false, passphrase: 'a long enough passphrase for this test' });
  const t = addChestItem({ label: 'Hobby', kind: 'text', value: 'Origami cranes' }, root);
  setChestAsk(t.id, { name: 'hobby', limit: 9 }, root);
  for (const [kind, value] of [['money', '187345'], ['number', '4417'], ['date', '1985-03-09']] as const) {
    const it = addChestItem({ label: `A ${kind}`, kind, value }, root);
    setChestAsk(it.id, { name: `my ${kind}`, limit: 9 }, root);
  }
  return root;
}
const g = { id: 'g_probe00000000001', vendor: 'ProbeApp' };
const list = (root: string, ask: string, set: string[]) => appRequest(root, g, [{ type: 'chest', ask, op: 'inSet', set }], 'probe');
function page(root: string): string {
  const cards = Object.values(loadWallet(root).pending).filter(p => p.status === 'pending').map(p => ({ p, ...assess(root, p), via: null, offer: { allow: false, deny: false } }));
  return renderVerify({ summary: walletSummary(root), cards, focus: null, vendors: {}, practice: false, shopsUrl: 'http://127.0.0.1:9', answered: null, rewards: rewardCounts(root) } as unknown as Parameters<typeof renderVerify>[0], 'n');
}

describe('a list question about an Iron Chest item', () => {
  it('[fix] one entry: the card says a yes tells them exactly', () => {
    const root = vault();
    list(root, 'hobby', ['Origami cranes']);
    const h = page(root);
    expect(h).toContain('A yes tells them your hobby exactly');
    expect(h).not.toContain('Reveals at most one yes or no.');
    expect(h).not.toContain('a private name. Never the values.');
    expect(h.indexOf('data-list-warning')).toBeLessThan(h.indexOf('data-action="allow"'));
  });
  it('[fix] one entry written two ways is still one entry; several entries, and a list that is not true, are warned of alike', () => {
    const root = vault();
    const w = (set: string[]) => assess(root, list(root, 'hobby', set)).items[0].warning ?? '';
    expect(w(['Origami cranes', 'ORIGAMI  cranes'])).toMatch(/one entry/);
    expect(w(['Origami cranes', 'zzz', 'qqq'])).toMatch(/can tell them your hobby exactly/);
    expect(w(['zzz', 'qqq'])).toBe(w(['Origami cranes', 'zzz', 'qqq']));
  });
  it('[fix] the words on the card are escaped', () => {
    const root = vault();
    const p = list(root, '<b>hobby</b>', ['x']);
    const it = addChestItem({ label: 'Second', kind: 'text', value: 'Made up words' }, root);
    setChestAsk(it.id, { name: 'b hobby b', limit: 9 }, root);
    expect(assess(root, p).items[0].warning).toContain('<b>hobby</b>');
    expect(page(root)).not.toContain('<b>hobby</b>');
  });
  it('a range question keeps its words and has no such warning', () => {
    const root = vault();
    appRequest(root, g, [{ type: 'chest', ask: 'my money', op: 'atLeast', min: 150000 }], 'probe');
    const h = page(root);
    expect(h).toContain('Reveals at most one yes or no.');
    expect(h).not.toContain('data-list-warning');
  });
  for (const [kind, value] of [['money', '187345'], ['number', '4417'], ['date', '1985']] as const) it(`a list about a ${kind} is never answered, true or not (kept so)`, () => {
    const root = vault();
    const p = list(root, `my ${kind}`, [value]);
    expect(assess(root, p).items[0].can).toBe(false);
    const d = decide(root, p.id, 'allow');
    expect(d.status).toBe('failed');
    expect(d.response).toBeUndefined();
  });
});
