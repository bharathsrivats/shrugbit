// The demand pool: anonymous pooled wishes, sellers reading noisy demand for free, offers matched on the buyer's computer,
// and the seller's own page as the only place a purchase happens (Shrugbit moves information, never money, 2026-10-27).
import { describe, it, expect, beforeAll, afterAll, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { ringSign, ringVerify } from '../src/demand/ring.js';
import { blind, publicOf, rsaKeygen, signBlinded, unblind, verifyBlindSig } from '../src/demand/blind.js';
import { startBoard, type Board } from '../src/demand/board.js';
import { activity, addWish, interest, listWishes, matches, publish, setWishShare } from '../src/demand/holder.js';
import { keygen, proveAtLeast, sign, type KeyPair } from '../src/market/zk.js';
import { demoIssuerKeys } from '../src/verify/holder.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { cellId, interestContext, interestMessage, isoWeek, sha256, signalMessage, slotContext } from '../src/demand/protocol.js';

import { pinToMidWeek } from './helpers/mid-week.js';
// The clock stays inside one ISO week (tests/week-pin.test.ts): gate round 44 lost a cell to a week turning mid-test.
beforeEach(() => pinToMidWeek());
afterEach(() => { vi.useRealTimers(); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

describe('the two new signatures', () => {
  it('a ring signature says "one of these people", links the same person in the same slot, and nothing else', () => {
    const people = Array.from({ length: 10 }, () => keygen());
    const ring = people.map(p => p.public);
    const a = ringSign(['m'], ring, 3, people[3].secret, 'ctx1');
    expect(ringVerify(['m'], ring, a, 'ctx1')).toBe(true);
    expect(ringVerify(['m2'], ring, a, 'ctx1')).toBe(false);
    expect(ringVerify(['m'], ring, a, 'ctx2')).toBe(false);
    expect(ringSign(['other'], ring, 3, people[3].secret, 'ctx1').tag).toBe(a.tag);
    expect(ringSign(['m'], ring, 3, people[3].secret, 'ctx2').tag).not.toBe(a.tag);
    expect(ringSign(['m'], ring, 4, people[4].secret, 'ctx1').tag).not.toBe(a.tag);
    expect(() => ringSign(['m'], ring, 3, people[4].secret, 'ctx1')).toThrow();
  });

  it('a blind signature verifies, and the signer only ever saw a blinded number', () => {
    const k = rsaKeygen(1024);
    const b = blind('coupon|x|25|serial', publicOf(k));
    const s = unblind(signBlinded(b.blinded, k), b.r, publicOf(k));
    expect(verifyBlindSig('coupon|x|25|serial', s, publicOf(k))).toBe(true);
    expect(verifyBlindSig('coupon|x|500|serial', s, publicOf(k))).toBe(false);
    expect(b.blinded).not.toContain('serial');
  });
  it('the board signs through OpenSSL, matching the textbook formula, for new keys and for keys saved without p and q', () => {
    const k = rsaKeygen(1024);
    expect(k.p && k.q).toBeTruthy();
    const old = { n: k.n, e: k.e, d: k.d };
    const pow = (b: bigint, e: bigint, m: bigint) => { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; };
    for (let i = 0; i < 5; i++) {
      const b = blind(`coupon|${i}`, publicOf(k));
      const textbook = pow(BigInt(`0x${b.blinded}`), BigInt(`0x${k.d}`), BigInt(`0x${k.n}`)).toString(16);
      expect(signBlinded(b.blinded, k)).toBe(textbook);
      expect(signBlinded(b.blinded, old)).toBe(textbook);
      expect(verifyBlindSig(`coupon|${i}`, unblind(signBlinded(b.blinded, old), b.r, publicOf(k)), publicOf(k))).toBe(true);
    }
    expect(() => signBlinded('1', k)).toThrow();
    expect(() => signBlinded(k.n, k)).toThrow();
  });
});

describe('a wish, from your computer to the seller\'s own page', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-board-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-buyer-'));
  let server: http.Server; let board: Board; let url = '';
  let extra: KeyPair[] = [];
  beforeAll(async () => {
    const port = await freePort();
    url = `http://127.0.0.1:${port}`;
    const started = startBoard({ port, dir, simulatedBuyers: 40 });
    ({ server, board } = started);
    await started.ready;
    // Enough simulated couch demand in Oakland to pass the crowd minimum. Since 2026-11-15 the minimum is decided on the noisy count,
    // so 17 signals (15 needed) were hidden about one week in four; 41 are shown in all but about 1 in 10,000.
    const telco = demoIssuerKeys('telco');
    extra = Array.from({ length: 40 }, () => keygen());
    for (const p of extra) board.register(p.public, sign(telco.secret, ['demand-register', board.s.id, p.public]));
    const week = isoWeek();
    for (const p of extra) {
      const ring = board.rings().find(r => r.keys.includes(p.public))!;
      const cell = cellId({ cat: 'furniture', kind: 'sofa', region: 'oakland', band: 100, week });
      const claimHash = sha256(p.secret);
      board.signal({ cell, claimHash, ringId: ring.id, week, slot: 0, sig: ringSign(signalMessage(board.s.id, cell, claimHash, ring.id), ring.keys, ring.keys.indexOf(p.public), p.secret, slotContext(board.s.id, week, 0)) }, true);
    }
  }, 60_000);
  afterAll(() => { vi.useRealTimers(); server.close(); });

  it('nothing leaves, not even a hello to the board, until you switch the wish on', async () => {
    // Your own words and details (and an exact budget of $97): none of it may ever reach the board.
    const w = addWish({ category: 'Furniture', kind: 'couch', details: 'grey, for the den, PLANTED-DETAIL-TEXT, no leather', budget: 97, tolerance: 0, region: 'Oakland', weeks: 4 }, root);
    expect(w).toMatchObject({ cat: 'furniture', kind: 'sofa', label: 'Furniture › Sofas and couches', exact: true, minPrice: 97, maxPrice: 97 });
    const before = board.s.signals.length;
    const keys = board.s.keys.length;
    const spy = vi.spyOn(globalThis, 'fetch');
    expect((await publish(url, root)).sent).toBe(0);
    expect(await matches(url, root)).toEqual([]);
    expect(spy.mock.calls.filter(c => String(c[0]).startsWith(url))).toHaveLength(0);
    spy.mockRestore();
    expect(board.s.signals.length).toBe(before);
    expect(board.s.keys.length).toBe(keys);
    setWishShare(w.id, true, root);
    expect((await publish(url, root)).sent).toBe(1);
    expect((await publish(url, root)).sent).toBe(0); // once a week per wish
    expect(board.s.signals.length).toBe(before + 1);
  });

  it('a seller sees last week\'s demand, free: noisy counts, hidden under 5; no fee, no credit, nothing owed to anyone', async () => {
    // A week later: the week the wish was sent is finished, and only now is its report shown (weekly release, 2026-10-10;
    // until then the report was live). The rest of this journey happens in that next week.
    const next = new Date(Date.now() + 7 * 86_400_000);
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(next);
    const r = board.report('furniture', 'sofa', 'Oakland');
    const band100 = r.rows.find(x => x.band === 100)!;
    expect(band100.count).not.toBeNull();
    expect(r.rows.find(x => x.band === 5000)!.count).toBeNull(); // too few: hidden
    expect(JSON.stringify(r)).not.toMatch(/Cents|paid|fee|simulated/);
    expect(JSON.stringify(board.s)).not.toMatch(/credits|couponKeys|spent|sellers|sales/);
    expect(fs.existsSync(path.join(root, 'ledger.jsonl'))).toBe(false);
  });

  it('an offer that fits is found on your computer; you say you are interested without saying who you are or your budget', async () => {
    const o = board.offer({ seller: 'Oakland Furniture Co', cat: 'furniture', kind: 'sofa', region: 'Oakland', item: 'Linen couch, like new', details: 'grey linen, oak legs', price: 95 });
    board.offer({ seller: 'Pricey Place', cat: 'furniture', kind: 'sofa', region: 'Oakland', item: 'Leather couch', price: 400 });
    const m = await matches(url, root);
    expect(m.map(x => x.offer.id)).toEqual([o.id]); // the $400 couch is over your budget and never shown
    expect(m[0].fit).toMatchObject({ verdict: 'check', met: ['grey'] });
    // No live count comes back (2026-11-15): a seller reads interest only for a finished week, and only from K_MIN people.
    expect((await interest(url, o.id, root)).interested).toBeNull();
    await expect(interest(url, o.id, root)).rejects.toThrow(/already/);
    const rec = board.s.interests.find(x => x.offerId === o.id)!;
    expect(rec.pseudonym).toMatch(/^[0-9a-f]{64}$/);
  });

  it('buying happens on the seller\'s own page: the offer links there, and the board runs no checkout', async () => {
    const o = board.activeOffers().find(x => x.price === 95)!;
    const m = (await matches(url, root)).find(x => x.offer.id === o.id)!;
    expect(m.interested).toBe(true);
    expect(m.offer.url).toBe(`${url}/offer/${o.id}`);
    const page = await fetch(m.offer.url);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Oakland Furniture Co');
    expect(html).toContain('$95');
    expect(html).not.toMatch(/cashback|coupon|Shrugbit (holds|takes a)/i);
    // The checkout, credit and coupon routes are gone, and nothing about money is kept on this computer.
    for (const p of ['/buy', '/credit', '/claim']) expect((await fetch(`${url}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(404);
    const mine = JSON.parse(fs.readFileSync(path.join(root, 'demand.json'), 'utf8'));
    expect(Object.keys(mine).sort()).toEqual(['boards', 'interests', 'master', 'signals', 'v', 'wishes']);
    expect(activity(root)).toMatchObject({ interests: 1, slots: 3 });
  });

  it('the board never learned your words, your details, your exact budget or your identity; your egress log says what left', () => {
    const stored = fs.readFileSync(path.join(dir, 'board.json'), 'utf8');
    expect(stored).not.toContain('PLANTED-DETAIL-TEXT');
    expect(stored).not.toMatch(/"couch|den|no leather/);
    expect(stored).not.toContain('"97"');
    expect(stored).not.toMatch(/maxPrice/);
    const chain = readChain(sentinelPaths(root).egress);
    expect(chain.ok).toBe(true);
    expect(chain.entries.map(e => (e.data as { what: string }).what).filter(w => w !== 'read from board')).toEqual(['joined board', 'demand signal', 'anonymous interest']);
    expect(JSON.stringify(chain.entries)).not.toMatch(/paidCents|coupon|cashback/);
    expect(chain.entries.every(e => e.type === 'demand' && !('refused' in (e.data as object)))).toBe(true);
  });

  it('one person cannot pose as more interest: a second "interested" under a fresh name is refused', () => {
    const o = board.activeOffers().find(x => x.price === 95)!;
    const p = extra[0];
    const ring = board.rings().find(r => r.keys.includes(p.public))!;
    const body = () => {
      const name = keygen();
      return { offerId: o.id, pseudonym: name.public, pop: sign(name.secret, interestMessage(board.s.id, o.id, name.public)), budget: proveAtLeast(120, o.price, 20, [board.s.id, o.id, name.public]),
        ringId: ring.id, sig: ringSign(interestMessage(board.s.id, o.id, name.public), ring.keys, ring.keys.indexOf(p.public), p.secret, interestContext(board.s.id, o.id)) };
    };
    expect(board.interest(body()).interested).toBeNull();
    expect(board.s.interests.filter(x => x.offerId === o.id).length).toBe(2);
    expect(() => board.interest(body())).toThrow(/already said/);
  });

  it('two clicks at once send one interest, not two, and a wish added mid-request survives', async () => {
    const o2 = board.offer({ seller: 'Oakland Furniture Co', cat: 'furniture', kind: 'sofa', region: 'Oakland', item: 'Linen loveseat', details: 'grey linen', price: 90 });
    const outcomes = await Promise.all([interest(url, o2.id, root).catch(e => e as Error), interest(url, o2.id, root).catch(e => e as Error), Promise.resolve(addWish({ category: 'Furniture', kind: 'desk', details: 'MID-REQUEST wish', budget: 200, region: 'Oakland', weeks: 1 }, root))]);
    expect(outcomes.slice(0, 2).filter(x => !(x instanceof Error))).toHaveLength(1);
    expect(outcomes.slice(0, 2).filter(x => x instanceof Error).map(x => (x as Error).message)).toEqual([expect.stringMatching(/already/)]);
    expect(board.s.interests.filter(x => x.offerId === o2.id)).toHaveLength(1);
    expect(listWishes(root).some(x => x.details === 'MID-REQUEST wish')).toBe(true);
    const chain = readChain(sentinelPaths(root).egress);
    expect(chain.ok).toBe(true);
    expect(chain.entries.at(-1)!.data).toMatchObject({ what: 'anonymous interest', offerId: o2.id });
  });

  it('the seller page script parses; a syntax error silently turns both seller forms into page reloads', async () => {
    const html = await (await fetch(`${url}/`)).text();
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    expect(scripts).toHaveLength(1);
    expect(() => new Function(scripts[0])).not.toThrow();
  });

  it('the simulated crowd signals once a week; its demo-only keys stay in a private file', async () => {
    // This journey is now in the week after the wish (see above): the crowd's first call there signals for that week once.
    await board.seedSimulated(12);
    const before = board.s.signals.length;
    expect(await board.seedSimulated(12)).toBe(0);
    expect(board.s.signals.length).toBe(before);
    expect(fs.statSync(path.join(dir, 'sim.json')).mode & 0o777).toBe(0o600);
  });

  it('forged, replayed and out-of-week signals are refused', () => {
    const p = keygen();
    const week = isoWeek();
    const ring = board.rings()[0];
    const cell = cellId({ cat: 'furniture', kind: 'desk', region: 'oakland', band: 250, week });
    const outsider = () => ringSign(signalMessage(board.s.id, cell, sha256('x'), ring.id), [...ring.keys.slice(0, 5), p.public], 5, p.secret, slotContext(board.s.id, week, 0));
    expect(() => board.signal({ cell, claimHash: sha256('x'), ringId: ring.id, week, slot: 0, sig: outsider() })).toThrow(/not valid/);
    expect(() => board.signal({ cell: cell.replace(week, '2020-W01'), claimHash: sha256('x'), ringId: ring.id, week: '2020-W01', slot: 0, sig: outsider() })).toThrow(/current week/);
    expect(() => board.signal({ cell, claimHash: sha256('x'), ringId: ring.id, week, slot: 9, sig: outsider() })).toThrow(/slot/);
  });
});

describe('a demo board starts fast', () => {
  it('40 simulated buyers are in within 5 seconds, and the board answers meanwhile', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-board-fast-'));
    const port = await freePort();
    const t0 = performance.now();
    const { server, board, ready } = startBoard({ port, dir, simulatedBuyers: 40 });
    expect((await fetch(`http://127.0.0.1:${port}/info`)).ok).toBe(true);
    expect(await ready).toBeGreaterThanOrEqual(40);
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(board.s.keys.length).toBe(40);
    server.close();
  });
});

describe('fail closed on a board too small to hide you', () => {
  it('sends nothing when fewer than 8 verified people could have sent it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-board-small-'));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-buyer-small-'));
    const port = await freePort();
    const { server, board, ready } = startBoard({ port, dir, simulatedBuyers: 3 });
    await ready;
    addWish({ category: 'Bikes', kind: 'road bike', budget: 400, region: 'Portland', weeks: 2, share: true }, root);
    const before = board.s.signals.length;
    await expect(publish(`http://127.0.0.1:${port}`, root)).rejects.toThrow(/hide you/);
    expect(board.s.signals.length).toBe(before);
    expect(board.s.keys.length).toBe(3); // it did not even join
    // Its reads of the board's public lists are on the record; nothing about the person is.
    expect(fs.existsSync(sentinelPaths(root).egress) ? readChain<{ what: string }>(sentinelPaths(root).egress).entries.filter(e => e.data.what !== 'read from board').length : 0).toBe(0);
    server.close();
  });
});
