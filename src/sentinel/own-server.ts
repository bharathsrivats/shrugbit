/**
 * What went to the person's own server (R4-TOLD-1, 2026-11-22): a standby copy, the sealed standby key, a list of ended connections,
 * or a sealed backup. Until now none of these wrote anything, so every page said "Nothing has left this device today." right after a
 * standby push had sent a sealed copy of what an app may read, and its sealed key, to the person's server.
 *
 * Each send writes one entry to the same chained log as everything else that leaves (sentinel/egress.jsonl): the kind, how many
 * items, which of the person's own servers, and the size. Never content, never a title, never a name of a note. The line at the top
 * of every page and the Ledger read these entries back.
 */
import { appendChained, readChain, type ChainEntry } from './chain.js';
import { sentinelPaths } from './state.js';

export const OWN_SERVER = 'own-server';
export type OwnServerKind = 'standby-copy' | 'standby-key' | 'standby-list' | 'backup';
/** `items`: for a standby copy, the notes, profile parts and proofs in it; for a list, the connections on it; otherwise 1. `apps`: standby connections in a copy. */
export interface OwnServerRecord { kind: OwnServerKind; items: number; server: string; bytes: number; apps?: number }

const KINDS: readonly OwnServerKind[] = ['standby-copy', 'standby-key', 'standby-list', 'backup'];

/** Writes the entry. Throws when the log cannot be written (a locked vault, a full disk): the caller says so. */
export function recordOwnServer(root: string | undefined, rec: OwnServerRecord, now = new Date()): ChainEntry<OwnServerRecord> {
  return appendChained(sentinelPaths(root).egress, OWN_SERVER, { kind: rec.kind, items: rec.items, server: rec.server, bytes: rec.bytes, ...(rec.apps !== undefined ? { apps: rec.apps } : {}) }, now);
}

/** Sends to the person's own server since a time. Throws when the log cannot be read: no claim is better than a false "nothing". */
export function ownServerSince(root: string | undefined, since: number): OwnServerRecord[] {
  return readChain<OwnServerRecord>(sentinelPaths(root).egress).entries
    .filter(e => e.type === OWN_SERVER && Date.parse(e.ts) >= since)
    .map(e => e.data);
}

const NOUN: Record<OwnServerKind, [string, string]> = {
  'standby-copy': ['sealed copy', 'sealed copies'],
  'standby-key': ['sealed standby key', 'sealed standby keys'],
  'standby-list': ['list of ended connections', 'lists of ended connections'],
  backup: ['sealed backup', 'sealed backups'],
};

/** "1 sealed copy and 1 sealed standby key sent to your own server": the status line's words, or '' when nothing went. */
export function ownServerWords(recs: OwnServerRecord[]): string {
  const parts = KINDS.map(k => [k, recs.filter(r => r.kind === k).length] as const).filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${NOUN[k][n === 1 ? 0 : 1]}`);
  if (!parts.length) return '';
  const servers = new Set(recs.map(r => r.server));
  return `${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]} sent to your own ${servers.size > 1 ? 'servers' : 'server'}`;
}

/** One entry as the Ledger says it: what went, how much, and what opens it. Plain text (the caller escapes it). */
export function ownServerWhat(d: OwnServerRecord): { what: string; sent: string; opens: string } {
  const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
  switch (d.kind) {
    case 'standby-copy': return { what: 'standby copy', sent: `a sealed copy of what ${n(d.apps ?? 0, 'standby app', 'standby apps')} may read (${n(d.items, 'item', 'items')}, with the list of ended connections)`, opens: 'opened only with your standby passphrase' };
    case 'standby-key': return { what: 'standby key', sent: 'the key that opens the standby copies, sealed', opens: 'opened only with your standby passphrase' };
    case 'standby-list': return { what: 'ended connections', sent: `a list of ${n(d.items, 'ended or paused connection', 'ended or paused connections')} (their numbers only)`, opens: 'no notes in it' };
    case 'backup': return { what: 'backup', sent: `a sealed backup (${Number(d.bytes).toLocaleString('en-US')} bytes)`, opens: 'opened only with your backup passphrase' };
    default: return { what: 'sent to your own server', sent: 'something sealed', opens: '' };
  }
}
