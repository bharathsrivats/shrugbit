// A question a proven answer already settles costs nothing (2026-10-21, found by an improvement lens and confirmed by a probe):
// a shop checking "21 or older" once a day was refused from the fifth day, because each day's cutoff date counted as a new
// question about the birth date. A ladder of earlier and earlier cutoffs, which narrows a birth date, still counts.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ageAtLeast, createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';
import { decide, followsFromProven, getDemoCredentials, submitRequest } from '../src/verify/holder.js';

const T0 = new Date('2026-11-02T18:00:00Z');
const day = (n: number) => new Date(T0.getTime() + n * 86_400_000);
function wallet() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-settled-'));
  getDemoCredentials(root, { birthDate: '1990-06-15' }, 40, T0);
  return root;
}
const ask = (root: string, key: { secretKeyHex: string }, rp: string, s: Statement, now: Date) => {
  const req = createRequest({ rpId: rp, rpName: 'Shop', secretKeyHex: key.secretKeyHex, statements: [s], purpose: 'Age check', now });
  return decide(root, submitRequest(root, req, 'web', undefined, now).id, 'allow', now).status;
};

describe('questions a proven answer already settles', () => {
  it('a shop may check "21 or older" every day of the month', () => {
    const root = wallet();
    const shop = newAppKey();
    const got = Array.from({ length: 30 }, (_, n) => ask(root, shop, 'http://127.0.0.1:3470', ageAtLeast(21, day(n)), day(n)));
    expect(got.filter(s => s === 'allowed').length).toBe(30);
  });
  it('several shops checking daily do not use up the month either', () => {
    const root = wallet();
    const shops = [newAppKey(), newAppKey(), newAppKey()];
    let allowed = 0;
    for (let n = 0; n < 10; n++) shops.forEach((k, i) => { if (ask(root, k, `http://127.0.0.1:347${i}`, ageAtLeast(21, day(n)), day(n)) === 'allowed') allowed++; });
    expect(allowed).toBe(30);
  });
  it('a ladder of earlier and earlier cutoffs still counts, and the fifth step is refused', () => {
    const root = wallet();
    const shop = newAppKey();
    const steps = [20051102, 20001102, 19951102, 19921102, 19911102].map(max => ({ type: 'atMost', attr: 'birth_date', max }) as Statement);
    const got = steps.map((s, n) => ask(root, shop, 'http://127.0.0.1:3470', s, day(n)));
    expect(got.slice(0, 4)).toEqual(['allowed', 'allowed', 'allowed', 'allowed']);
    expect(got[4]).toBe('failed');
  });
  it('only from proofs, only for facts that never change, only in the settled direction', () => {
    expect(followsFromProven('atMost:birth_date:20051021', ['atMost:birth_date:20051020'])).toBe(true);
    expect(followsFromProven('atMost:birth_date:20051019', ['atMost:birth_date:20051020'])).toBe(false);
    expect(followsFromProven('atLeast:balance_usd:1500', ['atLeast:balance_usd:2000'])).toBe(false);
    expect(followsFromProven('atLeast:birth_date:19800101', ['atLeast:birth_date:19850101'])).toBe(true);
    expect(followsFromProven('inSet:region:CA,US', ['inSet:region:US'])).toBe(false);
  });
});
