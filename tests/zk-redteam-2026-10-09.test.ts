// Zero-knowledge features, attacked from angles the earlier tests did not take (2026-10-09). The proofs themselves held
// (zk.test.ts, verify.test.ts, market.test.ts); what was found sat around them:
//  - what a presentation says besides its proof: every credential of a batch carried the moment it was issued, to the
//    millisecond, and the shop market's issuer was a key each vault made for itself, so two apps or merchants comparing
//    what they received could tell it came from one person, against the single-use credentials meant to prevent it;
//  - what "21 or older" meant: the demo shop asked for the year of birth only, so a person who turns 21 in December passed
//    in October, on an item sold to adults 21 and over;
//  - what a seller learns by buying the same demand report many times: the noise was drawn afresh each time, so averaging
//    fifty reports read the counts it hides.
// And one guard on everything: any single change to any field of a valid response is refused.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ageAtLeast, createRequest, credentialExpires, describe as say, newAppKey, verifyResponse, type Statement, type VerifyResponse } from '../src/verify/protocol.js';
import { decide, demoIssuersPublic, getDemoCredentials, loadWallet, setSelfValue, submitRequest } from '../src/verify/holder.js';
import { issueCredentials, updateProfile } from '../src/market/market.js';
import { Board } from '../src/demand/board.js';
import { cellId, isoWeek, previousIsoWeek, sha256 } from '../src/demand/protocol.js';

const tmp = (t: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-zkrt-${t}-`));
const STORE = 'http://127.0.0.1:3470';
const app = newAppKey();
const fresh = () => ({ nonces: new Set<string>(), commitments: new Set<string>() });
const ask = (statements: Statement[], now: Date) =>
  createRequest({ rpId: STORE, rpName: 'Maple & Pine', secretKeyHex: app.secretKeyHex, statements, purpose: 'Check', callback: `${STORE}/callback`, now });

describe('nothing in a credential besides its proof links two answers', () => {
  it('Verify: two people issued credentials in the same month hold the same issuer, name and expiry; only commitments and signatures differ', () => {
    const a = tmp('a'), b = tmp('b');
    getDemoCredentials(a, { birthDate: '1990-06-15', balance: 5200, region: 'US' }, 2, new Date('2026-10-09T13:45:12.345Z'));
    getDemoCredentials(b, { birthDate: '1984-02-03', balance: 900, region: 'US' }, 2, new Date('2026-10-28T08:01:00.000Z'));
    for (const attr of ['birth_date', 'balance_usd', 'region']) {
      const ca = loadWallet(a).held.filter(h => h.credential.attr === attr).map(h => h.credential);
      const cb = loadWallet(b).held.filter(h => h.credential.attr === attr).map(h => h.credential);
      expect(ca.length, attr).toBe(2);
      for (const x of [...ca, ...cb]) {
        expect({ issuer: x.issuer, issuerName: x.issuerName, expires: x.expires }, attr).toEqual({ issuer: ca[0].issuer, issuerName: ca[0].issuerName, expires: ca[0].expires });
      }
      expect(new Set([...ca, ...cb].map(x => x.commitment)).size, attr).toBe(4);
      expect(ca[0].expires).toBe('2027-04-01T00:00:00.000Z');
    }
  });
  it('the shop market: two vaults get region credentials from one issuer, with one expiry for the month', () => {
    const a = tmp('ma'), b = tmp('mb');
    // A region stated by each person first: a vault assumes none (2026-10-11).
    updateProfile({ region: 'US' }, a); updateProfile({ region: 'US' }, b);
    issueCredentials(2, a, new Date('2026-10-09T13:45:12.345Z'));
    issueCredentials(2, b, new Date('2026-10-28T08:01:00.000Z'));
    // Since 2026-10-10 the market's credentials are the Verify wallet's (one wallet): Verify's issuer, Verify's expiry.
    const region = (r: string) => loadWallet(r).held.filter(h => h.credential.attr === 'region').map(h => h.credential);
    const ca = region(a), cb = region(b);
    expect(new Set([...ca, ...cb].map(c => c.issuer)).size).toBe(1);
    expect(new Set([...ca, ...cb].map(c => c.expires))).toEqual(new Set(['2027-04-01T00:00:00.000Z']));
    expect(new Set([...ca, ...cb].map(c => c.commitment)).size).toBe(4);
  });
  it('an expiry is the first of a month at midnight UTC, whatever the moment of issue', () => {
    expect(credentialExpires(new Date('2026-12-31T23:59:59.999Z'), 6)).toBe('2027-07-01T00:00:00.000Z');
    expect(credentialExpires(new Date('2026-01-01T00:00:00.000Z'), 6)).toBe('2026-08-01T00:00:00.000Z');
  });
});

describe('an age check means the age', () => {
  const NOW = new Date('2026-10-09T12:00:00Z');
  it('"21 or older" today asks for born on or before 9 October 2005, and says so on the consent card', () => {
    expect(ageAtLeast(21, NOW)).toEqual({ type: 'atMost', attr: 'birth_date', max: 20051009 });
    expect(say(ageAtLeast(21, NOW), NOW)).toBe('Age is 21 or older (born on or before 9 October 2005)');
  });
  it('a person who turns 21 in December is refused in October; one whose birthday is today passes', () => {
    const cases: Array<[string, boolean]> = [['2005-12-15', false], ['2005-10-10', false], ['2005-10-09', true], ['2005-01-01', true], ['1990-06-15', true]];
    for (const [birth, adult] of cases) {
      const root = tmp('age');
      getDemoCredentials(root, { birthDate: birth }, 1, NOW);
      const req = ask([ageAtLeast(21, NOW)], NOW);
      const d = decide(root, submitRequest(root, req, 'web', undefined, NOW).id, 'allow', NOW);
      if (!adult) { expect(d.status, birth).toBe('failed'); continue; }
      expect(d.status, birth).toBe('allowed');
      const v = verifyResponse(d.response!, req, { trustedIssuers: demoIssuersPublic(), seen: fresh(), now: NOW });
      expect(v.ok, birth).toBe(true);
      // The date of birth itself never travels; on a birthday it equals the day the app asked about, which the app chose.
      if (birth !== '2005-10-09') expect(JSON.stringify(d.response)).not.toContain(birth.replace(/-/g, ''));
    }
  });
  it('29 February: born then, a person is 21 on 1 March in a year without one', () => {
    expect(ageAtLeast(21, new Date('2025-02-28T12:00:00Z')).type === 'atMost' && (ageAtLeast(21, new Date('2025-02-28T12:00:00Z')) as { max: number }).max).toBe(20040228);
    expect((ageAtLeast(21, new Date('2025-03-01T12:00:00Z')) as { max: number }).max).toBe(20040301);
    expect((ageAtLeast(18, new Date('2028-02-29T12:00:00Z')) as { max: number }).max).toBe(20100228);
  });
  it('a question about the year alone says exactly that, not an age', () => {
    expect(say({ type: 'atMost', attr: 'birth_year', max: 2005 }, NOW)).toBe('Born in 2005 or earlier');
  });
});

describe('a seller cannot average the noise away', () => {
  it('the same report bought fifty times gives the same counts', () => {
    const board = new Board({ port: 0, dir: tmp('board') });
    // Last week's demand: a report covers only a finished week (2026-10-10).
    const week = previousIsoWeek();
    const cell = cellId({ cat: 'furniture', kind: 'sofa', region: 'oakland', band: 100, week });
    for (let i = 0; i < 40; i++) board.s.signals.push({ cell, claimHash: sha256(`person ${i}`), tag: `t${i}`, context: 'c', ts: new Date().toISOString() });
    const counts = Array.from({ length: 50 }, () => board.report('furniture', 'sofa', 'Oakland').rows.find(r => r.band === 100)!.count);
    expect(counts[0]).not.toBeNull();
    expect(new Set(counts).size).toBe(1);
  });
});

// A full check of a five-question response takes about a second, and it has several hundred leaves. The suite uses three
// questions (sign-in, age, region) and changes every leaf outside the proofs and a sample inside them; SHRUGBIT_DEEP_FUZZ=1 uses
// all five questions and changes every leaf (2026-10-09: every one refused, 236 s).
const DEEP = process.env.SHRUGBIT_DEEP_FUZZ === '1';
describe('any change to any field of a response is refused', () => {
  it('every leaf of a response outside the proofs, and a sample inside them, changed once, is refused', () => {
    const NOW = new Date('2026-10-09T12:00:00Z');
    const root = tmp('fuzz');
    getDemoCredentials(root, { birthDate: '1990-06-15', balance: 5200, region: 'US' }, 5, NOW);
    setSelfValue(root, 'budget_usd', 800);
    const all: Statement[] = [{ type: 'signin' }, { type: 'atLeast', attr: 'balance_usd', min: 2000 }, ageAtLeast(21, NOW), { type: 'inSet', attr: 'region', set: ['US', 'CA'] }, { type: 'atLeast', attr: 'budget_usd', min: 500 }];
    const statements = DEEP ? all : [all[0], all[2], all[3]];
    const req = ask(statements, NOW);
    const done = decide(root, submitRequest(root, req, 'web', undefined, NOW).id, 'allow', NOW);
    const opts = () => ({ trustedIssuers: demoIssuersPublic(), seen: fresh(), acceptSelfAsserted: true, now: NOW });
    expect(verifyResponse(done.response!, req, opts()).ok).toBe(true);
    // Every leaf except "created", which nothing relies on.
    const leaves: Array<Array<string | number>> = [];
    const walk = (x: unknown, at: Array<string | number>) => {
      if (Array.isArray(x)) x.forEach((y, i) => walk(y, [...at, i]));
      else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) walk(y, [...at, k]);
      else if (at.at(-1) !== 'created') leaves.push(at);
    };
    walk(done.response, []);
    expect(leaves.length).toBeGreaterThan(DEEP ? 150 : 60);
    const inProof = (at: Array<string | number>) => at.includes('proof') || at.includes('pop');
    const proofLeaves = leaves.filter(inProof);
    const step = Math.max(1, Math.floor(proofLeaves.length / 12));
    const chosen = DEEP ? leaves : [...leaves.filter(a => !inProof(a)), ...proofLeaves.filter((_, i) => i % step === 0)];
    let tried = 0;
    for (const at of chosen) {
      const mut = JSON.parse(JSON.stringify(done.response)) as VerifyResponse;
      let o: Record<string | number, unknown> = mut as unknown as Record<string, unknown>;
      for (const k of at.slice(0, -1)) o = o[k] as Record<string | number, unknown>;
      const k = at.at(-1)!;
      const v = o[k];
      if (typeof v === 'string' && /^[0-9a-f]+$/.test(v)) { const i = (tried * 7) % v.length; o[k] = v.slice(0, i) + (v[i] === '0' ? '1' : '0') + v.slice(i + 1); }
      else if (typeof v === 'string') o[k] = `${v}x`;
      else if (typeof v === 'number') o[k] = v + 1;
      else if (typeof v === 'boolean') o[k] = !v;
      else continue;
      tried++;
      expect(verifyResponse(mut, req, opts()).ok, at.join('.')).toBe(false);
    }
    expect(tried).toBe(chosen.length);
  });
});
