/**
 * A random secret that lives in the vault (sealed with it when the vault is encrypted) and never leaves this computer.
 * Codes made from it, per purpose, cannot be recomputed or checked against a guess by anyone who has only the code:
 * the per-app note ids apps see, and the note links in your browser's history.
 */
import path from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';
import { ensureHome } from '../home.js';
import { onLock, readTextIfExists, writeText } from './vault-fs.js';

const masters = new Map<string, Buffer>();
const hooked = new Set<string>();

function master(root?: string): Buffer {
  const r = ensureHome(root).root;
  const hit = masters.get(r);
  if (hit) return hit;
  const f = path.join(r, 'sentinel', 'vault-secret');
  let k = (readTextIfExists(f) ?? '').trim();
  if (!/^[0-9a-f]{64}$/.test(k)) {
    k = randomBytes(32).toString('hex');
    writeText(f, k);
  }
  const b = Buffer.from(k, 'hex');
  masters.set(r, b);
  if (!hooked.has(r)) { hooked.add(r); onLock(r, () => masters.delete(r)); }
  return b;
}

/** A keyed code for `text` under one purpose, as hex. */
export function vaultCode(root: string | undefined, purpose: string, text: string): string {
  return createHmac('sha256', master(root)).update(`${purpose}\u0000${text}`).digest('hex');
}
