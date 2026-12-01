// Green audit of the hosted sign-in (cov2, 2026-11-28): H-2, H-3, H-4, H-7 and the recovery-key reset. Each test fails on 2c174f5's server.ts / session.ts.
// Made-up vaults in temporary folders, loopback servers on ports the system hands out, a software passkey, no Keychain, no network.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { vaultStatus } from '../src/secure/vault-fs.js';
import { custodyFile } from '../src/secure/custody.js';
import { b64u } from '../src/secure/webauthn.js';
import { cleanup, hosted, listen, req, signIn, tempDir, HOST, ORIGIN, PASS, CODE_HASH, SHOWN } from './helpers/fix-hosted.js';

afterAll(cleanup);

// --- A passkey, in software (as in passkey-challenge-g1.test.ts) ---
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
class Passkey {
  id = randomBytes(32);
  kek = randomBytes(32);
  private priv: KeyObject;
  private cose: Buffer;
  constructor() {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const j = publicKey.export({ format: 'jwk' });
    this.priv = privateKey;
    this.cose = cborEnc(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(j.x!, 'base64url')], [-3, Buffer.from(j.y!, 'base64url')]]));
  }
  private cd(type: string, challenge: string) { return Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false })); }
  create(challenge: string) {
    const auth = Buffer.concat([sha(HOST), Buffer.from([0x45]), u32(0), Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, this.cose]);
    return { attestationObject: b64u(cborEnc(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', auth]]))), clientDataJSON: b64u(this.cd('webauthn.create', challenge)) };
  }
  get(challenge: string, counter = 1) {
    const cd = this.cd('webauthn.get', challenge);
    const auth = Buffer.concat([sha(HOST), Buffer.from([0x05]), u32(counter)]);
    const sig = sign('sha256', Buffer.concat([auth, sha(cd)]), this.priv);
    return { id: b64u(this.id), challenge, authenticatorData: b64u(auth), clientDataJSON: b64u(cd), signature: b64u(sig), kek: b64u(this.kek) };
  }
}
async function addKey(port: number, cookie: string, k: Passkey) {
  const b = (await req(port, 'POST', '/api/passkey/begin', { cookie, body: {} })).json();
  const r = await req(port, 'POST', '/api/passkey/add', { cookie, body: { secret: PASS, name: 'Test phone', challenge: b.challenge, kek: b64u(k.kek), ...k.create(b.challenge) } });
  expect(r.status, r.text).toBe(200);
}
async function passkeySignIn(port: number, k: Passkey, counter = 1) {
  const o = (await req(port, 'POST', '/login/passkey/options', { body: {} })).json();
  const r = await req(port, 'POST', '/login/passkey', { body: k.get(o.challenge, counter) });
  return { ...r, cookie: (r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]).find(c => c.startsWith('shrugbit_session=')) ?? '' };
}
/** The vault closes just after the answer. */
const closed = async (root: string) => { for (let i = 0; i < 400 && vaultStatus(root).unlocked; i++) await new Promise(r => setTimeout(r, 25)); return !vaultStatus(root).unlocked; };
const reads = async (port: number, cookie: string) => (await req(port, 'GET', '/me', { cookie })).status === 200;

describe('H-2: a passkey sign-in whose save fails leaves the vault closed', () => {
  it('custody folder read-only: the passkey sign-in is refused and the vault is locked afterwards', async () => {
    const { root, port } = await hosted('h2');
    const a = await signIn(port);
    expect(a.status).toBe(200);
    const k = new Passkey();
    await addKey(port, a.cookie, k);
    expect((await req(port, 'POST', '/api/vault/lock', { cookie: a.cookie, body: {} })).status).toBe(200);
    expect(vaultStatus(root).unlocked).toBe(false);
    const dir = path.dirname(custodyFile(root));
    fs.chmodSync(dir, 0o500);
    try {
      const r = await passkeySignIn(port, k);
      expect(r.status, r.text).not.toBe(200);
      expect(r.cookie).toBe('');
      expect(vaultStatus(root).unlocked, 'the vault must not stay open with no lease').toBe(false);
    } finally { fs.chmodSync(dir, 0o700); }
    // Control: with the folder writable again, the same passkey opens it.
    const ok = await passkeySignIn(port, k, 2);
    expect(ok.status, ok.text).toBe(200);
    expect(vaultStatus(root).unlocked).toBe(true);
  }, 60_000);
});

describe('H-4: a damaged key-settings file never makes the panic stop fail open', () => {
  // The answer is a wrong code's since r3 A-2 (2026-11-28): the caller may be a stranger, so nothing about the vault is in it.
  it('the right panic code closes the vault; the answer is a wrong code\'s', async () => {
    const { root, port } = await hosted('h4');
    const a = await signIn(port);
    const code = (await req(port, 'POST', '/api/custody/panic-new', { cookie: a.cookie, body: { secret: PASS } })).json().code as string;
    expect(code).toMatch(/^[A-Z0-9]{4}-/);
    expect(vaultStatus(root).unlocked).toBe(true);
    fs.writeFileSync(custodyFile(root), '{ this is not json');
    const r = await req(port, 'POST', '/panic', { body: { code } });
    expect(r.status, r.text).toBe(401);
    expect(await closed(root)).toBe(true);
    expect(await reads(port, a.cookie)).toBe(false);
  }, 60_000);
  it('with the file damaged, even a code that cannot be checked closes the vault; with it whole, a wrong code still does nothing', async () => {
    const { root, port } = await hosted('h4b');
    const a = await signIn(port);
    expect((await req(port, 'POST', '/api/custody/panic-new', { cookie: a.cookie, body: { secret: PASS } })).status).toBe(200);
    // Whole file: a wrong code is refused and the vault stays open (nothing got looser or noisier).
    expect((await req(port, 'POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' } })).status).toBe(401);
    expect(vaultStatus(root).unlocked).toBe(true);
    fs.writeFileSync(custodyFile(root), '[]');
    const r = await req(port, 'POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' } });
    expect(r.status, r.text).toBe(401);
    expect(await closed(root)).toBe(true);
  }, 60_000);
});

/** A fresh server waiting for setup: an empty vault folder and the setup code's hash. */
async function fresh(tag: string) {
  const root = path.join(tempDir(tag), 'vault');
  fs.mkdirSync(root, { recursive: true });
  return { root, port: await listen(root, { publicUrl: ORIGIN, setupCodeSha256: CODE_HASH }) };
}
const NEWPASS = 'copper violin glacier tundra ember';
const setup = (port: number, code: string, from: string, pass = NEWPASS) => req(port, 'POST', '/setup', { headers: { 'X-Forwarded-For': from }, body: { code, passphrase: pass, again: pass, accepted: true } });

describe('H-3: setup never closes without delivering the recovery key', () => {
  it('trusted-browser file blocked: setup answers 507, nothing changed; unblocked, the same code sets it up and the panic code works', async () => {
    const { root, port } = await fresh('h3');
    const devicesFile = `${path.resolve(root)}.devices.json`;
    fs.mkdirSync(devicesFile);
    const r = await setup(port, SHOWN, '203.0.113.5');
    expect(r.status, r.text).toBe(507);
    expect(r.json().error).toMatch(/nothing changed/i);
    expect(vaultStatus(root).encrypted).toBe(false);
    expect((await req(port, 'GET', '/setup')).status).toBe(200);
    fs.rmdirSync(devicesFile);
    const ok = await setup(port, SHOWN, '203.0.113.5');
    expect(ok.status, ok.text).toBe(200);
    const { recoveryKey, panicCode } = ok.json();
    expect(recoveryKey).toBeTruthy();
    expect(vaultStatus(root).unlocked).toBe(true);
    const p = await req(port, 'POST', '/panic', { body: { code: panicCode } });
    expect(p.status, p.text).toBe(200);
    expect(vaultStatus(root).unlocked).toBe(false);
  }, 60_000);
  it('trusted-browser file blocked after setup: signing in still works (no device cookie), never a 500', async () => {
    const { root, port } = await hosted('h3b');
    fs.mkdirSync(`${path.resolve(root)}.devices.json`);
    const r = await req(port, 'POST', '/login', { body: { secret: PASS } });
    expect(r.status, r.text).toBe(200);
    expect((r.headers['set-cookie'] ?? []).some(c => c.startsWith('shrugbit_device='))).toBe(false);
    expect(vaultStatus(root).unlocked).toBe(true);
  }, 60_000);
});

describe('H-7: sessions end with the key that started them', () => {
  it('removing a passkey signs out the sessions it started; a passphrase change signs out every other session', async () => {
    const { port } = await hosted('h7');
    const a = await signIn(port);
    const k = new Passkey();
    await addKey(port, a.cookie, k);
    const p = await passkeySignIn(port, k);
    expect(p.status, p.text).toBe(200);
    expect(await reads(port, p.cookie)).toBe(true);
    const b = await signIn(port);
    const rm = await req(port, 'POST', '/api/passkey/remove', { cookie: a.cookie, body: { secret: PASS, id: b64u(k.id) } });
    expect(rm.status, rm.text).toBe(200);
    expect(await reads(port, p.cookie), 'the removed passkey\'s session').toBe(false);
    expect(await reads(port, a.cookie)).toBe(true);
    expect(await reads(port, b.cookie)).toBe(true);
    const ch = await req(port, 'POST', '/api/vault/passphrase', { cookie: a.cookie, body: { passphrase: NEWPASS, again: NEWPASS, current: PASS } });
    expect(ch.status, ch.text).toBe(200);
    expect(await reads(port, b.cookie), 'a session started with the old passphrase').toBe(false);
    expect(await reads(port, a.cookie), 'the browser that changed it').toBe(true);
  }, 60_000);
});

describe('H-7 family: a new recovery key signs out every other session', () => {
  it('session A makes a new recovery key: session B is signed out, A stays in', async () => {
    const { port } = await hosted('h7r');
    const a = await signIn(port);
    const b = await signIn(port);
    expect(await reads(port, b.cookie)).toBe(true);
    const r = await req(port, 'POST', '/api/vault/recovery', { cookie: a.cookie, body: { current: PASS } });
    expect(r.status, r.text).toBe(200);
    expect(r.json().recoveryKey).toBeTruthy();
    expect(await reads(port, b.cookie), 'another session').toBe(false);
    expect(await reads(port, a.cookie), 'the browser that made it').toBe(true);
  }, 60_000);
});
