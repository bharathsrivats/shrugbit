import { describe, it, expect } from 'vitest';
import {
  proveAtLeast, verifyAtLeast, proveOneOf, verifyOneOf, proveRange, verifyRange, commit, attributeScalar,
  randomScalar, keygen, sign, verifySignature, L, scalarToHex, hexToPoint, type AtLeastProof,
} from '../src/market/zk.js';

const CTX = ['match', 'oakline', 'o-desk', 'nonce-1', 'pseudo-1'];
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const flipHex = (h: string) => (h[0] === '0' ? '1' : '0') + h.slice(1);

describe('at-least proofs: completeness', () => {
  const cases: Array<[number, number]> = [[450, 350], [350, 350], [0, 0], [2 ** 24 - 1, 0], [1000, 999], [16_000_000, 1]];
  for (const [v, t] of cases) {
    it(`value ${v} >= ${t} verifies`, () => {
      const p = proveAtLeast(v, t, 24, CTX);
      expect(verifyAtLeast(p, t, CTX)).toBe(true);
    });
  }
  it('20 random pairs verify', () => {
    for (let i = 0; i < 20; i++) {
      const t = Math.floor(Math.random() * 5000);
      const v = t + Math.floor(Math.random() * 5000);
      expect(verifyAtLeast(proveAtLeast(v, t, 24, CTX), t, CTX)).toBe(true);
    }
  });
});

describe('at-least proofs: the prover cannot lie', () => {
  it('refuses when value < threshold', () => expect(() => proveAtLeast(300, 350, 24, CTX)).toThrow('below the threshold'));
  it('refuses when the gap does not fit the range', () => expect(() => proveAtLeast(2 ** 24, 0, 24, CTX)).toThrow('outside the provable range'));
  it('refuses negative and fractional values', () => {
    expect(() => proveAtLeast(-1, 0, 24, CTX)).toThrow();
    expect(() => proveAtLeast(1.5, 0, 24, CTX)).toThrow();
  });
  it('a valid range proof attached to a different commitment fails (cheater with budget 300 vs 350)', () => {
    const r1 = randomScalar();
    const cheat: AtLeastProof = {
      commitment: commit(300n, r1).toHex(),
      threshold: 350,
      range: proveRange(50n, randomScalar(), 24, [...CTX, 'at-least', '350', commit(300n, r1).toHex()]),
    };
    expect(verifyAtLeast(cheat, 350, CTX)).toBe(false);
  });
});

describe('at-least proofs: tampering and replay all fail', () => {
  const good = proveAtLeast(450, 350, 24, CTX);
  const mutations: Array<[string, (p: AtLeastProof) => void]> = [
    ['threshold raised in the proof', p => { p.threshold = 351; }],
    ['one challenge scalar flipped', p => { p.range.proofs[3].c[0] = flipHex(p.range.proofs[3].c[0]); }],
    ['one response scalar flipped', p => { p.range.proofs[0].z[1] = flipHex(p.range.proofs[0].z[1]); }],
    ['two bit commitments swapped', p => { [p.range.bits[1], p.range.bits[2]] = [p.range.bits[2], p.range.bits[1]]; }],
    ['commitment replaced', p => { p.commitment = commit(999n, randomScalar()).toHex(); }],
    ['bit array truncated', p => { p.range.bits.pop(); p.range.proofs.pop(); p.range.n -= 1; }],
    ['width set beyond the verifier cap', p => { p.range.n = 253; }],
    ['non-canonical scalar (>= L)', p => { p.range.proofs[0].c[0] = scalarToHex(L - 1n).replace(/^../, 'ff'); }],
    ['point that is not a valid encoding', p => { p.commitment = 'ff'.repeat(32); }],
  ];
  for (const [name, mutate] of mutations) {
    it(name, () => {
      const p = clone(good);
      mutate(p);
      expect(verifyAtLeast(p, p.threshold === 351 ? 351 : 350, CTX)).toBe(false);
    });
  }
  it('the verifier expecting a different threshold rejects', () => expect(verifyAtLeast(good, 351, CTX)).toBe(false));
  it('replay under another nonce fails', () => expect(verifyAtLeast(good, 350, ['match', 'oakline', 'o-desk', 'nonce-2', 'pseudo-1'])).toBe(false));
  it('replay to another merchant fails', () => expect(verifyAtLeast(good, 350, ['match', 'quietaudio', 'o-desk', 'nonce-1', 'pseudo-1'])).toBe(false));
  it('a verifier cap below the proof width rejects', () => expect(verifyAtLeast(good, 350, CTX, 16)).toBe(false));
});

describe('at-least proofs: nothing about the value shows', () => {
  it('different budgets give same-size proofs and fresh commitments', () => {
    const a = proveAtLeast(351, 350, 24, CTX);
    const b = proveAtLeast(9_000_000, 350, 24, CTX);
    const c = proveAtLeast(351, 350, 24, CTX);
    expect(JSON.stringify(a).length).toBe(JSON.stringify(b).length);
    expect(a.commitment).not.toBe(c.commitment);
  });
});

describe('one-of proofs (region membership)', () => {
  const set = ['US', 'CA'].map(r => attributeScalar('region', r));
  const r = randomScalar();
  const C = commit(attributeScalar('region', 'CA'), r);
  it('member verifies without saying which', () => expect(verifyOneOf(C, set, proveOneOf(C, set, 1, r, CTX), CTX)).toBe(true));
  it('non-member cannot prove', () => {
    const Cgb = commit(attributeScalar('region', 'GB'), r);
    expect(() => proveOneOf(Cgb, set, 0, r, CTX)).toThrow('does not open');
  });
  it('tampered proof fails', () => {
    const p = proveOneOf(C, set, 1, r, CTX);
    p.z[0] = flipHex(p.z[0]);
    expect(verifyOneOf(C, set, p, CTX)).toBe(false);
  });
  it('verifier with a reordered or different set fails', () => {
    const p = proveOneOf(C, set, 1, r, CTX);
    expect(verifyOneOf(C, [...set].reverse(), p, CTX)).toBe(false);
    expect(verifyOneOf(C, ['US', 'GB'].map(x => attributeScalar('region', x)), p, CTX)).toBe(false);
  });
  it('rejects empty and oversized sets', () => {
    const p = proveOneOf(C, set, 1, r, CTX);
    expect(verifyOneOf(C, [], p, CTX)).toBe(false);
    expect(verifyOneOf(C, Array.from({ length: 33 }, (_, i) => BigInt(i)), p, CTX)).toBe(false);
  });
  it('region codes are case-insensitive but exact', () => {
    expect(attributeScalar('region', 'us')).toBe(attributeScalar('region', 'US'));
    expect(attributeScalar('region', 'US')).not.toBe(attributeScalar('region', 'USA'));
  });
});

describe('range proofs directly', () => {
  it('a sum-correct set of bits with one bit = 2 fails', () => {
    // Cheater: x = 2 as bits [2, 0] (bit 0 carries 2). Sum matches, bit proof cannot.
    const r0 = randomScalar(); const r1 = randomScalar();
    const C = commit(2n, (r0 + 2n * r1) % L);
    const forged = { n: 2, bits: [commit(2n, r0).toHex(), commit(0n, r1).toHex()], proofs: [
      proveOneOf(commit(0n, r0), [0n, 1n], 0, r0, ['x']),
      proveOneOf(commit(0n, r1), [0n, 1n], 0, r1, ['y']),
    ] };
    expect(verifyRange(C, forged, CTX)).toBe(false);
  });
  it('hexToPoint rejects junk', () => expect(() => hexToPoint('zz')).toThrow());
});

describe('issuer signatures', () => {
  const k = keygen();
  const msg = ['credential', 'region', 'abc', 'issuer', '2026-12-31'];
  const sig = sign(k.secret, msg);
  it('verifies', () => expect(verifySignature(k.public, msg, sig)).toBe(true));
  it('wrong message fails', () => expect(verifySignature(k.public, [...msg.slice(0, 4), '2027-12-31'], sig)).toBe(false));
  it('wrong key fails', () => expect(verifySignature(keygen().public, msg, sig)).toBe(false));
  it('tampered s fails', () => expect(verifySignature(k.public, msg, { ...sig, s: flipHex(sig.s) })).toBe(false));
});

describe('latency budget (warm)', () => {
  it('24-bit proof under 1.5 s, verify under 1 s', () => {
    proveAtLeast(10, 1, 24, CTX);
    const t0 = performance.now();
    const p = proveAtLeast(450, 350, 24, CTX);
    const prove = performance.now() - t0;
    const t1 = performance.now();
    expect(verifyAtLeast(p, 350, CTX)).toBe(true);
    const verify = performance.now() - t1;
    expect(prove).toBeLessThan(1500);
    expect(verify).toBeLessThan(1000);
  });
});
