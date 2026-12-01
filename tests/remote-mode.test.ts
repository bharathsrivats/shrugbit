// Remote mode: the vault on a cloud server behind an HTTPS proxy. Every page and call needs a session started with the
// vault's passphrase; the cookie is HttpOnly, Secure, SameSite=Strict; wrong passphrases are rate-limited; other hosts
// and other sites are refused; an unencrypted vault cannot be put online.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { encryptVault, lock } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-remote-'));
const PASS = 'remote mode test passphrase, long';
const PUBLIC = 'https://vault.example.com';
let server: http.Server;
let port = 0;
/** The device cookie a browser gets on its first sign-in. */
let device = '';
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

/** A request as the proxy would forward it: to this machine, with the public Host (and Origin for writes). */
function req(method: string, p: string, opts: { host?: string; origin?: string | null; cookie?: string; body?: unknown } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const headers: Record<string, string> = { Host: opts.host ?? 'vault.example.com' };
    if (opts.origin !== null) headers.Origin = opts.origin ?? PUBLIC;
    if (opts.cookie) headers.Cookie = opts.cookie;
    if (body) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(body)); }
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', c => { t += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

beforeAll(async () => {
  addItem({ kind: 'note', text: 'Remote mode test note.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  lock(root);
  port = await freePort();
  server = createUiServer({ port, mcpPort: port + 1, root, publicUrl: PUBLIC });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server?.close(); });

describe('remote mode', () => {
  it('refuses a plain-http public address', () => {
    expect(() => createUiServer({ port: 1, mcpPort: 2, root, publicUrl: 'http://vault.example.com' })).toThrow(/https/);
  });
  it('without a session: pages send you to sign in, calls are refused', async () => {
    const page = await req('GET', '/');
    expect(page.status).toBe(303);
    expect(page.headers.location).toBe('/login');
    expect((await req('POST', '/api/chest/list', { body: {} })).status).toBe(401);
    expect((await req('GET', '/export.md?preset=device')).status).toBe(401);
    expect((await req('GET', '/login')).status).toBe(200);
  });
  it('another host or another site is refused before anything else', async () => {
    expect((await req('GET', '/login', { host: 'evil.example' })).status).toBe(421);
    expect((await req('POST', '/login', { origin: 'https://evil.example', body: { secret: PASS } })).status).toBe(403);
    expect((await req('POST', '/login', { origin: null, body: { secret: PASS } })).status).toBe(403);
  });
  it('the passphrase starts a session in a cookie scripts cannot read and other sites cannot send', async () => {
    expect((await req('POST', '/login', { body: { secret: 'wrong passphrase entirely' } })).status).toBe(401);
    const ok = await req('POST', '/login', { body: { secret: PASS } });
    expect(ok.status).toBe(200);
    const cookie = String(ok.headers['set-cookie']?.[0] ?? '');
    expect(cookie).toMatch(/^shrugbit_session=[A-Za-z0-9_-]{43};/);
    for (const attr of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) expect(cookie).toContain(attr);
    expect(ok.headers['strict-transport-security']).toBe('max-age=31536000');
    const c = cookie.split(';')[0];
    // A second cookie marks this browser as one that has signed in before, sent only to the sign-in call.
    const dev = String(ok.headers['set-cookie']?.[1] ?? '');
    expect(dev).toMatch(/^shrugbit_device=[A-Za-z0-9_-]{43};/);
    for (const attr of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/login']) expect(dev).toContain(attr);
    device = dev.split(';')[0];
    expect(fs.readFileSync(`${path.resolve(root)}.devices.json`, 'utf8')).not.toContain(device.split('=')[1]);
    expect((await req('GET', '/', { cookie: c })).status).toBe(200);
    expect((await req('POST', '/api/chest/list', { cookie: c, body: {} })).status).toBe(200);
    // A write from another site carries no cookie (SameSite) and is refused by origin anyway.
    expect((await req('POST', '/api/chest/list', { cookie: c, origin: 'https://evil.example', body: {} })).status).toBe(403);
    // A made-up session id is not a session.
    expect((await req('GET', '/', { cookie: `shrugbit_session=${'A'.repeat(43)}` })).status).toBe(303);
    // Signing out ends it.
    expect((await req('POST', '/logout', { cookie: c, body: {} })).status).toBe(200);
    expect((await req('GET', '/', { cookie: c })).status).toBe(303);
  });
  it('online, a weak new passphrase is refused, and the chest page says what a rented server can see', async () => {
    const ok = await req('POST', '/login', { body: { secret: PASS } });
    const c = String(ok.headers['set-cookie']?.[0] ?? '').split(';')[0];
    // A session cookie alone cannot change the passphrase: it takes the current one (2026-10-20).
    expect((await req('POST', '/api/vault/passphrase', { cookie: c, body: { passphrase: 'a stolen session picks this' } })).status).toBe(401);
    const weak = await req('POST', '/api/vault/passphrase', { cookie: c, body: { passphrase: 'short', again: 'short', current: PASS } });
    expect(weak.status).toBe(400);
    expect(weak.text).toMatch(/12 characters/);
    expect((await req('POST', '/api/vault/passphrase', { cookie: c, body: { passphrase: 'aaaaaaaaaaaaaaaa', again: 'aaaaaaaaaaaaaaaa', current: PASS } })).status).toBe(400);
    expect((await req('POST', '/api/vault/passphrase', { cookie: c, body: { passphrase: PASS, again: PASS, current: PASS } })).status).toBe(200);
    const chest = await req('GET', '/chest', { cookie: c });
    expect(chest.status).toBe(200);
    expect(chest.text).toContain('This vault runs on a server you rent');
  });
  it('after 10 wrong passphrases in 15 minutes, signing in pauses (even with the right one), but not for a browser that signed in before', async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await req('POST', '/login', { body: { secret: `wrong ${i} passphrase` } })).status;
    expect(last).toBe(429);
    expect((await req('POST', '/login', { body: { secret: PASS } })).status).toBe(429);
    // A made-up device cookie is a stranger.
    expect((await req('POST', '/login', { cookie: `shrugbit_device=${'B'.repeat(43)}`, body: { secret: PASS } })).status).toBe(429);
    // The owner's browser has its own count: the strangers' guesses did not lock it out.
    const owner = await req('POST', '/login', { cookie: device, body: { secret: PASS } });
    expect(owner.status).toBe(200);
    expect(owner.headers['set-cookie']?.length).toBe(1);
    // And its own count still stops guessing from that browser.
    for (let i = 0; i < 10; i++) last = (await req('POST', '/login', { cookie: device, body: { secret: `wrong again ${i}` } })).status;
    expect(last).toBe(401);
    expect((await req('POST', '/login', { cookie: device, body: { secret: PASS } })).status).toBe(429);
  });
});
