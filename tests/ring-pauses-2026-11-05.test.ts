// Release gate round 33 (2026-11-05) failed on one check: "one board answer must not freeze the vault for a second" measured
// 1,224 ms. The cause, measured: a ring signature is four point multiplications per key, up to 256 for a full ring of 64, and both
// the person's Shrugbit (signing) and the board (checking) did them in one go on the one thread that serves everything else. The fix
// runs the same math in pieces with a pause every 8 keys. These tests hold the three things that fix must keep:
//   1. the pieces really let other work run, and the signatures are the same kind (each side checks the other's);
//   2. neither the person's Shrugbit nor the board's network path signs or checks a ring in one go any more;
//   3. a pause cannot let two copies of one signal (or one "I'm interested") both through: the board asks again before saving.
import { describe, it, expect, beforeAll, afterAll, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';

const flags = vi.hoisted(() => ({ forbidOneGo: false }));
vi.mock('../src/demand/ring.js', async importOriginal => {
  const real = await importOriginal<typeof import('../src/demand/ring.js')>();
  return {
    ...real,
    ringSign: (...a: Parameters<typeof real.ringSign>) => { if (flags.forbidOneGo) throw new Error('a ring was signed in one go'); return real.ringSign(...a); },
    ringVerify: (...a: Parameters<typeof real.ringVerify>) => { if (flags.forbidOneGo) throw new Error('a ring was checked in one go'); return real.ringVerify(...a); },
  };
});

import { ringSign, ringSignPaused, ringVerify, ringVerifyPaused } from '../src/demand/ring.js';
import { startBoard, type Board } from '../src/demand/board.js';
import { addWish, interest, publish, setWishShare } from '../src/demand/holder.js';
import { keygen, proveAtLeast, sign, type KeyPair } from '../src/market/zk.js';
import { demoIssuerKeys } from '../src/verify/holder.js';
import { cellId, interestContext, interestMessage, isoWeek, sha256, signalMessage, slotContext } from '../src/demand/protocol.js';

import { pinToMidWeek } from './helpers/mid-week.js';
// The clock stays inside one ISO week (tests/week-pin.test.ts): gate round 44 lost a cell to a week turning mid-test.
beforeEach(() => pinToMidWeek());
afterEach(() => { vi.useRealTimers(); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const tmp = (t: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-ringpause-${t}-`));

/** Counts how many times other work got a turn while `work` ran. */
async function turnsDuring<T>(work: () => Promise<T>): Promise<{ value: T; turns: number }> {
  let turns = 0; let on = true;
  const spin = () => { if (!on) return; turns++; setImmediate(spin); };
  setImmediate(spin);
  const value = await work();
  on = false;
  return { value, turns };
}

describe('ring signatures in pieces (round 33, 2026-11-05)', () => {
  const people = Array.from({ length: 64 }, () => keygen());
  const ring = people.map(p => p.public).sort();
  const me = people[17];
  const at = ring.indexOf(me.public);

  it('a full ring of 64 is signed and checked with other work running in between, and the signatures are the same kind', async () => {
    const signed = await turnsDuring(() => ringSignPaused(['hello'], ring, at, me.secret, 'ctx'));
    const checked = await turnsDuring(() => ringVerifyPaused(['hello'], ring, signed.value, 'ctx'));
    console.log(`[evidence ring-pauses] signing 64 keys gave other work ${signed.turns} turns; checking gave ${checked.turns}`);
    expect(signed.turns, 'signing 64 keys: 63 steps, a pause every 8').toBeGreaterThanOrEqual(7);
    expect(checked.turns, 'checking 64 keys: 64 steps, a pause every 8').toBeGreaterThanOrEqual(8);
    expect(checked.value).toBe(true);
    // Each way checks the other's: one construction, two ways to run it.
    expect(ringVerify(['hello'], ring, signed.value, 'ctx')).toBe(true);
    expect(await ringVerifyPaused(['hello'], ring, ringSign(['hello'], ring, at, me.secret, 'ctx'), 'ctx')).toBe(true);
    // And still refuses what it refused: another message, another context, a key swapped out of the ring.
    expect(await ringVerifyPaused(['hullo'], ring, signed.value, 'ctx')).toBe(false);
    expect(await ringVerifyPaused(['hello'], ring, signed.value, 'other')).toBe(false);
    const swapped = [...ring]; swapped[(at + 1) % 64] = keygen().public;
    expect(await ringVerifyPaused(['hello'], swapped.sort(), signed.value, 'ctx')).toBe(false);
    // The linking tag is the same both ways, so one person is still one person per context.
    expect(signed.value.tag).toBe(ringSign(['other message'], ring, at, me.secret, 'ctx').tag);
  });

  it('refuses the same bad inputs as before, without throwing', async () => {
    await expect(ringSignPaused(['m'], [ring[0]], 0, people[0].secret, 'c')).rejects.toThrow(/2 to 256/);
    await expect(ringSignPaused(['m'], ring, at, people[0].secret === me.secret ? people[1].secret : people[0].secret, 'c')).rejects.toThrow(/does not match/);
    expect(await ringVerifyPaused(['m'], ring, { c0: 'zz', r: [], tag: 'zz' }, 'c')).toBe(false);
  });
});

describe('the person\'s Shrugbit and the board never sign or check a ring in one go', () => {
  let server: http.Server; let board: Board; let url = '';
  const extra: KeyPair[] = [];
  beforeAll(async () => {
    const port = await freePort();
    url = `http://127.0.0.1:${port}`;
    const started = startBoard({ port, dir: tmp('board'), id: url, simulatedBuyers: 12 });
    ({ server, board } = started);
    await started.ready;
    // A full ring: 63 other verified people, so the person's own key is the 64th.
    const telco = demoIssuerKeys('telco');
    for (let i = 0; i < 63; i++) { const p = keygen(); extra.push(p); board.register(p.public, sign(telco.secret, ['demand-register', board.s.id, p.public])); }
  }, 120_000);
  afterAll(() => { flags.forbidOneGo = false; server.close(); });

  it('a signal and an "I\'m interested" go through end to end with signing and checking in one go forbidden', async () => {
    const root = tmp('person');
    const w = addWish({ category: 'Furniture', kind: 'Computer chair', details: 'mesh back', budget: 250, tolerance: 10, region: 'Oakland', weeks: 4 }, root);
    setWishShare(w.id, true, root);
    const o = board.offer({ seller: 'Pause & Co', cat: 'furniture', kind: 'office-chair', region: 'oakland', item: 'Pause chair', details: 'mesh back', price: 200 });
    flags.forbidOneGo = true;
    try {
      expect((await publish(url, root)).sent).toBe(1);
      // No live count comes back (2026-11-15); the board kept the one interest.
      expect((await interest(url, o.id, root)).interested).toBeNull();
      expect(board.s.interests.filter(x => x.offerId === o.id).length).toBe(1);
    } finally { flags.forbidOneGo = false; }
    const myRing = board.rings().find(r => r.keys.length === 64);
    expect(myRing, 'the person signed in a full ring of 64').toBeTruthy();
  }, 60_000);

  it('two copies of one signal checked at the same time: the board keeps one and refuses the other', async () => {
    const p = extra[5];
    const r = board.rings().find(x => x.keys.includes(p.public))!;
    const week = isoWeek();
    const cell = cellId({ cat: 'furniture', kind: 'office-chair', region: 'oakland', band: 250, week });
    // Two signals from one person for one slot: different claims, the same linking tag.
    const copy = (claim: string) => {
      const claimHash = sha256(claim);
      return { cell, claimHash, ringId: r.id, week, slot: 1, sig: ringSign(signalMessage(board.s.id, cell, claimHash, r.id), r.keys, r.keys.indexOf(p.public), p.secret, slotContext(board.s.id, week, 1)) };
    };
    const a = copy('first'); const b = copy('second');
    expect(a.sig.tag).toBe(b.sig.tag);
    const before = board.s.signals.length;
    const got = await Promise.allSettled([board.signalPaused(a), board.signalPaused(b)]);
    expect(got.map(x => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(String((got.find(x => x.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/already used that slot/);
    expect(board.s.signals.length - before).toBe(1);
  });

  it('two "I\'m interested" from one person under two fresh names, checked at the same time: the board counts one', async () => {
    const o = board.offer({ seller: 'Twice Ltd', cat: 'furniture', kind: 'office-chair', region: 'oakland', item: 'Twice chair', details: 'x', price: 120 });
    const p = extra[9];
    const r = board.rings().find(x => x.keys.includes(p.public))!;
    const body = () => {
      const name = keygen();
      return { offerId: o.id, pseudonym: name.public, pop: sign(name.secret, interestMessage(board.s.id, o.id, name.public)), budget: proveAtLeast(150, o.price, 20, [board.s.id, o.id, name.public]),
        ringId: r.id, sig: ringSign(interestMessage(board.s.id, o.id, name.public), r.keys, r.keys.indexOf(p.public), p.secret, interestContext(board.s.id, o.id)) };
    };
    const got = await Promise.allSettled([board.interestPaused(body()), board.interestPaused(body())]);
    expect(got.map(x => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(String((got.find(x => x.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/already said/);
    expect(board.s.interests.filter(x => x.offerId === o.id).length).toBe(1);
  });
});
