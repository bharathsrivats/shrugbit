/**
 * Encrypted vault bundles. The passphrase never leaves the device; whoever stores
 * the bundle (a VPS, R2, a USB stick) holds ciphertext only.
 *
 * Layout: "SBV1" | t (1) | m KiB (4, BE) | p (1) | salt (16) | nonce (24) | ciphertext+tag
 * Key: Argon2id(passphrase, salt). Cipher: XChaCha20-Poly1305 with the header as AAD,
 * so changing any header byte (including the KDF cost) fails authentication.
 */
import { randomBytes } from 'node:crypto';
import { argon2id } from '@noble/hashes/argon2.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';

const MAGIC = new TextEncoder().encode('SBV1');
const HEADER_LEN = 4 + 1 + 4 + 1 + 16 + 24;

export interface KdfParams {
  t: number;
  m: number;
  p: number;
}

/**
 * Argon2id for new bundles: 64 MiB, 3 passes, 1 lane (2026-11-15, red team: the OWASP minimum of 19 MiB and 2 passes, with
 * 8-character passphrases, was cheap to guess at for whoever holds a backup file). A few seconds in pure JS. Bundles made
 * before keep their own settings in their header and open as before.
 */
export const DEFAULT_KDF: KdfParams = { t: 3, m: 65536, p: 1 };
/** Characters a passphrase needs to seal a new bundle; opening one made before accepts the old minimum of 8. */
export const SEAL_MIN_CHARS = 12;
const OPEN_MIN_CHARS = 8;

export interface BundleFile {
  name: string;
  content: string;
}

interface Payload {
  version: 1;
  files: BundleFile[];
}

function checkPassphrase(pass: string, min: number): void {
  if (typeof pass !== 'string' || pass.length < min) throw new Error(`passphrase must be at least ${min} characters`);
}

function deriveKey(pass: string, salt: Uint8Array, k: KdfParams): Uint8Array {
  return argon2id(new TextEncoder().encode(pass), salt, { t: k.t, m: k.m, p: k.p, dkLen: 32 });
}

/**
 * The same passphrase can arrive as different bytes: an accented letter typed on one keyboard is one character, pasted
 * from another app it can be a letter plus an accent mark. Bundles are sealed under the NFKC form (as vault passphrases
 * already are); opening tries that form first and then the exact text, so bundles made before this change still open.
 */
const normalized = (pass: string) => pass.normalize('NFKC');

/** Seal any JSON payload under a passphrase (the SBV1 container). */
export function sealPayload(payload: unknown, passphrase: string, kdf: KdfParams = DEFAULT_KDF): Uint8Array {
  checkPassphrase(passphrase, SEAL_MIN_CHARS);
  const salt = randomBytes(16);
  const nonce = randomBytes(24);
  const header = new Uint8Array(HEADER_LEN);
  header.set(MAGIC, 0);
  const dv = new DataView(header.buffer);
  dv.setUint8(4, kdf.t);
  dv.setUint32(5, kdf.m);
  dv.setUint8(9, kdf.p);
  header.set(salt, 10);
  header.set(nonce, 26);
  const key = deriveKey(normalized(passphrase), salt, kdf);
  const ct = xchacha20poly1305(key, nonce, header).encrypt(new TextEncoder().encode(JSON.stringify(payload)));
  key.fill(0);
  const out = new Uint8Array(HEADER_LEN + ct.length);
  out.set(header, 0);
  out.set(ct, HEADER_LEN);
  return out;
}

/** Open an SBV1 container and return its JSON payload. Throws 'wrong passphrase or damaged bundle' on any mismatch. */
export function openPayload(blob: Uint8Array, passphrase: string): unknown {
  checkPassphrase(passphrase, OPEN_MIN_CHARS);
  if (blob.length < HEADER_LEN + 16) throw new Error('not a Shrugbit bundle');
  for (let i = 0; i < 4; i++) if (blob[i] !== MAGIC[i]) throw new Error('not a Shrugbit bundle');
  const header = blob.slice(0, HEADER_LEN);
  // A Node Buffer's slice shares a larger pool, so the view must start where this header does.
  const dv = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const kdf = { t: dv.getUint8(4), m: dv.getUint32(5), p: dv.getUint8(9) };
  if (kdf.t < 1 || kdf.t > 10 || kdf.m < 8192 || kdf.m > 262144 || kdf.p !== 1) throw new Error('unsupported key-derivation settings');
  const tries = [...new Set([normalized(passphrase), passphrase])];
  for (const pass of tries) {
    const key = deriveKey(pass, header.slice(10, 26), kdf);
    try {
      const plain = xchacha20poly1305(key, header.slice(26, 50), header).decrypt(blob.slice(HEADER_LEN));
      return JSON.parse(new TextDecoder().decode(plain));
    } catch { /* try the next form */ } finally { key.fill(0); }
  }
  throw new Error('wrong passphrase or damaged bundle');
}

export function sealBundle(files: BundleFile[], passphrase: string, kdf: KdfParams = DEFAULT_KDF): Uint8Array {
  const payload: Payload = { version: 1, files: [...files].sort((a, b) => (a.name < b.name ? -1 : 1)) };
  return sealPayload(payload, passphrase, kdf);
}

/** Notes from a version-1 bundle (notes only). Whole-vault backups are version 2: see vault/backup.ts. */
export function openBundle(blob: Uint8Array, passphrase: string): BundleFile[] {
  const payload = openPayload(blob, passphrase) as Payload;
  if (payload?.version !== 1 || !Array.isArray(payload.files)) throw new Error('unsupported bundle version');
  return payload.files;
}
