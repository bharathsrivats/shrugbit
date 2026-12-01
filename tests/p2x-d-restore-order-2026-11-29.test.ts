// The distance check replayed the log in order to tell which refusals had been too close; a merged restore changes the order, and a
// refused threshold could be dropped. Each entry now says it of itself. Also: a restore while a receipt is promised and not yet written.
// [fix] cells fail on the commit before. Real backups and restores, made-up data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, forgetRoot, registerRoot, writeText } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { addChestItem, deleteChestItem, setChestAsk } from '../src/chest/chest.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { appRequest, decide, loadWallet, finishReceipts } from '../src/verify/holder.js';
import { anchorFile } from '../src/sentinel/chain.js';
import { setAgentRewards } from '../src/demand/rewards-setting.js';
import { checkLedger, LEDGER_FILE } from '../src/demand/rewards-ledger.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'a long backup passphrase';
const tmp = (t: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `restore-order-${t}-`)); dirs.push(d); return d; };
const T0 = Date.now();
const day = (n: number) => new Date(T0 + n * 86_400_000);
const app = { id: 'g_probe00000000001', vendor: 'ProbeApp' };
const num = (root: string, min: number, at: Date, d: 'allow' | 'deny' = 'deny') =>
  decide(root, appRequest(root, app, [{ type: 'chest', ask: 'income', op: 'atLeast', min }], 'probe', at).id, d, at).status;
function vault(value = '187345') {
  const root = tmp('v');
  registerRoot(root);
  addItem({ kind: 'note', text: 'A note so the vault is not empty.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'a long enough passphrase for this test' });
  const it = addChestItem({ label: 'Income', kind: 'money', value }, root);
  setChestAsk(it.id, { name: 'income', limit: 12 }, root);
  return { root, it };
}
const restore = (blob: Uint8Array, current: string | null, now: Date) => {
  const target = path.join(tmp('t'), 'restored');
  dirs.push(target);
  restoreBackup(blob, PASS, target, { encrypt: true, passphrase: 'the restored vault passphrase', current, now });
  return target;
};

describe('the distance check does not go by the order of the log', () => {
  it('[fix] a merged restore of two copies that went separate ways keeps both refused thresholds, whichever is the backup', () => {
    const { root } = vault();
    const copy = restore(makeBackup(root, PASS, { kdf: FAST }).blob, null, day(0));
    num(root, 151_000, day(1));
    num(copy, 150_000, day(1));
    for (const [from, current] of [[copy, root], [root, copy]]) {
      const m = restore(makeBackup(from, PASS, { kdf: FAST, now: day(2) }).blob, current, day(2));
      expect(loadWallet(m).log.length).toBe(2);
      expect(num(m, 152_000, day(40), 'allow')).toBe('failed');   // 1,000 above one, 2,000 above the other: true, too close
      expect(num(m, 149_000, day(40), 'allow')).toBe('failed');   // 1,000 below one, 2,000 below the other
      expect(num(m, 120_000, day(40), 'allow')).toBe('allowed');
    }
  }, 120_000);
  it('[fix] the same log in any order refuses and answers the same questions', () => {
    const seen = new Set<string>();
    for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const { root } = vault();
      num(root, 100_000, day(0)); num(root, 100_900, day(0)); num(root, 250_000, day(0), 'allow');   // the second is too close to the first; the third is not true
      const w = loadWallet(root);
      w.log = order.map(i => w.log[i]);
      writeText(path.join(root, 'verify', 'wallet.json'), JSON.stringify(w));
      seen.add([99_500, 98_900, 101_500, 160_000].map((n, i) => num(root, n, day(40 + 31 * i), 'allow')).join());
    }
    expect([...seen]).toEqual(['failed,allowed,allowed,allowed']);
  }, 120_000);
  it('the mark on a refusal does not depend on the value, and leaves nothing of a deleted item', () => {
    const marks = ['100500', '187345', '50000'].map(v => {
      const { root } = vault(v);
      num(root, 100_000, day(0)); num(root, 100_900, day(0));
      return JSON.stringify(loadWallet(root).log.map(e => e.close ?? null));
    });
    expect(new Set(marks)).toEqual(new Set(['[null,[0]]']));
    const { root, it: item } = vault();
    num(root, 100_000, day(0)); num(root, 100_900, day(0));
    deleteChestItem(item.id, root);
    expect(JSON.stringify(loadWallet(root).log)).not.toMatch(/100000|100900/);
  }, 60_000);
});

describe('a restore while a receipt is promised', () => {
  /** A vault as a stop leaves it: the decision and the promise saved; the receipt missing, or already there. */
  function promised(written: boolean) {
    const { root } = vault();
    setAgentRewards(true, root);
    const p = appRequest(root, app, [{ type: 'chest', ask: 'income', op: 'atLeast', min: 100_000 }], 'probe', day(0), undefined, 40);
    decide(root, p.id, 'deny', day(0));
    const r = checkLedger(root).receipts[0];
    const w = loadWallet(root);
    w.owed = [{ requestHash: r.requestHash, asker: r.asker, price: 40, decision: 'refused', quote: { meets: true, price: 40 }, at: r.at }];
    writeText(path.join(root, 'verify', 'wallet.json'), JSON.stringify(w));
    if (!written) for (const f of fs.readdirSync(root)) if (f === LEDGER_FILE || f === path.basename(anchorFile(LEDGER_FILE))) fs.rmSync(path.join(root, f));
    return root;
  }
  for (const written of [false, true]) it(`the receipt ${written ? 'already there' : 'missing'}: the restored copy ends with exactly one, the decision's own`, () => {
    const root = promised(written);
    expect(checkLedger(root)).toMatchObject({ ok: true });
    expect(checkLedger(root).receipts.length).toBe(written ? 1 : 0);
    const m = restore(makeBackup(root, PASS, { kdf: FAST }).blob, root, day(1));
    expect(loadWallet(m).owed?.length).toBe(1);
    setAgentRewards(true, m);
    finishReceipts(m); finishReceipts(m);
    const c = checkLedger(m);
    expect(c).toMatchObject({ ok: true, why: null });
    expect(c.receipts.map(r => [r.decision, r.price, r.at])).toEqual([['refused', 40, day(0).toISOString()]]);
    expect(loadWallet(m).owed).toBeUndefined();
  }, 60_000);
  it('the promise was kept in the vault in use after the backup: the restored copy still ends with one', () => {
    const root = promised(false);
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    finishReceipts(root);
    expect(checkLedger(root).receipts.length).toBe(1);
    const m = restore(blob, root, day(1));
    setAgentRewards(true, m);
    finishReceipts(m); finishReceipts(m);
    expect(checkLedger(m).receipts.length).toBe(1);
  }, 60_000);
});
