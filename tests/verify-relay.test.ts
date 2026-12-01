// A website's question passed on by a connected app is answered for that app, not as the person at that site (2026-10-10).
// request_proof accepts a signed request "from a website" and the answer goes back to the app that passed it on, not to the
// site. It was answered with the person's private name for whatever site the request named, so an app could collect the
// person's names at other sites, and with a genuine request it passed along, sign in there as them. It could also invent a
// new site name for every question to get a fresh question limit each time, or name itself "app:..." and pose as a
// connected app on the card. And any web page could fill the Verify page with questions from an image tag. Found by the
// red-team lens of the 2026-10-10 improvement pass.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { checkRequest, createRequest, newAppKey, type Statement, type VerifyResponse } from '../src/verify/protocol.js';
import { decide, getDemoCredentials, loadWallet, submitRequest, resetMonth } from '../src/verify/holder.js';
import { KINDS } from '../src/context/doc.js';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-relay-'));
getDemoCredentials(root, { balance: 5200 }, 20);
const BANK = 'https://bank.example';
const bank = newAppKey();
const trip = createGrant({ vendor: 'Trip app', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root).grant;
const signin = (rpId: string, key = bank, statements: Statement[] = [{ type: 'signin' }]) =>
  createRequest({ rpId, rpName: 'Bank', secretKeyHex: key.secretKeyHex, statements, purpose: 'Sign in' });
const call = (g: Grant, name: string, args: Record<string, unknown>) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as Promise<{ result: { structuredContent: any } }>;
async function relay(g: Grant, request: unknown) {
  resetRateLimits();
  const id = (await call(g, 'request_proof', { request })).result.structuredContent.request_id as string;
  decide(root, id, 'allow');
  return (await call(g, 'get_proof', { request_id: id })).result.structuredContent as { status: string; response: VerifyResponse | null };
}

let server: http.Server;
let port = 0;
beforeAll(async () => {
  port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); });

describe('a request passed on by a connected app', () => {
  it('gets a private name made for that app, never the one the site knows the person by', async () => {
    const direct = decide(root, submitRequest(root, signin(BANK), 'web').id, 'allow');
    expect(direct.status).toBe('allowed');
    const viaTrip = await relay(trip, signin(BANK));
    expect(viaTrip.status).toBe('allowed');
    expect(viaTrip.response!.pseudonym).not.toBe(direct.response!.pseudonym);
    // Stable for that app and site, so a site it signs in to through the app still knows it next time.
    expect((await relay(trip, signin(BANK))).response!.pseudonym).toBe(viaTrip.response!.pseudonym);
    // Another app passing on the same site's request gets yet another name.
    const other = createGrant({ vendor: 'Other app', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root).grant;
    const viaOther = await relay(other, signin(BANK));
    expect(new Set([direct.response!.pseudonym, viaTrip.response!.pseudonym, viaOther.response!.pseudonym]).size).toBe(3);
    expect(loadWallet(root).log.filter(e => e.via === trip.id).length).toBe(2);
  });

  it('inventing a new site name for each question does not give the app more questions', async () => {
    const g = createGrant({ vendor: 'Ladder app', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root).grant;
    const out = [];
    for (const [i, min] of [9000, 8000, 7000, 6000, 5000].entries()) {
      const k = newAppKey();
      out.push((await relay(g, signin(`https://site-${i}.example`, k, [{ type: 'atLeast', attr: 'balance_usd', min }]))).status);
    }
    // Four false questions, then the true one is refused: the app learned nothing from where the refusals stopped.
    expect(out).toEqual(['denied', 'denied', 'denied', 'denied', 'denied']);
    // Since 2026-10-11 the refusals also fill the month across all apps; once the person starts it again, the app's own
    // limit is what refuses it: one asker, whatever site names it invented.
    resetMonth(root, 'balance_usd');
    expect((await relay(g, signin('https://site-5.example', newAppKey(), [{ type: 'atLeast', attr: 'balance_usd', min: 5000 }]))).status).toBe('denied');
    const last = Object.values(loadWallet(root).pending).filter(p => p.grantId === g.id).sort((a, b) => a.created.localeCompare(b.created)).at(-1)!;
    expect(last.error).toMatch(/this app has asked/);
  });

  it('a request must name a web address, so it cannot pose as a connected app or something else', () => {
    for (const id of ['app:abc', 'bank', 'https://bank.example/login', 'ftp://bank.example', 'javascript:alert(1)']) expect(checkRequest(signin(id)).ok, id).toBe(false);
    // A name is what the card shows in large type: one to 60 characters, checked before anything else is believed.
    const long = signin(BANK);
    long.rp.name = 'x'.repeat(61);
    expect(checkRequest(long)).toMatchObject({ ok: false, error: expect.stringMatching(/name/) });
    expect(checkRequest(createRequest({ rpId: BANK, rpName: '  ', secretKeyHex: bank.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'p' }))).toMatchObject({ ok: false, error: expect.stringMatching(/name/) });
    expect(checkRequest(signin(BANK)).ok).toBe(true);
    expect(checkRequest(signin('http://127.0.0.1:3470')).ok).toBe(true);
  });

  it('the card says which app passed it on, and that the app receives the answer', async () => {
    resetRateLimits();
    await call(trip, 'request_proof', { request: signin(BANK, bank, [{ type: 'atLeast', attr: 'balance_usd', min: 100 }]) });
    const page = await (await fetch(`http://127.0.0.1:${port}/verify`)).text();
    expect(page).toContain('Passed on by <b>Trip app</b>, an app you connected.');
    expect(page).toContain('Trip app receives only yes for each line');
  });
});

describe('a website question is queued only when the person opens its link', () => {
  const link = (r: unknown) => `http://127.0.0.1:${port}/verify?req=${Buffer.from(JSON.stringify(r)).toString('base64url')}`;
  const waiting = () => Object.values(loadWallet(root).pending).filter(p => !p.grantId && p.status === 'pending').length;
  // Node's fetch always sends "Sec-Fetch-Mode: cors", so the request is written by hand, exactly as a browser sends it.
  const open = (url: string, headers: Record<string, string>) => new Promise<number>((res, rej) => { http.get(url, { headers }, r => { r.resume(); res(r.statusCode ?? 0); }).on('error', rej); });
  it('an image or a script on another page cannot queue one', async () => {
    const before = waiting();
    for (const [dest, mode] of [['image', 'no-cors'], ['iframe', 'navigate'], ['empty', 'cors']]) {
      expect(await open(link(signin('https://drive-by.example', newAppKey())), { 'Sec-Fetch-Dest': dest, 'Sec-Fetch-Mode': mode, 'Sec-Fetch-Site': 'cross-site' }), dest).toBe(403);
    }
    expect(waiting()).toBe(before);
    expect(await open(link(signin('https://opened.example', newAppKey())), { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-User': '?1' })).toBe(303);
    expect(waiting()).toBe(before + 1);
  });
  it('one site can leave at most five questions waiting', () => {
    const k = newAppKey();
    for (let i = 0; i < 4; i++) submitRequest(root, signin('https://busy.example', k, [{ type: 'atLeast', attr: 'balance_usd', min: 100 + i }]), 'web');
    submitRequest(root, signin('https://busy.example', k, [{ type: 'atLeast', attr: 'balance_usd', min: 200 }]), 'web');
    expect(() => submitRequest(root, signin('https://busy.example', k, [{ type: 'atLeast', attr: 'balance_usd', min: 300 }]), 'web')).toThrow(/too many questions are waiting/);
  });
});
