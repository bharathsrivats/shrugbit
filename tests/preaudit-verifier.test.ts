// The app's side of Verify, from an independent internal pre-audit of 2026-10-11. Each test is one of its findings, built
// from its probe scripts (kept with the run notes) and seen failing on the code before it.
import { describe, it, expect } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519.js';
import { canonical } from '../src/sentinel/chain.js';
import { commit, keygen, proveAtLeast, randomScalar, sign } from '../src/market/zk.js';
import {
  MAX_FAILED_ANSWERS, checkRequest, createRequest, credentialMessage, newAppKey, proofContext, requestHash, verifyResponse,
  type Statement, type VerifyRequest, type VerifyResponse,
} from '../src/verify/protocol.js';
import { demoIssuerKeys, demoIssuersPublic } from '../src/verify/holder.js';

const NOW = new Date('2026-10-11T12:00:00Z');
const seen = () => ({ nonces: new Set<string>(), commitments: new Set<string>() });
const app = newAppKey();
const balance: Statement = { type: 'atLeast', attr: 'balance_usd', min: 1000 };
const ask = (statements: Statement[]) => createRequest({ rpId: 'https://shop.example', rpName: 'Shop', secretKeyHex: app.secretKeyHex, statements, purpose: 'test', now: NOW });
/** A credential for a balance, signed by any demo issuer, with any expiry; and an answer built from it by hand. */
function answer(req: VerifyRequest, by: 'bank' | 'telco', value: number, expires = '2027-04-01T00:00:00.000Z'): VerifyResponse {
  const key = demoIssuerKeys(by);
  const r = randomScalar();
  const unsigned = { attr: 'balance_usd' as const, commitment: commit(BigInt(value), r).toHex(), issuer: key.public, issuerName: by, expires };
  const credential = { ...unsigned, sig: sign(key.secret, credentialMessage(unsigned)) };
  const holder = keygen();
  const rh = requestHash(req);
  const proof = proveAtLeast(value, (req.statements[0] as { min: number }).min, 24, proofContext(req, holder.public, req.statements[0]), r);
  return { v: 1, requestHash: rh, pseudonym: holder.public, pop: sign(holder.secret, ['shrugbit-verify-pop', rh]), presentations: [{ statement: req.statements[0], selfAsserted: false, credential, proof }], created: '2026-10-11T00:00:00.000Z' };
}
const check = (res: unknown, req: VerifyRequest, s = seen()) => verifyResponse(res as VerifyResponse, req, { trustedIssuers: demoIssuersPublic(), seen: s, now: NOW });

describe('the verifier', () => {
  it('trusts an issuer only for the facts it may attest', () => {
    const req = ask([balance]);
    expect(check(answer(req, 'bank', 5200), req).ok).toBe(true);
    const req2 = ask([balance]);
    const telco = check(answer(req2, 'telco', 9_000_000), req2);
    expect(telco.ok).toBe(false);
    expect(telco.results[0].why).toMatch(/not trusted for this fact/);
  });
  it('treats an expiry it cannot read as expired', () => {
    for (const expires of ['never', '', '2027-13-01']) {
      const req = ask([balance]);
      const r = check(answer(req, 'bank', 5200, expires), req);
      expect(r.ok, expires).toBe(false);
      expect(r.results[0].why).toBe('credential expired');
    }
  });
  it('answers malformed input with a refusal and never throws', () => {
    const req = ask([balance]);
    const good = answer(req, 'bank', 5200);
    const shapes: unknown[] = [
      { ...good, presentations: [null] },
      { ...good, presentations: [{}] },
      { ...good, presentations: [{ statement: { type: 'inSet', attr: 'region', set: 'US' } }] },
      { ...good, presentations: [good.presentations[0], good.presentations[0]] },
      null, 42, 'text',
    ];
    for (const res of shapes) {
      let r: ReturnType<typeof check> | undefined;
      expect(() => { r = check(res, req); }).not.toThrow();
      expect(r!.ok).toBe(false);
      expect(r!.errors.length).toBeGreaterThan(0);
    }
  });
  it('refuses a huge answer before any work, and closes a request answered wrongly too often', () => {
    const req = ask([balance]);
    const junk = { ...answer(req, 'bank', 5200), padding: 'x'.repeat(2_000_000) };
    expect(check(junk, req).errors).toContain('the response is too large');
    const bad = answer(req, 'bank', 5200);
    bad.presentations[0].proof = { ...(bad.presentations[0].proof as object), threshold: 999 } as never;
    const s = seen();
    for (let i = 0; i < MAX_FAILED_ANSWERS; i++) expect(check(bad, req, s).ok).toBe(false);
    expect(check(bad, req, s).errors).toContain('this request was answered wrongly too many times; ask again');
    // That private name stays refused. Since 2026-11-27 (control 261) the count is per name and after the name's signature: before,
    // a right answer under another name was refused too, so three junk posts from a stranger closed the person's own request.
    expect(check(bad, req, s).ok).toBe(false);
    expect(check(answer(req, 'bank', 5200), req, s).ok).toBe(true);
  });
});

describe('an app\'s request', () => {
  const statements: Statement[] = [{ type: 'signin' }];
  it('must use https, except on this computer', () => {
    const plain = createRequest({ rpId: 'http://shop.example', rpName: 'Shop', secretKeyHex: app.secretKeyHex, statements, purpose: 'Sign in' });
    expect(checkRequest(plain)).toMatchObject({ ok: false, error: expect.stringMatching(/https/) });
    for (const local of ['http://127.0.0.1:3470', 'http://localhost:3470']) {
      expect(checkRequest(createRequest({ rpId: local, rpName: 'Shop', secretKeyHex: app.secretKeyHex, statements, purpose: 'Sign in' })).ok, local).toBe(true);
    }
  });
  it('signed with a small-order key and a forged signature is refused', () => {
    const smallOrderKey = `01${'00'.repeat(31)}`;
    const body = { v: 1 as const, rp: { id: 'https://bank.example', name: 'Bank', key: smallOrderKey }, nonce: 'ab'.repeat(16), statements, purpose: 'Sign in', offerCents: 0, expires: new Date(Date.now() + 600_000).toISOString() };
    const R = ed25519.Point.BASE.multiply(7n).toBytes();
    const s = new Uint8Array(32); s[0] = 7;
    const sig = Buffer.concat([Buffer.from(R), Buffer.from(s)]).toString('hex');
    // The lenient check (the library's default) accepts it; the strict one does not.
    expect(ed25519.verify(Buffer.from(sig, 'hex'), new TextEncoder().encode(canonical(body)), Buffer.from(smallOrderKey, 'hex'))).toBe(true);
    expect(checkRequest({ ...body, sig }).ok).toBe(false);
  });
});
