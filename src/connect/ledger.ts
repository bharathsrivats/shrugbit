/**
 * The access log: each read and download by an app, and the refused attempts it records, one line each.
 * Shrugbit moves
 * information, never money: buyers pay sellers on the seller's own checkout, and Shrugbit holds no balance, issues nothing with
 * cash value, takes no cut and sees no payment. An old `ledger.jsonl` left on disk by an earlier version is never read.
 */
import { ensureHome } from '../home.js';
import { appendAccessChained } from './access-chain.js';
import { readAccessNewest } from './access-log-cache.js';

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
 * One line, chained to the line before it under the log's lock. A line that cannot be written (the
 * log read-only, its lock held past five seconds by another process) throws, and the caller does not serve the read.
 */
export function appendAccess(e: Omit<AccessEntry, 'ts'> & { ts?: string }, root?: string): void {
  const p = ensureHome(root);
  appendAccessChained(p.accessLog, { ...e, ts: e.ts ?? new Date().toISOString() });
}

export function readAccess(root?: string, limit = 200): AccessEntry[] {
  // Each read's record, newest first: a chained line gives the record it carries, a line from before the chain is read as it is, and a
  // torn line is skipped. Read through the access log's kept copy (access-log-cache.ts), which parses only lines appended since.
  return readAccessNewest(ensureHome(root).accessLog, limit, root) as AccessEntry[];
}
