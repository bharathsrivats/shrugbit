/**
 * The ask door (2026-10-30): an app may ask for more, and gets only what the person gives. Until now an app that
 * wanted more could only hope the person came to the Share page. Here it asks, in the open: which areas of the person's life,
 * for how long, and why, in one short sentence. The person says yes for a time, not now, or never again.
 *
 * What keeps this from becoming a way to press someone:
 *  - The locked areas (identity, health, money, beliefs) and the Iron Chest cannot be asked for. The reach is logged and
 *    shows on the appetite card, and nothing is put in front of the person. They open those themselves on the Share page, or
 *    an app asks a yes-or-no question through Verify and never sees the value.
 *  - One question per connection waiting at a time, and an open one cannot be rewritten. "Not now" quiets those areas for 30
 *    days; "never" closes the door for that connection.
 *  - The app is told the same thing every time ("with the person"), whatever it asked and whatever the person answered, and
 *    whatever the vault holds. It sees a yes only through get_offer. So it has nothing to argue with in its own chat.
 *  - A yes always has an end date (grants.ts activeLeases, read at every use).
 *
 * The app's reason is its own words: it is cleaned, kept short, never repeated back to any app, and shown to the person only
 * as what the app says. It cannot change anything by itself: only the person's click does.
 * What a yes cannot do: an app keeps what it already read. An end date stops the reading, not the remembering.
 */
import path from 'node:path';
import { ensureHome, writePrivate } from '../home.js';
import { exists, listNames, readText } from '../secure/vault-fs.js';
import { isSilo, LOCKED_SILOS, SILO_INFO, type Silo } from '../context/silo.js';
import { injectionReason } from '../sentinel/detect.js';
import { appendAccess } from './ledger.js';
import { activeLeases, grantSilos, setLeases, type Grant } from './grants.js';

export const MAX_DAYS = 90;
export const DEFAULT_DAYS = 30;
export const MAX_AREAS = 3;
export const REASON_MIN = 10;
export const REASON_MAX = 300;
/** After "not now", how long those areas stay quiet for this connection. */
export const QUIET_DAYS = 30;

/** What every asker hears, word for word: nothing here depends on the vault or on what the person has answered. */
export const DOOR_REPLY = 'Your request is with the person. If they say yes, get_offer will show the new areas and the date they end. You will not be told if they say no. Do not ask them about it in your own conversation.';
/** What an app hears for a locked area. It depends only on the name of the area it asked for. */
export const LOCKED_REPLY = 'That area cannot be asked for. The person opens it themselves on their Share page, or you can ask a yes-or-no question with request_proof and receive a proof, never the value.';

export interface AccessRequest {
  grantId: string;
  vendor: string;
  areas: Silo[];
  reason: string;
  days: number;
  created: string;
  status: 'open' | 'closed' | 'never';
  /** Areas under a "not now", and when each may be asked for again. */
  quiet?: Partial<Record<Silo, string>>;
}

export type DoorAnswer = { status: 'with_the_person' | 'person_only' | 'already_allowed'; note: string; queued: boolean };

const fileFor = (grantId: string, root?: string) => {
  // Connection ids are ours, but this builds a path, so it is checked like any other input.
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(grantId)) throw new Error('not found');
  return path.join(ensureHome(root).inbox, `access-${grantId}.json`);
};

function read(grantId: string, root?: string): AccessRequest | null {
  const f = fileFor(grantId, root);
  if (!exists(f)) return null;
  try { return JSON.parse(readText(f)) as AccessRequest; } catch { return { grantId, vendor: '', areas: [], reason: '', days: 0, created: '', status: 'never' }; } // Unreadable: the door stays shut, never a fresh question.
}

const save = (r: AccessRequest, root?: string) => writePrivate(fileFor(r.grantId, root), JSON.stringify(r, null, 2));

/** An app's words, made safe to keep and show: no control, bidirectional or invisible characters, one line, one length. */
export function cleanReason(x: unknown): string | null {
  if (typeof x !== 'string') return null;
  const s = x.normalize('NFKC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return s.length >= REASON_MIN && s.length <= REASON_MAX ? s : null;
}

/** Does this connection get a door at all? One held to its lanes or tags changes on the Share page: a lease would widen those rules. */
export const doorOpenFor = (g: Pick<Grant, 'lane' | 'lanes' | 'scope'>) => !g.lane && !g.lanes?.length && !g.scope.tags;

export function askForAccess(g: Grant, input: { areas?: unknown; reason?: unknown; days?: unknown }, root?: string, now = new Date()): DoorAnswer {
  if (!doorOpenFor(g)) throw new Error('This connection is held to its lanes or tags. The person changes those on their Share page.');
  const list = Array.isArray(input.areas) ? input.areas : null;
  if (!list || list.length < 1 || list.length > MAX_AREAS || list.some(a => !isSilo(a))) throw new Error(`areas must be 1 to ${MAX_AREAS} of the named areas`);
  const reason = cleanReason(input.reason);
  if (!reason) throw new Error(`reason must be ${REASON_MIN} to ${REASON_MAX} characters`);
  const days = input.days === undefined ? DEFAULT_DAYS : input.days;
  if (!Number.isInteger(days) || (days as number) < 1 || (days as number) > MAX_DAYS) throw new Error(`days must be a whole number from 1 to ${MAX_DAYS}`);
  const areas = [...new Set(list as Silo[])];
  if (areas.some(a => LOCKED_SILOS.includes(a))) return { status: 'person_only', note: LOCKED_REPLY, queued: false };
  const has = grantSilos(g);
  const closed = g.scope.closed ?? [];
  const wanted = areas.filter(a => !has.includes(a));
  if (wanted.some(a => closed.includes(a))) return { status: 'with_the_person', note: DOOR_REPLY, queued: false };
  if (!wanted.length) return { status: 'already_allowed', note: 'This connection already reads those areas. get_offer lists them, with any end date.', queued: false };
  const quietReply: DoorAnswer = { status: 'with_the_person', note: DOOR_REPLY, queued: false };
  const held = read(g.id, root);
  if (held?.status === 'never' || held?.status === 'open') return quietReply;
  const open = wanted.filter(a => { const q = held?.quiet?.[a]; const t = q ? Date.parse(q) : NaN; return !q || (Number.isFinite(t) && t <= now.getTime()); });
  if (!open.length) return quietReply;
  save({ grantId: g.id, vendor: g.vendor, areas: open, reason, days: days as number, created: now.toISOString(), status: 'open', ...(held?.quiet ? { quiet: held.quiet } : {}) }, root);
  return { status: 'with_the_person', note: DOOR_REPLY, queued: true };
}

/** Questions waiting for the person, oldest first. */
export function openAsks(root?: string): AccessRequest[] {
  const p = ensureHome(root);
  const out: AccessRequest[] = [];
  for (const n of listNames(p.inbox).names) {
    const m = /^access-([A-Za-z0-9_-]{1,64})\.json$/.exec(n);
    const r = m && read(m[1], root);
    if (r?.status === 'open' && r.areas?.length && r.vendor) out.push(r);
  }
  return out.sort((a, b) => (a.created < b.created ? -1 : 1));
}

/** Words for the person when an app's reason reads like an attempt to steer them or their AI. */
export const reasonWarning = (reason: string) => injectionReason(reason) ? 'This reason reads like an instruction, not an explanation. Treat it with care.' : null;

export function endDate(days: number, now = new Date()): string {
  return new Date(now.getTime() + days * 86_400_000).toISOString();
}

/** The person's answer. Only this function grants anything, and only what is in the open question, for at most MAX_DAYS. */
export function answerAsk(grantId: string, answer: { decision: 'yes' | 'not-now' | 'never'; days?: number; areas?: Silo[] }, root?: string, now = new Date()): { areas: Silo[]; until?: string } {
  const r = read(grantId, root);
  if (!r || r.status !== 'open') throw new Error('nothing is waiting from this app');
  if (answer.decision === 'never') {
    save({ ...r, status: 'never' }, root);
    appendAccess({ grantId, vendor: r.vendor, surface: 'export', action: 'ask door: never ask again', ids: [], bytes: 0, outcome: 'ok', detail: r.areas.join(', ') }, root);
    return { areas: [] };
  }
  if (answer.decision === 'not-now') {
    const quiet = { ...(r.quiet ?? {}) };
    for (const a of r.areas) quiet[a] = endDate(QUIET_DAYS, now);
    save({ ...r, status: 'closed', quiet }, root);
    appendAccess({ grantId, vendor: r.vendor, surface: 'export', action: 'ask door: not now', ids: [], bytes: 0, outcome: 'ok', detail: r.areas.join(', ') }, root);
    return { areas: [] };
  }
  const chosen = answer.areas ? r.areas.filter(a => answer.areas!.includes(a)) : r.areas;
  const safe = chosen.filter(a => !LOCKED_SILOS.includes(a));
  if (!safe.length) throw new Error('choose at least one area');
  const days = answer.days ?? r.days;
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new Error(`choose 1 to ${MAX_DAYS} days`);
  const until = endDate(days, now);
  setLeases(grantId, g => [...(g.leases ?? []).filter(l => !safe.includes(l.silo)), ...safe.map(silo => ({ silo, until }))], root);
  save({ ...r, status: 'closed' }, root);
  appendAccess({ grantId, vendor: r.vendor, surface: 'export', action: 'ask door: yes', ids: [], bytes: 0, outcome: 'ok', detail: `${safe.join(', ')} until ${until.slice(0, 10)}` }, root);
  return { areas: safe, until };
}

/** Ends a yes before its date. What the app already read stays with it; nothing more reaches it. */
export function endLease(grantId: string, silo: Silo, root?: string): void {
  setLeases(grantId, g => (g.leases ?? []).filter(l => l.silo !== silo), root);
  appendAccess({ grantId, vendor: 'you', surface: 'export', action: 'ask door: ended early', ids: [], bytes: 0, outcome: 'ok', detail: silo }, root);
}

export const areaWords = (areas: readonly Silo[]) => areas.map(a => SILO_INFO[a].label).join(', ');
export { activeLeases };
