import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadProfile, updateProfile, issueCredentials, localMatch, respondToOffer, postSignal,
  addPack, visibleOffers, merchantChallenge, buildPackage, merchantVerify, regionIssuer, MERCHANTS, OFFERS,
} from '../src/market/market.js';
import { loadWallet, readBudgets, setCategoryBudgets, unusedCredentials, walletSummary } from '../src/verify/holder.js';
import { listContext } from '../src/context/vault.js';
import { keygen, sign } from '../src/market/zk.js';

let root: string;
const offer = (id: string) => OFFERS.find(o => o.id === id)!;
const merchantState = () => JSON.parse(fs.readFileSync(path.join(root, 'market-merchants.json'), 'utf8'));
// One wallet (2026-10-10): the market's region credentials are the Verify wallet's.
const unused = (region = 'US') => unusedCredentials(root, 'region', region);

// The budgets and region these cases were written against, stated by the person: a vault has neither until then (2026-10-11).
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-market-')); loadProfile(root); setCategoryBudgets(root, { furniture: 450, audio: 250, outdoor: 150 }); updateProfile({ region: 'US' }, root); });

describe('local matching (nothing leaves the device)', () => {
  it('matches only when budget and region both fit', () => {
    const p = loadProfile(root);
    const b = readBudgets(root).byCategory;
    expect(localMatch(p, offer('o-desk'), b).match).toBe(true);
    expect(localMatch(p, offer('o-chair'), b).match).toBe(false);
    expect(localMatch(p, offer('o-tent'), b).match).toBe(false);
  });
  it('the prover itself refuses an unaffordable offer and keeps the credential', () => {
    issueCredentials(1, root);
    expect(() => buildPackage(offer('o-tent'), 'n', root)).toThrow('below the threshold');
    expect(unused()).toBe(1);
  });
  it('a non-match sends nothing: no challenge is ever requested', () => {
    issueCredentials(5, root);
    expect(() => respondToOffer('o-chair', root)).toThrow('Nothing was sent');
    expect(fs.existsSync(path.join(root, 'market-merchants.json'))).toBe(false);
    expect(unused()).toBe(5);
  });
  it('responding without a credential is refused before any proof', () => {
    expect(() => respondToOffer('o-desk', root)).toThrow('no unused region credential');
  });
});

describe('private match with real proofs', () => {
  beforeEach(() => { issueCredentials(5, root); });

  it('verifies, says whether the merchant had seen this buyer before, and states what it learned; nothing is paid', () => {
    const rec = respondToOffer('o-desk', root);
    expect(rec.verified).toBe(true);
    expect(rec.checks.every(c => c.pass)).toBe(true);
    expect(rec.firstMatch).toBe(true);
    expect(rec.hidden).toContain('your exact furniture budget');
    expect(rec.learned.join(' ')).not.toContain('450');
    const again = respondToOffer('o-desk', root);
    expect(again.verified).toBe(true);
    expect(again.firstMatch).toBe(false);
    // Shrugbit moves information, never money (2026-10-27): no ledger of fees, and the merchant's own page is where a buyer pays.
    expect(fs.existsSync(path.join(root, 'ledger.jsonl'))).toBe(false);
    expect(JSON.stringify(rec)).not.toMatch(/Cents|paid|fee/);
    expect(MERCHANTS.find(m => m.id === offer('o-desk').merchantId)!.url).toMatch(/^https:\/\//);
  });

  it('each response consumes one single-use credential', () => {
    respondToOffer('o-desk', root);
    respondToOffer('o-desk', root);
    expect(unused()).toBe(3);
  });

  it('a replayed package is rejected', () => {
    const o = offer('o-desk');
    const pkg = buildPackage(o, merchantChallenge(o.id, root), root);
    const pub = regionIssuer().key;
    expect(merchantVerify(JSON.parse(JSON.stringify(pkg)), pub, root).ok).toBe(true);
    const replay = merchantVerify(JSON.parse(JSON.stringify(pkg)), pub, root);
    expect(replay.ok).toBe(false);
    expect(replay.checks.find(c => c.name.startsWith('fresh challenge'))!.pass).toBe(false);
  });

  it('tampered or forged packages are rejected', () => {
    const o = offer('o-desk');
    const pub = regionIssuer().key;
    const cases: Array<(p: any) => void> = [
      p => { p.budget.threshold = 100; },
      p => { p.pseudonym = 'someone-else'; },
      p => { p.region.credential.expires = '2099-01-01T00:00:00.000Z'; },
      p => { const k = keygen(); p.region.credential.issuer = k.public; p.region.credential.sig = sign(k.secret, ['x']); },
      p => { p.offerId = 'o-chair'; },
    ];
    for (const mutate of cases) {
      const pkg = JSON.parse(JSON.stringify(buildPackage(o, merchantChallenge(o.id, root), root)));
      mutate(pkg);
      expect(merchantVerify(pkg, pub, root).ok).toBe(false);
    }
  });

  it('an expired credential is rejected', () => {
    const o = offer('o-desk');
    const pkg = buildPackage(o, merchantChallenge(o.id, root), root);
    // A second after the credential's own expiry (since 2026-10-09 the first of a month, 62 to 92 days on, not 90 days exactly).
    const later = new Date(Date.parse(pkg.region.credential.expires) + 1000);
    expect(merchantVerify(pkg, regionIssuer().key, root, later).ok).toBe(false);
  });

  it('pseudonyms are stable per merchant and differ across merchants', () => {
    const a = buildPackage(offer('o-desk'), merchantChallenge('o-desk', root), root).pseudonym;
    const b = buildPackage(offer('o-desk'), merchantChallenge('o-desk', root), root).pseudonym;
    const c = buildPackage(offer('o-headphones'), merchantChallenge('o-headphones', root), root).pseudonym;
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('changing region voids old credentials', () => {
    updateProfile({ region: 'CA' }, root);
    // The US credentials stay in the wallet but prove nothing about CA: there is none to spend for the new region.
    expect(unused('CA')).toBe(0);
    expect(() => respondToOffer('o-desk', root)).toThrow(/no unused region credential|not a match/);
  });
  it('each answer is in the one history, under the merchant, with what was proven', () => {
    respondToOffer('o-desk', root);
    const h = walletSummary(root).history.find(e => e.rp.startsWith('market:'))!;
    expect(h.rpName).toMatch(/\(shop market\)$/);
    expect(h.keys.some(k => k.startsWith('inSet:region:'))).toBe(true);
    expect(h.keys.some(k => k.startsWith('atLeast:market_budget_furniture:'))).toBe(true);
  });
});

describe('anonymous demand signal', () => {
  it('a verified signal unlocks matching hidden offers', () => {
    issueCredentials(3, root);
    expect(visibleOffers(loadProfile(root)).map(o => o.id)).not.toContain('o-headphones');
    const sig = postSignal('audio', 200, root);
    expect(sig.verified).toBe(true);
    expect(sig.unlocked).toEqual(['o-headphones']);
    expect(visibleOffers(loadProfile(root)).map(o => o.id)).toContain('o-headphones');
    expect(respondToOffer('o-headphones', root).verified).toBe(true);
  });
  it('a floor above the budget is refused and nothing is recorded', () => {
    issueCredentials(3, root);
    expect(() => postSignal('audio', 300, root)).toThrow('Nothing was sent');
    expect(loadProfile(root).signals).toHaveLength(0);
  });
});

describe('packs and profile validation', () => {
  it('a pack adds personal items once', () => {
    expect(addPack('pack-bifl', root)).toBe(3);
    expect(() => addPack('pack-bifl', root)).toThrow('already added');
    const items = listContext(root);
    expect(items.every(f => f.share === 'personal' && f.source === 'pack:pack-bifl')).toBe(true);
  });
  it('rejects bad budgets and regions', () => {
    expect(() => updateProfile({ budgets: { furniture: -1 } }, root)).toThrow();
    expect(() => updateProfile({ budgets: { 'Furniture!': 10 } }, root)).toThrow();
    expect(() => updateProfile({ budgets: { furniture: 2 ** 24 } }, root)).toThrow();
    expect(() => updateProfile({ region: 'USA' }, root)).toThrow('two-letter');
  });
  it('merchant state never contains the user budget or secret', () => {
    issueCredentials(2, root);
    respondToOffer('o-desk', root);
    const raw = JSON.stringify(merchantState());
    const prof = loadProfile(root);
    expect(raw).not.toContain(loadWallet(root).secret);
    void prof;
    expect(raw).not.toContain('"furniture"');
    // 450 as a value, not as three digits inside a random hex nonce (which happens by chance about 1% of the time per nonce).
    expect(raw).not.toMatch(/(?<![0-9a-f])450(?![0-9a-f])/i);
  });
});
