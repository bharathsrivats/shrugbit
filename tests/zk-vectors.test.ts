// The proofs' test vectors (docs/audit/zk-vectors-v1.json, made by scripts/zk-vectors.ts on 2026-11-13): what an outside
// reviewer or a second implementation checks byte for byte. Any change to the group constants, the commitment, the
// Fiat-Shamir hashing or the proof formats fails here, so it can only happen on purpose, with a new set of vectors.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import {
  H, L, attributeScalar, commit, hexToPoint, hexToScalar, publicFor, scalarToHex,
  verifyAtLeast, verifyAtMost, verifyOneOf, verifyRange, verifySignature,
} from '../src/market/zk.js';

const file = JSON.parse(fs.readFileSync(new URL('../docs/audit/zk-vectors-v1.json', import.meta.url), 'utf8'));
type V = Record<string, any>;
const holds = (v: V): boolean => {
  switch (v.kind) {
    case 'oneOf': return verifyOneOf(hexToPoint(v.C), v.values.map(hexToScalar), v.proof, v.ctx);
    case 'range': try { return verifyRange(hexToPoint(v.C), v.proof, v.ctx); } catch { return false; }
    case 'atLeast': return verifyAtLeast(v.proof, v.threshold, v.ctx, v.maxBits);
    case 'atMost': return verifyAtMost(v.proof, v.threshold, v.ctx, v.maxBits);
    case 'schnorr': return verifySignature(v.public, v.msg, v.sig);
    default: throw new Error(`unknown kind ${v.kind}`);
  }
};

describe('the proofs\' test vectors', () => {
  it('the group\'s constants are the ones written down', () => {
    expect(publicFor(scalarToHex(1n))).toBe(file.constants.G);
    expect(H.toHex()).toBe(file.constants.H);
    expect(L.toString()).toBe(file.constants.L);
  });
  it('commitments and attribute scalars come out byte for byte', () => {
    for (const c of file.commitments) expect(commit(BigInt(c.v), hexToScalar(c.r)).toHex()).toBe(c.C);
    for (const a of file.attributeScalars) expect(scalarToHex(attributeScalar(a.name, a.value))).toBe(a.scalar);
  });
  it('every proof and signature to accept is accepted', () => {
    expect(file.accept.length).toBe(5);
    for (const v of file.accept) expect(holds(v), v.kind).toBe(true);
  });
  it('every altered one is refused, each for its stated reason', () => {
    expect(file.reject.length).toBe(15);
    for (const v of file.reject) expect(holds(v), v.why).toBe(false);
  });
});
