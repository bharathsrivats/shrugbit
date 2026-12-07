// A passkey in software: real keys, real signatures, the bytes a browser sends (the same one tests/custody.test.ts uses, for any address).
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { b64u } from '../../src/secure/webauthn.js';

function cborEnc(v: unknown): Buffer {
  const head = (major: number, n: number) => n < 24 ? Buffer.from([major << 5 | n]) : n < 256 ? Buffer.from([major << 5 | 24, n]) : Buffer.from([major << 5 | 25, n >> 8, n & 255]);
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cborEnc(k), cborEnc(x)])]);
  throw new Error('cbor');
}
const sha = (b: string | Buffer) => createHash('sha256').update(b).digest();
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
export const FLAGS = { UP: 1, UV: 4, AT: 0x40 };

export class SoftPasskey {
  id = randomBytes(32);
  counter = 0;
  private priv: KeyObject;
  private cose: Buffer;
  /** `host` and `origin` are where this passkey believes it is: the phone's browser at the public address. */
  constructor(readonly host: string) {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const j = publicKey.export({ format: 'jwk' });
    this.priv = privateKey;
    this.cose = cborEnc(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(j.x!, 'base64url')], [-3, Buffer.from(j.y!, 'base64url')]]));
  }
  private cd(type: string, challenge: string, origin: string) { return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false })); }
  create(challenge: string, o: { origin?: string; rpId?: string; flags?: number; type?: string } = {}) {
    const auth = Buffer.concat([sha(o.rpId ?? this.host), Buffer.from([o.flags ?? (FLAGS.UP | FLAGS.UV | FLAGS.AT)]), u32(this.counter), Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, this.cose]);
    return { attestationObject: b64u(cborEnc(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', auth]]))), clientDataJSON: b64u(this.cd(o.type ?? 'webauthn.create', challenge, o.origin ?? `https://${this.host}`)) };
  }
  get(challenge: string, o: { origin?: string; rpId?: string; flags?: number; counter?: number; type?: string; tamper?: boolean; other?: SoftPasskey } = {}) {
    const cd = this.cd(o.type ?? 'webauthn.get', challenge, o.origin ?? `https://${this.host}`);
    const auth = Buffer.concat([sha(o.rpId ?? this.host), Buffer.from([o.flags ?? (FLAGS.UP | FLAGS.UV)]), u32(o.counter ?? this.counter)]);
    const signer = o.other ?? this;
    const sig = sign('sha256', Buffer.concat([auth, sha(cd)]), signer.priv);
    if (o.tamper) sig[sig.length - 1] ^= 1;
    return { id: b64u(this.id), challenge, authenticatorData: b64u(auth), clientDataJSON: b64u(cd), signature: b64u(sig) };
  }
}
