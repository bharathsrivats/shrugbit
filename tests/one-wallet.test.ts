// One wallet for the shop market and Verify (2026-10-10). The market kept second books: its own region
// credentials from its own issuer, its own secret for private names, and no line in the history of what was proven to whom.
// A fix to one set (single use, the cross-process lock, the question limits) did not reach the other. Now the market spends
// the wallet's credentials, under its lock, names the person to merchants from the wallet's secret, and every answer it gives
// is in the one history, said in words on the Verify page.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { issueCredentials, loadProfile, respondToOffer, buildPackage, merchantChallenge, OFFERS, updateProfile } from '../src/market/market.js';
import { createRequest, newAppKey } from '../src/verify/protocol.js';
import { decide, loadWallet, setCategoryBudgets, submitRequest, walletSummary } from '../src/verify/holder.js';
import { askedText } from '../src/ui/verify.js';

const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-one-wallet-')); loadProfile(r); setCategoryBudgets(r, { furniture: 450, audio: 250, outdoor: 150 }); updateProfile({ region: 'US' }, r); return r; };

describe('one wallet', () => {
  it('a credential the market spends cannot be spent again by Verify', () => {
    const root = vault();
    issueCredentials(1, root);
    // One book: the credential the market was given is the one Verify counts, and spending it empties both.
    expect(walletSummary(root).unused.region).toBe(1);
    expect(respondToOffer('o-desk', root).verified).toBe(true);
    expect(walletSummary(root).unused.region).toBe(0);
    const key = newAppKey();
    const req = createRequest({ rpId: 'https://shop.example', rpName: 'Shop', secretKeyHex: key.secretKeyHex, statements: [{ type: 'inSet', attr: 'region', set: ['US', 'CA'] }], purpose: 'Region' });
    const p = decide(root, submitRequest(root, req, 'web').id, 'allow');
    expect(p.status).toBe('failed');
    expect(p.error).toMatch(/no credential/);
  });
  it('the market keeps no secret and no credentials of its own; its private names come from the wallet', () => {
    const [a, b] = [vault(), vault()];
    const file = path.join(a, 'market-private.json');
    // A profile from before: its own secret and credentials are dropped when it is next saved.
    const legacy = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...legacy, userSecret: 'ab'.repeat(32), credentials: [{ x: 1 }] }));
    issueCredentials(2, a); issueCredentials(2, b);
    const raw = fs.readFileSync(file, 'utf8');
    expect(raw).not.toContain('userSecret');
    expect(raw).not.toContain('credentials');
    const desk = OFFERS.find(o => o.id === 'o-desk')!;
    const pa = buildPackage(desk, merchantChallenge(desk.id, a), a).pseudonym;
    const pb = buildPackage(desk, merchantChallenge(desk.id, b), b).pseudonym;
    expect(pa).not.toBe(pb);
    expect(loadWallet(a).held.filter(h => h.credential.attr === 'region' && h.used).length).toBe(1);
  });
  it('a market answer reads in words in the history', () => {
    const root = vault();
    issueCredentials(1, root);
    respondToOffer('o-desk', root);
    const h = walletSummary(root).history[0];
    expect(h.keys.map(k => askedText(k, h.at))).toEqual(['Region is one of CA, US', 'Furniture budget is at least $350']);
  });
});
