// Referee D1 and D2 (2026-11-29). D1: with a false line before one that nothing could answer, a refused Allow was logged and made a cut; with a
// true line it was not, so two later thresholds placed a value inside 3 numbers. D2: every denied card made cuts for good, past any limit, so
// one stranger's denied cards blocked the person's proofs. Cells marked [fix] fail on 843906bf. Made-up values only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot } from '../src/secure/vault-fs.js';
import { addChestItem, setChestAsk } from '../src/chest/chest.js';
import { appRequest, assess, decide, loadWallet, submitRequest } from '../src/verify/holder.js';
import { createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) { forgetRoot(r); fs.rmSync(r, { recursive: true, force: true }); } });
const T0 = Date.parse('2026-01-05T12:00:00.000Z');
const day = (n: number) => new Date(T0 + n * 86_400_000);
const app = (n: number) => ({ id: `g_probe0000000000${n}`, vendor: `App ${n}` });
function vault(value: number, limit = 12): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-refused-anyway-'));
  roots.push(root);
  encryptVault(root, { keychain: false, passphrase: 'a long enough passphrase for this test' });
  const it = addChestItem({ label: 'Income', kind: 'money', value: String(value) }, root);
  setChestAsk(it.id, { name: 'income', limit }, root);
  return root;
}
const Q = (min: number, name = 'income'): Statement => ({ type: 'chest', ask: name, op: 'atLeast', min });
const put = (root: string, st: Statement[], at: Date, who = 1) => appRequest(root, app(who), st, 'probe', at);
const go = (root: string, st: Statement[], at: Date, d: 'allow' | 'deny' = 'allow', who = 1) => decide(root, put(root, st, at, who).id, d, at);
/** What the log says, without the times and names that differ between two vaults. */
const trace = (root: string) => JSON.stringify(loadWallet(root).log.map(e => [e.decision, e.failed ?? null, e.keys, e.close ?? null]));

describe('D1: a refusal reads and counts the same whatever the value', () => {
  const VALUES = [187_200, 187_300, 187_345];
  const N = 187_300;
  const others: Array<[string, Statement]> = [
    ['an unknown name', Q(1, 'nothing has this name')],
    ['a fact with no credential', { type: 'atLeast', attr: 'balance_usd', min: 1000 }],
    ['a budget nobody stated', { type: 'atLeast', attr: 'budget_usd', min: 10 }],
    ['a list about a number', { type: 'chest', ask: 'income', op: 'inSet', set: ['5'] }],
  ];
  for (const [what, other] of others) for (const first of [true, false]) it(`[fix${first ? '' : ' guard'}] ${what} ${first ? 'after' : 'before'} the threshold`, () => {
    const out = VALUES.map(v => {
      const root = vault(v);
      const p = go(root, first ? [Q(N), other] : [other, Q(N)], day(0));
      expect(p.status).toBe('failed');
      return `${trace(root)} ${p.error}`;
    });
    expect(new Set(out).size).toBe(1);
  });
  it('[fix] the referee\'s three questions leave no range of 3', () => {
    const seq = VALUES.map(v => {
      const root = vault(v);
      go(root, [Q(N), Q(1, 'nothing has this name')], day(0));
      return [N - 1872, N + 3].map((n, i) => go(root, [Q(n)], day(40 + 40 * i), 'allow', 2).status).join('/');
    });
    expect(seq).toEqual(['allowed/failed', 'allowed/failed', 'allowed/failed'].map((x, i) => (VALUES[i] >= N + 3 ? 'allowed/allowed' : x)));
    // 187,200 and 187,300 read the same; what is left is the plain answer at N + 3, 1,875 from the other one.
    expect(seq[0]).toBe(seq[1]);
  });
  it('two lines too close to each other, or to an old one, count and mark alike, true or false', () => {
    const out = VALUES.map(v => {
      const root = vault(v);
      go(root, [Q(100_000)], day(0));
      go(root, [Q(N), Q(N + 100)], day(1), 'allow', 2);
      go(root, [Q(100_100), Q(N)], day(2), 'allow', 3);
      return trace(root);
    });
    expect(new Set(out).size).toBe(1);
  });
});

describe('D2: a question refused whatever the value makes no cut', () => {
  const key = newAppKey();
  const stranger = (root: string, mins: number[], at: Date) =>
    decide(root, submitRequest(root, createRequest({ rpId: 'https://stranger.example', rpName: 'Stranger', secretKeyHex: key.secretKeyHex, statements: mins.map(m => Q(m)), purpose: 'x', now: at }), 'web', undefined, at).id, 'deny', at);
  /** Of the thresholds from 51,000 to 184,000, how many could still be proven. */
  const provable = (root: string, at: Date) => {
    let n = 0;
    for (let t = 51_000; t <= 184_000; t += 1000) { const w = new Date(at.getTime() + (t / 1000) * 7_200_000); if (assess(root, put(root, [Q(t)], w, 9), w).items[0].can) n++; }
    return n;
  };
  it('[fix] 12 denied cards of 6 thresholds: none of them cuts', () => {
    const root = vault(187_345, 3);
    // Six lines are past a limit of 3, so each card is refused whatever the value.
    const all = Array.from({ length: 72 }, (_, i) => 51_000 + i * 1850);
    for (let i = 0; i < 12; i++) stranger(root, all.slice(i * 6, i * 6 + 6), day(0));
    expect(loadWallet(root).log.length).toBe(12);
    expect(loadWallet(root).log.every(e => e.close?.length === 6)).toBe(true);
    expect(provable(root, day(400))).toBe(134);
  });
  it('[fix] one threshold a card: the first three cut, the rest do not', () => {
    const root = vault(187_345, 3);
    for (let i = 0; i < 12; i++) stranger(root, [60_000 + i * 10_000], day(0));
    expect(loadWallet(root).log.filter(e => !e.close).length).toBe(3);
    expect(go(root, [Q(60_100)], day(400), 'allow', 2).status).toBe('failed');
    expect(go(root, [Q(150_100)], day(400), 'allow', 2).status).toBe('allowed');
  });
  it('what is refused past the limit is refused whatever the value, Allow or Deny, so nothing can be read from it', () => {
    const out = [90_050, 150_050, 187_345].map(v => {
      const root = vault(v, 3);
      for (const m of [50_000, 60_000, 70_000]) stranger(root, [m], day(0));
      const st = put(root, [Q(90_000)], day(1), 5);
      const a = assess(root, st, day(1)).items[0];
      const r = decide(root, st.id, 'allow', day(1));
      const d = go(root, [Q(90_000)], day(1), 'deny', 6);
      return `${a.can} ${a.anyway} ${r.status} ${r.error} ${d.status} ${trace(root)}`;
    });
    expect(new Set(out).size).toBe(1);
    expect(out[0]).toMatch(/^false true failed .*budget reached/);
  });
  it('a denied card the person could have answered still cuts: a yes just beside it is not given', () => {
    const root = vault(187_345);
    go(root, [Q(187_400)], day(0), 'deny');
    expect(go(root, [Q(187_300)], day(40), 'allow', 2).status).toBe('failed');
  });
});
