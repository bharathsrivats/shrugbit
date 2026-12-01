// The order-bound proof, through a shipped verifier (2026-11-23, PER-15 task 3, from the triage: `checkCart` was called only by tests, a script and
// the verifier kit; the demo shop's callback checked any proof it had asked for with `verifyResponse` and a seen set kept in memory). The shop now makes the
// order's hash from its cart, names the order in the callback address, checks with `checkCart`, and keeps its orders and the nonce of every proof it accepted
// on disk. Graded through the shop's own routes, with a real person's proof: (a) the right cart is accepted, (b) a proof made for a different cart is refused,
// (c) a replayed proof is refused after a restart. Made-up data only; the proof format and src/verify/deals.ts are not touched.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { startShops } from '../src/demo/store.js';
import { decide, getDemoCredentials, setSelfValue, submitRequest } from '../src/verify/holder.js';
import type { VerifyRequest, VerifyResponse } from '../src/verify/protocol.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const made: string[] = [];
const tmp = (t: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-cart-${t}-`)); made.push(d); return d; };
let servers: http.Server[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.close(); for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function shopsAt(dir: string, ports: number[]) {
  // A restart reuses the same ports; on a busy machine another process can hold one for a moment, so a listener that fails is closed and tried again.
  for (let attempt = 0; ; attempt++) {
    servers = startShops({ dir, ports, shrugbitUrl: 'http://127.0.0.1:9' });
    const failed = await Promise.all(servers.map(s => new Promise<boolean>(res => { s.once('error', () => res(true)); if (s.listening) res(false); else s.once('listening', () => res(false)); })));
    if (!failed.some(Boolean)) break;
    await Promise.all(servers.splice(0).map(s => new Promise<void>(res => { try { s.close(() => res()); } catch { res(); } setTimeout(res, 200); })));
    if (attempt >= 20) throw new Error('the shop could not listen on its ports');
    await new Promise(r => setTimeout(r, 150));
  }
  return `http://127.0.0.1:${ports[0]}`;
}
const stop = async () => { await Promise.all(servers.splice(0).map(s => new Promise<void>(res => s.close(() => res())))); };

async function world() {
  const dir = tmp('shop');
  const ports = [await freePort(), await freePort()];
  const shop = await shopsAt(dir, ports);
  const person = tmp('person');
  getDemoCredentials(person, { birthDate: '1990-06-15', balance: 5200, region: 'US' }, 2);
  setSelfValue(person, 'budget_usd', 7_351_942);
  // The cart product is the one whose button says "Prove this order fits".
  const home = await (await fetch(`${shop}/`)).text();
  const cart = /name="i" value="(\d+)"><button>Prove this order fits/.exec(home)![1];
  const ask = async (): Promise<VerifyRequest> => {
    const r = await fetch(`${shop}/ask`, { method: 'POST', body: new URLSearchParams({ i: cart }), redirect: 'manual' });
    expect(r.status).toBe(303);
    return JSON.parse(Buffer.from(new URL(r.headers.get('location')!).searchParams.get('req')!, 'base64url').toString('utf8')) as VerifyRequest;
  };
  const prove = (req: VerifyRequest): VerifyResponse => decide(person, submitRequest(person, req, 'web').id, 'allow').response as VerifyResponse;
  /** Shrugbit's page posts the answer to the callback address inside the request; `to` overrides it (the address of another order). */
  const post = async (req: VerifyRequest, res: VerifyResponse, to?: string) => { const r = await fetch(to ?? req.callback!, { method: 'POST', body: new URLSearchParams({ response: JSON.stringify(res), request: JSON.stringify(req) }) }); return { status: r.status, text: await r.text() }; };
  /** The same POST on a NEW connection that is closed after the answer (no keep-alive pool). Used after every restart: fetch keeps the
   *  connection to the shop open, the old server drops it on close, and the first POST after a restart could go out on that dead socket
   *  (ECONNRESET in 5 of 29 loaded suite runs, a working note kept outside this repository 3.5). No retry: any error still fails the test. */
  const postFresh = (req: VerifyRequest, res: VerifyResponse) => new Promise<{ status: number; text: string }>((resolve, reject) => {
    const body = new URLSearchParams({ response: JSON.stringify(res), request: JSON.stringify(req) }).toString();
    const r = http.request(req.callback!, { method: 'POST', agent: false, headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body), connection: 'close' } }, m => {
      let text = ''; m.setEncoding('utf8'); m.on('data', c => { text += c; }); m.on('end', () => resolve({ status: m.statusCode!, text })); m.on('error', reject);
    });
    r.on('error', reject); r.end(body);
  });
  return { dir, ports, shop, ask, prove, post, postFresh, person };
}

describe('the demo shop checks an order-bound proof (PER-15)', () => {
  it('(a) a valid proof for the right cart is accepted, through the shop\'s callback', async () => {
    const w = await world();
    const req = await w.ask();
    expect(req.callback).toMatch(/\/callback\?order=[0-9a-f]{32}$/); // the callback names the order
    const r = await w.post(req, w.prove(req));
    expect(r.status).toBe(200);
    expect(r.text).toContain('Verified');
    expect(r.text).not.toContain('7351942'); // the shop never learns the budget
  }, 60_000);

  it('(b) a proof made for a different cart is refused, and it is not used up: it still works for its own order', async () => {
    const w = await world();
    const reqA = await w.ask();
    const reqB = await w.ask(); // another order (another order id, so another hash)
    expect(reqB.nonce).not.toBe(reqA.nonce);
    const resB = w.prove(reqB);
    // B's proof, posted to A's order (the callback address names A): refused as another order.
    const wrong = await w.post(reqB, resB, reqA.callback);
    expect(wrong.text).toContain('Refused');
    expect(wrong.text).toContain('another order');
    // A callback that names no order, or an order the shop never opened, is refused too.
    const none = await w.post(reqB, resB, `${w.shop}/callback`);
    expect(none.status).toBe(400);
    const made = await w.post(reqB, resB, `${w.shop}/callback?order=${'0'.repeat(32)}`);
    expect(made.status).toBe(400);
    // The refused tries did not burn the proof: B's own callback accepts it.
    const own = await w.post(reqB, resB);
    expect(own.text).toContain('Verified');
  }, 60_000);

  it('(c) a replayed proof is refused after a restart, and an order opened before the restart can still be answered after it', async () => {
    const w = await world();
    const accepted = await w.ask();
    const accResponse = w.prove(accepted);
    expect((await w.post(accepted, accResponse)).text).toContain('Verified');
    const pending = await w.ask(); // opened, not yet answered
    const pendResponse = w.prove(pending);
    await stop();
    await shopsAt(w.dir, w.ports); // the shop restarts: only its files remain
    const replay = await w.postFresh(accepted, accResponse);
    expect(replay.text).toContain('Refused');
    expect(replay.text).toContain('already answered once');
    const later = await w.postFresh(pending, pendResponse);
    expect(later.text).toContain('Verified');
    // And once accepted after the restart, a second restart still refuses it.
    await stop();
    await shopsAt(w.dir, w.ports);
    expect((await w.postFresh(pending, pendResponse)).text).toContain('already answered once');
  }, 90_000);

  it('a saved-orders file that is a link or a folder is not read: the shop checks no proof and takes no order (it never follows a link)', async () => {
    for (const kind of ['link to a good file', 'folder']) {
      const dir = tmp('link');
      const ports = [await freePort(), await freePort()];
      await shopsAt(dir, ports);
      await stop();
      const file = path.join(dir, `shop-${ports[0]}-orders.json`);
      if (kind === 'folder') fs.mkdirSync(file);
      else { const target = path.join(dir, 'elsewhere.json'); fs.writeFileSync(target, JSON.stringify({ orders: [], nonces: [], commitments: [] })); fs.symlinkSync(target, file); }
      const shop = await shopsAt(dir, ports);
      const home = await (await fetch(`${shop}/`)).text();
      const cart = /name="i" value="(\d+)"><button>Prove this order fits/.exec(home)![1];
      const ask = await fetch(`${shop}/ask`, { method: 'POST', body: new URLSearchParams({ i: cart }), redirect: 'manual' });
      expect(ask.status, kind).toBe(503);
      await stop();
    }
    // The control: the same good content as a regular file is read, and the shop takes orders.
    const dir = tmp('regular');
    const ports = [await freePort(), await freePort()];
    fs.writeFileSync(path.join(dir, `shop-${ports[0]}-orders.json`), JSON.stringify({ orders: [], nonces: [], commitments: [] }));
    const shop = await shopsAt(dir, ports);
    const home = await (await fetch(`${shop}/`)).text();
    const cart = /name="i" value="(\d+)"><button>Prove this order fits/.exec(home)![1];
    expect((await fetch(`${shop}/ask`, { method: 'POST', body: new URLSearchParams({ i: cart }), redirect: 'manual' })).status).toBe(303);
  }, 60_000);

  it('a shop that cannot read its saved orders and used proofs checks no proof and takes no order', async () => {
    const dir = tmp('broken');
    const ports = [await freePort(), await freePort()];
    await shopsAt(dir, ports);
    await stop();
    fs.writeFileSync(path.join(dir, `shop-${ports[0]}-orders.json`), '{not json');
    const shop = await shopsAt(dir, ports);
    const home = await (await fetch(`${shop}/`)).text();
    const cart = /name="i" value="(\d+)"><button>Prove this order fits/.exec(home)![1];
    const ask = await fetch(`${shop}/ask`, { method: 'POST', body: new URLSearchParams({ i: cart }), redirect: 'manual' });
    expect(ask.status).toBe(503);
    const cb = await fetch(`${shop}/callback`, { method: 'POST', body: new URLSearchParams({ response: '{}', request: '{}' }) });
    expect([400, 503]).toContain(cb.status);
  }, 60_000);
});
