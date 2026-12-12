/**
 * The owner's rehearsal ("See what it can't get", connect/rehearse.ts) as a reader of its own. Its reads go through the same MCP
 * handler as an app's and are logged in the same access log, like every read: never silently. Each line names this surface and
 * starts with REHEARSAL_ACTION, and carries the id of the connection it rehearsed.
 *
 * What reads those lines: the Ledger page lists them as the owner's rehearsal. What does not: every count and view of what apps
 * did (the app's reads, its appetite, "held back" today, the week's receipt, the Apps page's log, Start's live strip) reads the
 * log through accessSince or appEntries, which leave them out, so the owner looking never counts as the app reading.
 */
export const OWNER_REHEARSAL = 'owner-rehearsal' as const;
export const REHEARSAL_ACTION = 'rehearsal by the owner: ';
export const isRehearsal = (e: { surface?: string }): boolean => e.surface === OWNER_REHEARSAL;
