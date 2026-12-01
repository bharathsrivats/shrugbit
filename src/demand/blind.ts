/**
 * Blind signatures (RSA full-domain-hash). PROOF OF CONCEPT, NOT AUDITED; production would use RSABSSA (RFC 9474) or
 * Privacy Pass tokens.
 *
 * Used since 2026-10-28 for a seller's reward codes (protocol.ts, checkout.ts): the seller's key signs a code without
 * seeing it, so when the code is used at the seller's checkout, nobody can link it to the claim or the demand signal it
 * came from. One key per seller and terms: a blind signer cannot read the value, so the key it signs with fixes it.
 * (Until 2026-10-27 the board signed coupons of fixed values here, with simulated money; that is gone.)
 */
import { constants, createHash, createPrivateKey, generateKeyPairSync, privateDecrypt, randomBytes, type KeyObject } from 'node:crypto';

export interface RsaPublic { n: string; e: string }
/** p and q are kept since 2026-09-30; keys saved before then have only n, e and d (see keyObject). */
export interface RsaPrivate extends RsaPublic { d: string; p?: string; q?: string }

const b64ToBig = (s: string) => BigInt(`0x${Buffer.from(s, 'base64url').toString('hex') || '0'}`);
const bigToHex = (x: bigint) => x.toString(16);
const hexToBig = (s: string) => BigInt(`0x${s}`);

function modpow(base: bigint, exp: bigint, m: bigint): bigint {
  let r = 1n;
  let b = base % m;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}

function modinv(a: bigint, m: bigint): bigint {
  let [old, r] = [((a % m) + m) % m, m];
  let [os, s] = [1n, 0n];
  while (r !== 0n) {
    const q = old / r;
    [old, r] = [r, old - q * r];
    [os, s] = [s, os - q * s];
  }
  if (old !== 1n) throw new Error('not invertible');
  return ((os % m) + m) % m;
}

const byteLen = (n: bigint) => Math.ceil(n.toString(16).length / 2);

/** Full-domain hash: SHA-256 in counter mode, as long as the modulus, reduced mod n. Exported for the unlinkability test. */
export function fdh(msg: string, n: bigint): bigint {
  const len = byteLen(n);
  const out = Buffer.alloc(len + 32);
  for (let i = 0, o = 0; o < len + 32; i++, o += 32) {
    createHash('sha256').update('SHRUGBIT-coupon-fdh-v1').update(Buffer.from([i >> 24, i >> 16, i >> 8, i].map(x => x & 0xff))).update(msg).digest().copy(out, o);
  }
  return BigInt(`0x${out.toString('hex')}`) % n;
}

export function rsaKeygen(bits = 2048): RsaPrivate {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: bits, publicExponent: 65537 });
  const jwk = privateKey.export({ format: 'jwk' }) as { n: string; e: string; d: string; p: string; q: string };
  const h = (x: string) => bigToHex(b64ToBig(x));
  return { n: h(jwk.n), e: h(jwk.e), d: h(jwk.d), p: h(jwk.p), q: h(jwk.q) };
}

const gcd = (a: bigint, b: bigint): bigint => { while (b) [a, b] = [b, a % b]; return a; };

/** A key saved with only n, e and d: find p and q (the standard method; it runs once per key and on no outside input). */
function factor(n: bigint, e: bigint, d: bigint): [bigint, bigint] {
  let r = d * e - 1n;
  let t = 0;
  while ((r & 1n) === 0n) { r >>= 1n; t++; }
  for (let g = 2n; g < 200n; g++) {
    let x = modpow(g, r, n);
    if (x === 1n || x === n - 1n) continue;
    for (let i = 0; i < t; i++) {
      const y = (x * x) % n;
      if (y === 1n) { const p = gcd(x - 1n, n); return [p, n / p]; }
      if (y === n - 1n) break;
      x = y;
    }
  }
  throw new Error('cannot recover the key');
}

const keyObjects = new Map<string, KeyObject>();

/** The key as OpenSSL holds it, so the private step runs in constant time with blinding. */
function keyObject(k: RsaPrivate): KeyObject {
  const cacheKey = `${k.n}:${k.d}`;
  const hit = keyObjects.get(cacheKey);
  if (hit) return hit;
  const n = hexToBig(k.n), e = hexToBig(k.e), d = hexToBig(k.d);
  const [p, q] = k.p && k.q ? [hexToBig(k.p), hexToBig(k.q)] : factor(n, e, d);
  if (p * q !== n) throw new Error('the key does not match its modulus');
  const b64 = (x: bigint) => { const hx = x.toString(16); return Buffer.from(hx.length % 2 ? `0${hx}` : hx, 'hex').toString('base64url'); };
  const ko = createPrivateKey({ key: { kty: 'RSA', n: b64(n), e: b64(e), d: b64(d), p: b64(p), q: b64(q), dp: b64(d % (p - 1n)), dq: b64(d % (q - 1n)), qi: b64(modinv(q, p)) }, format: 'jwk' });
  keyObjects.set(cacheKey, ko);
  return ko;
}

export const publicOf = (k: RsaPrivate): RsaPublic => ({ n: k.n, e: k.e });

/** Holder: hide the coupon before sending it to be signed. Keep `r` to unblind. */
export function blind(msg: string, pub: RsaPublic): { blinded: string; r: string } {
  const n = hexToBig(pub.n);
  const e = hexToBig(pub.e);
  let r = 0n;
  for (;;) {
    r = BigInt(`0x${randomBytes(byteLen(n)).toString('hex')}`) % n;
    if (r > 1n) { try { modinv(r, n); break; } catch { /* not coprime: pick again */ } }
  }
  return { blinded: bigToHex((fdh(msg, n) * modpow(r, e, n)) % n), r: bigToHex(r) };
}

/** Board: sign what it cannot read. */
export function signBlinded(blindedHex: string, key: RsaPrivate): string {
  const n = hexToBig(key.n);
  const m = hexToBig(blindedHex);
  if (m <= 1n || m >= n) throw new Error('bad blinded message');
  // The private step runs in OpenSSL (constant-time exponentiation, with blinding). The loop in modpow branches on every
  // bit of the exponent, and the board signs numbers anyone can send it, so its timing would leak the key.
  const len = byteLen(n);
  const out = privateDecrypt({ key: keyObject(key), padding: constants.RSA_NO_PADDING }, Buffer.from(m.toString(16).padStart(len * 2, '0'), 'hex'));
  return bigToHex(BigInt(`0x${out.toString('hex')}`));
}

export function unblind(signedHex: string, rHex: string, pub: RsaPublic): string {
  const n = hexToBig(pub.n);
  return bigToHex((hexToBig(signedHex) * modinv(hexToBig(rHex), n)) % n);
}

export function verifyBlindSig(msg: string, sigHex: string, pub: RsaPublic): boolean {
  try {
    const n = hexToBig(pub.n);
    const s = hexToBig(sigHex);
    if (s <= 0n || s >= n) return false;
    return modpow(s, hexToBig(pub.e), n) === fdh(msg, n);
  } catch {
    return false;
  }
}
