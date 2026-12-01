// The privacy budget counts the questions an app asks, not only the yeses (2026-10-10). It counted distinct questions the
// person allowed; a question that could not be proven (a false one) was refused and not counted. So an app could walk down
// a ladder: "balance at least $9,000?", "$8,000?", "$7,000?", "$6,000?", each refused for free, then "$5,000?" allowed,
// and know the balance to within $1,000 for one counted answer, then narrow on. A person who answers whenever they can is
// read by their refusals. Each app now has its own limit on distinct questions about a fact, whatever the answers were.
// Since 2026-10-11 refusals count in the limit across all apps too, so both limits are reached at
// once; where a case checks the app's own limit, the person first starts the month again, which leaves that limit in place.
// Found by the outsider lens of the 2026-10-10 improvement pass.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';
import { BUDGET_LIMIT, decide, getDemoCredentials, resetMonth, submitRequest, walletSummary } from '../src/verify/holder.js';

function wallet() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-budget-asks-'));
  getDemoCredentials(root, { balance: 5200 }, 12);
  return root;
}
const ask = (root: string, key: ReturnType<typeof newAppKey>, rpId: string, min: number, decision: 'allow' | 'deny' = 'allow') => {
  const st: Statement = { type: 'atLeast', attr: 'balance_usd', min };
  return decide(root, submitRequest(root, createRequest({ rpId, rpName: rpId, secretKeyHex: key.secretKeyHex, statements: [st], purpose: 'Check' }), 'web').id, decision);
};

describe('an app cannot read a balance from the questions it was refused', () => {
  const root = wallet();
  const ladder = newAppKey();
  it('a ladder of false questions uses up that app\'s questions, so the true one is refused too', () => {
    expect(BUDGET_LIMIT).toBe(4);
    const steps = [9000, 8000, 7000, 6000].map(min => ask(root, ladder, 'https://ladder.example', min).status);
    expect(steps).toEqual(['failed', 'failed', 'failed', 'failed']);
    // The fifth distinct question from the same app is over its limit, whatever the answer would have been.
    const fifth = ask(root, ladder, 'https://ladder.example', 5000);
    expect(fifth.status).toBe('failed');
    // The person starts the month again; the app's own limit still holds.
    resetMonth(root, 'balance_usd');
    const again = ask(root, ladder, 'https://ladder.example', 5000);
    expect(again.status).toBe('failed');
    expect(again.error).toMatch(/this app has asked/);
    // The person's list says what happened: they allowed, and it was not true.
    expect(walletSummary(root).history.filter(h => h.failed).length).toBe(4);
  });
  it('another app has its own questions: refused while the month is used up, allowed once the person starts it again', () => {
    const r = wallet();
    const first = newAppKey();
    for (const min of [9000, 8000, 7000, 6000]) ask(r, first, 'https://first.example', min);
    const other = newAppKey();
    expect(ask(r, other, 'https://shop.example', 5000).error).toMatch(/privacy budget reached/);
    resetMonth(r, 'balance_usd');
    expect(ask(r, other, 'https://shop.example', 5000).status).toBe('allowed');
  });
  it('a refusal by the person counts the same as a false answer, so the app cannot tell which it got', () => {
    const r = wallet();
    const mixed = newAppKey();
    const refused = newAppKey();
    expect([ask(r, mixed, 'https://mixed.example', 9000).status, ask(r, mixed, 'https://mixed.example', 1000, 'deny').status, ask(r, mixed, 'https://mixed.example', 8000).status, ask(r, mixed, 'https://mixed.example', 2000, 'deny').status]).toEqual(['failed', 'denied', 'failed', 'denied']);
    for (const min of [9000, 1000, 8000, 2000]) ask(r, refused, 'https://refused.example', min, 'deny');
    // Both apps asked four different questions; both are at their limit, whatever the answers were (the month started
    // again first, so the limit seen is each app's own).
    resetMonth(r, 'balance_usd');
    expect(ask(r, mixed, 'https://mixed.example', 3000).error).toMatch(/this app has asked/);
    expect(ask(r, refused, 'https://refused.example', 3000).error).toMatch(/this app has asked/);
  });
  it('asking again what it already asked is free: it learns nothing new', () => {
    const r = wallet();
    const app = newAppKey();
    const site = 'https://again.example';
    expect([1000, 2000, 3000, 9000].map(min => ask(r, app, site, min).status)).toEqual(['allowed', 'allowed', 'allowed', 'failed']);
    expect(ask(r, app, site, 2000).status).toBe('allowed');
    resetMonth(r, 'balance_usd');
    expect(ask(r, app, site, 4000).error).toMatch(/this app has asked/);
  });
});
