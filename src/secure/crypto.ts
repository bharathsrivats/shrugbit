/**
 * Encryption at rest. One random data key per vault; everything on disk is sealed under keys
 * derived from it, with the file's place in the vault bound in as associated data, so a sealed
 * file cannot be swapped for another or moved without failing to open.
 *
 * File:  "SBE1" | nonce (24) | XChaCha20-Poly1305 ciphertext and tag
 * Line:  "e1." + base64url(nonce | ciphertext and tag), for append-only logs
 * Unlock methods wrap the data key: a recovery key (shown once), an optional passphrase
 * (Argon2id), and on macOS the login Keychain, which holds the data key itself.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { argon2id } from '@noble/hashes/argon2.js';
import { BRAND, LEGACY, recoveryPrefix } from '../brand.js';

const te = new TextEncoder();
const td = new TextDecoder('utf-8', { fatal: true });

export class VaultError extends Error {
  constructor(public code: 'locked' | 'wrong-key' | 'damaged' | 'bad-input', message: string) { super(message); }
}

export interface VaultKeys {
  file: Uint8Array;
  names: Uint8Array;
  check: Uint8Array;
}

export interface KdfParams { t: number; m: number; p: number }
/** OWASP minimum for Argon2id: 19 MiB, 2 passes. About 0.8 s in pure JS on an M-series Mac. */
export const DEFAULT_KDF: KdfParams = { t: 2, m: 19456, p: 1 };

export const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
export const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

export function newDataKey(): Uint8Array { return new Uint8Array(randomBytes(32)); }
export function newVaultId(): string { return randomUUID(); }

export function deriveKeys(dataKey: Uint8Array, vaultId: string): VaultKeys {
  if (dataKey.length !== 32) throw new VaultError('bad-input', 'a vault key is 32 bytes');
  const salt = te.encode(`shrugbit-vault:${vaultId}`);
  return {
    file: hkdf(sha256, dataKey, salt, te.encode('file'), 32),
    names: hkdf(sha256, dataKey, salt, te.encode('names'), 32),
    check: hkdf(sha256, dataKey, salt, te.encode('check'), 32),
  };
}

/** Lets the app tell a wrong key from a damaged file without storing anything that reveals the key. */
export function keyCheck(keys: VaultKeys): string {
  return b64(hmac(sha256, keys.check, te.encode('shrugbit-key-check-v1'))).slice(0, 24);
}

export function wipe(keys: VaultKeys | null): void {
  if (!keys) return;
  keys.file.fill(0); keys.names.fill(0); keys.check.fill(0);
}

// ---------- files and lines ----------

const MAGIC = te.encode('SBE1');
/**
 * "Signed since" (2026-11-28, referee 2 on 44a5ab6): every file and line sealed since vault records are signed carries a mark in its
 * associated data. It cannot be removed or added without the key (the tag would fail), so any one such file proves the vault has had a
 * signed record. A vault record with no signature beside a marked file is a downgrade, never a vault from before signatures
 * (src/secure/vault-fs.ts checkMeta). Files and lines sealed before then, without the mark, still open; nothing new is sealed so.
 */
const SIGNED = '\u0000signed-v1';
const fileAad = (vaultId: string, rel: string, signed = true) => te.encode(`shrugbit-file-v1\u0000${vaultId}\u0000${rel}${signed ? SIGNED : ''}`);
const lineAad = (vaultId: string, rel: string, signed = true) => te.encode(`shrugbit-line-v1\u0000${vaultId}\u0000${rel}${signed ? SIGNED : ''}`);

export function isSealed(data: Uint8Array): boolean {
  return data.length >= 4 + 24 + 16 && data[0] === MAGIC[0] && data[1] === MAGIC[1] && data[2] === MAGIC[2] && data[3] === MAGIC[3];
}

export function sealFile(keys: VaultKeys, vaultId: string, rel: string, plain: Uint8Array): Uint8Array {
  return sealFileAs(keys, vaultId, rel, plain, true);
}
/** The form sealed before 2026-11-28 (no "signed since" mark). Only tests that build a genuine older vault call it. */
export function sealFileUnmarked(keys: VaultKeys, vaultId: string, rel: string, plain: Uint8Array): Uint8Array {
  return sealFileAs(keys, vaultId, rel, plain, false);
}
function sealFileAs(keys: VaultKeys, vaultId: string, rel: string, plain: Uint8Array, signed: boolean): Uint8Array {
  const nonce = new Uint8Array(randomBytes(24));
  const ct = xchacha20poly1305(keys.file, nonce, fileAad(vaultId, rel, signed)).encrypt(plain);
  const out = new Uint8Array(4 + 24 + ct.length);
  out.set(MAGIC, 0); out.set(nonce, 4); out.set(ct, 28);
  return out;
}

export function openFile(keys: VaultKeys, vaultId: string, rel: string, data: Uint8Array): Uint8Array {
  const r = openFileMarked(keys, vaultId, rel, data);
  if (!r) throw new VaultError('damaged', `${rel} could not be decrypted: it was changed, damaged or moved`);
  return r.plain;
}
/** Opens a sealed file and says whether it carries the "signed since" mark. Null when it opens neither way. */
export function openFileMarked(keys: VaultKeys, vaultId: string, rel: string, data: Uint8Array): { plain: Uint8Array; signed: boolean } | null {
  if (!isSealed(data)) throw new VaultError('damaged', `${rel} is not an encrypted Shrugbit file`);
  for (const signed of [true, false]) {
    try { return { plain: xchacha20poly1305(keys.file, data.subarray(4, 28), fileAad(vaultId, rel, signed)).decrypt(data.subarray(28)), signed }; } catch { /* the other form */ }
  }
  return null;
}

export const LINE_PREFIX = 'e1.';

export function sealLine(keys: VaultKeys, vaultId: string, rel: string, line: string): string {
  return sealLineAs(keys, vaultId, rel, line, true);
}
/** The form sealed before 2026-11-28 (no "signed since" mark). Only tests that build a genuine older vault call it. */
export function sealLineUnmarked(keys: VaultKeys, vaultId: string, rel: string, line: string): string {
  return sealLineAs(keys, vaultId, rel, line, false);
}
function sealLineAs(keys: VaultKeys, vaultId: string, rel: string, line: string, signed: boolean): string {
  const nonce = new Uint8Array(randomBytes(24));
  const ct = xchacha20poly1305(keys.file, nonce, lineAad(vaultId, rel, signed)).encrypt(te.encode(line));
  const both = new Uint8Array(24 + ct.length);
  both.set(nonce, 0); both.set(ct, 24);
  return LINE_PREFIX + Buffer.from(both).toString('base64url');
}

/** Null when the line was changed, damaged, or belongs to another file. */
export function openLine(keys: VaultKeys, vaultId: string, rel: string, sealed: string): string | null {
  return openLineMarked(keys, vaultId, rel, sealed)?.line ?? null;
}
/** Opens a sealed line and says whether it carries the "signed since" mark. Null when it opens neither way. */
export function openLineMarked(keys: VaultKeys, vaultId: string, rel: string, sealed: string): { line: string; signed: boolean } | null {
  if (!sealed.startsWith(LINE_PREFIX)) return null;
  let both: Uint8Array;
  try { both = new Uint8Array(Buffer.from(sealed.slice(LINE_PREFIX.length), 'base64url')); } catch { return null; }
  if (both.length < 24 + 16) return null;
  for (const signed of [true, false]) {
    try { return { line: td.decode(xchacha20poly1305(keys.file, both.subarray(0, 24), lineAad(vaultId, rel, signed)).decrypt(both.subarray(24))), signed }; } catch { /* the other form */ }
  }
  return null;
}

/** A name that says nothing about the note, stable for the same logical name so updates overwrite. */
export function opaqueName(keys: VaultKeys, dirRel: string, logical: string): string {
  const mac = hmac(sha256, keys.names, te.encode(`name-v1\u0000${dirRel}\u0000${logical}`));
  return `${base32(mac).slice(0, 26)}.sbe`;
}

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function base32(u: Uint8Array): string {
  let bits = 0; let value = 0; let out = '';
  for (const byte of u) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Logical name travels inside the ciphertext: [2-byte length][name][content]. */
export function packNamed(logical: string, content: Uint8Array): Uint8Array {
  const name = te.encode(logical);
  if (name.length > 1024) throw new VaultError('bad-input', 'file name too long');
  const out = new Uint8Array(2 + name.length + content.length);
  new DataView(out.buffer).setUint16(0, name.length);
  out.set(name, 2); out.set(content, 2 + name.length);
  return out;
}

export function unpackNamed(plain: Uint8Array): { logical: string; content: Uint8Array } {
  if (plain.length < 2) throw new VaultError('damaged', 'encrypted file has no name header');
  const n = new DataView(plain.buffer, plain.byteOffset, plain.byteLength).getUint16(0);
  if (2 + n > plain.length) throw new VaultError('damaged', 'encrypted file name header is damaged');
  return { logical: td.decode(plain.subarray(2, 2 + n)), content: plain.subarray(2 + n) };
}

// ---------- unlock methods ----------

export interface Wrap {
  type: 'recovery' | 'passphrase' | 'passkey';
  nonce: string;
  ct: string;
  salt?: string;
  kdf?: KdfParams;
  /** Which passkey opens this copy (type passkey). */
  cred?: string;
}

const wrapAad = (vaultId: string, type: string) => te.encode(`shrugbit-wrap-v1\u0000${vaultId}\u0000${type}`);

function recoveryKek(secret: Uint8Array, vaultId: string): Uint8Array {
  return hkdf(sha256, secret, te.encode(`shrugbit-vault:${vaultId}`), te.encode('recovery-wrap'), 32);
}

function passKek(pass: string, salt: Uint8Array, k: KdfParams): Uint8Array {
  if (typeof pass !== 'string' || pass.length < 8) throw new VaultError('bad-input', 'a passphrase needs at least 8 characters');
  return argon2id(te.encode(pass.normalize('NFKC')), salt, { t: k.t, m: k.m, p: k.p, dkLen: 32 });
}

function wrapWith(kek: Uint8Array, vaultId: string, type: Wrap['type'], dataKey: Uint8Array): { nonce: string; ct: string } {
  const nonce = new Uint8Array(randomBytes(24));
  return { nonce: b64(nonce), ct: b64(xchacha20poly1305(kek, nonce, wrapAad(vaultId, type)).encrypt(dataKey)) };
}

function unwrapWith(kek: Uint8Array, vaultId: string, w: Wrap): Uint8Array | null {
  try {
    const dk = xchacha20poly1305(kek, unb64(w.nonce), wrapAad(vaultId, w.type)).decrypt(unb64(w.ct));
    return dk.length === 32 ? dk : null;
  } catch {
    return null;
  }
}

export function recoveryWrap(dataKey: Uint8Array, vaultId: string): { wrap: Wrap; recoveryKey: string } {
  const secret = new Uint8Array(randomBytes(20));
  return { wrap: { type: 'recovery', ...wrapWith(recoveryKek(secret, vaultId), vaultId, 'recovery', dataKey) }, recoveryKey: formatRecovery(secret) };
}

export function passphraseWrap(dataKey: Uint8Array, vaultId: string, pass: string, kdf: KdfParams = DEFAULT_KDF): Wrap {
  const salt = new Uint8Array(randomBytes(16));
  return { type: 'passphrase', salt: b64(salt), kdf, ...wrapWith(passKek(pass, salt, kdf), vaultId, 'passphrase', dataKey) };
}

/** A copy of the data key that a passkey's derived key opens (src/secure/custody.ts). The derived key is never stored. */
export function passkeyWrap(dataKey: Uint8Array, vaultId: string, kek: Uint8Array, cred: string): Wrap {
  if (kek.length !== 32) throw new VaultError('bad-input', 'a passkey key must be 32 bytes');
  return { type: 'passkey', cred, ...wrapWith(kek, vaultId, 'passkey', dataKey) };
}
export function unwrapPasskey(wraps: Wrap[], vaultId: string, kek: Uint8Array, cred: string): Uint8Array | null {
  if (kek.length !== 32) return null;
  const w = wraps.find(x => x.type === 'passkey' && x.cred === cred);
  return w ? unwrapWith(kek, vaultId, w) : null;
}

/** Tries every wrap the secret could open. Null when none does. */
export function unwrapDataKey(wraps: Wrap[], vaultId: string, secret: string): Uint8Array | null {
  const rec = parseRecovery(secret);
  if (rec) {
    for (const w of wraps.filter(x => x.type === 'recovery')) {
      const dk = unwrapWith(recoveryKek(rec, vaultId), vaultId, w);
      if (dk) return dk;
    }
  }
  for (const w of wraps.filter(x => x.type === 'passphrase')) {
    if (!w.salt || !w.kdf) continue;
    if (w.kdf.m > 262_144 || w.kdf.t > 10 || w.kdf.p > 4) continue; // refuse a tampered, absurd cost
    let kek: Uint8Array;
    try { kek = passKek(secret, unb64(w.salt), w.kdf); } catch { continue; }
    const dk = unwrapWith(kek, vaultId, w);
    if (dk) return dk;
  }
  return null;
}

// Recovery keys: 20 random bytes as 32 Crockford base32 characters in groups of four, easy to write down, after the
// product's name ("NAME-XXXX-XXXX-..."). The name is decoration, not part of the secret: a key is accepted with today's
// name, with an earlier one (src/brand.ts LEGACY), or with none.
const CROCK = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RECOVERY_CHARS = 32;

export function formatRecovery(secret: Uint8Array, prefix: string = recoveryPrefix(BRAND)): string {
  let bits = 0; let value = 0; let out = '';
  for (const byte of secret) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += CROCK[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  const groups = out.match(/.{1,4}/g)!.join('-');
  return prefix ? `${prefix}-${groups}` : groups;
}

/**
 * How people mistype a key: any case, spaces or dashes anywhere, I or L for 1, O for 0. A dash a word processor or web page turned into
 * a look-alike (U+2010 to U+2015, the minus sign, the small hyphen) and zero-width characters count as a dash (2026-11-19 audit, BR-11):
 * they locked a person out of a key they hold. Only the spelling is forgiven; the key itself must still match.
 */
const normalizeRecovery = (s: string) => s.toUpperCase().replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\s\u2010-\u2015\u2212\uFE63-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');

/**
 * Reads a recovery key with today's name, an earlier name, or no name in front. Decided by length, never by guessing:
 * once spaces and dashes are gone, exactly 32 characters is a key with no name (even when it happens to begin with
 * the same letters as a name); a name followed by exactly 32 characters is that name and a key. Anything else is refused.
 */
export function parseRecovery(s: string, prefixes: readonly string[] = [BRAND, ...LEGACY].map(recoveryPrefix)): Uint8Array | null {
  const all = normalizeRecovery(s);
  let cleaned: string | null = null;
  if (all.length === RECOVERY_CHARS) cleaned = all;
  else {
    for (const p of prefixes) {
      const name = normalizeRecovery(p);
      if (name && all.length === name.length + RECOVERY_CHARS && all.startsWith(name)) { cleaned = all.slice(name.length); break; }
    }
  }
  if (cleaned === null || !/^[0-9A-HJKMNP-TV-Z]{32}$/.test(cleaned)) return null;
  const out: number[] = [];
  let bits = 0; let value = 0;
  for (const ch of cleaned) {
    value = (value << 5) | CROCK.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return out.length === 20 ? new Uint8Array(out) : null;
}
