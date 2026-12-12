import { readAccess, type AccessEntry } from './ledger.js';
import { isRehearsal } from './owner-rehearsal.js';

/**
 * Every access-log entry since a moment, newest first, however many there are. Kept
 * out of ledger.ts, whose exports are pinned to the access log's two functions (tests/no-money.test.ts).
 */
/**
 * The owner's rehearsal lines (owner-rehearsal.ts) are left out here, once, for every count and view built on this: they are the owner
 * looking, not an app reading. The Ledger page reads them on their own, labelled.
 */
export function accessSince(root: string | undefined, sinceMs: number): AccessEntry[] {
  return readAccess(root, Number.MAX_SAFE_INTEGER).filter(e => !isRehearsal(e) && new Date(e.ts).getTime() >= sinceMs);
}
