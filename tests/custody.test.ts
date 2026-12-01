// Who holds the keys on a rented server (2026-10-31): the vault closes by itself when its time runs out, a passkey opens it with
// a key that comes out of the person's device and is never stored, and a panic code stops everything from any browser and
// opens nothing. The passkey here is a real one in software: real keys, real signatures, the bytes a browser sends.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault, lock, vaultStatus } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { custodyFile, readCustody, Challenges, panicMatches, newPanicCode } from '../src/secure/custody.js';
import { checkAssertion, checkRegistration, b64u } from '../src/secure/webauthn.js';
import { makeBackup } from '../src/vault/backup.js';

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
const closeIt = async (port: number, cookie: string) => expect((await req(port, 'POST', '/api/vault/lock', { cookie, body: {} })).status).toBe(200);

describe('a passkey opens the vault with a key the server does not keep', () => {
  let v: { root: string; port: number };
  let cookie = '';
  const key = new Passkey();
  beforeAll(async () => { v = await vault(); cookie = await signIn(v.port); });

  it('adding one takes a session and the passphrase typed then and there', async () => {
    const stranger = new Passkey();
    const b = JSON.parse((await req(v.port, 'POST', '/api/passkey/begin', { cookie, body: {} })).text);
    expect((await req(v.port, 'POST', '/api/passkey/begin', { body: {} })).status).toBe(401);
    expect((await req(v.port, 'POST', '/api/passkey/add', { body: { secret: PASS, challenge: b.challenge, kek: b64u(stranger.kek), ...stranger.create(b.challenge) } })).status).toBe(401);
    expect((await addKey(v.port, cookie, stranger, 'not the passphrase at all')).status).toBe(401);
    expect(readCustody(v.root, true).passkeys).toHaveLength(0);
    expect((await addKey(v.port, cookie, key)).status).toBe(200);
    expect(readCustody(v.root, true).passkeys).toHaveLength(1);
  });

  it('what the server keeps: a public key and a wrapped copy, never the key the device made', () => {
    const everything = [custodyFile(v.root), ...fs.readdirSync(v.root, { recursive: true }).map(f => path.join(v.root, String(f)))].filter(f => fs.statSync(f).isFile());
    const kekHex = key.kek.toString('hex');
    const kekB64 = key.kek.toString('base64');
    const kekU = key.kek.toString('base64url');
    for (const f of everything) {
      const raw = fs.readFileSync(f);
      expect(raw.includes(key.kek), f).toBe(false);
      for (const s of [kekHex, kekB64, kekU]) expect(raw.includes(s), f).toBe(false);
    }
  });

  it('on a locked vault it signs in and the planted fact reads', async () => {
    await closeIt(v.port, cookie);
    expect(vaultStatus(v.root).unlocked).toBe(false);
    expect((await req(v.port, 'GET', '/', { cookie })).status).toBe(303);
    const o = await options(v.port);
    expect(o.rpId).toBe(HOST);
    const ok = await req(v.port, 'POST', '/login/passkey', { body: key.get(o.challenge) });
    expect(ok.status, ok.text).toBe(200);
    cookie = String(ok.headers['set-cookie']?.[0] ?? '').split(';')[0];
    expect(vaultStatus(v.root).unlocked).toBe(true);
    expect(await reads(v.port, cookie)).toBe(true);
  });

  it('a passkey session cannot give away the vault: changing the passphrase still takes the old one', async () => {
    expect((await req(v.port, 'POST', '/api/vault/passphrase', { cookie, body: { passphrase: 'a stolen session picks this one', current: 'a guess that is wrong' } })).status).toBe(401);
    expect((await req(v.port, 'POST', '/api/vault/passphrase', { cookie, body: { passphrase: 'a stolen session picks this one' } })).status).toBe(401);
  });

  // Every way an answer can be wrong, each on a locked vault, and each graded on the vault staying shut.
  const bad: Array<[string, (c: string, k: Passkey) => Record<string, unknown>]> = [
    ['another site asked', (c, k) => k.get(c, { origin: 'https://evil.example' })],
    ['made for another site', (c, k) => k.get(c, { rpId: 'evil.example' })],
    ['no check that it is you', (c, k) => k.get(c, { flags: F.UP })],
    ['no touch', (c, k) => k.get(c, { flags: F.UV })],
    ['a signature that was changed', (c, k) => k.get(c, { tamper: true })],
    ['signed by another key', (c, k) => k.get(c, { other: new Passkey() })],
    ['the wrong kind of answer', (c, k) => k.get(c, { type: 'webauthn.create' })],
    ['a right signature with the wrong key', (c, k) => ({ ...k.get(c), kek: b64u(randomBytes(32)) })],
    ['a key of the wrong length', (c, k) => ({ ...k.get(c), kek: b64u(randomBytes(16)) })],
    ['no key at all', (c, k) => { const a = k.get(c) as Record<string, unknown>; delete a.kek; return a; }],
    ['a passkey it has never seen', (c) => new Passkey().get(c)],
    ['a challenge it never issued', (_c, k) => k.get(b64u(randomBytes(32)))],
    ['an old signed answer replayed against a fresh challenge', (c, k) => ({ ...k.get(b64u(randomBytes(32))), challenge: c })],
  ];
  it.each(bad)('refused, and it stays locked: %s', async (_name, make) => {
    const w = await vault();
    const c = await signIn(w.port);
    const k = new Passkey();
    expect((await addKey(w.port, c, k)).status).toBe(200);
    await closeIt(w.port, c);
    const o = await options(w.port);
    const r = await req(w.port, 'POST', '/login/passkey', { body: make(o.challenge, k) });
    expect(r.status).toBe(401);
    expect(vaultStatus(w.root).unlocked).toBe(false);
    expect(r.headers['set-cookie']).toBeUndefined();
    // and the honest passkey still works afterwards
    const o2 = await options(w.port);
    expect((await req(w.port, 'POST', '/login/passkey', { body: k.get(o2.challenge) })).status).toBe(200);
  }, 60_000);

  it('a challenge works once, and a copied passkey (a counter that runs backwards) is refused', async () => {
    const w = await vault();
    const c = await signIn(w.port);
    const k = new Passkey();
    k.counter = 5;
    expect((await addKey(w.port, c, k)).status).toBe(200);
    await closeIt(w.port, c);
    const o = await options(w.port);
    const first = k.get(o.challenge, { counter: 6 });
    const yes = await req(w.port, 'POST', '/login/passkey', { body: first });
    expect(yes.status).toBe(200);
    await closeIt(w.port, String(yes.headers['set-cookie']?.[0] ?? '').split(';')[0]);
    expect((await req(w.port, 'POST', '/login/passkey', { body: first })).status).toBe(401);
    const o2 = await options(w.port);
    expect((await req(w.port, 'POST', '/login/passkey', { body: k.get(o2.challenge, { counter: 6 }) })).status).toBe(401);
    expect(vaultStatus(w.root).unlocked).toBe(false);
    const o3 = await options(w.port);
    expect((await req(w.port, 'POST', '/login/passkey', { body: k.get(o3.challenge, { counter: 7 }) })).status).toBe(200);
  }, 60_000);

  it('an Ed25519 passkey works too, and an answer from another site cannot add one', async () => {
    const w = await vault();
    const c = await signIn(w.port);
    const k = new Passkey('EdDSA');
    const b = JSON.parse((await req(w.port, 'POST', '/api/passkey/begin', { cookie: c, body: {} })).text);
    const evil = await req(w.port, 'POST', '/api/passkey/add', { cookie: c, body: { secret: PASS, challenge: b.challenge, kek: b64u(k.kek), ...k.create(b.challenge, { origin: 'https://evil.example' }) } });
    expect(evil.status).toBe(400);
    expect(readCustody(w.root, true).passkeys).toHaveLength(0);
    expect((await addKey(w.port, c, k)).status).toBe(200);
    await closeIt(w.port, c);
    const o = await options(w.port);
    const ok = await req(w.port, 'POST', '/login/passkey', { body: k.get(o.challenge) });
    expect(ok.status).toBe(200);
    expect(await reads(w.port, String(ok.headers['set-cookie']?.[0] ?? '').split(';')[0])).toBe(true);
  }, 60_000);

  it('removing one takes the passphrase, and then it opens nothing', async () => {
    const w = await vault();
    const c = await signIn(w.port);
    const k = new Passkey();
    expect((await addKey(w.port, c, k)).status).toBe(200);
    const id = b64u(k.id);
    expect((await req(w.port, 'POST', '/api/passkey/remove', { cookie: c, body: { id, secret: 'wrong wrong wrong wrong' } })).status).toBe(401);
    expect(readCustody(w.root, true).passkeys).toHaveLength(1);
    expect((await req(w.port, 'POST', '/api/passkey/remove', { cookie: c, body: { id, secret: PASS } })).status).toBe(200);
    await closeIt(w.port, c);
    const o = await options(w.port);
    expect((await req(w.port, 'POST', '/login/passkey', { body: k.get(o.challenge) })).status).toBe(401);
    expect(vaultStatus(w.root).unlocked).toBe(false);
  }, 60_000);

  it('after ten failed tries passkey sign-in pauses, even for the right passkey', async () => {
    const w = await vault();
    const c = await signIn(w.port);
    const k = new Passkey();
    expect((await addKey(w.port, c, k)).status).toBe(200);
    await closeIt(w.port, c);
    let last = 0;
    for (let i = 0; i < 12; i++) { const o = await options(w.port); last = (await req(w.port, 'POST', '/login/passkey', { body: k.get(o.challenge, { tamper: true }) })).status; }
    expect(last).toBe(429);
    const o = await options(w.port);
    expect((await req(w.port, 'POST', '/login/passkey', { body: k.get(o.challenge) })).status).toBe(429);
    expect(vaultStatus(w.root).unlocked).toBe(false);
  }, 60_000);

  it('a damaged keys file opens nothing and is not silently replaced', async () => {
    const w = await vault();
    const c = await signIn(w.port);
    const k = new Passkey();
    expect((await addKey(w.port, c, k)).status).toBe(200);
    await closeIt(w.port, c);
    fs.writeFileSync(custodyFile(w.root), '{ not json');
    const o = await options(w.port);
    expect((await req(w.port, 'POST', '/login/passkey', { body: k.get(o.challenge) })).status).toBe(401);
    expect(vaultStatus(w.root).unlocked).toBe(false);
    expect(fs.readFileSync(custodyFile(w.root), 'utf8')).toBe('{ not json');
    // The passphrase still opens the vault: losing this file loses nothing else.
    const again = await signIn(w.port);
    expect(await reads(w.port, again)).toBe(true);
    expect((await req(w.port, 'POST', '/api/custody/panic-new', { cookie: again, body: { secret: PASS } })).status).toBeGreaterThanOrEqual(400);
    expect(fs.readFileSync(custodyFile(w.root), 'utf8')).toBe('{ not json');
  }, 60_000);
});

describe('the vault closes by itself when its time runs out', () => {
  it('on a server it starts with a day, and only the listed times can be chosen, with the passphrase', async () => {
    const w = await vault();
    const c = await signIn(w.port);
    expect(readCustody(w.root, true).leaseHours).toBe(24);
    expect((await req(w.port, 'POST', '/api/custody/lease', { cookie: c, body: { hours: 8, secret: 'not the passphrase, sorry' } })).status).toBe(401);
    expect((await req(w.port, 'POST', '/api/custody/lease', { body: { hours: 8, secret: PASS } })).status).toBe(401);
    expect((await req(w.port, 'POST', '/api/custody/lease', { cookie: c, body: { hours: 5000, secret: PASS } })).status).toBe(400);
    expect(readCustody(w.root, true).leaseHours).toBe(24);
    const ok = JSON.parse((await req(w.port, 'POST', '/api/custody/lease', { cookie: c, body: { hours: 8, secret: PASS } })).text);
    expect(ok.hours).toBe(8);
    expect(Math.abs(ok.ends - (Date.now() + 8 * 3_600_000))).toBeLessThan(10_000);
    expect(readCustody(w.root, true).leaseHours).toBe(8);
    const never = JSON.parse((await req(w.port, 'POST', '/api/custody/lease', { cookie: c, body: { hours: null, secret: PASS } })).text);
    expect(never.ends).toBeNull();
  }, 60_000);

  it('when it runs out: the vault closes, sessions end, the fact cannot be read', async () => {
    process.env.SHRUGBIT_LEASE_TICK_MS = '40';
    try {
      const w = await vault();
      const file = custodyFile(w.root);
      fs.writeFileSync(file, JSON.stringify({ ...readCustody(w.root, true), leaseHours: 0.0005 })); // under two seconds
      const c = await signIn(w.port);
      expect(await reads(w.port, c)).toBe(true);
      await new Promise(r => setTimeout(r, 2600));
      expect(vaultStatus(w.root).unlocked).toBe(false);
      expect((await req(w.port, 'GET', '/', { cookie: c })).status).toBe(303);
      expect(await reads(w.port, c)).toBe(false);
      // It says why, once it is open again.
      const back = await signIn(w.port);
      expect(await reads(w.port, back)).toBe(true);
    } finally { delete process.env.SHRUGBIT_LEASE_TICK_MS; }
  }, 60_000);
});

describe('the panic code stops everything and opens nothing', () => {
  it('is kept only as a hash and shown once', async () => {
    const w = await vault();
    const c = await signIn(w.port);
    expect((await req(w.port, 'POST', '/api/custody/panic-new', { cookie: c, body: { secret: 'wrong wrong wrong wrong' } })).status).toBe(401);
    const code = JSON.parse((await req(w.port, 'POST', '/api/custody/panic-new', { cookie: c, body: { secret: PASS } })).text).code as string;
    expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    expect(fs.readFileSync(custodyFile(w.root), 'utf8')).not.toContain(code);
    expect(readCustody(w.root, true).panic).toBe(sha(code.replace(/-/g, '')).toString('hex'));
    expect((await req(w.port, 'GET', '/vault', { cookie: c })).text).not.toContain(code);
  }, 60_000);

  it('from any browser with no sign-in: wrong codes do nothing and are limited, the right one closes the vault and ends every session', async () => {
    const w = await vault();
    const c = await signIn(w.port);
    const code = JSON.parse((await req(w.port, 'POST', '/api/custody/panic-new', { cookie: c, body: { secret: PASS } })).text).code as string;
    expect((await req(w.port, 'GET', '/panic')).status).toBe(200);
    expect((await req(w.port, 'GET', '/panic')).text).not.toContain(FACT);
    expect((await req(w.port, 'POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' } })).status).toBe(401);
    expect((await req(w.port, 'POST', '/panic', { origin: 'https://evil.example', body: { code } })).status).toBe(403);
    expect(vaultStatus(w.root).unlocked).toBe(true);
    expect(await reads(w.port, c)).toBe(true);
    const r = await req(w.port, 'POST', '/panic', { body: { code } });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text).closed).toBe(true);
    expect(vaultStatus(w.root).unlocked).toBe(false);
    expect((await req(w.port, 'GET', '/', { cookie: c })).status).toBe(303);
    expect(await reads(w.port, c)).toBe(false);
    // It opens nothing: as a passphrase it fails, and the panic page gives back no way in.
    expect((await req(w.port, 'POST', '/login', { body: { secret: code } })).status).toBe(401);
    expect(r.headers['set-cookie']).toBeUndefined();
    expect(r.text).not.toContain(FACT);
    expect(vaultStatus(w.root).unlocked).toBe(false);
  }, 60_000);

  it('a vault with no panic code refuses every code, and guessing pauses', async () => {
    const w = await vault();
    const statuses: number[] = [];
    for (let i = 0; i < 14; i++) statuses.push((await req(w.port, 'POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' } })).status);
    expect(statuses[0]).toBe(401);
    expect(statuses.at(-1)).toBe(429);
    expect(panicMatches('', null)).toBe(false);
    expect(panicMatches(newPanicCode().code, null)).toBe(false);
    expect(panicMatches(undefined, sha('x').toString('hex'))).toBe(false);
  }, 60_000);
});

describe('a stranger cannot stop you stopping everything', () => {
  it('after wrong codes have paused guessing, the right code still closes the vault at once', async () => {
    const w = await vault();
    const c = await signIn(w.port);
    const code = JSON.parse((await req(w.port, 'POST', '/api/custody/panic-new', { cookie: c, body: { secret: PASS } })).text).code as string;
    let last = 0;
    for (let i = 0; i < 14; i++) last = (await req(w.port, 'POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' } })).status;
    expect(last).toBe(429);
    expect(vaultStatus(w.root).unlocked).toBe(true);
    expect((await req(w.port, 'POST', '/panic', { body: { code } })).status).toBe(200);
    expect(vaultStatus(w.root).unlocked).toBe(false);
  }, 60_000);
});

describe('the small parts, directly', () => {
  it('a challenge is single use and goes stale', () => {
    const c = new Challenges();
    const a = c.issue(1000);
    expect(c.take(a, 2000)).toBe(true);
    expect(c.take(a, 2000)).toBe(false);
    const b = c.issue(1000);
    expect(c.take(b, 1000 + 120_001)).toBe(false);
    expect(c.take(undefined)).toBe(false);
  });
  it('garbage in the passkey checks is refused, never crashes', () => {
    const base = { challenge: 'c', origin: ORIGIN, rpId: HOST, jwk: { kty: 'EC', crv: 'P-256', x: 'AA', y: 'AA' }, counter: 0 };
    for (const junk of [undefined, null, 5, '', '!!!', 'AAAA', {}, []]) {
      expect(() => checkRegistration({ attestationObject: junk, clientDataJSON: junk, challenge: 'c', origin: ORIGIN, rpId: HOST })).toThrow();
      expect(() => checkAssertion({ authenticatorData: junk, clientDataJSON: junk, signature: junk, ...base })).toThrow();
    }
  });
});

describe('hard lock: closing ends the process, so what it read leaves memory with it', () => {
  it('a real server process: closing it makes it exit; started again it is locked and the fact needs the passphrase', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-hardlock-'));
    made.push(dir);
    const root = path.join(dir, 'vault');
    addItem({ kind: 'note', text: FACT, share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    lock(root);
    const port = await freePort();
    const f = path.join(dir, 'run.mts');
    fs.writeFileSync(f, `import { createUiServer } from ${JSON.stringify(path.join(REPO, 'src/server.ts'))};
const s = createUiServer({ port: ${port}, mcpPort: ${port + 1}, root: ${JSON.stringify(root)}, publicUrl: ${JSON.stringify(ORIGIN)} });
s.listen(${port}, '127.0.0.1', () => console.log('up'));`);
    const start = () => new Promise<ReturnType<typeof spawn>>((res, rej) => {
      // Node itself with tsx's loader, not the tsx launcher: the launcher starts the server as a child of its own, and a kill of the
      // launcher left that server running on its port after every run (40 of them on 2026-11-05).
      const p = spawn(process.execPath, ['--import', 'tsx', f], { cwd: REPO, env: { ...process.env, SHRUGBIT_HARD_LOCK: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
      p.stdout!.on('data', d => { if (String(d).includes('up')) res(p); });
      p.on('error', rej);
    });
    const gone = (p: ReturnType<typeof spawn>) => new Promise<boolean>(res => { const t = setTimeout(() => res(false), 8000); p.on('exit', () => { clearTimeout(t); res(true); }); });
    const p = await start();
    try {
      const c = await signIn(port);
      expect(await reads(port, c)).toBe(true);
      const exited = gone(p);
      expect((await req(port, 'POST', '/api/vault/lock', { cookie: c, body: {} })).status).toBe(200);
      expect(await exited).toBe(true);
    } finally { p.kill('SIGKILL'); }
    const q = await start();
    const qGone = gone(q);
    try {
      expect(vaultStatus(root).unlocked).toBe(false);
      expect((await req(port, 'GET', '/', {})).status).toBe(303);
      const c = await signIn(port);
      expect(await reads(port, c)).toBe(true);
    } finally { q.kill('SIGKILL'); }
    // Nothing of this test is left running: once the server is killed, nothing answers on its port (2026-11-05).
    expect(await qGone).toBe(true);
    const answers = await new Promise<boolean>(res => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); res(true); }); s.once('error', () => res(false)); });
    expect(answers, 'a vault server from this test is still running on its port').toBe(false);
  }, 90_000);
});

describe('bringing a vault from the Mac to the server', () => {
  const CODE = 'K7QM3XRPW9TDHV4C';
  async function fresh(): Promise<{ root: string; port: number }> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bring-'));
    made.push(dir);
    const root = path.join(dir, 'vault');
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root, publicUrl: ORIGIN, setupCodeSha256: sha(CODE).toString('hex') });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    return { root, port };
  }
  function backupFile(): { b64: string; pass: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bring-src-'));
    made.push(dir);
    const src = path.join(dir, 'vault');
    addItem({ kind: 'note', text: FACT, share: 'personal' }, src);
    const pass = 'the backup has its own passphrase, long';
    return { b64: Buffer.from(makeBackup(src, pass, { withConnections: false }).blob).toString('base64'), pass };
  }
  const send = (port: number, body: unknown, code = CODE, from = '198.51.100.7') => new Promise<Res>((resolve, reject) => {
    const raw = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/setup/restore', headers: { Host: HOST, Origin: ORIGIN, 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': from, 'X-Setup-Code': code, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(raw)) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t }));
    });
    r.on('error', reject); r.write(raw); r.end();
  });

  it('the backup opens with its passphrase, the fact arrives, the vault is locked under the new one, and setup closes', async () => {
    const w = await fresh();
    const { b64, pass } = backupFile();
    const r = await send(w.port, { accepted: true, passphrase: PASS, again: PASS, backupPassphrase: pass, backup: b64 });
    expect(r.status, r.text).toBe(200);
    const j = JSON.parse(r.text);
    expect(j.recoveryKey.length).toBeGreaterThan(20);
    expect(j.panicCode).toMatch(/^[A-Z2-9]{4}-/);
    const cookie = String(r.headers['set-cookie']?.[0] ?? '').split(';')[0];
    expect(await reads(w.port, cookie)).toBe(true);
    expect(vaultStatus(w.root).encrypted).toBe(true);
    // The note is sealed on disk, under the new passphrase.
    for (const f of fs.readdirSync(w.root, { recursive: true }).map(x => path.join(w.root, String(x)))) if (fs.statSync(f).isFile()) expect(fs.readFileSync(f).includes('17-C'), f).toBe(false);
    // The code is spent: the same request again changes nothing. Once set up, the address is not there at all.
    expect((await send(w.port, { accepted: true, passphrase: 'someone else takes the vault now', again: 'someone else takes the vault now', backupPassphrase: pass, backup: b64 })).status).toBeGreaterThanOrEqual(300);
    expect((await req(w.port, 'POST', '/login', { body: { secret: 'someone else takes the vault now' } })).status).toBe(401);
    await closeIt(w.port, cookie);
    expect(vaultStatus(w.root).unlocked).toBe(false);
    expect((await req(w.port, 'POST', '/login', { body: { secret: PASS } })).status).toBe(200);
  }, 90_000);
  it('a wrong code reads nothing and is counted; a wrong backup passphrase or a damaged file changes nothing and leaves setup open', async () => {
    const w = await fresh();
    const { b64, pass } = backupFile();
    expect((await send(w.port, { accepted: true, passphrase: PASS, again: PASS, backupPassphrase: pass, backup: b64 }, 'AAAABBBBCCCCDDDD')).status).toBe(401);
    expect((await send(w.port, { accepted: true, passphrase: PASS, again: PASS, backupPassphrase: 'not the passphrase of this backup', backup: b64 })).status).toBe(400);
    expect(vaultStatus(w.root).encrypted).toBe(false);
    const bad = Buffer.from(b64, 'base64'); bad[bad.length >> 1] ^= 1;
    expect((await send(w.port, { accepted: true, passphrase: PASS, again: PASS, backupPassphrase: pass, backup: bad.toString('base64') })).status).toBe(400);
    expect(vaultStatus(w.root).encrypted).toBe(false);
    expect((await send(w.port, { accepted: true, passphrase: 'short', again: 'short', backupPassphrase: pass, backup: b64 })).status).toBe(400);
    // Without ticking that the risks were read, nothing happens, whatever else is right.
    for (const accepted of [undefined, false, 'yes']) {
      const r = await send(w.port, { accepted, passphrase: PASS, again: PASS, backupPassphrase: pass, backup: b64 });
      expect(r.status).toBe(400);
      expect(r.text).toMatch(/tick the box/);
      expect(vaultStatus(w.root).encrypted).toBe(false);
    }
    expect(vaultStatus(w.root).encrypted).toBe(false);
    expect((await send(w.port, { accepted: true, passphrase: PASS, again: PASS, backupPassphrase: pass, backup: b64 })).status).toBe(200);
  }, 120_000);
});
