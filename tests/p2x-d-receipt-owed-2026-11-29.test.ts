// RW-1 (2026-11-29): the wallet saved the decision, then the receipt was written; a stop between the two left a decided question with no
// receipt. The promise of a receipt is now in the same write as the decision and is kept at the next use. The stop is real: the child
// process ends itself at the receipt's write (before or after it), as a power cut would. Simulated credits, made-up data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { appRequest, decide, finishReceipts, getDemoCredentials, loadWallet, walletSummary } from '../src/verify/holder.js';
import { setAgentRewards } from '../src/demand/rewards-setting.js';
import { checkLedger, LEDGER_FILE } from '../src/demand/rewards-ledger.js';
import { forgetRoot } from '../src/secure/vault-fs.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const repo = path.resolve(import.meta.dirname, '..');
const g = { id: 'g_probe00000000001', vendor: 'ProbeApp' };
const NOW = new Date('2026-11-20T12:00:00.000Z');
function vault(on = true): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-owed-'));
  dirs.push(root);
  getDemoCredentials(root, { balance: 5273 }, 12, NOW);
  if (on) setAgentRewards(true, root);
  return root;
}
const ask = (root: string, min: number) => appRequest(root, g, [{ type: 'atLeast', attr: 'balance_usd', min }], 'probe', NOW, undefined, 40);

/** Decides in a child process that ends itself just before, or just after, the receipt reaches the ledger. */
function stopped(root: string, id: string, decision: 'allow' | 'deny', when: 'before' | 'after'): void {
  const script = `
    import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
    const real = { w: fs.writeFileSync, o: fs.openSync, a: fs.appendFileSync, r: fs.renameSync };
    const is = f => typeof f === 'string' && f.endsWith(${JSON.stringify(LEDGER_FILE)});
    let armed = false;
    const stop = () => process.kill(process.pid, 'SIGKILL');
    fs.openSync = (f, ...x) => { if (armed && is(f) && ${JSON.stringify(when)} === 'before' && String(x[0] ?? 'r') !== 'r') stop(); return real.o(f, ...x); };
    fs.appendFileSync = (f, ...x) => { if (armed && is(f) && ${JSON.stringify(when)} === 'before') stop(); return real.a(f, ...x); };
    fs.writeFileSync = (f, ...x) => { if (armed && is(f) && ${JSON.stringify(when)} === 'before') stop(); return real.w(f, ...x); };
    let seen = 0;
    syncBuiltinESMExports();
    const h = await import(${JSON.stringify(path.join(repo, 'src/verify/holder.ts'))});
    const l = await import(${JSON.stringify(path.join(repo, 'src/demand/rewards-ledger.ts'))});
    armed = true;
    if (${JSON.stringify(when)} === 'after') {
      // The wallet is saved once with the decision; the save that takes the promise out is the first rename onto it after the ledger has a receipt.
      fs.renameSync = (a, b) => { if (String(b).endsWith('wallet.json') && fs.existsSync(${JSON.stringify(path.join(root, LEDGER_FILE))}) && fs.statSync(${JSON.stringify(path.join(root, LEDGER_FILE))}).size > 0 && l.checkLedger(${JSON.stringify(root)}).receipts.length > 0) stop(); return real.r(a, b); };
      syncBuiltinESMExports();
    }
    h.decide(${JSON.stringify(root)}, ${JSON.stringify(id)}, ${JSON.stringify(decision)}, new Date(${JSON.stringify(NOW.toISOString())}));
    console.log('finished');
  `;
  const f = path.join(root, '..', `${path.basename(root)}.mts`);
  fs.writeFileSync(f, script);
  dirs.push(f);
  const r = spawnSync(process.execPath, ['--import', path.join(repo, 'node_modules/tsx/dist/loader.mjs'), f], { cwd: repo, encoding: 'utf8', env: { ...process.env, SHRUGBIT_HOME: root } });
  expect(r.signal, r.stderr + r.stdout).toBe('SIGKILL');
}

describe('a stop between the decision and its receipt', () => {
  for (const d of ['allow', 'deny'] as const) {
    it(`${d}, stopped before the receipt: opening the Verify page writes it, once, with the decision's own time`, () => {
      const root = vault();
      const p = ask(root, 1000);
      stopped(root, p.id, d, 'before');
      expect(checkLedger(root).receipts.length).toBe(0);
      expect(loadWallet(root).pending[p.id].status).toBe(d === 'allow' ? 'allowed' : 'denied');
      walletSummary(root, NOW);
      walletSummary(root, NOW);
      const c = checkLedger(root);
      expect(c.ok).toBe(true);
      expect(c.receipts.map(r => [r.decision, r.price, r.at, r.asker])).toEqual([[d === 'allow' ? 'answered' : 'refused', 40, NOW.toISOString(), `app:${g.id}`]]);
      expect(loadWallet(root).owed).toBeUndefined();
    }, 60_000);
    it(`${d}, stopped after the receipt: it is not written twice`, () => {
      const root = vault();
      const p = ask(root, 1000);
      stopped(root, p.id, d, 'after');
      expect(checkLedger(root).receipts.length).toBe(1);
      expect(loadWallet(root).owed?.length).toBe(1);
      walletSummary(root, NOW);
      expect(checkLedger(root).receipts.length).toBe(1);
      expect(loadWallet(root).owed).toBeUndefined();
    }, 60_000);
  }
  it('the next decision writes the missing one first', () => {
    const root = vault();
    stopped(root, ask(root, 1000).id, 'deny', 'before');
    decide(root, ask(root, 1100).id, 'allow', NOW);
    expect(checkLedger(root).receipts.map(r => r.decision)).toEqual(['refused', 'answered']);
  }, 60_000);
  it('the experiment turned off meanwhile: nothing is written until it is on again', () => {
    const root = vault();
    stopped(root, ask(root, 1000).id, 'deny', 'before');
    setAgentRewards(false, root);
    finishReceipts(root);
    expect(checkLedger(root).receipts.length).toBe(0);
    setAgentRewards(true, root);
    finishReceipts(root);
    expect(checkLedger(root).receipts.length).toBe(1);
  }, 60_000);
  it('what waits holds no value and no question; nothing waits after a normal decision, and nothing at all while off', () => {
    const root = vault();
    stopped(root, ask(root, 1234).id, 'allow', 'before');
    expect(Object.keys(loadWallet(root).owed![0]).sort()).toEqual(['asker', 'at', 'decision', 'price', 'quote', 'requestHash']);
    expect(JSON.stringify(loadWallet(root).owed)).not.toMatch(/1234|5273|balance/);
    const b = vault();
    decide(b, ask(b, 1000).id, 'allow', NOW);
    expect(loadWallet(b).owed).toBeUndefined();
    expect(checkLedger(b).receipts.length).toBe(1);
    const off = vault(false);
    decide(off, ask(off, 1000).id, 'deny', NOW);
    expect(loadWallet(off).owed).toBeUndefined();
    expect(fs.existsSync(path.join(off, LEDGER_FILE))).toBe(false);
  }, 60_000);
});
