// Proofs and market final pass (2026-11-27): each case is a refutation script from tmp/zkp-market/refute.mts (F1 to F5), turned
// into a test that fails on 630382e and passes after its fix. Made-up data, temporary folders, no network.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import * as P from '../src/verify/protocol.js';
import * as Z from '../src/market/zk.js';
import * as H from '../src/verify/holder.js';
import * as M from '../src/market/market.js';
import * as D from '../src/verify/deals.js';
import * as B from '../src/demand/board.js';
import * as DP from '../src/demand/protocol.js';

const dir = (t: string) => fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), `pp1127-${t}-`));

describe('F1: a stranger cannot close a request with junk answers', () => {
  it('three junk answers, then the person\'s real answer still verifies', () => {
    const app = P.newAppKey();
    const req = P.createRequest({ rpId: 'https://shop.example', rpName: 'Shop', secretKeyHex: app.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'Sign in' });
    const rh = P.requestHash(req);
    const seen = { nonces: new Set<string>(), commitments: new Set<string>() };
    // Junk with a bad signature, and junk signed by the stranger's own fresh keys with an answer that cannot verify.
    const junk = { v: 1, requestHash: rh, pseudonym: '11'.repeat(32), pop: { R: '00'.repeat(32), s: '00'.repeat(32) }, presentations: [], created: '' };
    for (let i = 0; i < 5; i++) expect(P.verifyResponse(junk as never, req, { trustedIssuers: [], seen }).ok).toBe(false);
    const bad = P.createRequest({ rpId: 'https://shop.example', rpName: 'Shop', secretKeyHex: app.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min: 100 }], purpose: 'Balance' });
    const bh = P.requestHash(bad);
    const seen2 = { nonces: new Set<string>(), commitments: new Set<string>() };
    for (let i = 0; i < 5; i++) {
      const k = Z.keygen();
      expect(P.verifyResponse({ v: 1, requestHash: bh, pseudonym: k.public, pop: Z.sign(k.secret, ['shrugbit-verify-pop', bh]), presentations: [], created: '' } as never, bad, { trustedIssuers: [], seen: seen2 }).ok).toBe(false);
    }
    const kp = Z.keygen();
    const good = { v: 1, requestHash: rh, pseudonym: kp.public, pop: Z.sign(kp.secret, ['shrugbit-verify-pop', rh]), presentations: [], created: '2026-11-27T00:00:00.000Z' };
    expect(P.verifyResponse(good as never, req, { trustedIssuers: [], seen }).ok).toBe(true);
  });
  it('the same private name answering wrongly is still closed after the limit', () => {
    const app = P.newAppKey();
    const req = P.createRequest({ rpId: 'https://shop.example', rpName: 'Shop', secretKeyHex: app.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min: 100 }], purpose: 'Balance' });
    const rh = P.requestHash(req);
    const seen = { nonces: new Set<string>(), commitments: new Set<string>() };
    const k = Z.keygen();
    const wrong = { v: 1, requestHash: rh, pseudonym: k.public, pop: Z.sign(k.secret, ['shrugbit-verify-pop', rh]), presentations: [], created: '' };
    for (let i = 0; i < P.MAX_FAILED_ANSWERS; i++) P.verifyResponse(wrong as never, req, { trustedIssuers: [], seen });
    expect(P.verifyResponse(wrong as never, req, { trustedIssuers: [], seen }).errors).toContain('this request was answered wrongly too many times; ask again');
  });
});

describe('F2: checkCart checks the order and total before it spends the proof', () => {
  it('a wrong order first does not burn the right one', () => {
    const root = dir('cart');
    H.getDemoCredentials(root, { balance: 5200 }, 2);
    H.setSelfValue(root, 'budget_usd', 800);
    const shop = P.newAppKey();
    const ORDER = 'a'.repeat(64);
    const req = D.cartRequest({ rpId: 'http://127.0.0.1:3470', rpName: 'Shop', secretKeyHex: shop.secretKeyHex, totalUsd: 180, checkoutHash: ORDER });
    const p = H.decide(root, H.submitRequest(root, req, 'web').id, 'allow');
    const o = { trustedIssuers: H.demoIssuersPublic(), seen: { nonces: new Set<string>(), commitments: new Set<string>() } };
    expect(D.checkCart(p.response!, req, { checkoutHash: 'b'.repeat(64), totalUsd: 180, ...o }).errors).toContain('this proof is for another order');
    expect(D.checkCart(p.response!, req, { checkoutHash: ORDER, totalUsd: 500, ...o }).ok).toBe(false);
    expect(D.checkCart(p.response!, req, { checkoutHash: ORDER, totalUsd: 180, ...o }).ok).toBe(true);
    // Spent once it is accepted: the replay is still refused.
    expect(D.checkCart(p.response!, req, { checkoutHash: ORDER, totalUsd: 180, ...o }).ok).toBe(false);
  });
});

describe('F3: the market private name is a key the holder proves', () => {
  const pkg = (root: string, pseudonym: string, signWith?: string) => {
    const issuer = H.demoIssuerKeys('telco');
    const offer = M.OFFERS.find(o => o.id === 'o-desk')!;
    const nonce = M.merchantChallenge(offer.id, root);
    const ctx = ['match', offer.merchantId, offer.id, nonce, pseudonym];
    const budget = Z.proveAtLeast(400, offer.minBudget, 24, ctx);
    const r = Z.randomScalar();
    const C = Z.commit(Z.attributeScalar('region', 'US'), r);
    const unsigned = { attr: 'region' as const, commitment: C.toHex(), issuer: issuer.public, issuerName: 'Demo Telco (simulated)', expires: P.credentialExpires(new Date(), 5) };
    const credential = { ...unsigned, sig: Z.sign(issuer.secret, P.credentialMessage(unsigned)) };
    const proof = Z.proveOneOf(C, offer.regions.map(x => Z.attributeScalar('region', x)), offer.regions.indexOf('US'), r, ctx);
    const pop = signWith ? Z.sign(signWith, ['shrugbit-market-pop', offer.merchantId, offer.id, nonce, pseudonym]) : undefined;
    return { offerId: offer.id, merchantId: offer.merchantId, nonce, pseudonym, budget, region: { credential, proof }, ...(pop ? { pop } : {}) };
  };
  it('a name that is not a key, or a key without its signature, is refused', () => {
    const root = dir('mkt');
    const iss = H.demoIssuerKeys('telco').public;
    for (const n of ['a'.repeat(32), randomBytes(16).toString('hex'), 'not a key at all', Z.keygen().public]) {
      expect(M.merchantVerify(JSON.parse(JSON.stringify(pkg(root, n))), iss, root).ok).toBe(false);
    }
    const other = Z.keygen();
    expect(M.merchantVerify(JSON.parse(JSON.stringify(pkg(root, Z.keygen().public, other.secret))), iss, root).ok).toBe(false);
    const k = Z.keygen();
    expect(M.merchantVerify(JSON.parse(JSON.stringify(pkg(root, k.public, k.secret))), iss, root).ok).toBe(true);
  });
});

describe('F4: one noise draw per signal count', () => {
  it('a category report is the sum of its released kind reports', () => {
    const b = new B.Board({ port: 0, dir: dir('board'), id: 'http://127.0.0.1:1' });
    const week = DP.previousIsoWeek();
    for (let i = 0; i < 30; i++) b.s.signals.push({ cell: `furniture/office-chair|oakland|<=250|${week}`, claimHash: '0'.repeat(64), tag: `t${i}`, context: 'c', ts: new Date().toISOString() });
    for (let i = 0; i < 2; i++) b.s.signals.push({ cell: `furniture/desk|oakland|<=250|${week}`, claimHash: '0'.repeat(64), tag: `d${i}`, context: 'c', ts: new Date().toISOString() });
    let differ = 0;
    for (let t = 0; t < 60; t++) {
      b.s.noiseKey = randomBytes(32).toString('hex');
      const k = b.report('furniture', 'office-chair', 'oakland').rows.find(r => r.band === 250)?.count ?? null;
      const c = b.report('furniture', '', 'oakland').rows.find(r => r.band === 250)?.count ?? null;
      if (k !== c) differ++;
    }
    expect(differ).toBe(0);
  });
});

describe('F5: a sign-in the person did not start from the site', () => {
  const relayed = (root: string) => {
    const shop = P.newAppKey();
    const req = P.createRequest({ rpId: 'https://shop.example', rpName: 'Maple & Pine', secretKeyHex: shop.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'Sign in', callback: 'https://shop.example/callback?session=STRANGER' });
    return H.submitRequest(root, req, 'web', undefined, new Date(), undefined, false);
  };
  it('records how it arrived and needs a second confirm', () => {
    const root = dir('relay');
    const pend = relayed(root);
    expect(pend.arrival).toEqual({ fromAsker: false });
    expect(() => H.decide(root, pend.id, 'allow')).toThrow(/did not open this from shop\.example/);
    expect(H.loadWallet(root).pending[pend.id].status).toBe('pending');
    const p = H.decide(root, pend.id, 'allow', undefined, { confirmRelayed: true });
    expect(p.status).toBe('allowed');
  });
  it('one opened from the site itself needs no second confirm', () => {
    const root = dir('direct');
    const shop = P.newAppKey();
    const req = P.createRequest({ rpId: 'https://shop.example', rpName: 'Maple & Pine', secretKeyHex: shop.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'Sign in' });
    const pend = H.submitRequest(root, req, 'web', undefined, new Date(), undefined, true);
    expect(pend.arrival).toEqual({ fromAsker: true });
    expect(H.decide(root, pend.id, 'allow').status).toBe('allowed');
  });
});

describe('F6: what a self-asserted proof shows is said truthfully', () => {
  it('the code no longer says an Iron Chest answer is consistent with what the person keeps', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/verify/protocol.ts'), 'utf8');
    expect(src).not.toMatch(/consistent with what the person keeps/);
    expect(src).toMatch(/it is the person's word, proven to be one answer/);
  });
});
