/**
 * Linkable ring signatures on ristretto255 (the bLSAG construction, with the linking tag taken over a context
 * instead of over the signer's key). PROOF OF CONCEPT, NOT AUDITED.
 *
 * What it proves: "one of the people in this ring signed this message", without saying which. The tag
 * I = x * Hash(context) is the same whenever the same person signs in the same context, and unlinkable
 * across contexts. The demand board uses context = board | week | slot k, so each verified person can send
 * at most K demand signals a week, and the board cannot tell which signals came from the same person.
 */
import { ristretto255, ristretto255_hasher } from '@noble/curves/ed25519.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { hexToPoint, hexToScalar, mod, randomScalar, scalarToHex, type Pt } from '../market/zk.js';

const Point = ristretto255.Point;
const G = Point.BASE as unknown as Pt;
const ZERO = Point.ZERO as unknown as Pt;
const te = new TextEncoder();
const MAX_RING = 256;

export interface RingSignature { c0: string; r: string[]; tag: string }

const mul = (p: Pt, k: bigint): Pt => { const s = mod(k); return s === 0n ? ZERO : p.multiply(s); };

function toBigLE(b: Uint8Array): bigint {
  let x = 0n;
  for (let i = b.length - 1; i >= 0; i--) x = (x << 8n) | BigInt(b[i]);
  return x;
}

function h(parts: string[]): bigint {
  const chunks: Uint8Array[] = [];
  for (const p of ['SHRUGBIT-ring-v1', ...parts]) {
    const u = te.encode(p);
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, u.length);
    chunks.push(len, u);
  }
  const buf = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return mod(toBigLE(sha512(buf)));
}

/** The point the linking tag is taken over: one per context. */
export function tagBase(context: string): Pt {
  return ristretto255_hasher.hashToCurve(te.encode(context), { DST: 'SHRUGBIT-v1-ring-tag' }) as unknown as Pt;
}

/*
 * Signing or checking a ring is four point multiplications per key: about 256 for a full ring of 64, on the one thread that
 * serves everything else. Done in one go it held every other request back for 40 ms on a quiet machine and up to 1,224 ms on a
 * busy one (release gate round 33, 2026-11-05). The math is written once, as steps, and run either in one go or with a pause
 * every STEPS_PER_PAUSE keys. The pause comes after a fixed count of steps, the same whoever signs and wherever they sit in the
 * ring, so it tells nothing about the signer.
 */
const STEPS_PER_PAUSE = 8;
const pause = () => new Promise<void>(r => setImmediate(r));
function runAll<T>(g: Generator<void, T>): T {
  for (;;) { const s = g.next(); if (s.done) return s.value; }
}
async function runPaused<T>(g: Generator<void, T>): Promise<T> {
  for (let k = 1; ; k++) {
    const s = g.next();
    if (s.done) return s.value;
    if (k % STEPS_PER_PAUSE === 0) await pause();
  }
}

export function ringSign(msg: string[], ring: string[], index: number, secretHex: string, context: string): RingSignature {
  return runAll(signing(msg, ring, index, secretHex, context));
}
/** ringSign, letting the person's Shrugbit answer other requests every few keys: the same signature, the same checks. */
export function ringSignPaused(msg: string[], ring: string[], index: number, secretHex: string, context: string): Promise<RingSignature> {
  return runPaused(signing(msg, ring, index, secretHex, context));
}
export function ringVerify(msg: string[], ring: string[], sig: RingSignature, context: string): boolean {
  return runAll(verifying(msg, ring, sig, context));
}
/** ringVerify, letting the board answer other requests every few keys. */
export function ringVerifyPaused(msg: string[], ring: string[], sig: RingSignature, context: string): Promise<boolean> {
  return runPaused(verifying(msg, ring, sig, context));
}

function* signing(msg: string[], ring: string[], index: number, secretHex: string, context: string): Generator<void, RingSignature> {
  const n = ring.length;
  if (n < 2 || n > MAX_RING) throw new Error(`a ring holds 2 to ${MAX_RING} keys`);
  if (new Set(ring).size !== n) throw new Error('ring keys must be distinct');
  if (!Number.isInteger(index) || index < 0 || index >= n) throw new Error('signer is not in the ring');
  const x = hexToScalar(secretHex);
  const P = ring.map(hexToPoint);
  if (!mul(G, x).equals(P[index])) throw new Error('the secret does not match the ring member');
  const Hc = tagBase(context);
  const I = mul(Hc, x);
  const base = [...msg, '|ring|', ...ring, '|ctx|', context, '|tag|', I.toHex()];
  const c: bigint[] = new Array(n);
  const r: bigint[] = new Array(n);
  const alpha = randomScalar();
  c[(index + 1) % n] = h([...base, mul(G, alpha).toHex(), mul(Hc, alpha).toHex()]);
  for (let k = 1; k < n; k++) {
    const i = (index + k) % n;
    r[i] = randomScalar();
    const Li = mul(G, r[i]).add(mul(P[i], c[i]));
    const Ri = mul(Hc, r[i]).add(mul(I, c[i]));
    c[(i + 1) % n] = h([...base, Li.toHex(), Ri.toHex()]);
    yield;
  }
  r[index] = mod(alpha - c[index] * x);
  return { c0: scalarToHex(c[0]), r: r.map(scalarToHex), tag: I.toHex() };
}

function* verifying(msg: string[], ring: string[], sig: RingSignature, context: string): Generator<void, boolean> {
  try {
    const n = ring.length;
    if (n < 2 || n > MAX_RING || new Set(ring).size !== n || !Array.isArray(sig?.r) || sig.r.length !== n) return false;
    const P = ring.map(hexToPoint);
    const I = hexToPoint(sig.tag);
    if (I.equals(ZERO)) return false;
    const Hc = tagBase(context);
    const base = [...msg, '|ring|', ...ring, '|ctx|', context, '|tag|', I.toHex()];
    const c0 = hexToScalar(sig.c0);
    let c = c0;
    for (let i = 0; i < n; i++) {
      const ri = hexToScalar(sig.r[i]);
      const Li = mul(G, ri).add(mul(P[i], c));
      const Ri = mul(Hc, ri).add(mul(I, c));
      c = h([...base, Li.toHex(), Ri.toHex()]);
      yield;
    }
    return c === c0;
  } catch {
    return false;
  }
}
