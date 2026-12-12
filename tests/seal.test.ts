import { describe, it, expect } from 'vitest';
import { sealBundle, openBundle, DEFAULT_KDF } from '../src/vault/seal.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'correct horse battery staple';
const files = [
  { name: 'about-me.md', content: '---\nshrugbit:\n  share: personal\n---\nPLANTED-FACT-7731: works on SSDs.' },
  { name: 'unicode.md', content: 'Café, naïve, 東京, emoji 🚀' },
  { name: 'empty.md', content: '' },
];

describe('sealed bundles', () => {
  it('round-trips exactly', () => {
    const out = openBundle(sealBundle(files, PASS, FAST), PASS);
    expect(out).toEqual([...files].sort((a, b) => (a.name < b.name ? -1 : 1)));
  });
  it('holds no plaintext: the planted fact and file names are absent', () => {
    const blob = Buffer.from(sealBundle(files, PASS, FAST));
    expect(blob.includes('PLANTED-FACT-7731')).toBe(false);
    expect(blob.includes('about-me')).toBe(false);
    expect(blob.includes('SSDs')).toBe(false);
  });
  it('wrong passphrase fails', () => {
    expect(() => openBundle(sealBundle(files, PASS, FAST), 'wrong passphrase!')).toThrow('wrong passphrase or damaged bundle');
  });
  it('any flipped ciphertext byte fails', () => {
    const blob = sealBundle(files, PASS, FAST);
    for (const i of [50, 60, blob.length - 1]) {
      const bad = blob.slice();
      bad[i] ^= 1;
      expect(() => openBundle(bad, PASS)).toThrow();
    }
  });
  it('tampering with the header (salt, nonce, or cost) fails', () => {
    const blob = sealBundle(files, PASS, FAST);
    for (const i of [4, 7, 12, 30]) {
      const bad = blob.slice();
      bad[i] ^= 1;
      expect(() => openBundle(bad, PASS)).toThrow();
    }
  });
  it('truncated and foreign data fail', () => {
    expect(() => openBundle(new Uint8Array(10), PASS)).toThrow('not a Shrugbit bundle');
    expect(() => openBundle(new TextEncoder().encode('X'.repeat(200)), PASS)).toThrow('not a Shrugbit bundle');
  });
  it('same data sealed twice gives different bytes', () => {
    expect(Buffer.from(sealBundle(files, PASS, FAST)).equals(Buffer.from(sealBundle(files, PASS, FAST)))).toBe(false);
  });
  it('short passphrases are refused', () => expect(() => sealBundle(files, 'short', FAST)).toThrow('at least 12'));
  // 64 MiB and 3 passes since 2026-11-15 (about five times the old OWASP-minimum cost): two derivations, one to seal, one to open.
  it('default cost (64 MiB, 3 passes) seals and opens within 20 s', () => {
    const t0 = performance.now();
    const out = openBundle(sealBundle(files, PASS, DEFAULT_KDF), PASS);
    expect(out.length).toBe(3);
    expect(performance.now() - t0).toBeLessThan(20_000);
  }, 60_000);
});
