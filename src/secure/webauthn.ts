/**
 * Just enough WebAuthn to let a passkey open a vault on a server (2026-10-31), with no new dependency: read what the
 * authenticator returns, and check its signature. Attestation is not checked: who made the authenticator is not the question,
 * only that the same one answers again. Pure functions. The rules checked: the page's origin, the one-time challenge, the
 * server's name, user presence and verification (Face ID, fingerprint, a PIN), and a counter that must not run backwards.
 */
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';

export class WebAuthnError extends Error {}
const fail = (why: string): never => { throw new WebAuthnError(why); };
export const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString('base64url');
export const unb64u = (s: unknown): Buffer => {
  if (typeof s !== 'string' || s.length > 8192 || !/^[A-Za-z0-9_-]*$/.test(s)) fail('not base64url');
  return Buffer.from(s as string, 'base64url');
};

/** A small CBOR reader: maps, arrays, integers, byte and text strings. Anything else, or anything deeper than 8 levels, is refused. */
export function cbor(buf: Buffer, at = 0, depth = 0): { value: unknown; next: number } {
  if (depth > 8 || at >= buf.length) fail('bad CBOR');
  const first = buf[at];
  const major = first >> 5;
  const low = first & 31;
  let i = at + 1;
  let n = low;
  if (low === 24) { n = buf[i]; i += 1; }
  else if (low === 25) { n = buf.readUInt16BE(i); i += 2; }
  else if (low === 26) { n = buf.readUInt32BE(i); i += 4; }
  else if (low > 26) fail('bad CBOR');
  if (i > buf.length) fail('bad CBOR');
  switch (major) {
    case 0: return { value: n, next: i };
    case 1: return { value: -1 - n, next: i };
    case 2: case 3: {
      if (i + n > buf.length) fail('bad CBOR');
      const s = buf.subarray(i, i + n);
      return { value: major === 2 ? Buffer.from(s) : s.toString('utf8'), next: i + n };
    }
    case 4: {
      if (n > 64) fail('bad CBOR');
      const out: unknown[] = [];
      for (let k = 0; k < n; k++) { const r = cbor(buf, i, depth + 1); out.push(r.value); i = r.next; }
      return { value: out, next: i };
    }
    case 5: {
      if (n > 64) fail('bad CBOR');
      const out = new Map<unknown, unknown>();
      for (let k = 0; k < n; k++) { const a = cbor(buf, i, depth + 1); const b = cbor(buf, a.next, depth + 1); out.set(a.value, b.value); i = b.next; }
      return { value: out, next: i };
    }
    default: return fail('bad CBOR');
  }
}

export interface AuthData { rpIdHash: Buffer; up: boolean; uv: boolean; counter: number; credentialId?: Buffer; coseKey?: Map<unknown, unknown> }

export function parseAuthData(b: Buffer): AuthData {
  if (b.length < 37 || b.length > 4096) fail('bad authenticator data');
  const flags = b[32];
  const out: AuthData = { rpIdHash: b.subarray(0, 32), up: !!(flags & 1), uv: !!(flags & 4), counter: b.readUInt32BE(33) };
  if (flags & 0x40) {
    if (b.length < 55) fail('bad authenticator data');
    const len = b.readUInt16BE(53);
    if (len < 1 || len > 1023 || 55 + len >= b.length) fail('bad authenticator data');
    out.credentialId = b.subarray(55, 55 + len);
    const k = cbor(b, 55 + len).value;
    if (!(k instanceof Map)) fail('bad key');
    out.coseKey = k as Map<unknown, unknown>;
  }
  return out;
}

/** The key as a JWK, from its COSE form. Only ES256 on P-256 and Ed25519: what every platform passkey offers, and all that is asked for. */
export function coseToJwk(k: Map<unknown, unknown>): Record<string, string> {
  const kty = k.get(1);
  const alg = k.get(3);
  const crv = k.get(-1);
  const x = k.get(-2);
  const y = k.get(-3);
  if (kty === 2 && alg === -7 && crv === 1 && Buffer.isBuffer(x) && Buffer.isBuffer(y) && x.length === 32 && y.length === 32) return { kty: 'EC', crv: 'P-256', x: b64u(x), y: b64u(y) };
  if (kty === 1 && alg === -8 && crv === 6 && Buffer.isBuffer(x) && x.length === 32) return { kty: 'OKP', crv: 'Ed25519', x: b64u(x) };
  return fail('this passkey uses a kind of key Shrugbit does not take');
}

const keyOf = (jwk: Record<string, string>): KeyObject => createPublicKey({ key: jwk, format: 'jwk' });

function clientData(raw: Buffer, type: string, challenge: string, origin: string): void {
  let c: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown };
  try { c = JSON.parse(raw.toString('utf8')); } catch { return fail('bad client data'); }
  if (c.type !== type) fail('wrong kind of answer');
  if (c.challenge !== challenge) fail('this answer is for another request');
  if (c.origin !== origin) fail('this answer came from another site');
  if (c.crossOrigin === true) fail('this answer came from inside another site');
}

const rpHash = (rpId: string) => createHash('sha256').update(rpId).digest();

/** A new passkey: returns its id and public key. */
export function checkRegistration(o: { attestationObject: unknown; clientDataJSON: unknown; challenge: string; origin: string; rpId: string }): { id: string; jwk: Record<string, string>; counter: number } {
  clientData(unb64u(o.clientDataJSON), 'webauthn.create', o.challenge, o.origin);
  const att = cbor(unb64u(o.attestationObject)).value;
  const authData = att instanceof Map ? att.get('authData') : null;
  if (!Buffer.isBuffer(authData)) return fail('bad attestation');
  const a = parseAuthData(authData);
  if (!a.rpIdHash.equals(rpHash(o.rpId))) fail('this passkey was made for another site');
  if (!a.up || !a.uv) fail('this passkey did not check that it is you');
  if (!a.credentialId || !a.coseKey) return fail('no key in the answer');
  const jwk = coseToJwk(a.coseKey);
  keyOf(jwk);
  return { id: b64u(a.credentialId), jwk, counter: a.counter };
}

/** A passkey answering a challenge: returns its new counter. Throws on anything else. */
export function checkAssertion(o: { authenticatorData: unknown; clientDataJSON: unknown; signature: unknown; challenge: string; origin: string; rpId: string; jwk: Record<string, string>; counter: number }): number {
  const cd = unb64u(o.clientDataJSON);
  clientData(cd, 'webauthn.get', o.challenge, o.origin);
  const raw = unb64u(o.authenticatorData);
  const a = parseAuthData(raw);
  if (!a.rpIdHash.equals(rpHash(o.rpId))) fail('this answer is for another site');
  if (!a.up || !a.uv) fail('this passkey did not check that it is you');
  // A counter that stands still at 0 is normal for synced passkeys; one that runs backwards means a copied key.
  if ((a.counter > 0 || o.counter > 0) && a.counter <= o.counter) fail('this passkey has been copied');
  const signed = Buffer.concat([raw, createHash('sha256').update(cd).digest()]);
  const key = keyOf(o.jwk);
  const sig = unb64u(o.signature);
  const good = o.jwk.kty === 'EC' ? verify('sha256', signed, { key, dsaEncoding: 'der' }, sig) : verify(null, signed, key, sig);
  if (!good) fail('the signature does not check out');
  return a.counter;
}
