// Conformance, docs/SPEC.md section 7 (Verify): a request lives at most one day, and a verifier refuses a credential it has
// already seen. Requests and credentials are made here from the demo issuers' public seeds; nothing is real.
import { describe, it, expect } from 'vitest';
import { commit, keygen, proveAtLeast, randomScalar, sign } from '../../src/market/zk.js';
import {
  checkRequest, createRequest, credentialMessage, newAppKey, proofContext, requestHash, verifyResponse,
  type Statement, type VerifyRequest, type VerifyResponse,
} from '../../src/verify/protocol.js';
import { demoIssuerKeys, demoIssuersPublic } from '../../src/verify/holder.js';

const NOW = new Date('2026-10-27T12:00:00Z');
const app = newAppKey();
const balance: Statement = { type: 'atLeast', attr: 'balance_usd', min: 1000 };
const ask = (ttlSeconds = 600) => createRequest({ rpId: 'https://shop.example', rpName: 'Sample shop', secretKeyHex: app.secretKeyHex, statements: [balance], purpose: 'conformance', ttlSeconds, now: NOW });

describe('S7-4: a request expires at most one day ahead', () => {
  it('a request that would live a minute past one day is refused; one that ends a minute before is accepted', () => {
    const tooLong = checkRequest(ask(86_400 + 60), NOW);
    expect(tooLong.ok).toBe(false);
    expect(tooLong.ok ? '' : tooLong.error).toMatch(/at most one day/);
    expect(checkRequest(ask(86_400 - 60), NOW).ok).toBe(true);
    // Two days and a year ahead: refused too.
    expect(checkRequest(ask(2 * 86_400), NOW).ok).toBe(false);
    expect(checkRequest(ask(365 * 86_400), NOW).ok).toBe(false);
  });
});

describe('S7-8: a verifier refuses a credential it has already seen', () => {
  // One credential (a bank's balance credential over a commitment), answered for two different requests by a holder that
  // keeps reusing it. Each answer is a valid proof for its own request; only the reuse is wrong.
  const bank = demoIssuerKeys('bank');
  const r = randomScalar();
  const unsigned = { attr: 'balance_usd' as const, commitment: commit(5200n, r).toHex(), issuer: bank.public, issuerName: 'bank', expires: '2027-04-01T00:00:00.000Z' };
  const credential = { ...unsigned, sig: sign(bank.secret, credentialMessage(unsigned)) };
  const answer = (req: VerifyRequest): VerifyResponse => {
    const holder = keygen();
    const rh = requestHash(req);
    const proof = proveAtLeast(5200, 1000, 24, proofContext(req, holder.public, req.statements[0]), r);
    return { v: 1, requestHash: rh, pseudonym: holder.public, pop: sign(holder.secret, ['shrugbit-verify-pop', rh]), presentations: [{ statement: req.statements[0], selfAsserted: false, credential, proof }], created: NOW.toISOString() };
  };

  it('the same credential presented for a second request is refused as already used', () => {
    const seen = { nonces: new Set<string>(), commitments: new Set<string>() };
    const first = ask();
    const second = ask();
    const ok = verifyResponse(answer(first), first, { trustedIssuers: demoIssuersPublic(), seen, now: NOW });
    expect(ok.ok).toBe(true);
    const again = verifyResponse(answer(second), second, { trustedIssuers: demoIssuersPublic(), seen, now: NOW });
    expect(again.ok).toBe(false);
    expect(again.results[0].why).toMatch(/already used/);
    // The control: a verifier that has not seen it accepts the same answer, so the refusal above is the reuse alone.
    const fresh = ask();
    expect(verifyResponse(answer(fresh), fresh, { trustedIssuers: demoIssuersPublic(), seen: { nonces: new Set(), commitments: new Set() }, now: NOW }).ok).toBe(true);
  });
});
