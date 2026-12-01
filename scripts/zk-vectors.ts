/**
 * Test vectors for the zero-knowledge proofs (2026-10-11), for an outside review and for any second implementation:
 * the group's constants, commitments to known values, attribute scalars (which pin the Fiat-Shamir hashing), proofs a
 * verifier must accept, and altered proofs it must refuse, each with the reason. Written once to docs/audit/zk-vectors-v1.json;
 * tests/zk-vectors.test.ts checks the code against the file, so any change to the format or the hashing is caught.
 *
 * Usage: npx tsx scripts/zk-vectors.ts docs/audit/zk-vectors-v1.json
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  H, L, attributeScalar, commit, keygen, mod, proveAtLeast, proveAtMost, proveOneOf, proveRange, publicFor, scalarToHex, sign,
  verifyAtLeast, verifyAtMost, verifyOneOf, verifyRange, verifySignature, type OneOfProof,
} from '../src/market/zk.js';
import { hexToPoint } from '../src/market/zk.js';

const out = process.argv[2];
if (!out) throw new Error('usage: npx tsx scripts/zk-vectors.ts out.json');

const G = publicFor(scalarToHex(1n));
// Fixed blinding values, so the commitments can be recomputed anywhere.
const r1 = mod(0x1234567890abcdefn * 0xfedcba0987654321n);
const r2 = mod(0x0badc0ffeen << 200n);
const commitments = ([[0n, r1], [1n, r1], [21n, r2], [20050101n, r2]] as const).map(([v, r]) => ({ v: v.toString(), r: scalarToHex(r), C: commit(v, r).toHex() }));
const attributeScalars = [['region', 'US'], ['region', 'CA'], ['region', 'in'], ['chest:annual income', '1']].map(([name, value]) => ({ name, value, scalar: scalarToHex(attributeScalar(name, value)) }));

const ctx = ['app:shop.example', 'nonce:0f1e2d3c4b5a6978', 'pseudonym:test', 'statement:vectors'];
const regions = ['US', 'CA', 'MX'].map(v => attributeScalar('region', v));
const rr = mod(r2 + 7n);
const Creg = commit(regions[1], rr);
const oneOf = proveOneOf(Creg, regions, 1, rr, ctx);
const rangeR = mod(r1 + 11n);
const Crange = commit(1000n, rangeR);
const range = proveRange(1000n, rangeR, 16, ctx);
const atLeast = proveAtLeast(2400, 2000, 24, ctx, mod(r1 + 13n));
const atMost = proveAtMost(20050101, 20051011, 21, ctx, mod(r2 + 17n));
const wide = proveAtLeast(2400, 2000, 33, ctx, mod(r1 + 19n));
const issuer = keygen();
const msg = ['credential', 'attr:birth_date', `commitment:${atMost.commitment}`, 'expires:2027-01-01T00:00:00.000Z'];
const sig = sign(issuer.secret, msg);

const hex = (x: bigint) => scalarToHex(x);
const flip = (h: string) => `${h.slice(0, -2)}${((parseInt(h.slice(-2), 16) ^ 1) & 0xff).toString(16).padStart(2, '0')}`;
const nonCanonical = (() => { let v = L; const b = new Uint8Array(32); for (let i = 0; i < 32; i++) { b[i] = Number(v & 0xffn); v >>= 8n; } return Buffer.from(b).toString('hex'); })();
const swapC = (p: OneOfProof): OneOfProof => ({ c: [p.c[1], p.c[0], ...p.c.slice(2)], z: p.z });
const otherPoint = commit(5n, 5n).toHex();

const accept = [
  { kind: 'oneOf', C: Creg.toHex(), values: regions.map(hex), ctx, proof: oneOf },
  { kind: 'range', C: Crange.toHex(), ctx, proof: range },
  { kind: 'atLeast', threshold: 2000, maxBits: 32, ctx, proof: atLeast },
  { kind: 'atMost', threshold: 20051011, maxBits: 32, ctx, proof: atMost },
  { kind: 'schnorr', public: issuer.public, msg, sig },
];
const reject = [
  { why: 'one-of proof replayed under another request (a different nonce)', kind: 'oneOf', C: Creg.toHex(), values: regions.map(hex), ctx: [ctx[0], 'nonce:other', ctx[2], ctx[3]], proof: oneOf },
  { why: 'one-of proof for another set (the same values in another order)', kind: 'oneOf', C: Creg.toHex(), values: [regions[1], regions[0], regions[2]].map(hex), ctx, proof: oneOf },
  { why: 'one-of challenges swapped between branches', kind: 'oneOf', C: Creg.toHex(), values: regions.map(hex), ctx, proof: swapC(oneOf) },
  { why: 'one-of response not reduced below the group order', kind: 'oneOf', C: Creg.toHex(), values: regions.map(hex), ctx, proof: { c: oneOf.c, z: [nonCanonical, ...oneOf.z.slice(1)] } },
  { why: 'range proof for another commitment', kind: 'range', C: otherPoint, ctx, proof: range },
  { why: 'range proof wider than any verifier accepts (41 bits)', kind: 'range', C: Crange.toHex(), ctx, proof: { ...range, n: 41 } },
  { why: 'range proof with one bit commitment altered', kind: 'range', C: Crange.toHex(), ctx, proof: { ...range, bits: [flip(range.bits[0]), ...range.bits.slice(1)] } },
  { why: 'at-least proof checked against a higher threshold', kind: 'atLeast', threshold: 2001, maxBits: 32, ctx, proof: atLeast },
  { why: 'at-least proof with its stated threshold lowered', kind: 'atLeast', threshold: 1999, maxBits: 32, ctx, proof: { ...atLeast, threshold: 1999 } },
  { why: 'at-least proof wider than the verifier allows (33 bits against 32)', kind: 'atLeast', threshold: 2000, maxBits: 32, ctx, proof: wide },
  { why: 'at-most proof with another commitment put in', kind: 'atMost', threshold: 20051011, maxBits: 32, ctx, proof: { ...atMost, commitment: otherPoint } },
  { why: 'at-most proof under another statement', kind: 'atMost', threshold: 20051011, maxBits: 32, ctx: [...ctx.slice(0, 3), 'statement:other'], proof: atMost },
  { why: 'signature over another message (a later expiry)', kind: 'schnorr', public: issuer.public, msg: [...msg.slice(0, 3), 'expires:2099-01-01T00:00:00.000Z'], sig },
  { why: 'signature with s plus one', kind: 'schnorr', public: issuer.public, msg, sig: { R: sig.R, s: scalarToHex(mod(BigInt(`0x${Buffer.from(sig.s, 'hex').reverse().toString('hex')}`) + 1n)) } },
  { why: 'signature with R not a valid point encoding', kind: 'schnorr', public: issuer.public, msg, sig: { R: 'ff'.repeat(32), s: sig.s } },
];

// Every vector is checked here before it is written: accepted ones verify, refused ones do not.
type V = Record<string, any>;
const check = (v: V): boolean => {
  switch (v.kind) {
    case 'oneOf': return verifyOneOf(hexToPoint(v.C), v.values.map((x: string) => BigInt(`0x${Buffer.from(x, 'hex').reverse().toString('hex')}`)), v.proof, v.ctx);
    case 'range': try { return verifyRange(hexToPoint(v.C), v.proof, v.ctx); } catch { return false; }
    case 'atLeast': return verifyAtLeast(v.proof, v.threshold, v.ctx, v.maxBits);
    case 'atMost': return verifyAtMost(v.proof, v.threshold, v.ctx, v.maxBits);
    case 'schnorr': return verifySignature(v.public, v.msg, v.sig);
    default: throw new Error(`unknown kind ${v.kind}`);
  }
};
const badAccept = accept.filter(v => !check(v));
const badReject = reject.filter(v => check(v));
if (badAccept.length || badReject.length) throw new Error(`vectors do not hold: ${badAccept.length} accept fail, ${badReject.length} reject pass`);

// Named A1 to A5 and R1 to R15, so a report can cite them.
const named = <T extends object>(xs: T[], p: string) => xs.map((x, i) => ({ id: `${p}${i + 1}`, ...x }));
const file = {
  name: 'SHRUGBIT-ZK-v1 test vectors, set 1',
  made: '2026-11-13',
  group: 'ristretto255 (RFC 9496); scalars and points as 32-byte little-endian hex, points in their canonical encoding',
  hash: 'Fiat-Shamir challenge: SHA-512 over 4-byte big-endian length-prefixed parts, the first part "SHRUGBIT-ZK-v1", reduced modulo L',
  generatorH: 'hash_to_ristretto255 (RFC 9380) of "SHRUGBIT Pedersen generator H" with DST "SHRUGBIT-v1-pedersen-H"',
  constants: { G, H: H.toHex(), L: L.toString() },
  commitments,
  attributeScalars,
  accept: named(accept, 'A'),
  reject: named(reject, 'R'),
};
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(file, null, 1)}\n`);
console.log(`${accept.length} accept and ${reject.length} refuse vectors, ${commitments.length} commitments, ${attributeScalars.length} attribute scalars: ${out}`);
