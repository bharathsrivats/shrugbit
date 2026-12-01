// The proof primitives, from an independent internal pre-audit of 2026-10-11. Each test is one of its findings, seen failing
// on the code before it. The system's random source is replaced here by one the test controls.
import { describe, it, expect, vi, afterEach } from 'vitest';

const rng = vi.hoisted(() => ({ mode: 'real' as 'real' | 'counter' | 'stuck', n: 0 }));
vi.mock('node:crypto', async (importOriginal) => {
  const orig = await importOriginal<typeof import('node:crypto')>();
  return {
    ...orig,
    randomBytes: (size: number) => {
      if (rng.mode === 'stuck') return Buffer.alloc(size, 7);
      if (rng.mode === 'counter') { rng.n++; const b = Buffer.alloc(size); b.writeUInt32LE(rng.n, 0); return b; }
      return orig.randomBytes(size);
    },
  };
});

const zk = await import('../src/market/zk.js');
afterEach(() => { rng.mode = 'real'; rng.n = 0; vi.restoreAllMocks(); });
const leScalar = (b: Buffer) => { let x = 0n; for (let i = b.length - 1; i >= 0; i--) x = (x << 8n) | BigInt(b[i]); return zk.mod(x); };

describe('the proof primitives', () => {
  it('refuse the identity point as a key: under it anything "signs" anything', () => {
    const ID = '00'.repeat(32);
    const s = zk.randomScalar();
    const forged = { R: zk.publicFor(zk.scalarToHex(s)), s: zk.scalarToHex(s) };
    expect(zk.verifySignature(ID, ['shrugbit-verify-pop', 'f'.repeat(64)], forged)).toBe(false);
  });
  it('a predictable random source does not give away a signing key: the nonce depends on the key too', () => {
    const key = zk.keygen();
    rng.mode = 'counter';
    const sig = zk.sign(key.secret, ['credential', 'attr:balance_usd']);
    // The nonce an attacker would compute from the random source alone, as the code before this change used it.
    const predicted = leScalar((() => { const b = Buffer.alloc(64); b.writeUInt32LE(rng.n, 0); return b; })());
    expect(sig.R).not.toBe(zk.publicFor(zk.scalarToHex(predicted)));
    expect(zk.verifySignature(key.public, ['credential', 'attr:balance_usd'], sig)).toBe(true);
  });
  it('a random source that repeats itself makes nothing', () => {
    rng.mode = 'stuck';
    expect(() => { zk.randomScalar(); zk.randomScalar(); }).toThrow(/repeated itself/);
  });
  it('a predictable random source does not show which branch is real, so a range proof hides its value', () => {
    rng.mode = 'counter';
    const r = 123456789n;
    const C = zk.commit(1n, r);
    const proof = zk.proveOneOf(C, [0n, 1n], 1, r, ['ctx']);
    // The simulated branch's challenge, as the code before this change drew it: the next value of the random source.
    const drawn = new Set(Array.from({ length: rng.n }, (_, i) => { const b = Buffer.alloc(64); b.writeUInt32LE(i + 1, 0); return zk.scalarToHex(leScalar(b)); }));
    expect(proof.c.some(c => drawn.has(c))).toBe(false);
    expect(zk.verifyOneOf(C, [0n, 1n], proof, ['ctx'])).toBe(true);
  });
  it('do the same work for a value of zero as for any other, so proving time does not follow the bits', () => {
    // Each multiplication by zero now multiplies by one and subtracts: count what the curve library is asked to do.
    const spy = vi.fn();
    const count = () => { spy(); return zk.multiplyCount(); };
    const a0 = count(); zk.proveRange(0n, 99n, 16, ['ctx']); const zeros = count() - a0;
    const b0 = count(); zk.proveRange((1n << 16n) - 1n, 99n, 16, ['ctx']); const ones = count() - b0;
    expect(zeros).toBe(ones);
    expect(zk.mod(0n)).toBe(0n);
    expect(zk.commit(0n, 5n).equals(zk.commit(0n, 5n))).toBe(true);
  });
});
