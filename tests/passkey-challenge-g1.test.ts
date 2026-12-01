// Green audit G-1 (2026-11-28): a stranger with no sign-in asked for passkey challenges until the owner's own challenge was pushed
// out of a shared table of 64, so the owner's right passkey answer was refused, counted against the owner's own browser, and after
// ten the right passphrase was paused for 15 minutes (SECURITY.md control 27). Each test fails on a460c7b's custody.ts and server.ts.
// It guards the class: nothing a stranger can send before proving anything may change the owner's result.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault, lock, vaultStatus } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { Challenges } from '../src/secure/custody.js';
import { b64u } from '../src/secure/webauthn.js';

const PASS = 'custody test passphrase, nice and long';
const HOST = 'vault.example.com';
const ORIGIN = `https://${HOST}`;
const FACT = 'The spare key is in locker 17-C at Harrow depot.';
const REPO = path.resolve(import.meta.dirname, '..');

const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

type Res = { status: number; headers: http.IncomingHttpHeaders; text: string };
function req(port: number, method: string, p: string, o: { cookie?: string; body?: unknown; origin?: string | null } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const body = o.body === undefined ? undefined : JSON.stringify(o.body);
    const headers: Record<string, string> = { Host: HOST };
    if (o.origin !== null) headers.Origin = o.origin ?? ORIGIN;
    if (o.cookie) headers.Cookie = o.cookie;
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

/** A locked vault holding one planted fact, on a server as the proxy would reach it. */
async function vault(): Promise<{ root: string; port: number }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-custody-'));
  made.push(dir);
  const root = path.join(dir, 'vault');
  addItem({ kind: 'note', text: FACT, share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  lock(root);
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, publicUrl: ORIGIN });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  return { root, port };
}
const signIn = async (port: number) => String((await req(port, 'POST', '/login', { body: { secret: PASS } })).headers['set-cookie']?.[0] ?? '').split(';')[0];
const reads = async (port: number, cookie: string) => (await req(port, 'GET', '/me', { cookie })).text.includes(FACT);

// --- A passkey, in software ---
function cborEnc(v: unknown): Buffer {
  const head = (major: number, n: number) => n < 24 ? Buffer.from([major << 5 | n]) : n < 256 ? Buffer.from([major << 5 | 24, n]) : Buffer.from([major << 5 | 25, n >> 8, n & 255]);
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cborEnc(k), cborEnc(x)])]);
  throw new Error('cbor');
}
const sha = (b: string | Buffer) => createHash('sha256').update(b).digest();
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const F = { UP: 1, UV: 4, AT: 0x40 };

class Passkey {
  id = randomBytes(32);
  kek = randomBytes(32);
  counter = 0;
  private priv: KeyObject;
  private cose: Buffer;
  constructor(readonly alg: 'ES256' | 'EdDSA' = 'ES256') {
    if (alg === 'ES256') {
      const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const j = publicKey.export({ format: 'jwk' });
      this.priv = privateKey;
      this.cose = cborEnc(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(j.x!, 'base64url')], [-3, Buffer.from(j.y!, 'base64url')]]));
    } else {
      const { publicKey, privateKey } = generateKeyPairSync('ed25519');
      const j = publicKey.export({ format: 'jwk' });
      this.priv = privateKey;
      this.cose = cborEnc(new Map<number, unknown>([[1, 1], [3, -8], [-1, 6], [-2, Buffer.from(j.x!, 'base64url')]]));
    }
  }
  private cd(type: string, challenge: string, origin: string) { return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false })); }
  create(challenge: string, o: { origin?: string; rpId?: string; flags?: number; type?: string } = {}) {
    const auth = Buffer.concat([sha(o.rpId ?? HOST), Buffer.from([o.flags ?? (F.UP | F.UV | F.AT)]), u32(this.counter), Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, this.cose]);
    return { attestationObject: b64u(cborEnc(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', auth]]))), clientDataJSON: b64u(this.cd(o.type ?? 'webauthn.create', challenge, o.origin ?? ORIGIN)) };
  }
  get(challenge: string, o: { origin?: string; rpId?: string; flags?: number; counter?: number; type?: string; tamper?: boolean; other?: Passkey } = {}) {
    const cd = this.cd(o.type ?? 'webauthn.get', challenge, o.origin ?? ORIGIN);
    const auth = Buffer.concat([sha(o.rpId ?? HOST), Buffer.from([o.flags ?? (F.UP | F.UV)]), u32(o.counter ?? this.counter)]);
    const signer = o.other ?? this;
    const sig = sign(signer.alg === 'ES256' ? 'sha256' : null, Buffer.concat([auth, sha(cd)]), signer.priv);
    if (o.tamper) sig[sig.length - 1] ^= 1;
    return { id: b64u(this.id), challenge, authenticatorData: b64u(auth), clientDataJSON: b64u(cd), signature: b64u(sig), kek: b64u(this.kek) };
  }
}

async function addKey(port: number, cookie: string, k: Passkey, secret = PASS): Promise<Res> {
  const b = JSON.parse((await req(port, 'POST', '/api/passkey/begin', { cookie, body: {} })).text);
  return req(port, 'POST', '/api/passkey/add', { cookie, body: { secret, name: 'Test phone', challenge: b.challenge, kek: b64u(k.kek), ...k.create(b.challenge) } });
}
const options = async (port: number) => JSON.parse((await req(port, 'POST', '/login/passkey/options', { body: {} })).text) as { challenge: string; rpId: string; salt: string };
const lockWith = async (port: number, cookie: string) => expect((await req(port, 'POST', '/api/vault/lock', { cookie, body: {} })).status).toBe(200);

/** The owner signs in once with the passphrase (session plus device cookie), adds a passkey, and locks. */
async function owner() {
  const v = await vault();
  const first = await req(v.port, 'POST', '/login', { body: { secret: PASS } });
  expect(first.status).toBe(200);
  const cookies = (first.headers['set-cookie'] ?? []).map(c => c.split(';')[0]);
  const session = cookies[0];
  const device = cookies.find(c => c !== session) ?? '';
  expect(device).not.toBe('');
  const k = new Passkey();
  expect((await addKey(v.port, session, k)).status).toBe(200);
  await lockWith(v.port, session);
  return { ...v, device, k };
}
const ownerOptions = async (port: number, device: string) => JSON.parse((await req(port, 'POST', '/login/passkey/options', { cookie: device, body: {} })).text) as { challenge: string };
async function flood(port: number, n: number) {
  for (let i = 0; i < n; i += 50) await Promise.all(Array.from({ length: Math.min(50, n - i) }, () => req(port, 'POST', '/login/passkey/options', { body: {} })));
}

describe('G-1: a stranger cannot push out the owner\'s passkey challenge or spend the owner\'s count', () => {
  it('owner options, a cookieless stranger asks 1,000 times, the owner\'s answer opens the vault; ten times; then the right passphrase works', async () => {
    const v = await owner();
    for (let round = 0; round < 10; round++) {
      const o = await ownerOptions(v.port, v.device);
      await flood(v.port, 1000);
      const r = await req(v.port, 'POST', '/login/passkey', { cookie: v.device, body: v.k.get(o.challenge) });
      expect(r.status, `round ${round + 1}: ${r.text}`).toBe(200);
      expect(vaultStatus(v.root).unlocked).toBe(true);
      await lockWith(v.port, String(r.headers['set-cookie']?.[0] ?? '').split(';')[0]);
      expect(vaultStatus(v.root).unlocked).toBe(false);
    }
    const p = await req(v.port, 'POST', '/login', { cookie: v.device, body: { secret: PASS } });
    expect(p.status, p.text).toBe(200);
  }, 180_000);

  it('a challenge the server never issued, or a stale one, is refused (401, vault shut) and is not counted against the owner', async () => {
    const v = await owner();
    for (let i = 0; i < 15; i++) {
      const r = await req(v.port, 'POST', '/login/passkey', { cookie: v.device, body: v.k.get(b64u(randomBytes(40))) });
      expect(r.status).toBe(401);
    }
    expect(vaultStatus(v.root).unlocked).toBe(false);
    const o = await ownerOptions(v.port, v.device);
    expect((await req(v.port, 'POST', '/login/passkey', { cookie: v.device, body: v.k.get(o.challenge) })).status).toBe(200);
  }, 60_000);

  it('nothing got looser: ten wrong passkey answers on the owner\'s browser still pause it, right passkey and right passphrase included', async () => {
    const v = await owner();
    for (let i = 0; i < 10; i++) {
      const o = await ownerOptions(v.port, v.device);
      expect((await req(v.port, 'POST', '/login/passkey', { cookie: v.device, body: v.k.get(o.challenge, { tamper: true }) })).status).toBe(401);
    }
    const o = await ownerOptions(v.port, v.device);
    expect((await req(v.port, 'POST', '/login/passkey', { cookie: v.device, body: v.k.get(o.challenge) })).status).toBe(429);
    expect((await req(v.port, 'POST', '/login', { cookie: v.device, body: { secret: PASS } })).status).toBe(429);
    expect(vaultStatus(v.root).unlocked).toBe(false);
  }, 60_000);

  it('a right answer works once: replayed, it is refused and the vault stays shut', async () => {
    const v = await owner();
    const o = await ownerOptions(v.port, v.device);
    const a = v.k.get(o.challenge);
    const r = await req(v.port, 'POST', '/login/passkey', { cookie: v.device, body: a });
    expect(r.status).toBe(200);
    await lockWith(v.port, String(r.headers['set-cookie']?.[0] ?? '').split(';')[0]);
    expect((await req(v.port, 'POST', '/login/passkey', { body: a })).status).toBe(401);
    expect(vaultStatus(v.root).unlocked).toBe(false);
  }, 60_000);
});

describe('G-1 class guard, directly: no shared table a stranger can fill', () => {
  it('10,000 later challenges do not push out an earlier one', () => {
    const c = new Challenges();
    const mine = c.issue(1000);
    for (let i = 0; i < 10_000; i++) c.issue(1000 + i / 100);
    expect(c.take(mine, 1000 + 119_000)).toBe(true);
    expect(c.take(mine, 1000 + 119_000)).toBe(false);
  });
  it('a forged or altered challenge is refused, and one from another server start is refused', () => {
    const c = new Challenges();
    const a = c.issue(1000);
    const b = Buffer.from(a, 'base64url'); b[20] ^= 1;
    expect(c.fresh(b.toString('base64url'), 2000)).toBe(false);
    expect(new Challenges().fresh(a, 2000)).toBe(false);
    expect(c.fresh(a, 999)).toBe(false);
    expect(c.fresh(a + 'A', 2000)).toBe(false);
  });
});
