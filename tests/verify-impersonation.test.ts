// A site that names another site's address (2026-10-20, from the independent referee): can evil.example ask in
// shop.example's name and get the private name shop.example knows the person by? The private name is made for the address
// the question names, so the defence is where the answer may go: only to that address, carried by the person's own browser,
// and a different signing key than the site used before is flagged on the card. (A connected app passing a site's question
// on gets a name of its own: tests/verify-relay.test.ts.)
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { checkRequest, createRequest, newAppKey } from '../src/verify/protocol.js';
import { getDemoCredentials, submitRequest } from '../src/verify/holder.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey } from '../src/secure/local-key.js';

const SHOP = 'https://shop.example';
const shop = newAppKey();
const evil = newAppKey();
const ask = (key: { secretKeyHex: string }, callback?: string) =>
  createRequest({ rpId: SHOP, rpName: 'Shop', secretKeyHex: key.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'Sign in', callback });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

const cleanup: Array<() => void> = [];
afterAll(() => { for (const c of cleanup) c(); });

/** Each case gets its own wallet and server, with this browser let in. */
async function start() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-impersonation-'));
  getDemoCredentials(root, { balance: 5200 }, 20);
  const port = await freePort();
  const server: http.Server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  cleanup.push(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const origin = `http://localhost:${port}`;
  const cookie = `shrugbit_local_${port}=${readLocalKey(root)}`;
  const post = async (route: string, body: unknown, c?: string) => {
    const r = await fetch(`${origin}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(c ? { Cookie: c } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) as any };
  };
  return { root, origin, cookie, post };
}

describe("a site asking in another site's name", () => {
  it('cannot have the answer sent to itself', () => {
    for (const cb of ['https://evil.example/cb', 'https://shop.example.evil.example/cb', 'https://shop.example@evil.example/cb', 'http://shop.example/cb', 'javascript:alert(1)']) {
      expect(checkRequest(ask(evil, cb)).ok, cb).toBe(false);
    }
    expect(checkRequest(ask(evil, 'https://shop.example/cb')).ok).toBe(true);
  });
  it('the answer goes only to the named site, and a different key than last time is flagged', async () => {
    const { root, origin, cookie, post } = await start();
    // The real shop asks first; its key is remembered once the person answers.
    const first = submitRequest(root, ask(shop, 'https://shop.example/cb'), 'web');
    expect(first.keyNote).toBe('first time');
    const a = await post('/api/verify/decide', { id: first.id, decision: 'allow' }, cookie);
    expect(a.body.status).toBe('allowed');
    expect(new URL(a.body.callback).origin).toBe(SHOP);
    // Then evil.example asks in the shop's name, signing with its own key.
    const forged = submitRequest(root, ask(evil, 'https://shop.example/cb'), 'web');
    expect(forged.keyNote).toBe('KEY CHANGED');
    const page = await fetch(`${origin}/verify`, { headers: { Cookie: cookie } });
    expect(await page.text()).toContain('signed with a different key than last time');
    const b = await post('/api/verify/decide', { id: forged.id, decision: 'allow' }, cookie);
    expect(new URL(b.body.callback).origin).toBe(SHOP);
  });
  it('without a return address, the answer stays on this computer, behind the browser key', async () => {
    const { root, cookie, post } = await start();
    const quiet = submitRequest(root, ask(evil), 'web');
    const outsider = await post('/api/verify/decide', { id: quiet.id, decision: 'allow' });
    expect(outsider.status).toBe(401);
    expect(JSON.stringify(outsider.body)).not.toMatch(/pseudonym/);
    const mine = await post('/api/verify/decide', { id: quiet.id, decision: 'allow' }, cookie);
    expect(mine.body.callback).toBeNull();
  });
});
