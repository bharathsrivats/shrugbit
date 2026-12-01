// A question's monthly limit went by its present name, so renaming it (or closing and opening it under another name) started the month
// again, for the item and for each app. Both now go by the item. Every [fix] cell fails on 1255deb9. Made-up values only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot, writeText } from '../src/secure/vault-fs.js';
import { addChestItem, setChestAsk } from '../src/chest/chest.js';
import { appRequest, assess, decide, loadWallet } from '../src/verify/holder.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) { forgetRoot(r); fs.rmSync(r, { recursive: true, force: true }); } });
const NOW = new Date('2026-11-10T12:00:00.000Z');
const app = (n: number) => ({ id: `g_probe0000000000${n}`, vendor: `App ${n}` });
function vault(kind: 'text' | 'money', value: string, limit: number) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-limit-rename-'));
  roots.push(root);
  encryptVault(root, { keychain: false, passphrase: 'a long enough passphrase for this test' });
  const it = addChestItem({ label: 'Item', kind, value }, root);
  setChestAsk(it.id, { name: 'first', limit }, root);
  return { root, it };
}
const num = (root: string, name: string, min: number, who = 1, d: 'allow' | 'deny' = 'allow', at = NOW) =>
  decide(root, appRequest(root, app(who), [{ type: 'chest', ask: name, op: 'atLeast', min }], 'probe', at).id, d, at);
const list = (root: string, name: string, word: string, who = 1) =>
  decide(root, appRequest(root, app(who), [{ type: 'chest', ask: name, op: 'inSet', set: [word] }], 'probe', NOW).id, 'allow', NOW);

describe('a monthly limit survives a rename', () => {
  for (const how of ['renamed', 'closed and opened again'] as const) for (const old of [false, true]) it(`[fix] ${how}${old ? ', an old wallet with no ids kept by name' : ''}: the item's limit stands, across apps`, () => {
    const { root, it: item } = vault('money', '187345', 2);
    num(root, 'first', 50_000); num(root, 'first', 100_000, 2, 'deny');
    if (old) { const w = loadWallet(root); for (const e of w.log) delete e.chestOf; writeText(path.join(root, 'verify', 'wallet.json'), JSON.stringify(w)); }
    if (how !== 'renamed') setChestAsk(item.id, null, root);
    setChestAsk(item.id, { name: 'second', limit: 2 }, root);
    const r = num(root, 'second', 150_000, 3);
    expect(r.status).toBe('failed');
    expect(r.error).toMatch(/budget reached/);
  });
  it('[fix] one app: its own limit stands', () => {
    const { root, it: item } = vault('money', '187345', 1);
    num(root, 'first', 50_000);
    setChestAsk(item.id, { name: 'second', limit: 1 }, root);
    expect(num(root, 'second', 150_000).error).toMatch(/this app has already asked/);
  });
  it('[fix] a list about words: guesses do not start again', () => {
    const { root, it: item } = vault('text', 'Origami cranes', 2);
    list(root, 'first', 'chess'); list(root, 'first', 'kites');
    setChestAsk(item.id, { name: 'second', limit: 2 }, root);
    expect(list(root, 'second', 'Origami cranes', 2).response).toBeUndefined();
  });
  it('[fix] the card shows what is left, across names', () => {
    const { root, it: item } = vault('money', '187345', 3);
    num(root, 'first', 50_000);
    setChestAsk(item.id, { name: 'second', limit: 3 }, root);
    const p = appRequest(root, app(2), [{ type: 'chest', ask: 'second', op: 'atLeast', min: 150_000 }], 'probe', NOW);
    expect(assess(root, p, NOW).items[0].why).toMatch(/1 of 3 questions left/);
  });
  it('an item that takes a name over still counts what was asked under it (as before), and a month later all start again', () => {
    const { root, it: item } = vault('money', '187345', 1);
    num(root, 'first', 50_000);
    setChestAsk(item.id, { name: 'second', limit: 1 }, root);
    const b = addChestItem({ label: 'Other', kind: 'money', value: '250417' }, root);
    setChestAsk(b.id, { name: 'first', limit: 1 }, root);
    expect(num(root, 'first', 150_000, 2).status).toBe('failed');
    const later = new Date(NOW.getTime() + 31 * 86_400_000);
    expect(num(root, 'second', 150_000, 3, 'allow', later).status).toBe('allowed');
    expect(num(root, 'first', 100_000, 3, 'allow', later).status).toBe('allowed');
  });
});
