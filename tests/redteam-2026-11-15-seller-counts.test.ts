// Red team 2026-11-15, F2: the counts a seller reads about its own offers were exact and live: how many people said they are
// interested (in the answer to "I'm interested" and on the board's seller page) and how many claimed a reward (in the public
// offers, the seller page and the offer's page). The protocol promises a minimum and noise on every count shown to a seller,
// so a seller watching its offer saw each person arrive. These counts now follow the report's rule: the last finished week
// only, shown only when the noisy count reaches the minimum.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { startBoard, type Board } from '../src/demand/board.js';
import { ringSign } from '../src/demand/ring.js';
import { blind } from '../src/demand/blind.js';
import { K_MIN, SLOTS, cellId, interestContext, interestMessage, isoWeek, previousIsoWeek, sha256 } from '../src/demand/protocol.js';
import { keygen, proveAtLeast, sign, type KeyPair } from '../src/market/zk.js';
import { demoIssuerKeys } from '../src/verify/holder.js';
import { midWeek, pinToMidWeek } from './helpers/mid-week.js';

beforeEach(() => pinToMidWeek());
afterEach(() => { vi.useRealTimers(); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

async function setup() {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const started = startBoard({ port, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-rt1115-seller-')), simulatedBuyers: 0 });
  await started.ready;
  const board: Board = started.board;
  const telco = demoIssuerKeys('telco');
  const people: KeyPair[] = Array.from({ length: 8 }, () => keygen());
  for (const p of people) board.register(p.public, sign(telco.secret, ['demand-register', board.s.id, p.public]));
  const o = board.offer({ seller: 'Count Co', cat: 'furniture', kind: 'sofa', region: 'Oakland', item: 'Linen couch', details: 'linen', price: 95, reward: { kind: 'amount', value: 5, limit: 1000 } });
  const interestOf = (p: KeyPair) => {
    const ring = board.rings().find(r => r.keys.includes(p.public))!;
    const name = keygen();
    return { offerId: o.id, pseudonym: name.public, pop: sign(name.secret, interestMessage(board.s.id, o.id, name.public)), budget: proveAtLeast(120, o.price, 20, [board.s.id, o.id, name.public]),
      ringId: ring.id, sig: ringSign(interestMessage(board.s.id, o.id, name.public), ring.keys, ring.keys.indexOf(p.public), p.secret, interestContext(board.s.id, o.id)) };
  };
  /** Everything a seller can read about the offer: the public offers, the seller page and the offer's own page. */
  const sellerView = async () => {
    const offers = JSON.stringify((await (await fetch(`${url}/offers`)).json() as Array<{ id: string }>).find(x => x.id === o.id));
    const page = (await (await fetch(`${url}/`)).text()).split('<tr>').find(r => r.includes(`/offer/${o.id}"`));
    const own = await (await fetch(`${url}/offer/${o.id}`)).text();
    expect(page, 'the offer has a row on the seller page').toBeTruthy();
    return { offers, page, own };
  };
  /** A reward claim, through the board's own route: a person's signal on the board, and its secret. */
  const claim = (i: number) => {
    const secret = sha256(`claim secret ${i} ${Math.random()}`);
    board.s.signals.push({ cell: cellId({ cat: 'furniture', kind: 'sofa', region: 'oakland', band: 100, week: isoWeek() }), claimHash: sha256(secret), tag: `t${i}${Math.random()}`, context: 'c', ts: new Date().toISOString() });
    return board.claimReward({ reward: o.reward!.id, claimSecret: secret, blinded: blind(`code ${i}`, o.reward!.key).blinded });
  };
  return { url, board, server: started.server as http.Server, people, o, interestOf, sellerView, claim };
}

describe('what a seller reads about its own offer moves only when a week closes', () => {
  it('one interest and one reward claim arriving change nothing a seller can read, and the person is told no count', async () => {
    const v = await setup();
    try {
      const before = await v.sellerView();
      const r = v.board.interest(v.interestOf(v.people[0]));
      expect(r.interested, 'the answer to "I am interested" carries no live count').toBeNull();
      expect(v.claim(1).signed).toMatch(/^[0-9a-f]+$/);
      expect(await v.sellerView()).toEqual(before);
      // A second person, and a second claim: still the same, all week.
      expect(v.board.interest(v.interestOf(v.people[1])).interested).toBeNull();
      v.claim(2);
      expect(await v.sellerView()).toEqual(before);
    } finally { v.server.close(); }
  }, 60_000);

  it('once the week closes, a count under the minimum shows as none; enough people show as a number', async () => {
    const v = await setup();
    try {
      for (const p of v.people.slice(0, 3)) v.board.interest(v.interestOf(p));
      for (let i = 0; i < 3; i++) v.claim(i);
      const wed = midWeek();
      vi.setSystemTime(wed + 7 * 86_400_000);
      const few = await v.sellerView();
      expect(JSON.parse(few.offers!).reward.claimed, 'three claims, under the minimum').toBe(0);
      expect(few.page).toMatch(/too few interested to show/);
      expect(few.page).toMatch(/too few claimed to show/);
      expect(few.own).toMatch(/too few claimed to show/);
      expect(few.page).not.toMatch(/>3</);

      // Many people last week: the board keeps their interest and claims with last week's time, as it would have saved them.
      const last = new Date(wed).toISOString();
      expect(previousIsoWeek()).toBe(isoWeek(new Date(last)));
      for (let i = 0; i < 40; i++) v.board.s.interests.push({ offerId: v.o.id, pseudonym: sha256(`p${i}`), tag: `x${i}`, ts: last });
      for (let i = 0; i < 40 * SLOTS; i++) v.board.s.claims.push({ reward: v.o.reward!.id, tier: v.o.reward!.tier, claimHash: sha256(`c${i}`), blinded: '1', signed: '1', ts: last });
      const many = await v.sellerView();
      const shown = JSON.parse(many.offers!).reward.claimed as number;
      expect(shown).toBeGreaterThanOrEqual(K_MIN * SLOTS);
      expect(many.page).toMatch(/last week: about \d+ interested/);
      expect(many.page).toMatch(/last week: about \d+ claimed/);
      expect(many.own).toMatch(/last week: about \d+ claimed/);
      // This week's arrivals still change nothing.
      v.board.interest(v.interestOf(v.people[5]));
      expect(await v.sellerView()).toEqual(many);
    } finally { v.server.close(); }
  }, 60_000);
});
