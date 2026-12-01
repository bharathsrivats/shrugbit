// The demo shops, end to end (2026-10-10): a shop asks for "21 or older", the person allows it in Shrugbit, the shop checks the
// proof with the app-side code and keeps only what it learned. No test started a shop before; walking the demo found the
// shop's record showing universal time unlabelled ("14:17" for 07:17 in California), and the shop pages cannot run a script
// to show local time, so the column now says UTC.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import type http from 'node:http';
import { startShops } from '../src/demo/store.js';
import { decide, getDemoCredentials, submitRequest } from '../src/verify/holder.js';
import type { VerifyRequest } from '../src/verify/protocol.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const tmp = (t: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-shops-${t}-`));

describe('a demo shop asks for an age, checks the proof and keeps only the answer', () => {
  let servers: http.Server[] = [];
  const r = { request: null as VerifyRequest | null, result: '', page: '', replay: '' };
  beforeAll(async () => {
    const ports = [await freePort(), await freePort()];
    servers = startShops({ dir: tmp('keys'), ports, shrugbitUrl: 'http://127.0.0.1:9' });
    await Promise.all(servers.map(s => new Promise<void>(res => (s.listening ? res() : s.once('listening', () => res())))));
    const shop = `http://127.0.0.1:${ports[0]}`;
    // The shop asks: product 1 is the age-restricted decanter set. It sends the person to Shrugbit with a signed request.
    const ask = await fetch(`${shop}/ask`, { method: 'POST', body: new URLSearchParams({ i: '1' }), redirect: 'manual' });
    const req = JSON.parse(Buffer.from(new URL(ask.headers.get('location')!).searchParams.get('req')!, 'base64url').toString('utf8')) as VerifyRequest;
    r.request = req;
    // The person holds a date of birth from the demo DMV and allows the question.
    const root = tmp('person');
    getDemoCredentials(root, { birthDate: '1990-06-15' }, 2);
    const done = decide(root, submitRequest(root, req, 'web').id, 'allow');
    // Shrugbit's page posts the answer back to the shop's own address, as here.
    r.result = await (await fetch(`${shop}/callback`, { method: 'POST', body: new URLSearchParams({ response: JSON.stringify(done.response), request: JSON.stringify(req) }) })).text();
    r.page = await (await fetch(`${shop}/`)).text();
    r.replay = await (await fetch(`${shop}/replay`, { method: 'POST', body: new URLSearchParams() })).text();
  }, 60_000);
  afterAll(() => { for (const s of servers) s.close(); });

  it('the shop asks for the date of birth, to the day', () => {
    const st = r.request!.statements[0];
    expect(st.type === 'atMost' && st.attr).toBe('birth_date');
  });
  it('verifies the proof, says what it learned, and marks its times as UTC', () => {
    expect(r.result).toContain('Verified');
    expect(r.result).toContain('Age is 21 or older (born on or before');
    expect(r.page).toContain('When (UTC)');
    for (const v of ['19900615', '15 June 1990', '1990-06-15']) expect(r.page).not.toContain(v);
  });
  it('a replayed proof is refused', () => {
    expect(r.replay).toContain('Refused');
    expect(r.replay).toContain('already answered once');
  });
});
