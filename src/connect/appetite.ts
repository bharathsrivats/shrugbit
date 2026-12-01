/**
 * Appetite (2026-10-30): what each connected app wanted, and what it got,
 * in counts, from Shrugbit's own logs. No app's words and no line from the vault are in it. It changes nothing: it only makes
 * what an app does with its connection something the person can see, and show.
 *
 * What the numbers are, so nothing here overclaims: "asked" counts calls that look for the person's notes (search, fetch, context, a
 * question). "Got something" counts those that came back with at least one note. "Notes seen" counts different notes in those replies,
 * as this app knows them. These describe what happened over this one connection. They say nothing about what an app's maker does with
 * what it received, or about what it holds from elsewhere.
 */
import type { AccessEntry } from './ledger.js';
import { DEFAULT_SILOS, isSilo, type Silo } from '../context/silo.js';

export const APPETITE_DAYS = 28;
const ASKS = /^(search|fetch|get_context|ask|resources\/read)\b/;
const LOCKED_REACH = /^reached for a locked area: (.*)$/;

export interface AppAppetite {
  grantId: string;
  app: string;
  asked: number;
  /** Calls that came back with at least one note. */
  got: number;
  /** Calls refused or limited: not allowed, over the limit, or no such note for this app. */
  refused: number;
  /** Different notes in its replies. Sentence by sentence would miss a search, whose reply holds titles only. */
  notes: number;
  /** Yes-or-no questions it asked instead of reading (request_proof). */
  questions: number;
  /** Areas it asked the person for, and locked areas it reached for (which are never put to the person). */
  wanted: Silo[];
  lockedReach: Silo[];
}

export interface Appetite { days: number; apps: AppAppetite[]; asked: number; got: number }

const areas = (s: string | undefined): Silo[] => (s ?? '').split(/,\s*/).filter(isSilo) as Silo[];

export function appetiteFrom(access: AccessEntry[], now = Date.now(), days = APPETITE_DAYS): Appetite {
  const since = now - days * 86_400_000;
  const by = new Map<string, AppAppetite & { seen: Set<string>; want: Set<Silo>; reach: Set<Silo> }>();
  const row = (id: string, app: string) => {
    let r = by.get(id);
    if (!r) { r = { grantId: id, app, asked: 0, got: 0, refused: 0, notes: 0, questions: 0, wanted: [], lockedReach: [], seen: new Set(), want: new Set(), reach: new Set() }; by.set(id, r); }
    return r;
  };
  for (const e of access) {
    if (!e.grantId || e.surface === 'guard' || e.surface === 'export') continue;
    const t = Date.parse(e.ts);
    if (!Number.isFinite(t) || t < since) continue;
    const r = row(e.grantId, e.vendor);
    if (ASKS.test(e.action)) {
      r.asked++;
      if (e.outcome === 'ok' && e.ids.length > 0) { r.got++; for (const id of e.ids) r.seen.add(id); }
      if (e.outcome !== 'ok') r.refused++;
    } else if (e.action === 'request_proof') {
      r.questions++;
    } else if (e.action === 'request_access') {
      const m = e.detail ? LOCKED_REACH.exec(e.detail) : null;
      for (const a of areas(m ? m[1] : e.detail)) (DEFAULT_SILOS.includes(a) ? r.want : r.reach).add(a);
    }
  }
  const apps = [...by.values()].map(({ seen, want, reach, ...r }) => ({ ...r, notes: seen.size, wanted: [...want], lockedReach: [...reach] }))
    .filter(r => r.asked || r.questions || r.wanted.length || r.lockedReach.length)
    .sort((a, b) => b.asked - a.asked || a.app.localeCompare(b.app));
  return { days, apps, asked: apps.reduce((n, a) => n + a.asked, 0), got: apps.reduce((n, a) => n + a.got, 0) };
}

/**
 * An app's name as it may appear on a card someone shares. Apps name themselves, and a name is the one thing here the app
 * wrote, so on a shared card it holds only letters, digits and spaces: no web address or instruction travels on the person's
 * own card under their name.
 */
export function cardName(name: string): string {
  const s = name.normalize('NFKC').replace(/[^\p{L}\p{N} _-]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24).trim();
  return s || 'An app';
}
