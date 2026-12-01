// The limit across all apps counts refusals, and the person can start a fact's count again (2026-10-11,
// in that order). Until then only answers counted toward the 4 different questions a fact may be asked in 30 days, so a
// ladder spread over many sites ("balance at least $9,000?" from one, "$8,000?" from the next, ...) cost nothing while it was
// refused, and the first question allowed told where the balance sat. Each app's own limit already counted refusals.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assess, decide, getDemoCredentials, loadWallet, resetMonth, submitRequest, walletSummary } from '../src/verify/holder.js';
import { createRequest, newAppKey } from '../src/verify/protocol.js';
import { renderVerify } from '../src/ui/verify.js';

const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-month-reset-')); getDemoCredentials(r, { balance: 5200 }, 12); return r; };
const keys = new Map<string, string>();
const ask = (root: string, site: string, min: number) => {
  const secretKeyHex = keys.get(site) ?? newAppKey().secretKeyHex;
  keys.set(site, secretKeyHex);
  const req = createRequest({ rpId: `https://${site}.example`, rpName: site, secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min }], purpose: 'A balance check' });
  return submitRequest(root, req, 'web');
};
/** Four sites, four different questions, all refused by the person. */
const ladder = (root: string) => { for (const [i, min] of [9000, 8000, 7000, 6000].entries()) decide(root, ask(root, `ladder-${i}`, min).id, 'deny'); };

describe('the limit across all apps, and starting a month again', () => {
  it('four refused questions from four sites use up the month: a fifth site is refused', () => {
    const root = vault();
    ladder(root);
    expect(walletSummary(root).budget.balance_usd.used).toBe(4);
    const p = decide(root, ask(root, 'fifth', 5000).id, 'allow');
    expect(p.status).toBe('failed');
    expect(p.error).toMatch(/privacy budget reached/);
  });
  it('Reset starts the count again, and says when', () => {
    const root = vault();
    ladder(root);
    resetMonth(root, 'balance_usd', new Date(Date.now() + 1000));
    const b = walletSummary(root, new Date(Date.now() + 2000)).budget.balance_usd;
    expect(b.used).toBe(0);
    expect(b.resetAt).toBeTruthy();
    expect(decide(root, ask(root, 'after-reset', 5000).id, 'allow', new Date(Date.now() + 3000)).status).toBe('allowed');
    expect(() => resetMonth(root, 'favourite_colour')).toThrow(/unknown fact/);
  });
  it('a reset leaves each app its own limit: one site that asked four ways is still refused a fifth', () => {
    const root = vault();
    for (const min of [9000, 8000, 7000, 6000]) decide(root, ask(root, 'one-site', min).id, 'deny');
    resetMonth(root, 'balance_usd', new Date(Date.now() + 1000));
    const p = decide(root, ask(root, 'one-site', 5000).id, 'allow', new Date(Date.now() + 2000));
    expect(p.status).toBe('failed');
    expect(p.error).toMatch(/too many different ways/);
  });
  it('a question refused before and answered now still reveals one new yes-or-no', () => {
    const root = vault();
    decide(root, ask(root, 'first', 9000).id, 'deny');
    const again = ask(root, 'second', 9000);
    expect(assess(root, again).items[0].newBit).toBe(true);
  });
  it('the Verify page says refusals count and offers Reset for a fact that was asked', () => {
    const root = vault();
    ladder(root);
    const page = renderVerify({ summary: walletSummary(root), cards: [], focus: null }, 'n');
    expect(page).toContain('4 of 4 asked this month');
    expect(page).toContain('data-action="reset-month" data-attr="balance_usd"');
    expect(page).not.toContain('data-attr="region"');
    expect(page).toMatch(/includes questions you refused/);
    expect(loadWallet(root).log.filter(e => e.decision === 'deny').length).toBe(4);
  });
});
