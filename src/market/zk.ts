/**
 * Zero-knowledge proofs for private matching. PROOF OF CONCEPT, NOT AUDITED.
 *
 * Group: ristretto255 (prime order L). Pedersen commitment C = v*G + r*H, with H
 * derived by hash-to-curve so nobody knows log_G(H). Proofs are Sigma protocols
 * made non-interactive with Fiat-Shamir (SHA-512 over a length-prefixed transcript):
 *   - one-of-many (Cramer-Damgard-Schoenmakers OR proof): C opens to one of a public list
 *   - range: x in [0, 2^n) by bit decomposition, each bit proven 0-or-1
 *   - at-least: committed v >= public t, as a range proof on C - t*G
 *   - Schnorr signatures, so an issuer can attest a commitment without seeing later use
 * What a proof guarantees: the prover knows an opening of the commitment that satisfies
 * the predicate. It does not make a self-asserted value true; attestation does that.
 */
import { ristretto255, ristretto255_hasher } from '@noble/curves/ed25519.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { randomBytes } from 'node:crypto';

/** The point operations this module uses. noble does not export its Ristretto point type by name. */
export interface Pt {
  add(o: Pt): Pt;
  subtract(o: Pt): Pt;
  multiply(k: bigint): Pt;
  equals(o: Pt): boolean;
  toBytes(): Uint8Array;
  toHex(): string;
}

const Point = ristretto255.Point;
const ZERO = Point.ZERO as unknown as Pt;

export const L: bigint = Point.Fn.ORDER;
const G = Point.BASE as unknown as Pt;
const te = new TextEncoder();
export const H = ristretto255_hasher.hashToCurve(te.encode('SHRUGBIT Pedersen generator H'), { DST: 'SHRUGBIT-v1-pedersen-H' }) as unknown as Pt;

/** Largest range width a verifier accepts. 2^40 is far below L, so sums of bits never wrap. */
export const MAX_RANGE_BITS = 40;
const MAX_ONE_OF = 32;

export const mod = (a: bigint): bigint => ((a % L) + L) % L;

/** Scalar multiplications done so far: a test checks a zero value costs the same as any other. */
let multiplications = 0;
export const multiplyCount = () => multiplications;

const times = (p: Pt, s: bigint): Pt => { multiplications++; return p.multiply(s); };

function mul(p: Pt, k: bigint): Pt {
  const s = mod(k);
  // The same work for zero as for any other scalar: skipping it made proving time follow the number of zero bits of the
  // value (287 against 309 ms for 24 bits, measured by an independent pre-audit, 2026-10-11).
  return s === 0n ? times(p, 1n).subtract(p) : times(p, s);
}

function toBigLE(b: Uint8Array): bigint {
  let x = 0n;
  for (let i = b.length - 1; i >= 0; i--) x = (x << 8n) | BigInt(b[i]);
  return x;
}

export function scalarToHex(x: bigint): string {
  const b = new Uint8Array(32);
  let v = mod(x);
  for (let i = 0; i < 32; i++) { b[i] = Number(v & 0xffn); v >>= 8n; }
  return Buffer.from(b).toString('hex');
}

export function hexToScalar(h: unknown): bigint {
  if (typeof h !== 'string' || !/^[0-9a-f]{64}$/.test(h)) throw new Error('bad scalar encoding');
  const x = toBigLE(Buffer.from(h, 'hex'));
  if (x >= L) throw new Error('non-canonical scalar');
  return x;
}

export function hexToPoint(h: unknown): Pt {
  if (typeof h !== 'string' || !/^[0-9a-f]{64}$/.test(h)) throw new Error('bad point encoding');
  return Point.fromHex(h) as unknown as Pt;
}

// The last output of the system's random source: one that repeats itself is broken, and nothing is made from it.
let lastDraw = '';
export function randomScalar(): bigint {
  const bytes = randomBytes(64);
  const seen = Buffer.from(bytes).toString('hex');
  if (seen === lastDraw) throw new Error('the system\'s random source repeated itself; refusing to make a proof or a signature');
  lastDraw = seen;
  const x = mod(toBigLE(bytes));
  return x === 0n ? 1n : x;
}

/**
 * Randomness tied to the secret it protects and to what it is for, mixed with fresh randomness (hedged, 2026-10-11, from an
 * independent pre-audit). If the system's random source were ever weak or predictable, a signature's nonce would still be
 * unknown to anyone without the key, and a proof's simulated branches unknown to anyone without the blinding value, so
 * neither the key nor which branch is real (for a range proof, the value) would show.
 */
function hedged(secret: bigint, parts: Array<string | Uint8Array>): bigint {
  const x = challenge(['hedge', scalarToHex(secret), ...parts, scalarToHex(randomScalar())]);
  return x === 0n ? 1n : x;
}

function challenge(parts: Array<string | Uint8Array>): bigint {
  const chunks: Uint8Array[] = [];
  const push = (u: Uint8Array) => {
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, u.length);
    chunks.push(len, u);
  };
  push(te.encode('SHRUGBIT-ZK-v1'));
  for (const p of parts) push(typeof p === 'string' ? te.encode(p) : p);
  const buf = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return mod(toBigLE(sha512(buf)));
}

export function commit(v: bigint, r: bigint): Pt {
  return mul(G, v).add(mul(H, r));
}

/** Map a named attribute value (e.g. region "US") to a scalar. */
export function attributeScalar(name: string, value: string): bigint {
  return challenge(['attribute', name, value.trim().toUpperCase()]);
}

// ---------- one-of-many ----------

export interface OneOfProof {
  c: string[];
  z: string[];
}

// The proof's type comes first, before anything the caller supplies (2026-10-11, pre-audit): separation from the Schnorr
// and attribute hashes no longer depends on the caller's first word.
function oneOfTranscript(ctx: string[], C: Pt, values: bigint[], A: Pt[]): bigint {
  return challenge(['one-of', ...ctx, String(values.length), ...values.map(scalarToHex), C.toBytes(), ...A.map(a => a.toBytes())]);
}

export function proveOneOf(C: Pt, values: bigint[], index: number, r: bigint, ctx: string[]): OneOfProof {
  const m = values.length;
  if (m < 1 || m > MAX_ONE_OF) throw new Error('set size out of range');
  if (!Number.isInteger(index) || index < 0 || index >= m) throw new Error('value is not in the set');
  if (!commit(values[index], r).equals(C)) throw new Error('commitment does not open to the claimed value');
  const Y = values.map(v => C.subtract(mul(G, v)));
  const c: bigint[] = new Array(m);
  const z: bigint[] = new Array(m);
  const A: Pt[] = new Array(m);
  const seed = [C.toBytes(), ...values.map(scalarToHex), ...ctx];
  const k = hedged(r, ['one-of-k', ...seed]);
  for (let j = 0; j < m; j++) {
    if (j === index) continue;
    c[j] = hedged(r, ['one-of-c', String(j), ...seed]);
    z[j] = hedged(r, ['one-of-z', String(j), ...seed]);
    A[j] = mul(H, z[j]).subtract(mul(Y[j], c[j]));
  }
  A[index] = mul(H, k);
  const e = oneOfTranscript(ctx, C, values, A);
  let others = 0n;
  for (let j = 0; j < m; j++) if (j !== index) others = mod(others + c[j]);
  c[index] = mod(e - others);
  z[index] = mod(k + c[index] * r);
  return { c: c.map(scalarToHex), z: z.map(scalarToHex) };
}

export function verifyOneOf(C: Pt, values: bigint[], proof: OneOfProof, ctx: string[]): boolean {
  try {
    const m = values.length;
    if (m < 1 || m > MAX_ONE_OF) return false;
    if (!Array.isArray(proof?.c) || !Array.isArray(proof?.z) || proof.c.length !== m || proof.z.length !== m) return false;
    const c = proof.c.map(hexToScalar);
    const z = proof.z.map(hexToScalar);
    const A = values.map((v, j) => mul(H, z[j]).subtract(mul(C.subtract(mul(G, v)), c[j])));
    const e = oneOfTranscript(ctx, C, values, A);
    return mod(c.reduce((s, x) => s + x, 0n)) === e;
  } catch {
    return false;
  }
}

// ---------- range ----------

export interface RangeProof {
  n: number;
  bits: string[];
  proofs: OneOfProof[];
}

function bitCtx(ctx: string[], n: number, bits: string[], i: number): string[] {
  return [...ctx, 'range', String(n), ...bits, 'bit', String(i)];
}

/** Prove C = x*G + r*H with 0 <= x < 2^n. The bit blinds sum (weighted) to r, so the verifier checks C directly. */
export function proveRange(x: bigint, r: bigint, n: number, ctx: string[]): RangeProof {
  if (!Number.isInteger(n) || n < 1 || n > MAX_RANGE_BITS) throw new Error('range width out of bounds');
  if (x < 0n || x >= (1n << BigInt(n))) throw new Error('value outside the provable range');
  const rs: bigint[] = [];
  let acc = 0n;
  for (let i = 0; i < n - 1; i++) {
    rs[i] = hedged(r, ['range-blind', String(n), String(i), ...ctx]);
    acc = mod(acc + (1n << BigInt(i)) * rs[i]);
  }
  rs[n - 1] = mod((r - acc) * Point.Fn.inv(mod(1n << BigInt(n - 1))));
  const bitVals = Array.from({ length: n }, (_, i) => (x >> BigInt(i)) & 1n);
  const Cs = bitVals.map((b, i) => commit(b, rs[i]));
  const bits = Cs.map(p => p.toHex());
  const proofs = Cs.map((Ci, i) => proveOneOf(Ci, [0n, 1n], Number(bitVals[i]), rs[i], bitCtx(ctx, n, bits, i)));
  return { n, bits, proofs };
}

export function verifyRange(C: Pt, proof: RangeProof, ctx: string[]): boolean {
  try {
    const n = proof?.n;
    if (!Number.isInteger(n) || n < 1 || n > MAX_RANGE_BITS) return false;
    if (!Array.isArray(proof.bits) || !Array.isArray(proof.proofs) || proof.bits.length !== n || proof.proofs.length !== n) return false;
    const Cs = proof.bits.map(hexToPoint);
    let sum: Pt = ZERO;
    for (let i = 0; i < n; i++) sum = sum.add(mul(Cs[i], 1n << BigInt(i)));
    if (!sum.equals(C)) return false;
    for (let i = 0; i < n; i++) {
      if (!verifyOneOf(Cs[i], [0n, 1n], proof.proofs[i], bitCtx(ctx, n, proof.bits, i))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// ---------- at-least ----------

export interface AtLeastProof {
  commitment: string;
  threshold: number;
  range: RangeProof;
}

function atLeastCtx(ctx: string[], threshold: number, commitmentHex: string): string[] {
  return [...ctx, 'at-least', String(threshold), commitmentHex];
}

/** Commit to a whole-number value and prove it is >= threshold without revealing it. */
export function proveAtLeast(value: number, threshold: number, n: number, ctx: string[], r = randomScalar()): AtLeastProof {
  if (!Number.isSafeInteger(value) || !Number.isSafeInteger(threshold) || value < 0 || threshold < 0) {
    throw new Error('values must be whole non-negative numbers');
  }
  if (value < threshold) throw new Error('value is below the threshold, so no proof exists');
  const Cv = commit(BigInt(value), r);
  const commitment = Cv.toHex();
  const range = proveRange(BigInt(value - threshold), r, n, atLeastCtx(ctx, threshold, commitment));
  return { commitment, threshold, range };
}

export function verifyAtLeast(p: AtLeastProof, expectedThreshold: number, ctx: string[], maxBits = 32): boolean {
  try {
    if (!Number.isSafeInteger(expectedThreshold) || p?.threshold !== expectedThreshold) return false;
    if (!Number.isInteger(p.range?.n) || p.range.n > maxBits) return false;
    const Cv = hexToPoint(p.commitment);
    const Cd = Cv.subtract(mul(G, BigInt(expectedThreshold)));
    return verifyRange(Cd, p.range, atLeastCtx(ctx, expectedThreshold, p.commitment));
  } catch {
    return false;
  }
}

// ---------- at-most ----------

export interface AtMostProof {
  commitment: string;
  threshold: number;
  range: RangeProof;
}

function atMostCtx(ctx: string[], threshold: number, commitmentHex: string): string[] {
  return [...ctx, 'at-most', String(threshold), commitmentHex];
}

/**
 * Prove a committed whole number is <= threshold (for example "born in 2005 or earlier" for an age check),
 * using the commitment's own blinding r, so an issuer-signed commitment can be used.
 * threshold*G - C = (threshold - v)*G + (-r)*H, and a range proof shows threshold - v is not negative.
 */
export function proveAtMost(value: number, threshold: number, n: number, ctx: string[], r: bigint): AtMostProof {
  if (!Number.isSafeInteger(value) || !Number.isSafeInteger(threshold) || value < 0 || threshold < 0) throw new Error('values must be whole non-negative numbers');
  if (value > threshold) throw new Error('value is above the threshold, so no proof exists');
  const C = commit(BigInt(value), r);
  const commitment = C.toHex();
  const range = proveRange(BigInt(threshold - value), mod(-r), n, atMostCtx(ctx, threshold, commitment));
  return { commitment, threshold, range };
}

export function verifyAtMost(p: AtMostProof, expectedThreshold: number, ctx: string[], maxBits = 32): boolean {
  try {
    if (!Number.isSafeInteger(expectedThreshold) || p?.threshold !== expectedThreshold) return false;
    if (!Number.isInteger(p.range?.n) || p.range.n > maxBits) return false;
    const C = hexToPoint(p.commitment);
    const D = mul(G, BigInt(expectedThreshold)).subtract(C);
    return verifyRange(D, p.range, atMostCtx(ctx, expectedThreshold, p.commitment));
  } catch {
    return false;
  }
}

/** The public key for a secret scalar, as used for pairwise pseudonyms. */
export function publicFor(secretHex: string): string {
  return mul(G, hexToScalar(secretHex)).toHex();
}

// ---------- Schnorr (issuer attestations) ----------

export interface KeyPair {
  secret: string;
  public: string;
}

export interface Signature {
  R: string;
  s: string;
}

export function keygen(): KeyPair {
  const x = randomScalar();
  return { secret: scalarToHex(x), public: mul(G, x).toHex() };
}

export function sign(secretHex: string, msg: string[]): Signature {
  const x = hexToScalar(secretHex);
  const X = mul(G, x);
  const k = hedged(x, ['schnorr-nonce', ...msg]);
  const R = mul(G, k);
  const e = challenge(['schnorr', X.toHex(), R.toHex(), ...msg]);
  return { R: R.toHex(), s: scalarToHex(k + e * x) };
}

export function verifySignature(publicHex: string, msg: string[], sig: Signature): boolean {
  try {
    const X = hexToPoint(publicHex);
    // The identity point is no key at all: under it any (s*G, s) "signs" anything, so two strangers could sign in as one
    // private name (2026-10-11, pre-audit).
    if (X.equals(ZERO)) return false;
    const R = hexToPoint(sig?.R);
    const s = hexToScalar(sig?.s);
    const e = challenge(['schnorr', X.toHex(), R.toHex(), ...msg]);
    return mul(G, s).equals(R.add(mul(X, e)));
  } catch {
    return false;
  }
}

