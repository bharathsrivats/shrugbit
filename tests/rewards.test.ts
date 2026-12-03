// Rewards for a demand signal (2026-10-28: a seller may reward a signal with a
// discount at the seller's own checkout). A person's Shrugbit claims a seller's reward with one signal's secret (once per signal)
// and a blinded number; the seller's key for exactly those terms signs it unread; the code is used at the seller's checkout,
// which cannot link it to the claim or the signal. No money passes through Shrugbit.
//
// Every case runs on the real paths: the person's Shrugbit (src/demand/holder.ts) over HTTP to a real board, the code over HTTP to
// the demo shop's real checkout, and one journey through the real server and the Wishlist page. Each case has its own city, so
// none leans on rewards another left on the shared board (the shuffled-order gate).
import { describe, it, expect, beforeAll, afterAll, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { request as httpRequest } from 'node:http';
import { startBoard, type Board, type RewardInput } from '../src/demand/board.js';
import { addWish, autoClaim, claimReward, matches, publish, revealCode, rewardsView, setAutoClaim, setWishShare } from '../src/demand/holder.js';
import { blind, fdh, rsaKeygen, publicOf, signBlinded, unblind } from '../src/demand/blind.js';
import { cellId, couponCode, couponMessage, isoWeek, parseCouponCode, regionSlug, sha256, type Coupon } from '../src/demand/protocol.js';
import { checkCode } from '../src/demand/checkout.js';
import { startShops } from '../src/demo/store.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';

import { pinToMidWeek } from './helpers/mid-week.js';
// The clock stays inside one ISO week (tests/week-pin.test.ts): gate round 44 lost a cell to a week turning mid-test.
beforeEach(() => pinToMidWeek());
afterEach(() => { vi.useRealTimers(); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const tmp = (t: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-rewards-${t}-`));
const listening = (s: http.Server) => new Promise<void>(res => (s.listening ? res() : s.once('listening', () => res())));
const closed = (s: http.Server) => new Promise<void>(res => s.close(() => res()));

let board: Board; let boardServer: http.Server; let boardUrl = '';
let shops: http.Server[] = []; let shopPorts: number[] = []; let shopUrl = ''; const shopDir = tmp('shops');
let cityN = 0;
/** A city of its own for each case: rewards pay for a label in a city, so cases never share one. */
const city = () => `Testville ${++cityN} ${Math.random().toString(36).slice(2, 7)}`;

beforeAll(async () => {
  const port = await freePort();
  boardUrl = `http://127.0.0.1:${port}`;
  const started = startBoard({ port, dir: tmp('board'), simulatedBuyers: 12 });
  ({ board, server: boardServer } = started);
  await started.ready;
  shopPorts = [await freePort(), await freePort()];
  shops = startShops({ dir: shopDir, ports: shopPorts, boardUrl, shrugbitUrl: 'http://127.0.0.1:9' });
  await Promise.all(shops.map(listening));
  shopUrl = `http://127.0.0.1:${shopPorts[0]}`; // Maple & Pine
  process.env.SHRUGBIT_DEMO_CHECKOUTS = `127.0.0.1:${shopPorts[0]}`;
}, 60_000);
afterAll(async () => { vi.useRealTimers(); vi.restoreAllMocks(); await Promise.all([boardServer, ...shops].map(closed)); });

/** A person with one wish for a chair in `town`, switched on: its signal is on the board. */
async function person(town: string, wish: { category?: string; kind?: string; details?: string; budget?: number } = {}) {
  const root = tmp('person');
  const w = addWish({ category: wish.category ?? 'Furniture', kind: wish.kind ?? 'Computer chair', details: wish.details ?? 'linen lining, no polyester, adjustable arms', budget: wish.budget ?? 250, tolerance: 10, region: town, weeks: 4 }, root);
  setWishShare(w.id, true, root);
  expect((await publish(boardUrl, root)).sent).toBe(1);
  return { root, wish: w };
}
/** A seller's chair offer in `town` with a reward on it. */
function offer(seller: string, town: string, reward: RewardInput, o: { kind?: string; item?: string; details?: string; price?: number } = {}) {
  return board.offer({ seller, cat: 'furniture', kind: o.kind ?? 'office-chair', region: town, item: o.item ?? `${seller} chair`, details: o.details ?? 'linen lining, no polyester, adjustable arms', price: o.price ?? 200, reward });
}
const demand = (root: string) => JSON.parse(fs.readFileSync(path.join(root, 'demand.json'), 'utf8'));
const egress = (root: string) => readChain<Record<string, unknown>>(sentinelPaths(root).egress);
const spentFile = (port = shopPorts[0]) => { try { return JSON.parse(fs.readFileSync(path.join(shopDir, `seller-maple-pine-spent.json`), 'utf8')) as Record<string, Record<string, unknown>>; } catch { return {}; } };
/** The code pasted at a shop's checkout, on a connection of its own (a shop restarted mid-case must not meet an old one). */
function checkout(code: string, url = shopUrl): Promise<{ status: number; text: string }> {
  const body = new URLSearchParams({ i: '0', code }).toString();
  const u = new URL(`${url}/checkout`);
  return new Promise((resolve, reject) => {
    const r = httpRequest({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', agent: false, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject); r.end(body);
  });
}
/** A claim sent straight to the board, as a client that does not follow the rules might. */
const rawClaim = (body: unknown) => fetch(`${boardUrl}/rewards/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, json: await r.json() as { error?: string; signed?: string } }));
const big = (hex: string) => BigInt(`0x${hex || '0'}`);
function modpow(b: bigint, e: bigint, m: bigint): bigint { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; }
function modinv(a: bigint, m: bigint): bigint { let [o, r] = [((a % m) + m) % m, m]; let [os, s] = [1n, 0n]; while (r !== 0n) { const q = o / r; [o, r] = [r, o - q * r]; [os, s] = [s, os - q * s]; } return ((os % m) + m) % m; }

describe('unlinkable: the seller cannot tie a code to the claim or the signal it came from', () => {
  it('8 people claim one reward and use their codes in another order: no number the signer saw is a code\'s, no field joins a claim to a use, every pairing fits', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20, limit: 50 });
    const r = o.reward!;
    const people = [];
    for (let i = 0; i < 8; i++) people.push(await person(town));
    // What went to the board for each claim, as sent.
    const sent: string[] = [];
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => { if (String(input).endsWith('/rewards/claim')) sent.push(String(init?.body)); return real(input, init); });
    try { for (const p of people) await claimReward(boardUrl, o.id, p.root); } finally { spy.mockRestore(); }
    const codes = people.map(p => revealCode(demand(p.root).rewards[0].serial, p.root).code);
    const coupons = codes.map(c => parseCouponCode(c)!);
    // Used in a shuffled order, as people would, days apart or not.
    const order = [5, 2, 7, 0, 3, 6, 1, 4];
    // The pinned clock moves in steps (about 20 ms), so the first use could carry the very time of the last claim and read as a join
    // (CI, 2026-12-03: "ts joined with at"). The uses come a minute later; a claim's time copied into a use would still be equal.
    vi.setSystemTime(Date.now() + 60_000);
    for (const k of order) expect((await checkout(codes[k])).text).toContain('Code accepted');

    const claims = board.s.claims.filter(c => c.reward === r.id);
    // This test's own codes only: the shop's spent list is shared with other tests, and rewards with the same terms share a tier
    // (gate round 21's order check, 2026-10-29: 9 where 8 were this test's).
    const mine = new Set(coupons.map(c => c.serial));
    const uses = Object.entries(spentFile()).filter(([serial, x]) => x.tier === r.tier && mine.has(serial)).map(([serial, x]) => ({ serial, ...x }));
    expect(claims).toHaveLength(8);
    expect(uses).toHaveLength(8);
    const n = big(r.key.n);
    const e = big(r.key.e);

    // 1. What the signer saw is blinded: each claim carried exactly the reward, the signal's secret and a number, and that number
    //    is no code's hash; no serial ever reached the board, in a request or in its file.
    for (const body of sent) expect(Object.keys(JSON.parse(body)).sort()).toEqual(['blinded', 'claimSecret', 'reward']);
    const boardFile = fs.readFileSync(path.join(path.dirname((board as unknown as { file: string }).file), 'board.json'), 'utf8');
    for (const c of coupons) {
      expect(sent.join('\n')).not.toContain(c.serial);
      expect(boardFile).not.toContain(c.serial);
      for (const k of claims) expect(big(k.blinded)).not.toBe(fdh(couponMessage(c), n));
    }
    // 2. Join on the signature: what the signer returned is never a code's signature.
    for (const k of claims) for (const c of coupons) expect(big(k.signed)).not.toBe(big(c.sig));
    // 3. Join on any field: the seller's claim records against the checkout's records, every field with every field. Equal
    //    values either never occur, or occur for every pair (what all codes of this reward share): never one pair singled out.
    const fields = (x: Record<string, unknown>) => Object.entries(x).map(([k, v]) => [k, typeof v === 'string' && /^[0-9a-f]+$/.test(v) ? big(v).toString(16) : JSON.stringify(v)] as const);
    for (const [ck] of fields(claims[0])) for (const [uk] of fields(uses[0])) {
      const agree = claims.flatMap(c => uses.filter(u => fields(c).find(f => f[0] === ck)![1] === fields(u).find(f => f[0] === uk)![1])).length;
      expect([0, claims.length * uses.length], `${ck} joined with ${uk}`).toContain(agree);
    }
    // ...and no value of one kind of record appears anywhere inside the other, apart from what all of them share.
    const shared = (rows: Array<Record<string, unknown>>) => new Set(fields(rows[0]).filter(([k, v]) => rows.every(x => fields(x).find(f => f[0] === k)![1] === v)).map(([, v]) => v));
    const usesText = JSON.stringify(uses).toLowerCase();
    const claimsText = JSON.stringify(claims).toLowerCase();
    for (const c of claims) for (const [, v] of fields(c)) if (!shared(claims).has(v) && v.length > 6) expect(usesText).not.toContain(v.replace(/^"|"$/g, '').toLowerCase());
    for (const u of uses) for (const [, v] of fields(u)) if (!shared(uses).has(v) && v.length > 6) expect(claimsText).not.toContain(v.replace(/^"|"$/g, '').toLowerCase());
    // 4. Every pairing fits: for each claim i and use j there is a blinding factor that turns code j into claim i's number, so the
    //    signer's records are as consistent with any of the 40,320 orders as with the true one.
    for (const k of claims) for (const c of coupons) {
      const rij = (big(k.signed) * modinv(big(c.sig), n)) % n;
      expect((fdh(couponMessage(c), n) * modpow(rij, e, n)) % n).toBe(big(k.blinded));
    }
    // And the code itself carries nothing about the claim: seller, terms, serial, signature; no secret, fingerprint, cell or ids.
    for (const [i, code] of codes.entries()) {
      const raw = JSON.parse(Buffer.from(code.slice(5), 'base64url').toString('utf8')) as unknown[];
      expect(raw).toHaveLength(7);
      const d = demand(people[i].root);
      for (const secret of [d.signals[0].claimSecret, sha256(d.signals[0].claimSecret), d.signals[0].cell, r.id, o.id, d.wishes[0].id]) expect(JSON.stringify(raw)).not.toContain(secret);
    }
  });
});

describe('one claim per signal', () => {
  it('a signal claims once: the same reward again, the same signal with a new number, or another seller\'s reward, are all refused', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20, limit: 50 });
    const b = offer('Desk & Co', town, { kind: 'percent', value: 10, cap: 15, limit: 50 });
    const p = await person(town);
    await claimReward(boardUrl, a.id, p.root);
    await expect(claimReward(boardUrl, a.id, p.root)).rejects.toThrow(/already have this reward/);
    await expect(claimReward(boardUrl, b.id, p.root)).rejects.toThrow(/already claimed a reward \(one reward per signal\)/);
    // Straight to the board, with the signal's own secret: a fresh blinded number, and another reward.
    const secret = demand(p.root).signals[0].claimSecret;
    const fresh = (rw: typeof a.reward) => blind(couponMessage({ seller: 'x', kind: 'amount', value: 1, cap: 1, expires: rw!.expires, serial: 'ab'.repeat(16) }), rw!.key).blinded;
    for (const rw of [a.reward!, b.reward!]) {
      const res = await rawClaim({ reward: rw.id, claimSecret: secret, blinded: fresh(rw) });
      expect(res.status).toBe(400);
      expect(res.json.error).toMatch(/already claimed a reward \(one per signal\)/);
    }
    expect(board.s.claims.filter(c => c.claimHash === sha256(secret))).toHaveLength(1);
    expect(demand(p.root).rewards).toHaveLength(1);
  });

  it('two clicks at once make one claim, not two', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    const out = await Promise.all([claimReward(boardUrl, a.id, p.root).catch(e => e as Error), claimReward(boardUrl, a.id, p.root).catch(e => e as Error)]);
    expect(out.filter(x => !(x instanceof Error))).toHaveLength(1);
    expect(out.filter(x => x instanceof Error).map(x => (x as Error).message)).toEqual([expect.stringMatching(/already have this reward/)]);
    expect(board.s.claims.filter(c => c.reward === a.reward!.id)).toHaveLength(1);
  });

  it('3 signals a week per verified person: four wishes switched on claim three rewards, no more', async () => {
    const town = city();
    // One seller pays for any furniture wish in town.
    offer('Maple & Pine', town, { kind: 'amount', value: 20, cells: [`furniture/*|${regionSlug(town)}`], limit: 100 });
    const root = tmp('person');
    for (const kind of ['Computer chair', 'Sofa', 'Standing desk', 'Dining table']) setWishShare(addWish({ category: 'Furniture', kind, budget: 300, region: town, weeks: 4 }, root).id, true, root);
    const sent = await publish(boardUrl, root);
    expect(sent.sent).toBe(3);
    expect(sent.skipped).toEqual(['Dining table · Furniture: 3 signals a week is the limit']);
    // One claim a round, at random times (2026-10-30): three rounds, three codes, and the fourth finds nothing.
    for (let i = 0; i < 3; i++) expect((await autoClaim(boardUrl, root)).claimed).toBe(1);
    expect(demand(root).rewards).toHaveLength(3);
    expect((await autoClaim(boardUrl, root)).claimed).toBe(0);
  });
});

describe('what a claim must prove', () => {
  it('a secret that is no signal on the board, the fingerprint instead of the secret, and malformed claims are refused', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    const secret = demand(p.root).signals[0].claimSecret;
    const num = blind(couponMessage({ seller: 'Maple & Pine', kind: 'amount', value: 20, cap: 20, expires: a.reward!.expires, serial: 'cd'.repeat(16) }), a.reward!.key).blinded;
    const cases: Array<[string, unknown, RegExp]> = [
      ['a signal not on the board', { reward: a.reward!.id, claimSecret: 'ef'.repeat(32), blinded: num }, /no signal on this board has that secret/],
      ['the fingerprint the board holds, not the secret', { reward: a.reward!.id, claimSecret: sha256(secret), blinded: num }, /no signal on this board has that secret/],
      ['no secret', { reward: a.reward!.id, blinded: num }, /needs the secret of a signal/],
      ['a secret of the wrong shape', { reward: a.reward!.id, claimSecret: 'not hex', blinded: num }, /needs the secret of a signal/],
      ['no number to sign', { reward: a.reward!.id, claimSecret: secret }, /needs a blinded number/],
      ['a number out of range', { reward: a.reward!.id, claimSecret: secret, blinded: '1' }, /bad blinded message/],
      ['no such reward', { reward: 'rw_0000000000', claimSecret: secret, blinded: num }, /no such reward/],
    ];
    for (const [what, body, why] of cases) {
      const res = await rawClaim(body);
      expect(res.status, what).toBe(400);
      expect(res.json.error, what).toMatch(why);
    }
    // None of them used the signal: its one claim is still there.
    expect(board.s.claims.some(c => c.claimHash === sha256(secret))).toBe(false);
    await claimReward(boardUrl, a.id, p.root);
    expect(demand(p.root).rewards).toHaveLength(1);
  });

  it('a signal for something else, in another city, or from a week before the reward, does not qualify', async () => {
    const town = city();
    const slug = regionSlug(town);
    const chairs = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const sofaPerson = await person(town, { kind: 'Sofa', details: '' });
    await expect(claimReward(boardUrl, chairs.id, sofaPerson.root)).rejects.toThrow(/none of your signals is for what this reward pays for/);
    const elsewhere = await person(city());
    await expect(claimReward(boardUrl, chairs.id, elsewhere.root)).rejects.toThrow(/none of your signals is for what this reward pays for/);
    const num = blind(couponMessage({ seller: 'Maple & Pine', kind: 'amount', value: 20, cap: 20, expires: chairs.reward!.expires, serial: 'ee'.repeat(16) }), chairs.reward!.key).blinded;
    for (const p of [sofaPerson, elsewhere]) {
      const res = await rawClaim({ reward: chairs.reward!.id, claimSecret: demand(p.root).signals[0].claimSecret, blinded: num });
      expect(res.json.error).toMatch(/not for anything this reward pays for/);
    }
    // A signal from last week, for exactly this label and city: before the reward was posted, so it does not qualify.
    const oldSecret = 'aa'.repeat(32);
    const lastWeek = new Date(Date.now() - 7 * 86_400_000);
    board.s.signals.push({ cell: cellId({ cat: 'furniture', kind: 'office-chair', region: slug, band: 250, week: isoWeek(lastWeek) }), claimHash: sha256(oldSecret), tag: 'old', context: 'old', ts: lastWeek.toISOString() });
    expect((await rawClaim({ reward: chairs.reward!.id, claimSecret: oldSecret, blinded: num })).json.error).toMatch(/not for anything this reward pays for/);
    // The category-wide reward takes the sofa wish.
    const any = offer('Desk & Co', town, { kind: 'amount', value: 5, cells: [`furniture/*|${slug}`] });
    expect((await claimReward(boardUrl, any.id, sofaPerson.root)).value).toBe(5);
  });

  it('a seller\'s cap holds: with 2 rewards, the third person is told they are all claimed', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20, limit: 2 });
    const people = [await person(town), await person(town), await person(town)];
    await claimReward(boardUrl, a.id, people[0].root);
    await claimReward(boardUrl, a.id, people[1].root);
    await expect(claimReward(boardUrl, a.id, people[2].root)).rejects.toThrow(/all 2 of these rewards are claimed/);
    expect(board.s.claims.filter(c => c.reward === a.reward!.id)).toHaveLength(2);
    // The third person's signal was not used: it can still claim another reward.
    expect(demand(people[2].root).signals[0].claimedFor).toBeUndefined();
  });
});

describe('the seller\'s checkout', () => {
  it('takes a code once: used again, or twice at the same moment, or after the shop restarts, it is refused', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const [p, q] = [await person(town), await person(town)];
    await claimReward(boardUrl, a.id, p.root);
    await claimReward(boardUrl, a.id, q.root);
    const code = revealCode(demand(p.root).rewards[0].serial, p.root).code;
    const first = await checkout(code);
    expect(first.text).toContain('Code accepted');
    expect(first.text).toContain('-$20.00');
    expect(first.text).toContain('Nothing was paid: this is a demo checkout.');
    const again = await checkout(code);
    expect(again.status).toBe(400);
    expect(again.text).toContain('This code was already used.');
    // Two at once.
    const other = revealCode(demand(q.root).rewards[0].serial, q.root).code;
    const both = await Promise.all([checkout(other), checkout(other)]);
    expect(both.filter(x => x.text.includes('Code accepted'))).toHaveLength(1);
    expect(both.filter(x => x.text.includes('already used'))).toHaveLength(1);
    // After a restart, the spent list is still there.
    await closed(shops[0]);
    await closed(shops[1]);
    shops = startShops({ dir: shopDir, ports: shopPorts, boardUrl, shrugbitUrl: 'http://127.0.0.1:9' });
    await Promise.all(shops.map(listening));
    expect((await checkout(code)).text).toContain('This code was already used.');
  });

  it('asks the board for its keys apart from checkouts: a code whose key it already has is checked with no request at all', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'percent', value: 15, cap: 30 });
    const [p, q] = [await person(town), await person(town)];
    await claimReward(boardUrl, a.id, p.root);
    await claimReward(boardUrl, a.id, q.root);
    expect((await checkout(revealCode(demand(p.root).rewards[0].serial, p.root).code)).text).toContain('Code accepted'); // a new key: asked once
    const asked: string[] = [];
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => { asked.push(String(input)); return real(input, init); });
    try {
      const res = await checkout(revealCode(demand(q.root).rewards[0].serial, q.root).code);
      expect(res.text).toContain('Code accepted');
      expect(res.text).toContain('-$30.00'); // 15% of $640 is $96: the cap of $30 holds
    } finally { spy.mockRestore(); }
    expect(asked.filter(u => u.includes('/rewards/keys'))).toEqual([]);
  });

  it('refuses another seller\'s code, and leaves it unused for that seller', async () => {
    const town = city();
    const a = offer('Desk & Co', town, { kind: 'percent', value: 10, cap: 15 });
    const p = await person(town);
    await claimReward(boardUrl, a.id, p.root);
    const code = revealCode(demand(p.root).rewards[0].serial, p.root).code;
    const res = await checkout(code);
    expect(res.status).toBe(400);
    expect(res.text).toContain('This code is for Desk &amp; Co, not Maple &amp; Pine.');
    expect(Object.keys(spentFile())).not.toContain(parseCouponCode(code)!.serial);
    // It is good at Desk & Co's own checkout (the same check, with Desk & Co's keys).
    expect(checkCode(code, { seller: 'Desk & Co', keys: board.sellerKeys('Desk & Co'), spent: () => false })).toMatchObject({ ok: true });
  });

  it('refuses a forged code: a made-up signature, one changed bit, or a key the forger made under the seller\'s name', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    await claimReward(boardUrl, a.id, p.root);
    const good = parseCouponCode(revealCode(demand(p.root).rewards[0].serial, p.root).code)!;
    const own = rsaKeygen(2048);
    const forgedSig = (() => { const b = blind(couponMessage({ ...good, serial: '12'.repeat(16) }), publicOf(own)); return unblind(signBlinded(b.blinded, own), b.r, publicOf(own)); })();
    const flipped = (big(good.sig) ^ 1n).toString(16);
    for (const [what, c] of [
      ['a made-up signature', { ...good, serial: '34'.repeat(16), sig: 'ab'.repeat(256) }],
      ['one bit changed', { ...good, sig: flipped }],
      ['signed with a key the forger made', { ...good, serial: '12'.repeat(16), sig: forgedSig }],
      ['a good signature on another serial', { ...good, serial: '56'.repeat(16) }],
    ] as Array<[string, Coupon]>) {
      const res = await checkout(couponCode(c));
      expect(res.status, what).toBe(400);
      expect(res.text, what).toContain('signature does not check out');
    }
    expect((await checkout('SBR1-not-a-code')).text).toContain('This code cannot be read.');
    expect((await checkout(couponCode(good))).text).toContain('Code accepted');
  });

  it('refuses a code worth more than it was signed for: edited after signing, or written that way before the seller signed it unread', async () => {
    const town = city();
    const twenty = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    // The same seller also has a $50 reward ending the same day, so a key for $50 exists to be tried.
    offer('Maple & Pine', town, { kind: 'amount', value: 50 }, { item: 'Maple & Pine desk', kind: 'desk' });
    expect(board.sellerKeys('Maple & Pine').some(k => k.value === 50 && k.expires === twenty.reward!.expires)).toBe(true);
    const p = await person(town);
    await claimReward(boardUrl, twenty.id, p.root);
    const good = parseCouponCode(revealCode(demand(p.root).rewards[0].serial, p.root).code)!;
    // Edited after signing.
    for (const v of [200, 50]) {
      const res = await checkout(couponCode({ ...good, value: v, cap: v }));
      expect(res.status, `edited to $${v}`).toBe(400);
      expect(res.text).toMatch(/never issued a code with these terms|signature does not check out/);
    }
    // Written as $500 (and as $50) before signing: the claim is for the $20 reward, and the signer cannot read what it signs.
    const q = await person(town);
    const secret = demand(q.root).signals[0].claimSecret;
    const wish = { seller: 'Maple & Pine', kind: 'amount' as const, value: 500, cap: 500, expires: twenty.reward!.expires, serial: '78'.repeat(16) };
    const b = blind(couponMessage(wish), twenty.reward!.key);
    const res = await rawClaim({ reward: twenty.reward!.id, claimSecret: secret, blinded: b.blinded });
    expect(res.status).toBe(200); // signed, unread
    const inflated: Coupon = { ...wish, sig: unblind(res.json.signed!, b.r, twenty.reward!.key) };
    const at = await checkout(couponCode(inflated));
    expect(at.status).toBe(400);
    expect(at.text).toContain('never issued a code with these terms');
    // As $50, where a $50 key exists: the signature is the $20 key's, so it fails there.
    const r = await person(town);
    const fifty = { ...wish, value: 50, cap: 50, serial: '9a'.repeat(16) };
    const b2 = blind(couponMessage(fifty), twenty.reward!.key);
    const res2 = await rawClaim({ reward: twenty.reward!.id, claimSecret: demand(r.root).signals[0].claimSecret, blinded: b2.blinded });
    const at2 = await checkout(couponCode({ ...fifty, sig: unblind(res2.json.signed!, b2.r, twenty.reward!.key) }));
    expect(at2.text).toContain('signature does not check out');
    expect(Object.keys(spentFile())).not.toContain(wish.serial);
    expect(Object.keys(spentFile())).not.toContain(fifty.serial);
  });

  it('refuses an expired code, and the board refuses a claim once the reward has ended', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20, days: 1 });
    const [p, q] = [await person(town), await person(town)];
    await claimReward(boardUrl, a.id, p.root);
    const code = revealCode(demand(p.root).rewards[0].serial, p.root).code;
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    try {
      vi.setSystemTime(Date.parse(a.reward!.expires) + 60_000);
      const res = await checkout(code);
      expect(res.status).toBe(400);
      expect(res.text).toContain(`This code expired on ${a.reward!.expires.slice(0, 10)}.`);
      const num = blind(couponMessage({ seller: 'Maple & Pine', kind: 'amount', value: 20, cap: 20, expires: a.reward!.expires, serial: 'bc'.repeat(16) }), a.reward!.key).blinded;
      expect((await rawClaim({ reward: a.reward!.id, claimSecret: demand(q.root).signals[0].claimSecret, blinded: num })).json.error).toMatch(/this reward has ended/);
      expect(rewardsView(p.root).rewards[0].ended).toBe(true);
    } finally { vi.useRealTimers(); }
    expect(Object.keys(spentFile())).not.toContain(parseCouponCode(code)!.serial);
  });

  it('checks no code when it cannot get its keys: it refuses, and uses nothing', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    await claimReward(boardUrl, a.id, p.root);
    const code = revealCode(demand(p.root).rewards[0].serial, p.root).code;
    const port = await freePort();
    const [lone, other] = startShops({ dir: tmp('lone-shop'), ports: [port, await freePort()], boardUrl: 'http://127.0.0.1:9', shrugbitUrl: 'http://127.0.0.1:9' });
    await Promise.all([lone, other].map(listening));
    try {
      const res = await checkout(code, `http://127.0.0.1:${port}`);
      expect(res.status).toBe(503);
      expect(res.text).toContain('checks none');
    } finally { await Promise.all([lone, other].map(closed)); }
    expect((await checkout(code)).text).toContain('Code accepted');
  });
});

describe('the person\'s side', () => {
  it('every claim, refused or not, and every code handed out is in the log of what left; claims go to the board and nowhere else', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20, limit: 1 });
    const b = offer('Desk & Co', town, { kind: 'percent', value: 10, cap: 15 });
    const [p, q] = [await person(town), await person(town)];
    const urls: string[] = [];
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => { urls.push(String(input)); return real(input, init); });
    try {
      await claimReward(boardUrl, a.id, p.root);
      await expect(claimReward(boardUrl, a.id, q.root)).rejects.toThrow(/all 1 of these rewards are claimed/);
    } finally { spy.mockRestore(); }
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every(u => u.startsWith(`${boardUrl}/`))).toBe(true);
    revealCode(demand(p.root).rewards[0].serial, p.root);
    revealCode(demand(p.root).rewards[0].serial, p.root);
    const mine = egress(p.root);
    expect(mine.ok).toBe(true);
    const what = mine.entries.map(e => e.data.what);
    expect(what.filter(w => w !== 'read from board')).toEqual(['joined board', 'demand signal', 'reward claim', 'reward code for checkout']);
    const sends = mine.entries.filter(e => e.data.what !== 'read from board');
    expect(sends[2].data).toMatchObject({ board: boardUrl, seller: 'Maple & Pine', revealed: expect.stringContaining('which of your signals qualifies') });
    expect(sends[3].data).toMatchObject({ seller: 'Maple & Pine', revealed: expect.stringContaining('one-time discount code') });
    const theirs = egress(q.root).entries.map(e => e.data);
    expect(theirs.at(-1)).toMatchObject({ what: 'reward claim', seller: 'Maple & Pine', refused: expect.stringMatching(/all 1 of these rewards are claimed/) });
    // The refused claim left q's signal free for another reward.
    expect((await claimReward(boardUrl, b.id, q.root)).seller).toBe('Desk & Co');
  });

  it('automatic claiming: picks the seller whose offer fits the wish over a bigger reward, sends nothing when off or when nothing qualifies', async () => {
    const town = city();
    const slug = regionSlug(town);
    offer('Maple & Pine', town, { kind: 'amount', value: 20 }, { details: 'solid oak, linen lining, no polyester, adjustable arms' });
    offer('Desk & Co', town, { kind: 'percent', value: 10, cap: 15 }, { details: 'polyester mesh back, fixed arms' });
    offer('Big Desk Barn', town, { kind: 'amount', value: 30, cells: [`furniture/*|${slug}`] }, { kind: 'desk', item: 'Standing desk' });
    const p = await person(town);
    const urls: string[] = [];
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => { urls.push(`${init?.method ?? 'GET'} ${String(input)}`); return real(input, init); });
    try {
      // Off: nothing is sent at all.
      setAutoClaim(false, p.root);
      expect(await autoClaim(boardUrl, p.root)).toEqual({ claimed: 0, codes: [] });
      expect(urls).toEqual([]);
      // On: one claim, for Maple & Pine (its chair fits the wish), not the $30 of a seller with nothing that fits.
      setAutoClaim(true, p.root);
      const got = await autoClaim(boardUrl, p.root);
      expect(got.codes).toEqual([expect.objectContaining({ seller: 'Maple & Pine', value: 20 })]);
      expect(urls.filter(u => u.startsWith('POST'))).toEqual([`POST ${boardUrl}/rewards/claim`]);
      // Nothing left to claim: no request at all.
      urls.length = 0;
      expect((await autoClaim(boardUrl, p.root)).claimed).toBe(0);
      expect(urls).toEqual([]);
    } finally { spy.mockRestore(); }
    // A switched-on wish no reward pays for: the offers are read once, and nothing else is sent (no /info, no claim).
    const lone = await person(city());
    urls.length = 0;
    const spy2 = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => { urls.push(`${init?.method ?? 'GET'} ${String(input)}`); return real(input, init); });
    try {
      expect((await autoClaim(boardUrl, lone.root)).claimed).toBe(0);
      expect(urls).toEqual([`GET ${boardUrl}/offers`]);
      const offers = await (await real(`${boardUrl}/offers`)).json();
      urls.length = 0;
      expect((await autoClaim(boardUrl, lone.root, offers)).claimed).toBe(0);
      expect(urls).toEqual([]);
    } finally { spy2.mockRestore(); }
    // A wish switched off is not claimed for automatically, though its signal went out.
    const q = await person(town);
    setWishShare(q.wish.id, false, q.root);
    addWish({ category: 'Furniture', kind: 'Sofa', budget: 100, region: city(), weeks: 2, share: true }, q.root); // keeps the board in reach
    expect((await autoClaim(boardUrl, q.root)).claimed).toBe(0);
    expect(demand(q.root).rewards).toBeUndefined();
    // The offers say where each reward stands for p.
    const m = await matches(boardUrl, p.root);
    expect(m.find(x => x.offer.seller === 'Maple & Pine')?.reward).toBe('yours');
    expect(m.find(x => x.offer.seller === 'Desk & Co')?.reward).toBe('taken');
  });

  it('an answer lost on the way: the claim is sent again with the same number, and one code comes back, not two claims', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    const real = globalThis.fetch;
    let lost = 0;
    const bodies: string[] = [];
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/rewards/claim')) {
        bodies.push(String(init?.body));
        if (!lost++) { await real(input, init); throw new TypeError('fetch failed'); } // the board signed; the answer never came
      }
      return real(input, init);
    });
    try {
      await expect(claimReward(boardUrl, a.id, p.root)).rejects.toThrow(/fetch failed/);
      expect(demand(p.root).pendingClaims).toHaveLength(1);
      expect(rewardsView(p.root)).toMatchObject({ rewards: [], waiting: 1 });
      expect(egress(p.root).entries.at(-1)!.data).toMatchObject({ what: 'reward claim', refused: 'fetch failed' });
      // The next round sends the saved claim first, then finds the reward already taken: it says so.
      await expect(claimReward(boardUrl, a.id, p.root)).rejects.toThrow(/already have this reward/);
    } finally { spy.mockRestore(); }
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toBe(bodies[0]);
    expect(board.s.claims.filter(c => c.reward === a.reward!.id)).toHaveLength(1);
    const d = demand(p.root);
    expect(d.rewards).toHaveLength(1);
    expect(d.pendingClaims).toBeUndefined();
    expect((await checkout(revealCode(d.rewards[0].serial, p.root).code)).text).toContain('Code accepted');
  });

  it('a signature that does not check out is worth nothing: no code is kept, and the signal is not tried again', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const r = await real(input, init);
      if (!String(input).endsWith('/rewards/claim')) return r;
      const j = await r.json() as { signed: string };
      return new Response(JSON.stringify({ ...j, signed: (big(j.signed) + 1n).toString(16) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    try { await expect(claimReward(boardUrl, a.id, p.root)).rejects.toThrow(/did not check out, so no code was kept/); } finally { spy.mockRestore(); }
    expect(demand(p.root).rewards).toBeUndefined();
    expect(demand(p.root).signals[0].claimedFor).toBe(a.reward!.id);
  });

  it('a board\'s reward that is not exactly a reward\'s shape never reaches the page or the signer', async () => {
    const town = city();
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const r = await real(input, init);
      if (!String(input).endsWith('/offers')) return r;
      const list = await r.json() as Array<Record<string, any>>;
      for (const o of list) if (o.id === a.id) o.reward = { ...o.reward, kind: '<img src=x onerror=alert(1)>', key: { n: 'zz', e: '3' } };
      return new Response(JSON.stringify(list), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    try {
      const m = await matches(boardUrl, p.root);
      expect(m.find(x => x.offer.id === a.id)!.offer.reward).toBeUndefined();
      await expect(claimReward(boardUrl, a.id, p.root)).rejects.toThrow(/that offer has no reward/);
    } finally { spy.mockRestore(); }
    // A real key, but too weak to keep anyone from making codes (1024 bits, or exponent 3): no claim is made with it.
    const weak = publicOf(rsaKeygen(1024));
    for (const key of [weak, { ...a.reward!.key, e: '3' }]) {
      const spy3 = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const r = await real(input, init);
        if (!String(input).endsWith('/offers')) return r;
        const list = await r.json() as Array<Record<string, any>>;
        for (const o of list) if (o.id === a.id) o.reward = { ...o.reward, key };
        return new Response(JSON.stringify(list), { status: 200, headers: { 'Content-Type': 'application/json' } });
      });
      try { await expect(claimReward(boardUrl, a.id, p.root)).rejects.toThrow(/that offer has no reward/); } finally { spy3.mockRestore(); }
    }
    expect(board.s.claims.some(c => c.reward === a.reward!.id)).toBe(false);
  });
});

describe('the Wishlist page shows rewards, and the shop\'s checkout takes one', () => {
  it('through the real server: a wish switched on claims Maple & Pine\'s reward, the page lists it, its code takes $20 off at the checkout', async () => {
    const root = tmp('server');
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    process.env.SHRUGBIT_DEMAND_BOARD = boardUrl;
    const { createUiServer } = await import('../src/server.js');
    const ui = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    const post = async (p: string, body: unknown = {}) => { const r = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
    try {
      // The demo's own offers, with Maple & Pine's checkout at the demo shop.
      board.ensureDemoOffers({ checkouts: { 'Maple & Pine': `${shopUrl}/checkout` } });
      const page = await (await fetch(`${base}/wishlist`, { headers: { Accept: 'text/html' } })).text();
      // The card itself, outside the script: its heading, the plain words, and the person's switch with its words.
      const html = page.replace(/<script[\s\S]*?<\/script>/g, '');
      for (const want of ['<div class="card" id="rewards-card">', '<h2>Rewards for your signals</h2>', '<p class="plain">Sellers reward you for your signal: a discount at their own checkout. Shrugbit never touches money.</p>', 'Claim rewards for my switched-on wishes automatically', '<div id="rewards">']) expect(html).toContain(want);
      // The switch is drawn as it is saved: on by default, before any script runs (a page showed it off while it was on).
      expect(html).toContain('<input type="checkbox" id="auto-claim" checked>');
      const scripts = [...page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(x => x[1]);
      for (const s of scripts) expect(() => new Function(s)).not.toThrow();
      // The page's first example: an office chair in Oakland.
      const wish = (await post('/api/wishlist/add', { category: 'Furniture', kind: 'Computer chair', details: 'linen lining, no polyester, adjustable arms', budget: 250, tolerance: 10, region: 'Oakland', weeks: 4 })).json.wish;
      const on = await post('/api/wishlist/share', { id: wish.id, share: true });
      expect(on.status).toBe(200);
      expect(on.json.rewards).toMatchObject({ claimed: 1, codes: [{ seller: 'Maple & Pine', kind: 'amount', value: 20 }] });
      const v = (await post('/api/wishlist/rewards')).json;
      expect(v).toMatchObject({ autoClaim: true, rewards: [{ seller: 'Maple & Pine', kind: 'amount', value: 20, checkout: `${shopUrl}/checkout`, ended: false, shown: null }], bySeller: [{ seller: 'Maple & Pine', codes: 1, dollarsOff: 20 }] });
      expect(v.rewards[0].masked).toMatch(/^SBR1-…/);
      expect(JSON.stringify(v)).not.toMatch(/"sig"|claimSecret/);
      // Each offer says where its reward stands: Maple & Pine's is yours, Desk & Co's went unclaimed (one per signal).
      const m = (await post('/api/wishlist/matches')).json.matches as Array<{ offer: { seller: string; item: string; reward?: unknown }; reward?: string }>;
      expect(m.find(x => x.offer.item === 'Oak office chair')).toMatchObject({ reward: 'yours', offer: { reward: expect.objectContaining({ kind: 'amount', value: 20 }) } });
      expect(m.find(x => x.offer.item === 'Task chair, refurbished')).toMatchObject({ reward: 'taken' });
      // Copy code: the whole code, written to the log the first time.
      const { code, seller, checkout: where } = (await post('/api/wishlist/reward-code', { serial: v.rewards[0].serial })).json;
      expect(seller).toBe('Maple & Pine');
      expect(where).toBe(`${shopUrl}/checkout`);
      expect((await post('/api/wishlist/reward-code', { serial: 'nope' })).status).toBe(400);
      // At the shop's own checkout: the code takes $20 off a made-up order, and nothing is paid.
      const form = await (await fetch(where)).text();
      expect(form).toContain('Reward code from Shrugbit');
      const res = await checkout(code);
      expect(res.text).toContain('Code accepted');
      expect(res.text).toContain('Oak standing desk');
      expect(res.text).toContain('-$20.00');
      expect(res.text).toContain('$620.00');
      expect(res.text).toContain('Nothing was paid: this is a demo checkout.');
      // What left: the signal, the claim and the code handed out, each in the log the Ledger page shows.
      expect(egress(root).entries.map(e => e.data.what).filter(w => w !== 'read from board')).toEqual(['joined board', 'demand signal', 'reward claim', 'reward code for checkout']);
      const ledger = await (await fetch(`${base}/ledger`, { headers: { Accept: 'text/html' } })).text();
      // The line at the top of every page counts them too: it said "Nothing has left this device today" after all of this.
      expect(ledger).toContain('Today: 3 messages to the demand board, 1 reward code shown for checkout.');
      expect(ledger).toContain('reward claim');
      expect(ledger).toContain('reward code for checkout');
      // The switch, off and on again, is the person's.
      expect((await post('/api/wishlist/auto-claim', { on: false })).json).toEqual({ autoClaim: false });
      expect((await post('/api/wishlist/rewards')).json.autoClaim).toBe(false);
      const off = (await (await fetch(`${base}/wishlist`, { headers: { Accept: 'text/html' } })).text()).replace(/<script[\s\S]*?<\/script>/g, '');
      expect(off).toContain('<input type="checkbox" id="auto-claim">');
      // The shop's own page points to its checkout.
      expect(await (await fetch(`${shopUrl}/`)).text()).toContain('href="/checkout"');
    } finally { ui.close(); }
  });
});
