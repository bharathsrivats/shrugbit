// Every answer, even the shortest refusal, carries the same floor of security headers (2026-10-27, from
// scripts/headers-audit.ts). Before, the answers written outside the page helpers went without some of them: the refusals
// for another Host (421) and for another site (403), the "not let in" pages, the Claude Desktop extension download and every
// answer of the app endpoint (/mcp). On a vault served over the internet those refusals, and /mcp, also went without HSTS.
// The page helpers still set their own policy, with a nonce, on top of the floor.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { openOnOwnHost, openOnPlainLocalhost } from './helpers/own-host-open.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const roots: string[] = [];
const servers: http.Server[] = [];
type Answer = { status: number; headers: http.IncomingHttpHeaders };
function ask(port: number, method: string, p: string, headers: Record<string, string>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => { res.resume(); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers })); });
    r.on('error', reject);
    r.end();
  });
}
async function listen(server: http.Server): Promise<number> {
  const port = await freePort();
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  return port;
}
const root = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-headers-floor-')); roots.push(r); return r; };
afterAll(() => { for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

/** The floor: nothing sniffed, framed, cached or referred, and no script unless a page names its own. */
function floor(a: Answer) {
  expect(a.headers['x-content-type-options']).toBe('nosniff');
  expect(String(a.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
  expect(a.headers['referrer-policy']).toBe('no-referrer');
  expect(String(a.headers['cache-control'])).toContain('no-store');
}

describe('on this computer', () => {
  let port = 0;
  let cookie = '';
  let vault = '';
  beforeAll(async () => {
    vault = root();
    port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root: vault, localAuth: true });
    servers.push(server);
    await new Promise<void>(res => server.listen(port, '127.0.0.1', () => res()));
    cookie = `${localCookieName(port)}=${readLocalKey(vault)}`;
  });
  const host = () => `localhost:${port}`;

  it('another Host (421) gets the floor', async () => {
    const a = await ask(port, 'GET', '/', { Host: 'attacker.example' });
    expect(a.status).toBe(421);
    floor(a);
  });
  it('another site embedding a page (403) gets the floor', async () => {
    const a = await ask(port, 'GET', '/me', { Host: host(), Cookie: cookie, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' });
    expect(a.status).toBe(403);
    floor(a);
  });
  it('the "not let in" pages keep their own policy and gain nosniff', async () => {
    for (const p of ['/', `/open?k=${'f'.repeat(64)}`]) {
      const a = await ask(port, 'GET', p, { Host: host(), Accept: 'text/html' });
      expect([401, 403]).toContain(a.status);
      floor(a);
      expect(String(a.headers['content-security-policy'])).toContain("style-src 'unsafe-inline'");
      expect(String(a.headers['content-security-policy'])).not.toContain('script-src');
    }
  });
  it('the key link and the extension download get the floor; the cookie is unchanged', async () => {
    // The cookie is set on the own host only (G4-1): there a 200 page with the floor; on plain localhost, no cookie.
    const a = await openOnOwnHost(port, vault);
    expect(a.status).toBe(200);
    floor(a);
    expect(String(a.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Lax/);
    const plain = await openOnPlainLocalhost(port, vault);
    floor(plain);
    expect(plain.cookie).toBe('');
    const zip = await ask(port, 'GET', '/connect/shrugbit.mcpb', { Host: host(), Cookie: cookie });
    expect(zip.status).toBe(200);
    expect(zip.headers['content-type']).toBe('application/zip');
    floor(zip);
  });
  it("a page keeps its own policy with a nonce, not the floor's", async () => {
    const a = await ask(port, 'GET', '/me', { Host: host(), Cookie: cookie, Accept: 'text/html' });
    expect(a.status).toBe(200);
    floor(a);
    expect(String(a.headers['content-security-policy'])).toMatch(/script-src 'nonce-[A-Za-z0-9+/=]+'/);
    expect(a.headers['strict-transport-security']).toBeUndefined();
  });
});

describe('on a server (remote mode)', () => {
  it('refusals carry HSTS and the floor', async () => {
    const r = root();
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root: r, publicUrl: 'https://vault.example.test' });
    servers.push(server);
    await new Promise<void>(res => server.listen(port, '127.0.0.1', () => res()));
    for (const headers of [{ Host: 'attacker.example' }, { Host: 'vault.example.test', 'X-Forwarded-Proto': 'https', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' }]) {
      const a = await ask(port, 'GET', '/login', headers);
      expect([421, 403]).toContain(a.status);
      floor(a);
      expect(String(a.headers['strict-transport-security'])).toMatch(/max-age=31536000/);
    }
  });
});

describe('the app endpoint (/mcp)', () => {
  it('every answer carries the floor, and HSTS when served over the internet', async () => {
    const local = await listen(createMcpHttpServer({ port: 0, root: root() }));
    for (const [method, p] of [['GET', '/mcp'], ['POST', '/mcp'], ['GET', '/other']]) {
      const a = await ask(local, method, p, { Host: `127.0.0.1:${local}`, 'Content-Type': 'application/json' });
      expect([401, 404, 405]).toContain(a.status);
      floor(a);
      expect(a.headers['strict-transport-security']).toBeUndefined();
    }
    const hosted = await listen(createMcpHttpServer({ port: 0, root: root(), publicUrl: 'https://vault.example.test' }));
    const a = await ask(hosted, 'GET', '/mcp', { Host: `127.0.0.1:${hosted}` });
    floor(a);
    expect(String(a.headers['strict-transport-security'])).toMatch(/max-age=31536000/);
  });
});
