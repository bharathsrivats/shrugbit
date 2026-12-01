// R5D-2 and M9-4 (2026-11-29): the rule that two range answers must not meet looked back 30 days and went by the item's present
// question name, and it stopped only an exact number. Now every question ever decided counts, and two thresholds keep a distance.
// Each cell marked [fix] fails on 01e4a46f. Made-up values only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot, writeText } from '../src/secure/vault-fs.js';
import { addChestItem, setChestAsk, type ChestItem } from '../src/chest/chest.js';
import { appRequest, assess, decide, loadWallet } from '../src/verify/holder.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) { forgetRoot(r); fs.rmSync(r, { recursive: true, force: true }); } });
const VALUE = 187345;
function vault(value = VALUE): { root: string; it: ChestItem } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-range-forever-'));
  roots.push(root);
  encryptVault(root, { keychain: false, passphrase: 'a long enough passphrase for this test' });
  const it = addChestItem({ label: 'Income', kind: 'money', value: String(value) }, root);
  setChestAsk(it.id, { name: 'income', limit: 12 }, root);
  return { root, it };
}
const T0 = Date.parse('2026-01-05T12:00:00.000Z');
const day = (n: number) => new Date(T0 + n * 86_400_000);
const app = (n: number) => ({ id: `g_probe0000000000${n}`, vendor: `App ${n}` });
const put = (root: string, op: 'atLeast' | 'atMost', n: number, at: Date, who = 1, name = 'income') =>
  appRequest(root, app(who), [{ type: 'chest', ask: name, op, ...(op === 'atLeast' ? { min: n } : { max: n }) }], 'probe', at);
const ask = (root: string, op: 'atLeast' | 'atMost', n: number, at: Date, who = 1, d: 'allow' | 'deny' = 'allow', name = 'income') =>
  decide(root, put(root, op, n, at, who, name).id, d, at).status;

describe('answers about an amount are never forgotten', () => {
  it('[fix] two answers a year apart, to two apps, cannot meet on the exact number; the card says so before Allow', () => {
    const { root } = vault();
    expect(ask(root, 'atLeast', VALUE, day(0))).toBe('allowed');
    const p = put(root, 'atMost', VALUE, day(365), 2);
    expect(assess(root, p, day(365)).items[0]).toMatchObject({ can: false, why: expect.stringMatching(/exactly/) });
    expect(decide(root, p.id, 'allow', day(365))).toMatchObject({ status: 'failed' });
  });
  it('[fix] renaming the question does not start the history again', () => {
    const { root, it } = vault();
    expect(ask(root, 'atLeast', VALUE, day(0))).toBe('allowed');
    setChestAsk(it.id, { name: 'yearly pay', limit: 12 }, root);
    expect(ask(root, 'atMost', VALUE, day(1), 2, 'allow', 'yearly pay')).toBe('failed');
  });
  it('[fix] an old wallet with no ids kept, after a rename', () => {
    const { root, it } = vault();
    expect(ask(root, 'atLeast', VALUE, day(0))).toBe('allowed');
    const w = loadWallet(root);
    for (const x of [...w.log, ...Object.values(w.pending)]) delete x.chestOf;
    writeText(path.join(root, 'verify', 'wallet.json'), JSON.stringify(w));
    setChestAsk(it.id, { name: 'yearly pay', limit: 12 }, root);
    expect(ask(root, 'atMost', VALUE, day(40), 2, 'allow', 'yearly pay')).toBe('failed');
  });
  it('another item that takes the name over has its own history', () => {
    const { root, it } = vault();
    expect(ask(root, 'atLeast', VALUE, day(0))).toBe('allowed');
    setChestAsk(it.id, { name: 'yearly pay', limit: 12 }, root);
    const b = addChestItem({ label: 'Savings', kind: 'money', value: '187340' }, root);
    setChestAsk(b.id, { name: 'income', limit: 12 }, root);
    expect(ask(root, 'atMost', VALUE, day(1), 2)).toBe('allowed');
  });
});

describe('two thresholds keep a distance', () => {
  it('[fix] a year of bisection by 12 apps leaves a range of at least 1 percent', () => {
    const { root } = vault();
    let [lo, hi] = [100_000, 300_000];
    const proven = { lo: 0, hi: 2 ** 40 - 1 };
    for (let i = 0; i < 40 && hi - lo > 1; i++) {
      const mid = Math.floor((lo + hi) / 2);
      const at = day(31 * i);
      const up = mid <= VALUE;
      if (ask(root, up ? 'atLeast' : 'atMost', mid, at, i % 12) === 'allowed') { if (up) proven.lo = Math.max(proven.lo, mid); else proven.hi = Math.min(proven.hi, mid); }
      if (up) lo = mid; else hi = mid;
    }
    expect(proven.lo).toBeGreaterThan(0);
    expect(proven.hi - proven.lo).toBeGreaterThanOrEqual(1800);
  });
  it('[fix] a question just beside a refused one is refused too, and so is one just beside an answered one, true or not', () => {
    const { root } = vault();
    expect(ask(root, 'atLeast', 187_500, day(0))).toBe('failed');       // not true
    expect(ask(root, 'atLeast', 187_300, day(40), 2)).toBe('failed');   // true, 200 below the refused one
    const b = vault();
    expect(ask(b.root, 'atLeast', 187_500, day(0), 1, 'deny')).toBe('denied');
    expect(ask(b.root, 'atLeast', 187_300, day(40), 2)).toBe('failed');
  });
  it('the refusal by distance is the same whatever the value is', () => {
    const out = [150_500, 187_345, 400_000].map(v => {
      const { root } = vault(v);
      expect(ask(root, 'atLeast', 150_000, day(0))).toBe('allowed');
      return ask(root, 'atLeast', 150_900, day(40), 2);
    });
    expect(out).toEqual(['failed', 'failed', 'failed']);
  });
  it('a question refused for being too close does not spread: one clear of the first is still answered', () => {
    const { root } = vault();
    expect(ask(root, 'atLeast', 150_000, day(0))).toBe('allowed');
    expect(ask(root, 'atLeast', 151_000, day(1))).toBe('failed');
    expect(ask(root, 'atLeast', 152_000, day(2))).toBe('allowed');
  });
  it('the same question again, a looser one, and a far one are answered as before', () => {
    const { root } = vault();
    expect(ask(root, 'atLeast', 150_000, day(0))).toBe('allowed');
    expect(ask(root, 'atLeast', 150_000, day(400), 2)).toBe('allowed');
    expect(ask(root, 'atLeast', 149_900, day(400), 3)).toBe('allowed');
    expect(ask(root, 'atMost', 250_000, day(800), 2)).toBe('allowed');
  });
  it('[fix] two close thresholds in one request: nothing is proven', () => {
    const { root } = vault();
    const p = appRequest(root, app(1), [{ type: 'chest', ask: 'income', op: 'atLeast', min: 187_000 }, { type: 'chest', ask: 'income', op: 'atMost', max: 187_900 }], 'probe', day(0));
    expect(assess(root, p, day(0)).items.map(x => x.can)).toEqual([true, false]);
    expect(decide(root, p.id, 'allow', day(0)).response).toBeUndefined();
  });
});
