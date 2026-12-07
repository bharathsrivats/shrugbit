import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkRequest, createRequest, newAppKey, verifyResponse, type Statement, type VerifyRequest } from '../src/verify/protocol.js';
import { BUDGET_LIMIT, appRequest, assess, decide, demoIssuersPublic, getDemoCredentials, loadWallet, setSelfValue, submitRequest } from '../src/verify/holder.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { walletSummary } from '../src/verify/holder.js';
import { sqliteSnapshot } from '../src/understand/store.js';

const tmp = (t: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-ver-${t}-`));
const YEAR = new Date().getUTCFullYear();
const STORE = 'http://127.0.0.1:3470';
const standalone = (raw: string, n: string) => new RegExp(`(?<![0-9a-f])${n}(?![0-9a-f])`, 'i').test(raw);

function setup(tag: string) {
  const root = tmp(tag);
  getDemoCredentials(root, { birthYear: 1990, balance: 5200, region: 'US' }, 5);
  setSelfValue(root, 'budget_usd', 800);
  return root;
}
const store = newAppKey();
const trusted = demoIssuersPublic();
const ask = (statements: Statement[], extra: Partial<Parameters<typeof createRequest>[0]> = {}) =>
  createRequest({ rpId: STORE, rpName: 'Maple & Pine', secretKeyHex: store.secretKeyHex, statements, purpose: 'Member prices', callback: `${STORE}/callback`, ...extra });

describe('Verify: a proof instead of the data', () => {
  const root = setup('main');
  const full: Statement[] = [
    { type: 'signin' },
    { type: 'atLeast', attr: 'balance_usd', min: 2000 },
    { type: 'atMost', attr: 'birth_year', max: YEAR - 21 },
    { type: 'inSet', attr: 'region', set: ['US', 'CA'] },
    { type: 'atLeast', attr: 'budget_usd', min: 500 },
  ];
  const req = ask(full);
  const p = submitRequest(root, req, 'web');
  const done = decide(root, p.id, 'allow');
  const seen = { nonces: new Set<string>(), commitments: new Set<string>() };

  it('every statement is proven, attested ones by their issuer, and the app is told which are self-asserted', () => {
    expect(done.status).toBe('allowed');
    const r = verifyResponse(done.response!, req, { trustedIssuers: trusted, seen, acceptSelfAsserted: true });
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.results.map(x => [x.ok, x.attested])).toEqual([[true, false], [true, true], [true, true], [true, true], [true, false]]);
    expect(r.results[1].issuer).toBe('Demo Bank (simulated)');
    expect(r.results[4].why).toMatch(/self-asserted/);
  });

  it('the app never receives the values themselves', () => {
    const raw = JSON.stringify(done.response);
    for (const v of ['5200', '1990', '800']) expect(standalone(raw, v), v).toBe(false);
    expect(raw).not.toContain('"value"');
  });

  it('a replayed response is refused, and so is a tampered one', () => {
    const again = verifyResponse(done.response!, req, { trustedIssuers: trusted, seen, acceptSelfAsserted: true });
    expect(again.ok).toBe(false);
    expect(again.errors.join()).toMatch(/replay/);
    const fresh = { nonces: new Set<string>(), commitments: new Set<string>() };
    const bad = JSON.parse(JSON.stringify(done.response));
    const pr = bad.presentations[0].proof.range.proofs[0];
    pr.z[0] = pr.z[0].replace(/^./, (c: string) => (c === '0' ? '1' : '0'));
    expect(verifyResponse(bad, req, { trustedIssuers: trusted, seen: fresh, acceptSelfAsserted: true }).ok).toBe(false);
    const other = { ...req, statements: [...req.statements.slice(0, 1), { type: 'atLeast', attr: 'balance_usd', min: 5000 } as Statement, ...req.statements.slice(2)] };
    expect(verifyResponse(done.response!, other as VerifyRequest, { trustedIssuers: trusted, seen: fresh, acceptSelfAsserted: true }).errors.join()).toMatch(/different request/);
  });

  it('an app that does not trust the issuer, or refuses self-asserted facts, gets no pass', () => {
    const fresh = () => ({ nonces: new Set<string>(), commitments: new Set<string>() });
    const r1 = verifyResponse(done.response!, req, { trustedIssuers: [], seen: fresh(), acceptSelfAsserted: true });
    expect(r1.results[1].why).toMatch(/not trusted/);
    const r2 = verifyResponse(done.response!, req, { trustedIssuers: trusted, seen: fresh(), acceptSelfAsserted: false });
    expect(r2.results[4].why).toMatch(/not accepted/);
  });

  it('each credential is used once; two answers cannot be linked by it', () => {
    const w = loadWallet(root);
    expect(w.held.filter(h => h.used).length).toBe(3);
    const r2 = ask([{ type: 'atLeast', attr: 'balance_usd', min: 2000 }]);
    const d2 = decide(root, submitRequest(root, r2, 'web').id, 'allow');
    const c1 = done.response!.presentations.find(x => x.statement.type === 'atLeast' && x.statement.attr === 'balance_usd')!.credential!.commitment;
    const c2 = d2.response!.presentations[0].credential!.commitment;
    expect(c1).not.toBe(c2);
    // A response that reuses an already-seen credential is refused.
    const forged = JSON.parse(JSON.stringify(d2.response));
    forged.presentations[0] = done.response!.presentations.find(x => x.credential?.commitment === c1);
    expect(verifyResponse(forged, r2, { trustedIssuers: trusted, seen, acceptSelfAsserted: true }).ok).toBe(false);
  });

  it('the same app always sees the same pseudonym; two apps see different ones', () => {
    const again = decide(root, submitRequest(root, ask([{ type: 'signin' }]), 'web').id, 'allow');
    expect(again.response!.pseudonym).toBe(done.response!.pseudonym);
    const other = newAppKey();
    const req2 = createRequest({ rpId: 'http://127.0.0.1:3471', rpName: 'Other store', secretKeyHex: other.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'x' });
    const d = decide(root, submitRequest(root, req2, 'web').id, 'allow');
    expect(d.response!.pseudonym).not.toBe(done.response!.pseudonym);
  });
});

describe('what you can and cannot be asked', () => {
  it('a false statement cannot be proven, and nothing is sent', () => {
    const root = setup('false');
    const p = submitRequest(root, ask([{ type: 'atLeast', attr: 'balance_usd', min: 10000 }]), 'web');
    expect(assess(root, p).items[0]).toMatchObject({ can: false });
    const d = decide(root, p.id, 'allow');
    expect(d.status).toBe('failed');
    expect(d.response).toBeUndefined();
    const young = tmp('young');
    getDemoCredentials(young, { birthYear: YEAR - 16 }, 2);
    const q = submitRequest(young, ask([{ type: 'atMost', attr: 'birth_year', max: YEAR - 21 }]), 'web');
    expect(decide(young, q.id, 'allow').status).toBe('failed');
  });

  it('the privacy budget stops an app from narrowing a value down with many thresholds', () => {
    const root = setup('budget');
    getDemoCredentials(root, { balance: 5200 }, 12);
    const results: string[] = [];
    for (const min of [1000, 2000, 3000, 4000, 5000]) results.push(decide(root, submitRequest(root, ask([{ type: 'atLeast', attr: 'balance_usd', min }]), 'web').id, 'allow').status);
    expect(results).toEqual([...Array(BUDGET_LIMIT).fill('allowed'), 'failed']);
    // Asking an already-answered question again reveals nothing new, so it is allowed.
    expect(decide(root, submitRequest(root, ask([{ type: 'atLeast', attr: 'balance_usd', min: 2000 }]), 'web').id, 'allow').status).toBe('allowed');
  });

  it('a denied request sends nothing and is logged', () => {
    const root = setup('deny');
    const d = decide(root, submitRequest(root, ask([{ type: 'signin' }]), 'web').id, 'deny');
    expect(d.status).toBe('denied');
    expect(d.response).toBeUndefined();
    expect(loadWallet(root).log.at(-1)).toMatchObject({ decision: 'deny', bits: 0 });
  });

  it('requests are checked before you ever see them', () => {
    const good = ask([{ type: 'signin' }]);
    expect(checkRequest(good).ok).toBe(true);
    expect(checkRequest({ ...good, purpose: 'changed after signing' })).toMatchObject({ ok: false });
    expect(checkRequest(ask([{ type: 'signin' }], { callback: 'https://evil.example/steal' }))).toMatchObject({ ok: false });
    expect(checkRequest(ask([{ type: 'signin' }], { ttlSeconds: -5 }))).toMatchObject({ ok: false });
    expect(checkRequest({ ...good, statements: [{ type: 'atLeast', attr: 'ssn', min: 1 }] })).toMatchObject({ ok: false });
  });

  it('a store that shows up with a different key is flagged', () => {
    const root = setup('pin');
    decide(root, submitRequest(root, ask([{ type: 'signin' }]), 'web').id, 'allow');
    const impostor = newAppKey();
    const req = createRequest({ rpId: STORE, rpName: 'Maple & Pine', secretKeyHex: impostor.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'x' });
    expect(submitRequest(root, req, 'web').keyNote).toBe('KEY CHANGED');
  });

  it('a proof is a free answer: a site\'s offer of cents is accepted and ignored, and the proof is written to the audit log without it', () => {
    const root = setup('offer');
    const p = decide(root, submitRequest(root, ask([{ type: 'atLeast', attr: 'balance_usd', min: 2000 }], { offerCents: 25 }), 'web').id, 'allow');
    expect(p.status).toBe('allowed');
    expect(fs.existsSync(path.join(root, 'ledger.jsonl'))).toBe(false);
    const chain = readChain(sentinelPaths(root).egress);
    expect(chain.ok).toBe(true);
    expect(chain.entries.at(-1)).toMatchObject({ type: 'proof', data: { bits: 1 } });
    expect(JSON.stringify(chain.entries.at(-1)!.data)).not.toContain('priceCents');
    expect(JSON.stringify(walletSummary(root).history.at(-1))).not.toContain('priceCents');
  });

  it('a connected app can ask over its own connection; you still decide', () => {
    const root = setup('app');
    const p = appRequest(root, { id: 'g_000000000001', vendor: 'ShopBot' }, [{ type: 'inSet', attr: 'region', set: ['US', 'CA'] }], 'show offers for your region');
    expect(p.status).toBe('pending');
    const d = decide(root, p.id, 'allow');
    const r = verifyResponse(d.response!, d.request, { trustedIssuers: trusted, seen: { nonces: new Set(), commitments: new Set() } });
    expect(r.ok).toBe(true);
  });

  it('the wallet is sealed on disk when the vault is encrypted', () => {
    const root = tmp('enc');
    addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'correct horse battery', snapshot: sqliteSnapshot });
    getDemoCredentials(root, { birthYear: 1987, balance: 7777 }, 2);
    const raw = fs.readFileSync(path.join(root, 'verify', 'wallet.json'));
    expect(raw.subarray(0, 4).toString()).toBe('SBE1');
    expect(raw.includes('7777')).toBe(false);
  });
});
