/**
 * The access log: each read and download by an app, and the refused attempts it records, one line each.
 *
 * Until 2026-10-27 this file also kept a money ledger (simulated fees on every read, proof, lead and coupon). Shrugbit moves
 * information, never money: buyers pay sellers on the seller's own checkout, and Shrugbit holds no balance, issues nothing with
 * cash value, takes no cut and sees no payment. An old `ledger.jsonl` left on disk by an earlier version is never read.
 */
import { ensureHome } from '../home.js';
import { readLines as readRaw } from '../secure/vault-fs.js';
import { appendAccessChained, unchainAccess } from './access-chain.js';

/** Each read's record, oldest first: a chained line gives the record it carries, a line from before the chain is read as it is. */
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

export interface AccessEntry {
  ts: string;
  grantId: string | null;
  vendor: string;
  /** 'owner-rehearsal': the owner trying an app's connection on their own page (owner-rehearsal.ts), never the app reading. */
  surface: 'mcp-http' | 'mcp-stdio' | 'export' | 'guard' | 'owner-rehearsal';
  action: string;
  ids: string[];
  bytes: number;
  outcome: 'ok' | 'denied' | 'not_found' | 'error' | 'rate_limited';
  detail?: string;
  /** Lanes (lanes.ts): the agent the connection belongs to, and the lane of the call. Absent for connections without lanes. */
  agent?: string;
  lane?: string;
}

/**
 * One line, chained to the line before it under the log's lock (access-chain.ts, 2026-11-21). A line that cannot be written (the
 * log read-only, its lock held past five seconds by another process) throws, and the caller does not serve the read.
 */
export function appendAccess(e: Omit<AccessEntry, 'ts'> & { ts?: string }, root?: string): void {
  const p = ensureHome(root);
  appendAccessChained(p.accessLog, { ...e, ts: e.ts ?? new Date().toISOString() });
}

export function readAccess(root?: string, limit = 200): AccessEntry[] {
  const all = readLines<AccessEntry>(ensureHome(root).accessLog);
  return all.slice(-limit).reverse();
}
