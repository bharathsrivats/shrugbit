// The browser's key on this computer, from the project's own red-team: with only an Origin header, which any
// program can write, one `curl` from another process read a private note, read an Iron Chest value and created an app
// token. Now every page and call needs a cookie with a key from a file only this account can read, handed to the browser by
// an open link. And another website may only navigate to Shrugbit, never make it read the vault for an embedded image.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { loadGrants } from '../src/connect/grants.js';
import { createUiServer } from '../src/server.js';
import { localKeyFile, readLocalKey } from '../src/secure/local-key.js';
import { getOpen, ownHostOf, ownOriginOf, openOnOwnHost, openOnPlainLocalhost } from './helpers/own-host-open.js';
import { freePort } from './helpers/ports.js';

const NOTE = 'Seen by Dr Quill about Zorblax syndrome.';
const roots: string[] = [];
const servers: http.Server[] = [];
async function start(localAuth: boolean) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-local-key-'));
  roots.push(root);
  addItem({ kind: 'note', text: NOTE, share: 'personal' }, root);
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, localAuth });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const origin = `http://localhost:${port}`;
  const get = (p: string, headers: Record<string, string> = {}) => fetch(`${origin}${p}`, { headers, redirect: 'manual' });
  const post = (p: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...headers }, body: JSON.stringify(body) });
  // A request that carries the key goes to the own host, as a browser's does.
  const getOwn = (p: string, headers: Record<string, string> = {}) => fetch(`${ownOriginOf(root, port)}${p}`, { headers, redirect: 'manual' });
  const postOwn = (p: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${ownOriginOf(root, port)}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ownOriginOf(root, port), ...headers }, body: JSON.stringify(body) });
  return { root, port, origin, get, post, getOwn, postOwn };
}
afterAll(() => { for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('the browser key', () => {
  let s: Awaited<ReturnType<typeof start>>;
  let key = '';
  let cookie = '';
  beforeAll(async () => { s = await start(true); key = readLocalKey(s.root)!; });

  it('is made on first start, readable by this account only', () => {
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(fs.statSync(localKeyFile(s.root)).mode & 0o777).toBe(0o600);
  });
  it('without it, another program gets nothing, with the right Origin header or not', async () => {
    const page = await s.get('/me', { Origin: s.origin });
    expect(page.status).toBe(401);
    const text = await page.text();
    expect(text).not.toContain('Zorblax');
    expect(text).toContain('Shrugbit');
    // The page is styled like the app (inline styles only), runs no script and cannot be framed (it showed unstyled).
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("style-src 'unsafe-inline'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toMatch(/script-src/);
    expect(text).not.toMatch(/<script/i);
    const create = await s.post('/api/grants/create', { vendor: 'Thief', kinds: ['note'], shares: ['personal'] });
    expect(create.status).toBe(401);
    expect(loadGrants(s.root).some(g => g.vendor === 'Thief')).toBe(false);
  });
  it('a wrong key gets nothing, and the open link never leads off this Shrugbit', async () => {
    const wrong = await s.get(`/open?k=${'0'.repeat(64)}`);
    expect(wrong.status).toBe(403);
    expect(wrong.headers.get('set-cookie')).toBeNull();
    for (const next of ['//evil.example/x', 'http://evil.example/', '/\\evil.example']) {
      // The own host's answer is a 200 page that moves on to the page asked for: it must go to '/', never off this Shrugbit.
      const r = await getOpen(s.port, `/open?k=${key}&next=${encodeURIComponent(next)}`, ownHostOf(s.root, s.port));
      expect(r.status, next).toBe(200);
      expect(r.headers.location, next).toBeUndefined();
      expect(r.body, next).toContain('data-to="/"');
      expect(r.body, next).toContain('<a href="/">');
      expect(r.body, next).not.toContain('evil.example');
      // And on plain localhost: the same, and no cookie.
      const p = await getOpen(s.port, `/open?k=${key}&next=${encodeURIComponent(next)}`, `localhost:${s.port}`);
      expect(p.body, next).not.toContain('evil.example');
      expect(p.cookie, next).toBe('');
    }
  });
  it('the open link lets this browser in, for this Shrugbit only', async () => {
    // Plain localhost is given no cookie (browsers send one there to every port).
    const plain = await openOnPlainLocalhost(s.port, s.root, '/me');
    expect(plain.cookie).toBe('');
    // The own host is: a 200 page that moves on to /me, with the cookie.
    const r = await openOnOwnHost(s.port, s.root, '/me');
    expect(r.status).toBe(200);
    expect(r.headers.location).toBeUndefined();
    expect(r.body).toContain('data-to="/me"');
    expect(r.setCookie).toHaveLength(1);
    const set = r.setCookie[0];
    expect(set).toMatch(new RegExp(`^shrugbit_local_${s.port}=${key};`));
    expect(set).toContain('HttpOnly');
    expect(set).toContain('SameSite=Lax');
    cookie = set.split(';')[0];
    const page = await s.getOwn('/me', { Cookie: cookie });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Zorblax');
    expect((await s.postOwn('/api/grants/create', { vendor: 'Mine', kinds: ['note'], shares: ['personal'] }, { Cookie: cookie })).status).toBe(200);
    // The same key under another Shrugbit's cookie name (another port) does not count.
    expect((await s.getOwn('/me', { Cookie: `shrugbit_local_${s.port + 1}=${key}` })).status).toBe(401);
  });
});

describe('another website', () => {
  it('may navigate to Shrugbit, but not make it read the vault for an embedded image or a script', async () => {
    const s = await start(false);
    // Raw requests, headers exactly as a browser sends them (fetch writes its own Sec-Fetch-Mode).
    const raw = (site: string, mode: string, dest: string) => new Promise<number>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: s.port, path: '/me', headers: { Host: `localhost:${s.port}`, 'Sec-Fetch-Site': site, 'Sec-Fetch-Mode': mode, 'Sec-Fetch-Dest': dest } }, r => { r.resume(); resolve(r.statusCode ?? 0); }).on('error', reject);
    });
    expect(await raw('cross-site', 'no-cors', 'image')).toBe(403);
    expect(await raw('cross-site', 'no-cors', 'script')).toBe(403);
    // Sent on to the front page: another site may open only the front page, Verify or a sign-in.
    expect(await raw('cross-site', 'navigate', 'document')).toBe(303);
    // Its own pages, and other pages on this computer, are unchanged.
    expect(await raw('same-origin', 'cors', 'empty')).toBe(200);
    expect(await raw('same-site', 'no-cors', 'image')).toBe(200);
  });
});
