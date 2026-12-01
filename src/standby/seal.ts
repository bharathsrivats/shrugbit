/**
 * The standby copy's three locks (2026-11-20, `docs/STANDBY.md`, D-STANDBY-1).
 *
 * - The pack key: 32 random bytes made on the Mac. Every standby copy (a "pack") is sealed under it, so the Mac can send a fresh copy
 *   after every change without asking for a passphrase.
 * - The key wrap: the pack key sealed under the person's standby passphrase (Argon2id, XChaCha20-Poly1305). This is the only form in
 *   which the key ever reaches the server's disk. The server opens it in memory when the person types the passphrase, and forgets it
 *   when the lease ends.
 * - Log lines: what the server writes about each read is sealed under the pack key too, so its disk shows no app, tool or note id.
 *
 * Pack:     "SBP1" | nonce (24) | XChaCha20-Poly1305 ciphertext and tag (the four magic bytes are the associated data)
 * Log line: "l1." + base64url(nonce | ciphertext and tag), associated data "shrugbit-standby-log-v1"
 */
import { randomBytes } from 'node:crypto';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { argon2id } from '@noble/hashes/argon2.js';

export interface Kdf { t: number; m: number; p: number }
export interface KeyWrap { v: 1; kind: 'shrugbit-standby-key'; salt: string; kdf: Kdf; nonce: string; ct: string }

/** 64 MiB, three passes: about a second on the 2-core server, paid once per opening. */
export const STANDBY_KDF: Kdf = { t: 3, m: 65536, p: 1 };
export const STANDBY_MIN_CHARS = 12;
export const PACK_MAGIC = new Uint8Array([0x53, 0x42, 0x50, 0x31]); // "SBP1"
const WRAP_AAD = new TextEncoder().encode('shrugbit-standby-key-v1');
const LOG_AAD = new TextEncoder().encode('shrugbit-standby-log-v1');
const LINE = 'l1.';

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

export function newPackKey(): Uint8Array { return new Uint8Array(randomBytes(32)); }

function kek(passphrase: string, salt: Uint8Array, k: Kdf): Uint8Array {
  return argon2id(new TextEncoder().encode(passphrase.normalize('NFKC')), salt, { t: k.t, m: k.m, p: k.p, dkLen: 32 });
}

export function wrapPackKey(key: Uint8Array, passphrase: string, kdf: Kdf = STANDBY_KDF): KeyWrap {
  if (typeof passphrase !== 'string' || passphrase.length < STANDBY_MIN_CHARS) throw new Error(`The standby passphrase needs at least ${STANDBY_MIN_CHARS} characters (four or more unrelated words is best).`);
  if (key.length !== 32) throw new Error('A standby key is 32 bytes.');
  const salt = new Uint8Array(randomBytes(16));
  const nonce = new Uint8Array(randomBytes(24));
  const k = kek(passphrase, salt, kdf);
  try {
    return { v: 1, kind: 'shrugbit-standby-key', salt: b64(salt), kdf, nonce: b64(nonce), ct: b64(xchacha20poly1305(k, nonce, WRAP_AAD).encrypt(key)) };
  } finally { k.fill(0); }
}

/** The pack key, or null for a wrong passphrase. A wrap that is not one, or asks an absurd cost, is refused (thrown). */
export function unwrapPackKey(w: unknown, passphrase: string): Uint8Array | null {
  const x = w as Partial<KeyWrap> | null;
  if (!x || x.v !== 1 || x.kind !== 'shrugbit-standby-key' || typeof x.salt !== 'string' || typeof x.nonce !== 'string' || typeof x.ct !== 'string' || !x.kdf) throw new Error('The standby key file is damaged.');
  const { t, m, p } = x.kdf;
  if (!Number.isInteger(t) || !Number.isInteger(m) || p !== 1 || t < 1 || t > 10 || m < 8192 || m > 262_144) throw new Error('The standby key file asks for settings this Shrugbit refuses.');
  if (typeof passphrase !== 'string' || !passphrase) return null;
  const k = kek(passphrase, unb64(x.salt), { t, m, p });
  try {
    const key = xchacha20poly1305(k, unb64(x.nonce), WRAP_AAD).decrypt(unb64(x.ct));
    return key.length === 32 ? key : null;
  } catch { return null; } finally { k.fill(0); }
}

export function sealPack(key: Uint8Array, payload: unknown): Uint8Array {
  const nonce = new Uint8Array(randomBytes(24));
  const ct = xchacha20poly1305(key, nonce, PACK_MAGIC).encrypt(new TextEncoder().encode(JSON.stringify(payload)));
  const out = new Uint8Array(4 + 24 + ct.length);
  out.set(PACK_MAGIC, 0); out.set(nonce, 4); out.set(ct, 28);
  return out;
}

export function isPack(blob: Uint8Array): boolean {
  return blob.length >= 4 + 24 + 16 && PACK_MAGIC.every((b, i) => blob[i] === b);
}

/** The pack's contents. Throws on anything that does not open under this key: a pack is never half-read. */
export function openPack(key: Uint8Array, blob: Uint8Array): unknown {
  if (!isPack(blob)) throw new Error('That is not a standby copy.');
  let plain: Uint8Array;
  try { plain = xchacha20poly1305(key, blob.slice(4, 28), PACK_MAGIC).decrypt(blob.slice(28)); } catch { throw new Error('The standby copy does not open with this key (damaged, or made with another key).'); }
  return JSON.parse(new TextDecoder().decode(plain));
}

export function sealLogLine(key: Uint8Array, line: string): string {
  const nonce = new Uint8Array(randomBytes(24));
  const ct = xchacha20poly1305(key, nonce, LOG_AAD).encrypt(new TextEncoder().encode(line));
  const out = new Uint8Array(24 + ct.length);
  out.set(nonce, 0); out.set(ct, 24);
  return LINE + Buffer.from(out).toString('base64url');
}

/** The line, or null when it does not open (damaged, cut off, or sealed under another key). */
export function openLogLine(key: Uint8Array, sealed: string): string | null {
  if (!sealed.startsWith(LINE)) return null;
  try {
    const raw = new Uint8Array(Buffer.from(sealed.slice(LINE.length), 'base64url'));
    if (raw.length < 24 + 16) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(xchacha20poly1305(key, raw.subarray(0, 24), LOG_AAD).decrypt(raw.subarray(24)));
  } catch { return null; }
}
