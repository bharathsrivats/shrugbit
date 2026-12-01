import { readAccess, type AccessEntry } from './ledger.js';
import { isRehearsal } from './owner-rehearsal.js';

/**
 * Every access-log entry since a moment, newest first, however many there are. For counts the pages state as fact ("Today:
 * N reads", an app's reads, the week's receipt): until 2026-10-28 they counted only the newest 500 (or 5,000) lines, so after
 * a busy hour the line on every page said "Today: 92 reads" where 612 had been served (found by the people simulator). Kept
 * out of ledger.ts, whose exports are pinned to the access log's two functions (tests/no-money.test.ts).
 */
/**
 * The owner's rehearsal lines (owner-rehearsal.ts) are left out here, once, for every count and view built on this: they are the owner
 * looking, not an app reading. The Ledger page reads them on their own, labelled.
 */
export function accessSince(root: string | undefined, sinceMs: number): AccessEntry[] {
  return readAccess(root, Number.MAX_SAFE_INTEGER).filter(e => !isRehearsal(e) && new Date(e.ts).getTime() >= sinceMs);
}
