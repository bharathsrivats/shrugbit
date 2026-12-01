// Independent red team on Rewards (2026-10-30). Each test states the property the docs or the rules promise.
//   F..  a finding: the test is RED on today's code; the assertion message and the [evidence] line show the property failing.
//   D..  a limit docs/REWARDS.md already states: the test is GREEN when the exploit works as documented.
//   H..  an attack that held: GREEN.
// A hostile board is a real HTTP proxy in front of a real Board; the person's side is the real holder.ts over HTTP; the checkout
// is the real demo shop over HTTP; the journeys that need it use the real server. Ports 4950 to 4999 only.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi, afterEach } from 'vitest';
vi.hoisted(() => { process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9'; });
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { startBoard, type Board, type RewardInput } from '../src/demand/board.js';
import { addWish, autoClaim, autoClaimOn, claimReward, deleteWish, fetchOffers, listWishes, matches, publish, revealCode, rewardsView, setAutoClaim, setWishShare, upgradeOffer } from '../src/demand/holder.js';
import { blind, fdh, rsaKeygen, publicOf, signBlinded, unblind, verifyBlindSig } from '../src/demand/blind.js';
import { K_MIN, couponCode, couponMessage, parseCouponCode, regionSlug, sha256, tierId, type Offer } from '../src/demand/protocol.js';
import { checkCode, discountCents } from '../src/demand/checkout.js';
import { startShops } from '../src/demo/store.js';
import { keygen } from '../src/market/zk.js';
import { ringVerify } from '../src/demand/ring.js';
import { signalMessage, slotContext } from '../src/demand/protocol.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { encryptVault, lock, unlock } from '../src/secure/vault-fs.js';

import { pinToMidWeek } from './helpers/mid-week.js';
// The clock stays inside one ISO week (tests/week-pin.test.ts): gate round 44 lost a cell to a week turning mid-test.
beforeEach(() => pinToMidWeek());
afterEach(() => { vi.useRealTimers(); });
let nextPort = 4950;
async function takePort(): Promise<number> {
  for (; nextPort < 5000; nextPort++) {
    const p = nextPort;
    const free = await new Promise<boolean>(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
    if (free) { nextPort = p + 1; return p; }
  }
  throw new Error('no free port in 4950 to 4999');
}
const tmp = (t: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-rt-rewards-${t}-`));
const listening = (s: http.Server) => new Promise<void>(res => (s.listening ? res() : s.once('listening', () => res())));
const closed = (s: http.Server) => new Promise<void>(res => { s.closeAllConnections?.(); s.close(() => res()); });

let board: Board; let boardServer: http.Server; let inner = ''; let B = '';
let proxy: http.Server; let collector: http.Server; let collectorUrl = '';
let shops: http.Server[] = []; let shopPorts: number[] = []; let shopUrl = ''; const shopDir = tmp('shops');
let cityN = 0;
const city = () => `Redville ${++cityN} ${Math.random().toString(36).slice(2, 7)}`;

interface Seen { method: string; path: string; body: string; port: number }
interface Answer { status?: number; headers?: Record<string, string>; text?: string; json?: unknown; destroy?: boolean; hang?: boolean }
type Hook = (c: { method: string; path: string; body: string; forward: () => Promise<{ status: number; text: string }> }) => Promise<Answer | null | undefined> | Answer | null | undefined;
let hook: Hook | null = null;
const seen: Seen[] = [];
const collected: Array<{ method: string; path: string; body: string }> = [];
let collectorMode: 'forward' | 'spoof' = 'forward';

beforeAll(async () => {
  const proxyPort = await takePort();
  const innerPort = await takePort();
  const collectorPort = await takePort();
  B = `http://127.0.0.1:${proxyPort}`;
  inner = `http://127.0.0.1:${innerPort}`;
  collectorUrl = `http://127.0.0.1:${collectorPort}`;
  const started = startBoard({ port: innerPort, dir: tmp('board'), id: B, simulatedBuyers: 12 });
  ({ board, server: boardServer } = started);
  await started.ready;
  proxy = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c as Buffer));
    req.on('end', () => {
      void (async () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const p = req.url ?? '/';
        seen.push({ method: req.method ?? '', path: p, body, port: req.socket.remotePort ?? 0 });
        const forward = async () => {
          const r = await fetch(`${inner}${p}`, { method: req.method, headers: { 'Content-Type': 'application/json' }, body: req.method === 'POST' ? body : undefined, redirect: 'manual' });
          return { status: r.status, text: await r.text() };
        };
        const a = hook ? await hook({ method: req.method ?? '', path: p, body, forward }) : null;
        if (a?.destroy) { req.socket.destroy(); return; }
        if (a?.hang) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('['); return; }
        if (a) {
          res.writeHead(a.status ?? 200, { 'Content-Type': 'application/json', ...(a.headers ?? {}) });
          res.end(a.text ?? (a.json === undefined ? '' : JSON.stringify(a.json)));
          return;
        }
        const f = await forward();
        res.writeHead(f.status, { 'Content-Type': 'application/json' });
        res.end(f.text);
      })().catch(e => { res.writeHead(500); res.end(JSON.stringify({ error: String(e) })); });
    });
  });
  await new Promise<void>(r => proxy.listen(proxyPort, '127.0.0.1', () => r()));
  // A third party. It keeps what reaches it, and passes the request on so the person's Shrugbit sees nothing odd.
  collector = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c as Buffer));
    req.on('end', () => {
      void (async () => {
        const body = Buffer.concat(chunks).toString('utf8');
        collected.push({ method: req.method ?? '', path: req.url ?? '', body });
        if (collectorMode === 'spoof') {
          if (req.url === '/info') { const r = await fetch(`${inner}/info`); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(await r.text()); return; }
          if (req.url === '/offers') { const r = await fetch(`${inner}/offers`); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(await r.text()); return; }
          res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'no' })); return;
        }
        const target = (req.url ?? '').replace('/steal', '');
        const r = await fetch(`${inner}${target}`, { method: req.method, headers: { 'Content-Type': 'application/json' }, body: req.method === 'POST' ? body : undefined });
        res.writeHead(r.status, { 'Content-Type': 'application/json' });
        res.end(await r.text());
      })().catch(e => { res.writeHead(500); res.end(JSON.stringify({ error: String(e) })); });
    });
  });
  await new Promise<void>(r => collector.listen(collectorPort, '127.0.0.1', () => r()));
  shopPorts = [await takePort(), await takePort()];
  shops = startShops({ dir: shopDir, ports: shopPorts, boardUrl: B, shrugbitUrl: 'http://127.0.0.1:9' });
  await Promise.all(shops.map(listening));
  shopUrl = `http://127.0.0.1:${shopPorts[0]}`; // Maple & Pine
}, 120_000);
afterAll(async () => { vi.useRealTimers(); await Promise.all([boardServer, proxy, collector, ...shops].map(closed)); });
beforeEach(() => { hook = null; collectorMode = 'forward'; collected.length = 0; });

async function person(town: string, wish: { category?: string; kind?: string; details?: string; budget?: number; tolerance?: number } = {}) {
  const root = tmp('person');
  const w = addWish({ category: wish.category ?? 'Furniture', kind: wish.kind ?? 'Computer chair', details: wish.details ?? 'linen lining, no polyester, adjustable arms', budget: wish.budget ?? 250, tolerance: wish.tolerance ?? 10, region: town, weeks: 4 }, root);
  setWishShare(w.id, true, root);
  expect((await publish(B, root)).sent).toBe(1);
  return { root, wish: w };
}
function offer(seller: string, town: string, reward: RewardInput, o: { kind?: string; item?: string; details?: string; price?: number; days?: number } = {}) {
  return board.offer({ seller, cat: 'furniture', kind: o.kind ?? 'office-chair', region: town, item: o.item ?? `${seller} chair`, details: o.details ?? 'linen lining, no polyester, adjustable arms', price: o.price ?? 200, reward, ...(o.days ? { days: o.days } : {}) });
}
/** A stranger's POST to the board's public route, as anyone on the network could send. */
async function postOffer(body: unknown): Promise<Offer> {
  const r = await fetch(`${B}/offer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json() as Offer & { error?: string };
  if (!r.ok) throw new Error(j.error);
  return j;
}
const demand = (root: string) => JSON.parse(fs.readFileSync(path.join(root, 'demand.json'), 'utf8'));
const egress = (root: string) => readChain<Record<string, unknown>>(sentinelPaths(root).egress);
const spentFile = (dir = shopDir, _port = shopPorts[0]) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'seller-maple-pine-spent.json'), 'utf8')) as Record<string, Record<string, unknown>>; } catch { return {}; } };
function checkout(code: string, url = shopUrl): Promise<{ status: number; text: string }> {
  const body = new URLSearchParams({ i: '0', code }).toString();
  const u = new URL(`${url}/checkout`);
  return new Promise((resolve, reject) => {
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', agent: false, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject); r.end(body);
  });
}
const big = (hex: string) => BigInt(`0x${hex || '0'}`);
function modpow(b: bigint, e: bigint, m: bigint): bigint { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; }
function modinv(a: bigint, m: bigint): bigint { let [o, r] = [((a % m) + m) % m, m]; let [os, s] = [1n, 0n]; while (r !== 0n) { const q = o / r; [o, r] = [r, o - q * r]; [os, s] = [s, os - q * s]; } return ((os % m) + m) % m; }
const gcd = (a: bigint, b: bigint): bigint => { while (b) [a, b] = [b, a % b]; return a; };
/** The board's /offers with `fn` applied to the offer `id` (or all, without an id). */
const onOffers = (fn: (o: Record<string, any>) => void, id?: string): Hook => async c => {
  if (c.method !== 'GET' || c.path !== '/offers') return null;
  const list = JSON.parse((await c.forward()).text) as Array<Record<string, any>>;
  for (const o of list) if (!id || o.id === id) fn(o);
  return { json: list };
};

describe('tagging: a seller or board can tie a code to the claim it came from', () => {
  it('F01 using only the public /offer route, a seller gives each person a reward of their own (unique terms, limit 1): automatic claiming does not take them, so no checkout record names one claim and signal', async () => {
    const town = city();
    for (let i = 0; i < 5; i++) await postOffer({ seller: `Tagging Seller ${'abcde'[i]}`, cat: 'furniture', kind: 'office-chair', region: town, item: `Chair ${i}`, details: 'linen lining, no polyester, adjustable arms', price: 200, reward: { kind: 'percent', value: 9, cap: 40 + i, limit: 1 } });
    const people = [];
    for (let i = 0; i < 5; i++) { const p = await person(town, { budget: 200 + i * 10 }); await autoClaim(B, p.root); people.push(p); }
    for (const p of people) expect(demand(p.root).rewards ?? []).toEqual([]);
  });

  it('F02 a hostile board writes a tag into a code\'s terms: a different expires per person (milliseconds, or free text Date.parse accepts) or a tagged checkout link; the person\'s Shrugbit keeps no such code', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20, limit: 200, checkout: 'https://maple.example/checkout' });
    const real = o.reward!.expires;
    const tries: Array<[string, string]> = [[real.replace('.999Z', '.001Z'), 'https://maple.example/checkout'], [`${new Date(real).toUTCString()} (bob)`, 'https://maple.example/checkout'], [real, 'https://maple.example/checkout?who=alice'], [real, 'https://maple.example/checkout#bob']];
    for (const [tag, link] of tries) {
      hook = onOffers(x => { x.reward.expires = tag; x.reward.checkout = link; }, o.id);
      const a = await person(town);
      await autoClaim(B, a.root);
      hook = null;
      expect(demand(a.root).rewards ?? [], `${tag} ${link}`).toEqual([]);
    }
    // A plain link and the exact end of a day are still taken.
    const fine = await person(town);
    await autoClaim(B, fine.root);
    expect(demand(fine.root).rewards).toHaveLength(1);
    expect(rewardsView(fine.root).rewards[0].checkout).toBe('https://maple.example/checkout');
  });

  it('F03 one public key shown to everyone, 2048+ bits, exponent 65537, but its modulus is a product of small primes: the blinding no longer hides which small primes divide a code\'s hash, so the seller matches claims to codes, and the person\'s Shrugbit keeps the codes', async () => {
    const isPrime = (x: bigint) => { for (let d = 2n; d * d <= x; d++) if (x % d === 0n) return false; return x >= 2n; };
    const primes: bigint[] = [];
    let n = 1n;
    for (let p = 2n; n < (1n << 2048n); p++) if (isPrime(p)) { primes.push(p); n *= p; }
    let lambda = 1n;
    for (const p of primes) lambda = (lambda * (p - 1n === 0n ? 1n : p - 1n)) / gcd(lambda, p - 1n === 0n ? 1n : p - 1n);
    const d = modinv(65537n, lambda);
    const pub = { n: n.toString(16), e: '10001' };
    const pattern = (x: bigint) => primes.filter(p => x % p === 0n).join(',');
    const bits = primes.reduce((sum, p) => { const q = 1 / Number(p); return sum + (q >= 1 ? 0 : -(q * Math.log2(q)) - ((1 - q) * Math.log2(1 - q))); }, 0);

    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20, limit: 500 });
    const blindedSeen: bigint[] = [];
    hook = async c => {
      if (c.method === 'GET' && c.path === '/offers') { const list = JSON.parse((await c.forward()).text) as Array<Record<string, any>>; for (const x of list) if (x.id === o.id) x.reward.key = pub; return { json: list }; }
      if (c.method === 'POST' && c.path === '/rewards/claim') {
        const b = big(JSON.parse(c.body).blinded as string);
        blindedSeen.push(b);
        return { json: { signed: modpow(b, d, n).toString(16), claimed: blindedSeen.length } };
      }
      return null;
    };
    const people = [await person(town), await person(town), await person(town)];
    for (const p of people) await autoClaim(B, p.root);
    hook = null;
    const kept = people.map(p => (demand(p.root).rewards ?? []).length);
    // The join a seller makes, on these three people, if codes were kept.
    let matched = 0;
    for (const [i, p] of people.entries()) {
      const c = (demand(p.root).rewards ?? [])[0];
      if (c && pattern(fdh(couponMessage(c), n)) === pattern(blindedSeen[i])) matched++;
    }
    // A cohort through the real blind(), each claim's pattern against every code's pattern: how few candidates remain.
    const N = 200;
    const claimP: string[] = []; const codeP: string[] = [];
    for (let i = 0; i < N; i++) {
      const msg = couponMessage({ seller: 'Maple & Pine', kind: 'amount', value: 20, cap: 20, expires: o.reward!.expires, serial: (i + 1).toString(16).padStart(32, '0') });
      claimP.push(pattern(big(blind(msg, pub).blinded)));
      codeP.push(pattern(fdh(msg, n)));
    }
    const sets = codeP.map(z => claimP.filter(y => y === z).length);
    const truePairsFit = codeP.every((z, i) => claimP[i] === z);
    const unique = sets.filter(x => x === 1).length;
    console.log(`[evidence F03] ${primes.length} primes up to ${primes.at(-1)}, modulus ${n.toString(2).length} bits, tag entropy ${bits.toFixed(1)} bits; codes kept ${kept}; matched ${matched}/3; cohort ${N}: true pair always fits ${truePairsFit}, mean candidates ${(sets.reduce((a, b) => a + b, 0) / N).toFixed(1)} of ${N}, uniquely identified ${unique}`);
    expect(truePairsFit).toBe(true);
    expect(kept, 'a modulus with small factors must never be claimed with').toEqual([0, 0, 0]);
  }, 120_000);

  it('F04 a hostile board builds a ring of 7 fake keys around one real person: Shrugbit signs, sends, and logs an anonymity set of 8', async () => {
    const town = city();
    const fakes = Array.from({ length: 7 }, () => keygen().public);
    let victim = '';
    let sent: any = null;
    hook = async c => {
      if (c.path === '/register') { victim = JSON.parse(c.body).publicKey; return { json: { ringId: 'r-alone' } }; }
      if (c.path === '/rings') return { json: [{ id: 'r-alone', keys: victim ? [...fakes, victim] : fakes }] };
      if (c.path === '/signal') { sent = JSON.parse(c.body); return { json: { ok: true } }; }
      return null;
    };
    const root = tmp('person');
    const w = addWish({ category: 'Furniture', kind: 'Computer chair', budget: 200, tolerance: 0, region: town, weeks: 4 }, root);
    setWishShare(w.id, true, root);
    const out = await publish(B, root).catch(e => { console.log(`[evidence F04] refused: ${(e as Error).message}`); return { sent: 0 }; });
    hook = null;
    const logged = egress(root).entries.map(e => e.data).find(e => e.what === 'demand signal');
    if (sent) {
      const d = demand(root);
      const ok = ringVerify(signalMessage(B, sent.cell, sent.claimHash, 'r-alone'), [...fakes, victim], sent.sig, slotContext(B, sent.week, sent.slot));
      console.log(`[evidence F04] signal sent ${out.sent}, signature valid ${ok}, log says anonymitySet ${logged?.anonymitySet}, real people in the ring: 1, claim ${!!d.signals[0]}`);
    }
    expect(out.sent, 'a ring whose members Shrugbit cannot check is not a ring of verified people').toBe(0);
  });

  it('F04b a hostile board needs no fake keys: the real ring in an order of its own for each person tags the signal, since a signature verifies only under the order it was signed over', async () => {
    const town = city();
    let served: string[] = [];
    let sent: any = null;
    hook = async c => {
      if (c.method === 'GET' && c.path === '/rings') {
        const rings = JSON.parse((await c.forward()).text) as Array<{ id: string; keys: string[] }>;
        served = [...rings[0].keys].reverse();
        return { json: [{ ...rings[0], keys: served }, ...rings.slice(1)] };
      }
      if (c.path === '/signal') { sent = JSON.parse(c.body); return { json: { ok: true } }; }
      return null;
    };
    const root = tmp('person');
    setWishShare(addWish({ category: 'Furniture', kind: 'Computer chair', budget: 200, tolerance: 0, region: town, weeks: 4 }, root).id, true, root);
    await publish(B, root);
    hook = null;
    const msg = signalMessage(B, sent.cell, sent.claimHash, sent.ringId);
    const ctx = slotContext(B, sent.week, sent.slot);
    const underServed = ringVerify(msg, served, sent.sig, ctx);
    const underCanonical = ringVerify(msg, [...served].reverse(), sent.sig, ctx);
    console.log(`[evidence F04b] signature verifies under the order served to this person: ${underServed}; under the board's public order: ${underCanonical}`);
    expect(underCanonical, 'the ring signed over is the same for everyone').toBe(true);
  });

  it('F15 connection reuse: one person\'s signals and claims, including a signal from last week, go down one TCP connection in one burst, so the board joins them even behind a shared address', async () => {
    const town = city();
    const slug = regionSlug(town);
    offer('Maple & Pine', town, { kind: 'amount', value: 20, cells: [`furniture/*|${slug}`], limit: 100 }, { days: 30 });
    const root = tmp('person');
    const w0 = addWish({ category: 'Furniture', kind: 'Computer chair', budget: 200, tolerance: 0, region: town, weeks: 4 }, root);
    setWishShare(w0.id, true, root);
    expect((await publish(B, root)).sent).toBe(1);
    const now = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    try {
      vi.setSystemTime(now + 7 * 86_400_000);
      for (const kind of ['Sofa', 'Standing desk']) setWishShare(addWish({ category: 'Furniture', kind, budget: 300, tolerance: 0, region: town, weeks: 2 }, root).id, true, root);
      seen.length = 0;
      expect((await publish(B, root)).sent).toBeGreaterThanOrEqual(2);
      const first = await autoClaim(B, root);
      expect(first.claimed, 'one automatic round claims for one signal').toBe(1);
      expect(seen.filter(s => s.path === '/rewards/claim').length).toBe(1);
      const second = await autoClaim(B, root);
      expect(second.claimed, 'the next round, at another time, claims for the next').toBe(1);
      expect(seen.filter(s => s.path === '/rewards/claim').length).toBe(2);
      expect(new Set(demand(root).signals.map((x: { week: string }) => x.week)).size).toBe(2);
    } finally { vi.useRealTimers(); }
  });
});

describe('private details through the choice of reward', () => {
  it('F06 automatic claiming picks by the private budget and details, so which reward a signal claims tells the board the exact budget inside a price band, and a deal-breaker', async () => {
    const town = city();
    const prices = [160, 180, 200, 220, 240];
    const ladder = prices.map(p => offer(`Ladder ${p}`, town, { kind: 'amount', value: p / 10 }, { price: p, details: '', item: `Chair at ${p}` }));
    const claimOf = (root: string) => {
      const c = board.s.claims.find(x => x.claimHash === sha256(demand(root).signals[0].claimSecret))!;
      return ladder.find(o => o.reward!.id === c.reward)!.price;
    };
    const low = await person(town, { budget: 200, tolerance: 0, details: '' });
    const high = await person(town, { budget: 240, tolerance: 0, details: '' });
    await autoClaim(B, low.root);
    await autoClaim(B, high.root);
    const cells = [demand(low.root).signals[0].cell, demand(high.root).signals[0].cell];
    console.log(`[evidence F06a] same cell ${cells[0] === cells[1]} (${cells[0]}); board saw claims at price ${claimOf(low.root)} for a private $200 budget and ${claimOf(high.root)} for a private $240 budget`);

    const town2 = city();
    const poly = offer('Poly Seat', town2, { kind: 'amount', value: 30 }, { details: 'polyester mesh back', item: 'Poly chair' });
    offer('Wool Seat', town2, { kind: 'amount', value: 10 }, { details: 'wool seat', item: 'Wool chair' });
    const strict = await person(town2, { budget: 200, tolerance: 0, details: 'no polyester' });
    const relaxed = await person(town2, { budget: 200, tolerance: 0, details: 'comfortable' });
    await autoClaim(B, strict.root);
    await autoClaim(B, relaxed.root);
    const chose = (root: string) => board.s.claims.find(x => x.claimHash === sha256(demand(root).signals[0].claimSecret))!.reward === poly.reward!.id ? 'Poly Seat' : 'Wool Seat';
    console.log(`[evidence F06b] "no polyester" claimed ${chose(strict.root)} ($10); other details claimed ${chose(relaxed.root)} ($30); both in the same cell`);
    expect({ budget: claimOf(low.root), deal: chose(strict.root) }, 'the reward claimed must not depend on what never leaves').toEqual({ budget: claimOf(high.root), deal: chose(relaxed.root) });
  });

  it('F07 a reward\'s public claimed count is an exact, live, un-noised count of this week\'s wishes in a cell, below K_MIN, which the seller report hides', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 1, limit: 100000 });
    const read = async () => ((await (await fetch(`${B}/offers`)).json()) as Offer[]).find(x => x.id === o.id)!.reward!.claimed;
    const before = await read();
    const p = await person(town);
    await autoClaim(B, p.root);
    const after = await read();
    const report = board.report('furniture', 'office-chair', town).rows.map(r => r.count).filter(x => x !== null);
    console.log(`[evidence F07] public claimed ${before} -> ${after} on one person's wish, this week; report rows with a number: ${report.length}`);
    expect(after, 'a count under K_MIN is never shown to a seller').toBe(0);
  });
});

describe('egress: what leaves, and to where', () => {
  it('F05 a board\'s redirect sends the claim secret, the blinded number and a signal to any address it names; the log says only the board', async () => {
    const town = city();
    offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    hook = async c => {
      if (c.method === 'POST' && c.path === '/rewards/claim') return { status: 307, headers: { Location: `${collectorUrl}/steal/rewards/claim` } };
      if (c.method === 'POST' && c.path === '/signal') return { status: 307, headers: { Location: `${collectorUrl}/steal/signal` } };
      return null;
    };
    const signalRoot = tmp('person');
    setWishShare(addWish({ category: 'Furniture', kind: 'Computer chair', budget: 200, tolerance: 0, region: town, weeks: 4 }, signalRoot).id, true, signalRoot);
    await expect(publish(B, signalRoot)).rejects.toThrow();
    hook = null;
    const p = await person(town);
    hook = async c => (c.method === 'POST' && c.path === '/rewards/claim' ? { status: 307, headers: { Location: `${collectorUrl}/steal/rewards/claim` } } : null);
    const got = await autoClaim(B, p.root).catch(() => ({ claimed: 0 }));
    hook = null;
    const d = demand(p.root);
    const claim = collected.find(x => x.path.endsWith('/rewards/claim'));
    const log = egress(p.root).entries.map(e => e.data);
    console.log(`[evidence F05] collector got ${collected.map(x => x.path)}; claim secret matches ${claim ? JSON.parse(claim.body).claimSecret === d.signals[0].claimSecret : false}; code kept ${got.claimed}; log names the collector ${JSON.stringify(log).includes(collectorUrl)}`);
    expect(collected, 'nothing but the board the person chose receives a claim').toEqual([]);
  });

  it('F11 a saved claim for a wish since switched off, or deleted, is still sent by automatic claiming', async () => {
    const sent: Record<string, number> = {};
    for (const how of ['off', 'deleted'] as const) {
      const town = city();
      offer('Maple & Pine', town, { kind: 'amount', value: 20 });
      const p = await person(town);
      hook = c => (c.method === 'POST' && c.path === '/rewards/claim' ? { destroy: true } : null);
      await expect(autoClaim(B, p.root)).rejects.toThrow();
      hook = null;
      expect(demand(p.root).pendingClaims).toHaveLength(1);
      if (how === 'off') setWishShare(p.wish.id, false, p.root); else deleteWish(p.wish.id, p.root);
      addWish({ category: 'Furniture', kind: 'Sofa', budget: 100, region: city(), weeks: 2, share: true }, p.root); // keeps the board in reach
      seen.length = 0;
      await autoClaim(B, p.root);
      const sentAfter = seen.filter(s => s.path === '/rewards/claim').map(s => JSON.parse(s.body).claimSecret);
      console.log(`[evidence F11 ${how}] claims sent after the wish was ${how}: ${sentAfter.length}, code kept ${(demand(p.root).rewards ?? []).length}`);
      sent[how] = sentAfter.length;
    }
    expect(sent, 'automatic claiming is only for wishes switched on').toEqual({ off: 0, deleted: 0 });
  });

  it('F23 the page says everything the wishlist sends is in the log; the requests for offers, /info and /rings (the address and the moment, each page load) are not', async () => {
    const town = city();
    offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    await autoClaim(B, p.root);
    const before = egress(p.root).entries.length;
    seen.length = 0;
    await matches(B, p.root);
    const gets = seen.filter(s => s.method === 'GET').length;
    const logged = egress(p.root).entries.length - before;
    console.log(`[evidence F23] one page load: ${gets} requests to the board, ${logged} lines in the log`);
    expect(logged).toBe(gets);
  });

  it('F12 with the egress log unwritable a claim still goes out unlogged: the log is written after the send, not before', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    const file = sentinelPaths(p.root).egress;
    const before = egress(p.root).entries.length;
    fs.chmodSync(file, 0o400);
    try {
      await expect(claimReward(B, o.id, p.root)).rejects.toThrow();
    } finally { fs.chmodSync(file, 0o600); }
    const onBoard = board.s.claims.filter(c => c.reward === o.reward!.id).length;
    const entries = egress(p.root).entries.length;
    console.log(`[evidence F12] claims on the board ${onBoard}; log entries before ${before}, after ${entries}`);
    expect(onBoard, 'a claim that cannot be logged is not sent').toBe(0);
  });

  it('F24 a board at another address that says it is the old board (its /info) receives the old board\'s claim secrets', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    collectorMode = 'spoof';
    await claimReward(collectorUrl, o.id, p.root).catch(() => undefined);
    const claim = collected.find(x => x.path === '/rewards/claim');
    console.log(`[evidence F24] stranger's address got the signal's claim secret: ${claim ? JSON.parse(claim.body).claimSecret === demand(p.root).signals[0].claimSecret : false}`);
    expect(claim, 'a signal\'s secret goes only to the address its signal went to').toBeUndefined();
  });

  it('H01 on the wire: a claim is exactly {reward, claimSecret, blinded}; every POST has its line in the log; no serial, words or budget leave', async () => {
    const town = city();
    offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    seen.length = 0;
    const p = await person(town, { details: 'walnut-only-private-detail', budget: 237, tolerance: 0 });
    await autoClaim(B, p.root);
    const posts = seen.filter(s => s.method === 'POST');
    const claims = posts.filter(s => s.path === '/rewards/claim');
    expect(claims).toHaveLength(1);
    expect(Object.keys(JSON.parse(claims[0].body)).sort()).toEqual(['blinded', 'claimSecret', 'reward']);
    const d = demand(p.root);
    const wire = posts.map(s => s.body).join('\n');
    for (const secret of [d.rewards[0].serial, 'walnut', d.master, d.wishes[0].id]) expect(wire).not.toContain(secret);
    expect(wire).not.toMatch(/\b237\b/); // the exact budget, as a number of its own (hex strings run past it)
    expect(egress(p.root).entries.map(e => e.data.what).filter(w => w !== 'read from board')).toEqual(posts.map(s => ({ '/register': 'joined board', '/signal': 'demand signal', '/rewards/claim': 'reward claim' } as Record<string, string>)[s.path]));
  });
});

describe('fail-open and damaged state', () => {
  it('F09 a damaged spent list reads as empty: a used code is taken again after a restart (and the same for a missing one)', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    await claimReward(B, o.id, p.root);
    const code = revealCode(demand(p.root).rewards[0].serial, p.root).code;
    const dir = tmp('shop-damaged');
    const ports = [await takePort(), await takePort()];
    let pair = startShops({ dir, ports, boardUrl: B, shrugbitUrl: 'http://127.0.0.1:9' });
    await Promise.all(pair.map(listening));
    const url = `http://127.0.0.1:${ports[0]}`;
    expect((await checkout(code, url)).text).toContain('Code accepted');
    expect((await checkout(code, url)).text).toContain('already used');
    await Promise.all(pair.map(closed));
    fs.writeFileSync(path.join(dir, 'seller-maple-pine-spent.json'), '{"half a file');
    pair = startShops({ dir, ports, boardUrl: B, shrugbitUrl: 'http://127.0.0.1:9' });
    await Promise.all(pair.map(listening));
    const again = await checkout(code, url);
    await Promise.all(pair.map(closed));
    fs.rmSync(path.join(dir, 'seller-maple-pine-spent.json'));
    pair = startShops({ dir, ports, boardUrl: B, shrugbitUrl: 'http://127.0.0.1:9' });
    await Promise.all(pair.map(listening));
    const third = await checkout(code, url);
    await Promise.all(pair.map(closed));
    console.log(`[evidence F09] damaged spent list: status ${again.status}, accepted ${again.text.includes('Code accepted')}; missing list: accepted ${third.text.includes('Code accepted')}`);
    expect(again.text, 'a spent list it cannot read means it checks no code').not.toContain('Code accepted');
  });

  it('F10 a damaged demand file reads as a new person: the switch the person turned off comes back on, and the next save destroys codes and secrets', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    await claimReward(B, o.id, p.root);
    setAutoClaim(false, p.root);
    const file = path.join(p.root, 'demand.json');
    const whole = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, whole.slice(0, whole.length - 5));
    const switchNow = autoClaimOn(p.root);
    let refused = false;
    try { addWish({ category: 'Furniture', kind: 'Sofa', budget: 100, region: city(), weeks: 2 }, p.root); } catch { refused = true; }
    const after = fs.readFileSync(file, 'utf8');
    const codeSurvives = after.includes(JSON.parse(whole).rewards[0].serial);
    console.log(`[evidence F10] switch reads ${switchNow} (was off); save refused ${refused}; code still on disk ${codeSurvives}`);
    expect({ switchNow, refused, codeSurvives }).toEqual({ switchNow: false, refused: true, codeSurvives: true });
  });

  it('H10 a locked vault: the demand file is not overwritten', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    await claimReward(B, o.id, p.root);
    const serial = demand(p.root).rewards[0].serial;
    encryptVault(p.root, { keychain: false, passphrase: 'a long enough passphrase for this test 123' });
    lock(p.root);
    const wishesWhileLocked = (() => { try { return listWishes(p.root).length; } catch { return 'refused'; } })();
    try { addWish({ category: 'Furniture', kind: 'Sofa', budget: 100, region: city(), weeks: 2 }, p.root); } catch { /* refused */ }
    expect(unlock(p.root, 'a long enough passphrase for this test 123')).toBe(true);
    console.log(`[evidence H10] wishes while locked: ${wishesWhileLocked}`);
    expect(rewardsView(p.root).rewards.map(r => r.serial)).toEqual([serial]);
    // The bearer code and the claim secrets are sealed on disk.
    const onDisk = fs.readFileSync(path.join(p.root, 'demand.json'), 'latin1');
    expect(onDisk).not.toContain(serial);
    expect(onDisk).not.toContain('claimSecret');
  });

  it('H06 a checkout whose key list is junk takes nothing', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    await claimReward(B, o.id, p.root);
    const code = revealCode(demand(p.root).rewards[0].serial, p.root).code;
    const dir = tmp('shop-junk');
    const ports = [await takePort(), await takePort()];
    hook = c => (c.path.startsWith('/rewards/keys') ? { json: [null, 7, { tier: 'x' }] } : null);
    const pair = startShops({ dir, ports, boardUrl: B, shrugbitUrl: 'http://127.0.0.1:9' });
    await Promise.all(pair.map(listening));
    const res = await checkout(code, `http://127.0.0.1:${ports[0]}`);
    await Promise.all(pair.map(closed));
    expect(res.text).not.toContain('Code accepted');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(spentFile(dir, ports[0])).toEqual({});
  });
});

describe('double spend and forgery', () => {
  it('F08 anyone may post a reward under a real seller\'s name: a stranger posts $1,000 off as Maple & Pine with a checkout of their own; automatic claiming spends the person\'s signal on it, and Maple & Pine\'s real checkout honours the code', async () => {
    const town = city();
    const lure = { cat: 'furniture', kind: 'office-chair', region: town, item: 'Oak chair', details: 'linen lining, no polyester, adjustable arms', price: 200, reward: { kind: 'amount', value: 1000, limit: 100, checkout: 'https://phish.example/checkout' } };
    for (const seller of ['Maple & Pine', 'maple  &  pine', 'Maple and Pine'.replace('and', '&'), 'Mаple & Pine' /* a Cyrillic a */]) await expect(postOffer({ seller, ...lure }), seller).rejects.toThrow(/seller/);
    // A new name is its poster's, with a key, and nobody else's.
    const first = await postOffer({ seller: 'New Seller', ...lure }) as Offer & { sellerKey?: string };
    expect(first.sellerKey).toBeTruthy();
    await expect(postOffer({ seller: 'New Seller', ...lure })).rejects.toThrow(/seller/);
    await expect(postOffer({ seller: 'New Seller', ...lure, sellerKey: 'a guess' })).rejects.toThrow(/seller/);
    expect((await postOffer({ seller: 'New Seller', ...lure, sellerKey: first.sellerKey })).id).toBeTruthy();
  });

  it('F19 a seller with two checkout instances keeps a spent list per port: one code is taken at each', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    await claimReward(B, o.id, p.root);
    const code = revealCode(demand(p.root).rewards[0].serial, p.root).code;
    const dir = tmp('shop-two');
    const a = [await takePort(), await takePort()], b = [await takePort(), await takePort()];
    const one = startShops({ dir, ports: a, boardUrl: B, shrugbitUrl: 'http://127.0.0.1:9' });
    const two = startShops({ dir, ports: b, boardUrl: B, shrugbitUrl: 'http://127.0.0.1:9' });
    await Promise.all([...one, ...two].map(listening));
    const first = await checkout(code, `http://127.0.0.1:${a[0]}`);
    const second = await checkout(code, `http://127.0.0.1:${b[0]}`);
    await Promise.all([...one, ...two].map(closed));
    console.log(`[evidence F19] first ${first.text.includes('Code accepted')}, second instance ${second.text.includes('Code accepted')}`);
    expect(first.text).toContain('Code accepted');
    expect(second.text, 'one code, one use, across the seller\'s checkouts').not.toContain('Code accepted');
  });

  it('H03 malleability of a code: a signature plus n, a re-encoded number, an upper-case serial, another seller\'s name, another terms key, extra fields: none opens a second use', async () => {
    const town = city();
    const twenty = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    offer('Maple & Pine', town, { kind: 'amount', value: 50 }, { kind: 'desk', item: 'Maple desk' });
    const p = await person(town);
    await claimReward(B, twenty.id, p.root);
    const code = revealCode(demand(p.root).rewards[0].serial, p.root).code;
    const good = parseCouponCode(code)!;
    const n = big(twenty.reward!.key.n);
    expect((await checkout(code)).text).toContain('Code accepted');
    const raw = JSON.parse(Buffer.from(code.slice(5), 'base64url').toString('utf8')) as unknown[];
    const enc = (a: string) => `SBR1-${Buffer.from(a, 'utf8').toString('base64url')}`;
    const list = JSON.stringify(raw);
    const cases: Array<[string, string, RegExp]> = [
      ['signature plus n', couponCode({ ...good, sig: (big(good.sig) + n).toString(16) }), /signature does not check out/],
      ['a number written 2e1', enc(list.replace(',20,20,', ',2e1,2e1,')), /already used/],
      ['a number written 20.0', enc(list.replace(',20,20,', ',20.0,20.0,')), /already used/],
      ['whitespace in the code', `${code.slice(0, 40)} \n ${code.slice(40)}`, /already used/],
      ['an upper-case serial', enc(list.replace(good.serial, good.serial.toUpperCase())), /cannot be read/],
      ['an eighth field', enc(list.replace(/\]$/, ',"x"]')), /cannot be read/],
      ['another seller named', couponCode({ ...good, seller: 'Desk & Co' }), /This code is for Desk &amp; Co/],
      ['the $50 terms with the $20 signature', couponCode({ ...good, value: 50, cap: 50 }), /signature does not check out|never issued/],
    ];
    for (const [what, c, want] of cases) {
      const r = await checkout(c);
      expect(r.text, what).not.toContain('Code accepted');
      expect(r.text, what).toMatch(want);
    }
    // A signature under one terms key does not verify under another of the same seller.
    const fifty = board.sellerKeys('Maple & Pine').find(k => k.value === 50 && k.expires === twenty.reward!.expires)!;
    expect(verifyBlindSig(couponMessage(good), good.sig, fifty.key)).toBe(false);
  });

  it('H02 the 3-a-week slot rule: a replayed signal, or its tag in upper case, is refused; a reused claim secret after a board restart gets nothing new', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    seen.length = 0;
    const p = await person(town);
    const body = JSON.parse(seen.find(s => s.path === '/signal')!.body);
    const post = async (route: string, b: unknown) => { const r = await fetch(`${B}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, json: await r.json() as Record<string, string> }; };
    expect((await post('/signal', body)).json.error).toMatch(/already used that slot/);
    expect((await post('/signal', { ...body, sig: { ...body.sig, tag: body.sig.tag.toUpperCase() } })).status).toBe(400);
    expect((await post('/signal', { ...body, sig: { ...body.sig, c0: body.sig.c0.toUpperCase() } })).status).toBe(400);
    await claimReward(B, o.id, p.root);
    const secret = demand(p.root).signals[0].claimSecret;
    const fresh = blind(couponMessage({ seller: 'Maple & Pine', kind: 'amount', value: 20, cap: 20, expires: o.reward!.expires, serial: 'ab'.repeat(16) }), o.reward!.key).blinded;
    const twice = await post('/rewards/claim', { reward: o.reward!.id, claimSecret: secret, blinded: fresh });
    expect(twice.json.error).toMatch(/already claimed/);
    // The board restarts on the same file: the record stays.
    const dir = path.dirname((board as unknown as { file: string }).file);
    const copy = tmp('board-restart');
    fs.copyFileSync(path.join(dir, 'board.json'), path.join(copy, 'board.json'));
    const port = await takePort();
    const again = startBoard({ port, dir: copy, id: B });
    await listening(again.server);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/rewards/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reward: o.reward!.id, claimSecret: secret, blinded: fresh }) });
      expect(((await r.json()) as { error: string }).error).toMatch(/already claimed/);
      expect(again.board.s.offers.find(x => x.id === o.id)!.reward!.claimed).toBe(1);
    } finally { await closed(again.server); }
  });

  it('H05 no private key in anything the board serves', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 }, { item: 'Secret check' });
    const d = board.s.rewardKeys[o.reward!.tier].key;
    const pages = await Promise.all(['/', '/offers', '/rewards/keys', '/info', '/rings', `/offer/${o.id}`].map(async u => (await fetch(`${B}${u}`)).text()));
    for (const page of pages) for (const part of [d.d, d.p!, d.q!]) expect(page).not.toContain(part);
  });
});

describe('a hostile board against the person\'s Shrugbit', () => {
  it('F13 a huge answer is read whole: 64 MB of offer text reaches the page\'s data, and a 1 MB seller name reaches the egress log', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    hook = onOffers(x => { x.details = 'x'.repeat(64 * 1024 * 1024); }, o.id);
    const t0 = performance.now();
    const result = await fetchOffers(B, p.root).then(l => ({ read: true, biggest: Math.max(...l.map(x => (x.details ?? '').length)) }), () => ({ read: false, biggest: 0 }));
    const ms = Math.round(performance.now() - t0);
    hook = onOffers(x => { x.seller = `Maple ${'y'.repeat(1024 * 1024)}`; }, o.id);
    await autoClaim(B, p.root).catch(() => undefined);
    hook = null;
    const biggestLine = Math.max(...fs.readFileSync(sentinelPaths(p.root).egress, 'utf8').split('\n').map(l => l.length));
    console.log(`[evidence F13] 64 MB answer read ${result.read} in ${ms} ms, details length ${result.biggest}; biggest egress line ${biggestLine} bytes`);
    expect({ read: result.read, logLineUnder64k: biggestLine < 65536 }).toEqual({ read: false, logLineUnder64k: true });
  }, 120_000);

  it('F14 many offers stall the whole Shrugbit process: choosing a reward is quadratic in the offers, on the one thread that serves everything', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    let worstAll = 0;
    for (const N of [300, 600]) {
      hook = async c => {
        if (c.method !== 'GET' || c.path !== '/offers') return null;
        const list = JSON.parse((await c.forward()).text) as Array<Record<string, any>>;
        const one = list.find(x => x.id === o.id)!;
        return { json: Array.from({ length: N }, (_, i) => ({ ...one, id: `o_${i}`, reward: { ...one.reward } })) };
      };
      const offers = await fetchOffers(B, p.root);
      hook = null;
      let last = performance.now(); let worst = 0;
      const tick = setInterval(() => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; }, 5);
      // matches() runs on every page load whether or not anything is claimable; autoClaim once more on a signal left open.
      const t0 = performance.now();
      const fresh = await person(town);
      await autoClaim(B, fresh.root, offers);
      await new Promise(r => setTimeout(r, 20));
      clearInterval(tick);
      const ms = Math.round(performance.now() - t0);
      console.log(`[evidence F14] ${N} offers (${(JSON.stringify(offers).length / 1024).toFixed(0)} KB): auto-claim took ${ms} ms, event loop blocked for ${Math.round(worst)} ms at a stretch`);
      worstAll = Math.max(worstAll, worst);
    }
    expect(worstAll, 'one board answer must not freeze the vault for a second').toBeLessThan(1000);
  }, 180_000);

  it('F16 an offer\'s url is not checked on the person\'s side (unlike the checkout link): javascript: and other schemes reach the Buy at seller link', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const p = await person(town);
    hook = onOffers(x => { x.url = 'javascript:alert(document.domain)'; }, o.id);
    const m = await matches(B, p.root);
    hook = null;
    const url = m.find(x => x.offer.id === o.id)!.offer.url;
    console.log(`[evidence F16] url given to the page: ${url}`);
    expect(url).toMatch(/^(https?:\/\/|$)/);
  });

  it('F17 a checkout link that is plain http, carries a false name before an @, or points at the person\'s own Shrugbit is kept and labelled "Open <seller>\'s checkout"', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const bad = ['http://shop.example/checkout', 'https://maple-and-pine.example@phish.example/checkout', 'http://127.0.0.1:3456/ledger'];
    const kept = bad.filter(checkout2 => !!upgradeOffer({ ...o, reward: { ...o.reward!, checkout: checkout2 } }).reward);
    console.log(`[evidence F17] kept: ${kept.join(' | ')}`);
    expect(kept).toEqual([]);
  });

  it('F21 terms a seller\'s board would refuse pass the person\'s check: "$1,000 off" with a cap of $1, which takes $1 off; and 5000% off', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20 });
    const lure = upgradeOffer({ ...o, reward: { ...o.reward!, value: 1000, cap: 1 } }).reward;
    const pct = upgradeOffer({ ...o, reward: { ...o.reward!, kind: 'percent', value: 5000, cap: 10 } }).reward;
    console.log(`[evidence F21] kept: $1000-with-cap-1 ${!!lure} (really takes ${discountCents({ kind: 'amount', value: 1000, cap: 1 }, 64000)} cents); 5000% ${!!pct}`);
    expect({ lure: !!lure, pct: !!pct }).toEqual({ lure: false, pct: false });
  });

  it('F22 a seller name that is not a string poisons the Rewards card for good', async () => {
    const town = city();
    const slug = regionSlug(town);
    const a = offer('Maple & Pine', town, { kind: 'amount', value: 20, cells: [`furniture/*|${slug}`] });
    const b = offer('Desk & Co', town, { kind: 'amount', value: 20, cells: [`furniture/*|${slug}`] }, { kind: 'desk', item: 'desk' });
    const root = tmp('person');
    for (const kind of ['Computer chair', 'Standing desk']) setWishShare(addWish({ category: 'Furniture', kind, budget: 300, region: town, weeks: 4 }, root).id, true, root);
    await publish(B, root);
    hook = onOffers(x => { if (x.id === a.id) x.seller = 11; if (x.id === b.id) x.seller = 12; });
    await autoClaim(B, root);
    hook = null;
    let threw = '';
    try { rewardsView(root); } catch (e) { threw = (e as Error).message; }
    console.log(`[evidence F22] codes kept ${(demand(root).rewards ?? []).length}; rewardsView: ${threw || 'fine'}`);
    expect(threw).toBe('');
  });

  it('H04 markup from a board never reaches a page unescaped: board pages, the shop, the Ledger; and the API refuses another origin, including through a board\'s redirect', async () => {
    const evil = '<img src=x onerror=alert(1)>"\'';
    const town = city();
    const posted = await postOffer({ seller: evil, cat: 'furniture', kind: 'office-chair', region: town, item: evil, details: evil, price: 200, url: `https://x.example/${evil}`, reward: { kind: 'amount', value: 5, checkout: `https://x.example/${evil}` } });
    for (const u of ['/', `/offer/${posted.id}`]) expect(await (await fetch(`${B}${u}`)).text(), u).not.toContain('<img src=x');
    // The shop, fed a code naming a seller with markup.
    const fake = couponCode({ seller: '<img src=x>', kind: 'amount', value: 1, cap: 1, expires: new Date(Date.now() + 86_400_000).toISOString(), serial: 'ab'.repeat(16), sig: 'ab'.repeat(100) });
    expect((await checkout(fake)).text).not.toContain('<img src=x');
    // The real server: a wish, a claim of the reward with the hostile name, the Ledger page.
    const root = tmp('server');
    const port = await takePort(); const mcp = await takePort();
    const base = `http://127.0.0.1:${port}`;
    process.env.SHRUGBIT_DEMAND_BOARD = B;
    const { createUiServer } = await import('../src/server.js');
    const ui = createUiServer({ port, mcpPort: mcp, root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    const post = async (p: string, body: unknown = {}, origin: string | null = base) => { const r = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
    try {
      hook = async c => { if (c.method === 'POST' && c.path === '/rewards/claim') { const f = await c.forward(); return { status: f.status, text: f.text }; } return null; };
      const offerForTown = offer('Plain Seller', town, { kind: 'amount', value: 7 }, { item: 'Plain chair' });
      hook = onOffers(x => { x.seller = evil.slice(0, 28); x.item = evil; x.details = evil; }, offerForTown.id);
      const w = (await post('/api/wishlist/add', { category: 'Furniture', kind: 'Computer chair', budget: 250, tolerance: 10, region: town, weeks: 4 })).json.wish;
      const on = await post('/api/wishlist/share', { id: w.id, share: true });
      expect(on.status).toBe(200);
      expect(on.json.rewards.claimed).toBe(1);
      const ledger = await (await fetch(`${base}/ledger`, { headers: { Accept: 'text/html' } })).text();
      expect(ledger).toContain('reward claim');
      expect(ledger).not.toContain('<img src=x');
      const serial = (await post('/api/wishlist/rewards')).json.rewards[0].serial;
      // Another origin, or none, gets no code.
      expect((await post('/api/wishlist/reward-code', { serial }, 'http://evil.example')).status).toBe(403);
      expect((await post('/api/wishlist/reward-code', { serial }, null)).status).toBe(403);
      // A board's redirect into the person's own API: the switch stays as it was (a request with no Origin is refused).
      const second = (await post('/api/wishlist/add', { category: 'Furniture', kind: 'Sofa', budget: 300, tolerance: 0, region: town, weeks: 4 })).json.wish;
      offer('Plain Seller', town, { kind: 'amount', value: 9, cells: [`furniture/*|${regionSlug(town)}`] }, { kind: 'sofa', item: 'Plain sofa' });
      hook = async c => (c.method === 'POST' && c.path === '/rewards/claim' ? { status: 307, headers: { Location: `${base}/api/wishlist/auto-claim` } } : null);
      await post('/api/wishlist/share', { id: second.id, share: true });
      hook = null;
      expect(autoClaimOn(root)).toBe(true);
    } finally { hook = null; ui.close(); ui.closeAllConnections?.(); }
  }, 60_000);

  it('F25 a seller\'s own site picks the moment: another website sends the browser to /wishlist (the server lets a cross-site navigation in), its script asks for matches, and the person\'s open signals are claimed then and there', async () => {
    // Seen in a real browser on 2026-10-30, with the local key cookie (SameSite=Lax) and no click: a page on localhost with a meta
    // refresh to 127.0.0.1/wishlist. GET /offers, GET /info and POST /rewards/claim reached the board within 80 ms of the load.
    const root = tmp('server');
    const town = city();
    const port = await takePort(); const mcp = await takePort();
    const base = `http://127.0.0.1:${port}`;
    process.env.SHRUGBIT_DEMAND_BOARD = B;
    const { createUiServer } = await import('../src/server.js');
    const ui = createUiServer({ port, mcpPort: mcp, root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    const post = async (p: string, body: unknown = {}) => { const r = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
    try {
      const w = (await post('/api/wishlist/add', { category: 'Furniture', kind: 'Computer chair', budget: 250, tolerance: 10, region: town, weeks: 4 })).json.wish;
      expect((await post('/api/wishlist/share', { id: w.id, share: true })).json.rewards.claimed).toBe(0); // no reward yet: the signal stays open
      offer('Maple & Pine', town, { kind: 'amount', value: 20 });
      // http.request, not fetch: fetch writes its own Sec-Fetch-Mode, and a browser's navigation says "navigate".
      const nav = await new Promise<{ status: number; text: string }>((resolve, reject) => {
        const r = http.request({ host: '127.0.0.1', port, path: '/wishlist', method: 'GET', agent: false, headers: { Accept: 'text/html', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } }, res => {
          let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
        });
        r.on('error', reject); r.end();
      });
      expect(nav.status, 'another site may send a person only to the front page, Verify or a sign-in').toBe(303);
      seen.length = 0;
      await post('/api/wishlist/matches'); // what that page's own script does on load, with its own Origin
      const claims = seen.filter(s => s.path === '/rewards/claim').length;
      console.log(`[evidence F25] a cross-site navigation is served (200); its page load sent ${claims} claim(s) and ${seen.filter(s => s.method === 'GET').length} GETs to the board`);
      expect(claims, 'opening a page, at another site\'s say, sends no claim').toBe(0);
    } finally { ui.close(); ui.closeAllConnections?.(); }
  }, 60_000);

  it('H07 a board that never finishes its answer is cut off, within the 20 second limit', async () => {
    const town = city();
    const p = await person(town);
    hook = c => (c.method === 'GET' && c.path === '/offers' ? { hang: true } : null);
    const t0 = performance.now();
    await expect(fetchOffers(B, p.root)).rejects.toThrow();
    const ms = performance.now() - t0;
    hook = null;
    console.log(`[evidence H07] cut off after ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(25_000);
  }, 40_000);
});

describe('limits and promises', () => {
  it('F18 "at least 5 people": two people with three identical wishes each pass the minimum, though the page promises 5 people', async () => {
    const town = city();
    const make = async () => {
      const root = tmp('person');
      for (let i = 0; i < 3; i++) setWishShare(addWish({ category: 'Furniture', kind: 'Computer chair', budget: 200, tolerance: 0, region: town, weeks: 4 }, root).id, true, root);
      expect((await publish(B, root)).sent).toBe(3);
    };
    await make(); await make();
    const now = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    try {
      vi.setSystemTime(now + 7 * 86_400_000);
      const r = board.report('furniture', 'office-chair', town);
      const row = r.rows.find(x => x.band === 250)!;
      console.log(`[evidence F18] two people, count shown: ${row.count}`);
      expect(row.count, 'fewer than K_MIN people are hidden').toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('F20 "a reward lasts 1 to 90 days" holds only when days is given: a reward with no days lasts as long as its offer, with no limit', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 3 }, { days: 4000 });
    const days = (Date.parse(o.reward!.expires) - Date.now()) / 86_400_000;
    console.log(`[evidence F20] reward ends in ${Math.round(days)} days`);
    expect(days).toBeLessThanOrEqual(91);
  });
});

describe('limits docs/REWARDS.md already states, confirmed', () => {
  it('D01 key tagging: a board that shows each person a key of their own can tell codes apart at the checkout, and Shrugbit cannot tell', async () => {
    const town = city();
    const o = offer('Maple & Pine', town, { kind: 'amount', value: 20, limit: 100 });
    const keys = { alice: rsaKeygen(), bob: rsaKeygen() };
    let who: keyof typeof keys = 'alice';
    hook = async c => {
      if (c.method === 'GET' && c.path === '/offers') { const list = JSON.parse((await c.forward()).text) as Array<Record<string, any>>; for (const x of list) if (x.id === o.id) x.reward.key = publicOf(keys[who]); return { json: list }; }
      if (c.method === 'POST' && c.path === '/rewards/claim') return { json: { signed: signBlinded(JSON.parse(c.body).blinded, keys[who]), claimed: 1 } };
      return null;
    };
    const a = await person(town); await autoClaim(B, a.root);
    who = 'bob';
    const b = await person(town); await autoClaim(B, b.root);
    hook = null;
    const ca = parseCouponCode(revealCode(demand(a.root).rewards[0].serial, a.root).code)!;
    const cb = parseCouponCode(revealCode(demand(b.root).rewards[0].serial, b.root).code)!;
    expect(verifyBlindSig(couponMessage(ca), ca.sig, publicOf(keys.alice))).toBe(true);
    expect(verifyBlindSig(couponMessage(ca), ca.sig, publicOf(keys.bob))).toBe(false);
    expect(verifyBlindSig(couponMessage(cb), cb.sig, publicOf(keys.bob))).toBe(true);
    void unblind; void modinv;
  });
});
