/** JSON with sorted keys and no undefined values, and SHA-256 of a string: shared by the chained logs and the Verify protocol. No vault code here, so the shop's verifier kit stays small. */
import { createHash } from 'node:crypto';

export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  // A value that writes itself (a Date) is read as JSON.stringify writes it, so a log entry hashes as the file holds it (audit LXC-1).
  const self = (v as { toJSON?: unknown }).toJSON;
  if (typeof self === 'function') return canonical((self as () => unknown).call(v));
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
