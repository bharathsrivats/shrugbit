// Experimental economy features (2026-11-27): proof pricing, floors and the fair-asker multiplier, the data-dividend statement and the
// offline verifier. Simulated credits only, behind the rewards switch, off by default. Made-up data only. Receipts are read from disk.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, it, expect, afterAll } from 'vitest';
import { createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';
import { decide, getDemoCredentials, submitRequest } from '../src/verify/holder.js';
import { setAgentRewards } from '../src/demand/rewards-setting.js';
import { checkLedger, LEDGER_FILE, verifyReceipt, type Receipt } from '../src/demand/rewards-ledger.js';
import { checkExport, ledgerExport, makeStatement, verdictText } from '../src/demand/rewards-statement.js';
import { entryDigest } from '../src/sentinel/chain.js';
import { DEFAULT_RULES, PRICING_FILE, quote, readRules, setRules } from '../src/demand/rewards-pricing.js';
import { forgetRoot } from '../src/secure/vault-fs.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `rewards-economy-${tag}-`)); dirs.push(d); return d; };
function vault(tag: string, on = true): string {
  const root = tmp(tag);
  getDemoCredentials(root, { balance: 5273, region: 'US' }, 12);
  if (on) setAgentRewards(true, root);
  return root;
}
const BAL = (min: number): Statement => ({ type: 'atLeast', attr: 'balance_usd', min });
const key = newAppKey();
/** One priced question from a made-up site, decided by the person; returns the receipt on disk (the last one). */
function ask(root: string, min: number, price: number, decision: 'allow' | 'deny' = 'allow', rp = 'https://made-up-shop.example'): { status: string; receipt: Receipt } {
  const req = createRequest({ rpId: rp, rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements: [BAL(min)], purpose: 'Made-up check', priceCredits: price });
  const p = submitRequest(root, req, 'web');
  const status = decide(root, p.id, decision).status;
  return { status, receipt: checkLedger(root).receipts.at(-1)! };
}

describe('proof pricing', () => {
  it('by default a proof costs what was asked; with a percentage set, the receipt carries the lower price and how it came about, signed', () => {
    const root = vault('proof');
    expect(readRules(root)).toEqual(DEFAULT_RULES);
    expect(ask(root, 1000, 40).receipt.price).toBe(40);
    setRules({ proofPercent: 25 }, root);
    const { receipt } = ask(root, 1100, 40);
    expect(receipt.price).toBe(10);
    expect(receipt.pricing).toMatchObject({ asked: 40, kind: 'proof', proofPercent: 25 });
    const c = checkLedger(root);
    expect(c.ok).toBe(true);
    expect(verifyReceipt(receipt, c.signer!)).toBe(true);
    expect(verifyReceipt({ ...receipt, pricing: { ...receipt.pricing!, asked: 999 } }, c.signer!)).toBe(false);
    const { pricing: _gone, ...stripped } = receipt;
    expect(verifyReceipt(stripped, c.signer!)).toBe(false);
  });
  it('a request that also asks for a sign-in gets no proof discount; a bad percentage is not saved; a damaged settings file reads as defaults on the page', () => {
    expect(quote({ ...DEFAULT_RULES, proofPercent: 10 }, 50, { kind: 'other', areas: [], questions: 1 }).price).toBe(50);
    const root = vault('proof-bad');
    for (const bad of [-1, 101, 2.5, '20']) expect(() => setRules({ proofPercent: bad }, root)).toThrow(/percent/);
    fs.writeFileSync(path.join(root, PRICING_FILE), 'not json');
    expect(readRules(root)).toEqual(DEFAULT_RULES);
  });
  it('off: no receipt and no ledger, whatever the rules say', () => {
    const root = vault('off', false);
    setRules({ proofPercent: 1, floors: { money: 500 }, fairAsker: true }, root);
    const req = createRequest({ rpId: 'https://made-up-shop.example', rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements: [BAL(1000)], purpose: 'Made-up check', priceCredits: 9 });
    expect(decide(root, submitRequest(root, req, 'web').id, 'allow').status).toBe('allowed');
    expect(checkLedger(root).receipts).toHaveLength(0);
  });
});

describe('floors and the fair-asker multiplier', () => {
  // Changed 2026-11-27: these two cases expected a price above the offer (offer 5, charged 30; offer 100, charged 125). A receipt
  // never charges more than was offered now: an offer below the floor is not answered.
  it('a floor answers only offers that cover it, for its area only; the price is never raised past the offer', () => {
    const root = vault('floor');
    setRules({ floors: { money: 30, health: 900 } }, root);
    const low = ask(root, 1000, 5);
    expect(low.status).toBe('failed');
    expect(low.receipt).toMatchObject({ price: 5, decision: 'refused' });
    expect(low.receipt.pricing).toBeUndefined();
    const high = ask(root, 1100, 55);
    expect(high.status).toBe('allowed');
    expect(high.receipt).toMatchObject({ price: 55, decision: 'answered' });
    setRules({ proofPercent: 10 }, root);
    expect(ask(root, 1200, 100).receipt).toMatchObject({ price: 30, pricing: { asked: 100, areas: ['money'], floor: 30 } });
    expect(() => setRules({ floors: { 'no-such-area': 1 } }, root)).toThrow(/area of life/);
  });
  it('each further different question from the same asker raises that asker\'s floor, up to three times; the same question again does not', () => {
    const root = vault('fair');
    setRules({ proofPercent: 0, floors: { money: 40 }, fairAsker: true }, root);
    expect(ask(root, 1000, 100, 'deny').receipt).toMatchObject({ price: 40, pricing: { questions: 1, fairPercent: 100 } });
    expect(ask(root, 1100, 100, 'deny').receipt).toMatchObject({ price: 50, pricing: { questions: 2, fairPercent: 125 } });
    expect(ask(root, 1100, 100, 'deny').receipt.pricing).toMatchObject({ questions: 2 });
    expect(ask(root, 1200, 100, 'deny', 'https://other.example').receipt.price).toBe(40);
    expect(quote({ ...DEFAULT_RULES, proofPercent: 0, floors: { money: 40 }, fairAsker: true }, 1000, { kind: 'proof', areas: ['money'], questions: 50 }).price).toBe(120);
    expect(quote({ ...DEFAULT_RULES, floors: { money: 10_000 }, fairAsker: true }, 10_000, { kind: 'proof', areas: ['money'], questions: 50 }).price).toBe(10_000);
  });
  it('pricing never makes a refused read happen: with rules every offer covers, the same questions are allowed and refused as with the experiment off', () => {
    const run = (on: boolean) => {
      const root = vault(on ? 'same-on' : 'same-off', on);
      if (on) setRules({ proofPercent: 0, floors: { money: 10_000 }, fairAsker: true }, root);
      return [1000, 1100, 1200, 1300, 1400, 1500, 9000].map(min => {
        const req = createRequest({ rpId: 'https://made-up-shop.example', rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements: [BAL(min)], purpose: 'Made-up check', priceCredits: 10_000 });
        return decide(root, submitRequest(root, req, 'web').id, 'allow').status;
      });
    };
    const off = run(false);
    expect(off).toContain('failed');
    expect(run(true)).toEqual(off);
  });
});

describe('data-dividend statement and offline verify', () => {
  it('sums by month and app, is signed with the ledger key, and verifies from the file alone', () => {
    const root = vault('statement');
    setRules({ proofPercent: 50, floors: { money: 30 } }, root);
    ask(root, 1000, 40);
    ask(root, 1100, 100, 'deny', 'https://other.example');
    const s = makeStatement(root);
    expect(s.signer).toBe(checkLedger(root).signer);
    expect(s.body.totalCredits).toBe(80);
    expect(s.body.months).toHaveLength(1);
    expect(s.body.months[0].apps.map(a => [a.app, a.credits])).toEqual([['https://made-up-shop.example', 30], ['https://other.example', 50]]);
    expect(JSON.stringify([s.body.months, s.body.names])).not.toMatch(/5273/);
    const v = checkExport(JSON.stringify(s, null, 2));
    expect(v).toMatchObject({ ok: true, kind: 'statement', receipts: 2, credits: 80 });
    expect(verdictText(v)).toMatch(/PASSED[\s\S]*It does not prove[\s\S]*left out/);
    expect(checkExport(JSON.stringify(ledgerExport(root)))).toMatchObject({ ok: true, kind: 'ledger', credits: 80 });
    expect(checkExport(fs.readFileSync(path.join(root, LEDGER_FILE), 'utf8'))).toMatchObject({ ok: true, receipts: 2 });
  });
  it('fails on any change to totals, receipts, order, signature or format, and says so', () => {
    const root = vault('tamper');
    ask(root, 1000, 5);
    ask(root, 1100, 7);
    const good = JSON.stringify(makeStatement(root));
    const broken: Array<[(s: any) => void, RegExp]> = [
      [s => { s.body.totalCredits = 999; }, /Signature/],
      [s => { s.body.months[0].credits = 999; }, /Signature/],
      [s => { s.entries[0].data.price = 999; }, /Chain/],
      [s => { s.entries[0].data.price = 999; s.entries[0].h = entryDigest(s.entries[0]); s.entries.splice(1); }, /Signature/],
      [s => { s.entries.pop(); }, /Totals/],
      [s => { s.entries.reverse(); }, /Chain/],
      [s => { s.entries.shift(); }, /Chain/],
      [s => { s.signer = '0'.repeat(64); }, /Signature/],
      [s => { s.format = 'other'; }, /not a Shrugbit/],
    ];
    for (const [change, why] of broken) {
      const s = JSON.parse(good); change(s);
      const v = checkExport(JSON.stringify(s));
      expect(v.ok).toBe(false);
      expect(v.problems[0]).toMatch(why);
      expect(verdictText(v)).toMatch(/^FAILED/);
    }
    for (const junk of ['', 'not json', '{}', 'null', '[]']) expect(checkExport(junk).ok).toBe(false);
  });
  it('off, or with no receipts, there is no statement', () => {
    expect(() => makeStatement(vault('empty'))).toThrow(/no receipts/);
    expect(() => makeStatement(vault('st-off', false))).toThrow(/is off/);
  });
  it('the command line: exit 0 and PASSED for a good file, exit 1 for a changed or missing one, touching no vault', () => {
    const root = vault('cli');
    ask(root, 1000, 5);
    const dir = tmp('cli-files');
    const home = path.join(dir, 'home');
    const good = path.join(dir, 'statement.json');
    fs.writeFileSync(good, JSON.stringify(makeStatement(root)));
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, fs.readFileSync(good, 'utf8').replace('"totalCredits":5', '"totalCredits":6'));
    const run = (f: string) => spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', 'rewards', 'verify', f], { encoding: 'utf8', env: { ...process.env, SHRUGBIT_HOME: home } });
    const ok = run(good);
    expect(ok.status).toBe(0);
    expect(ok.stdout).toMatch(/PASSED/);
    expect(run(bad).status).toBe(1);
    expect(run(path.join(dir, 'none.json')).status).toBe(1);
    expect(fs.existsSync(home)).toBe(false);
  });
});
