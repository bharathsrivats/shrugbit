// Referee D3 (2026-11-29): with the rewards ledger held by another live process during a decision, the promise of a receipt was taken out and
// the receipt was never written. The promise now stays until the receipt is in the ledger. [fix] fails on the code before. Simulated credits.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { appRequest, decide, finishReceipts, getDemoCredentials, loadWallet } from '../src/verify/holder.js';
import { setAgentRewards } from '../src/demand/rewards-setting.js';
import { checkLedger, LEDGER_FILE, recordReceipt } from '../src/demand/rewards-ledger.js';
import { forgetRoot } from '../src/secure/vault-fs.js';

const dirs: string[] = [];
const kids: Array<ReturnType<typeof spawn>> = [];
afterAll(() => { for (const k of kids) k.kill('SIGKILL'); for (const d of dirs) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const NOW = new Date('2026-11-20T12:00:00.000Z');
const g = { id: 'g_probe00000000001', vendor: 'ProbeApp' };
function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-busy-'));
  dirs.push(root);
  getDemoCredentials(root, { balance: 5273 }, 12, NOW);
  setAgentRewards(true, root);
  return root;
}
/** Another live process holds the ledger's lock; returns a function that lets it go. */
function held(root: string): () => void {
  const k = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  kids.push(k);
  const lock = path.join(fs.realpathSync(root), `${LEDGER_FILE}.lock`);
  fs.writeFileSync(lock, `${k.pid}:0123456789abcdef`);
  return () => { fs.rmSync(lock, { force: true }); k.kill('SIGKILL'); };
}
const ask = (root: string, min: number) => appRequest(root, g, [{ type: 'atLeast', attr: 'balance_usd', min }], 'probe', NOW, undefined, 40);

describe('the ledger is held by another process during a decision', () => {
  for (const d of ['allow', 'deny'] as const) it(`[fix] ${d}: decided as usual, the promise stays, and the receipt is written once it is free`, () => {
    const root = vault();
    const p = ask(root, 1000);
    const free = held(root);
    expect(decide(root, p.id, d, NOW).status).toBe(d === 'allow' ? 'allowed' : 'denied');
    expect(loadWallet(root).owed?.length).toBe(1);
    // Still held: nothing is lost, nothing is thrown.
    const lock = path.join(fs.realpathSync(root), `${LEDGER_FILE}.lock`);
    if (fs.existsSync(lock)) fs.utimesSync(lock, new Date(), new Date());
    finishReceipts(root);
    expect(loadWallet(root).owed?.length).toBe(1);
    free();
    finishReceipts(root); finishReceipts(root);
    expect(checkLedger(root).receipts.map(r => [r.decision, r.price, r.at])).toEqual([[d === 'allow' ? 'answered' : 'refused', 40, NOW.toISOString()]]);
    expect(loadWallet(root).owed).toBeUndefined();
  }, 60_000);
  it('a receipt that can never be written (a field out of shape) is not promised for ever', () => {
    const root = vault();
    decide(root, ask(root, 1000).id, 'deny', NOW);
    const w = loadWallet(root);
    w.owed = [{ requestHash: 'not a hash', asker: 'x', price: 40, decision: 'refused', quote: null, at: NOW.toISOString() }];
    fs.writeFileSync(path.join(root, 'verify', 'wallet.json'), JSON.stringify(w));
    finishReceipts(root);
    expect(loadWallet(root).owed).toBeUndefined();
    expect(checkLedger(root).receipts.length).toBe(1);
  });
  it('recordReceipt itself still never throws', () => {
    const root = vault();
    setAgentRewards(false, root);
    expect(recordReceipt(root, { requestHash: '0'.repeat(64), asker: 'x', price: 1, decision: 'refused' }, NOW)).toBeNull();
  });
});
