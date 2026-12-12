/**
 * The access log reader as it was before the kept copy: the whole file read, every line opened,
 * parsed and unchained, every time. The reference for tests/access-log-cache.test.ts; never changed to follow the product.
 */
import { ensureHome } from '../../src/home.js';
import { readLines as readRaw } from '../../src/secure/vault-fs.js';
import { unchainAccess } from '../../src/connect/access-chain.js';
import type { AccessEntry } from '../../src/connect/ledger.js';

function readLines<T>(file: string): T[] {
  const out: T[] = [];
  for (const line of readRaw(file)) {
    if (!line.trim()) continue;
    let r: unknown;
    try { r = unchainAccess(JSON.parse(line)); } catch { continue; /* a torn line is skipped, never guessed */ }
    if (r !== undefined) out.push(r as T);
  }
  return out;
}

export function refReadAccess(root?: string, limit = 200): AccessEntry[] {
  const all = readLines<AccessEntry>(ensureHome(root).accessLog);
  return all.slice(-limit).reverse();
}
