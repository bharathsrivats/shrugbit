// Red team 2026-11-15, F7: backups and bundles were sealed with the minimum key-derivation cost (Argon2id, 19 MiB, 2 passes)
// under passphrases as short as 8 characters, so whoever stores a backup file could guess at it cheaply. New bundles now
// use 64 MiB and 3 passes and need at least 12 characters; a bundle made before still opens, with the settings in its header.
import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { argon2id } from '@noble/hashes/argon2.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { DEFAULT_KDF, openBundle, openPayload, sealBundle, sealPayload } from '../src/vault/seal.js';

const header = (blob: Uint8Array) => { const dv = new DataView(blob.buffer, blob.byteOffset, 10); return { t: dv.getUint8(4), m: dv.getUint32(5), p: dv.getUint8(9) }; };

/** An SBV1 bundle exactly as the code before 2026-11-15 sealed it: its own settings in the header, any passphrase of 8 or more. */
function oldBundle(payload: unknown, pass: string, k = { t: 2, m: 19456, p: 1 }): Uint8Array {
  const salt = randomBytes(16);
  const nonce = randomBytes(24);
  const h = new Uint8Array(50);
  h.set(new TextEncoder().encode('SBV1'), 0);
  const dv = new DataView(h.buffer);
  dv.setUint8(4, k.t); dv.setUint32(5, k.m); dv.setUint8(9, k.p);
  h.set(salt, 10); h.set(nonce, 26);
  const key = argon2id(new TextEncoder().encode(pass.normalize('NFKC')), salt, { ...k, dkLen: 32 });
  const ct = xchacha20poly1305(key, nonce, h).encrypt(new TextEncoder().encode(JSON.stringify(payload)));
  const out = new Uint8Array(50 + ct.length);
  out.set(h, 0); out.set(ct, 50);
  return out;
}

describe('the cost of guessing a backup passphrase', () => {
  it('a new bundle is sealed with Argon2id at 64 MiB and 3 passes, written in its header', () => {
    expect(DEFAULT_KDF).toEqual({ t: 3, m: 65536, p: 1 });
    const blob = sealPayload({ x: 1 }, 'twelve chars');
    expect(header(blob)).toEqual({ t: 3, m: 65536, p: 1 });
    expect(openPayload(blob, 'twelve chars')).toEqual({ x: 1 });
  }, 60_000);

  it('a new bundle needs a passphrase of at least 12 characters; 11 is refused before anything is sealed', () => {
    const fast = { t: 1, m: 8192, p: 1 };
    expect(() => sealPayload({ x: 1 }, 'eleven char', fast)).toThrow(/at least 12/);
    expect(() => sealBundle([{ name: 'a.md', content: 'x' }], '8 chars!', fast)).toThrow(/at least 12/);
    expect(openBundle(sealBundle([{ name: 'a.md', content: 'x' }], 'twelve chars', fast), 'twelve chars')).toEqual([{ name: 'a.md', content: 'x' }]);
  });

  it('a bundle made before, with the old settings and an 8-character passphrase, still opens', () => {
    const old = oldBundle({ version: 1, files: [{ name: 'n.md', content: 'kept' }] }, 'eight ch');
    expect(header(old)).toEqual({ t: 2, m: 19456, p: 1 });
    expect(openBundle(old, 'eight ch')).toEqual([{ name: 'n.md', content: 'kept' }]);
    expect(() => openBundle(old, 'eight cH')).toThrow('wrong passphrase or damaged bundle');
  }, 60_000);
});
