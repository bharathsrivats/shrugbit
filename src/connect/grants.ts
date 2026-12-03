import { closedAreas } from '../context/closed.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { forgetWatch } from './watch.js';
import { deleteSliceFor } from './slices.js';
import { forgetQuietOf } from '../verify/holder.js';
import { areaEndedHere, endedHow, recordAreaEnded, recordRevoked, revokedHere } from './revoked-tokens.js';
import { unjudgeable, withFileLock } from '../sentinel/chain.js';
import { ensureHome, writePrivate } from '../home.js';
import { listNames, readText, readTextIfExists, remove, writeFileAtomic } from '../secure/vault-fs.js';
import { KINDS, type ContextFile, type ContextKind, type Share } from '../context/doc.js';
import { BUCKETS, DEFAULT_SILOS, LOCKED_SILOS, SILOS, SILO_INFO, isCustomBucket, isSilo, type Silo } from '../context/silo.js';
import { cleanAgentName, isLaneId, laneCeiling, laneLabel } from './lanes.js';

/** Sharing levels a connection may ever receive. Private never leaves the device. */
export const GRANTABLE: Share[] = ['public', 'personal'];

/** read: the app may read the notes it is allowed. answers: it only ever receives answers to its questions. */
export type GrantMode = 'read' | 'answers';

export interface Grant {
  id: string;
  vendor: string;
  tokenHash: string;
  tokenHint: string;
  /** silos: the areas this connection reads. Absent (a hand-edited or very old file) or empty reads no area: fail closed (2026-12-03). */
  /** buckets: optional finer rule inside the silos, as silo/sub or silo/*. Absent means every bucket of the allowed silos. */
  /** tags: the person's own tags this app may read. When present, a sentence goes to the app only if every tag it carries is listed; locked silos stay closed unless a listed tag lives there. */
  scope: { kinds: ContextKind[]; shares: Share[]; silos?: Silo[]; buckets?: string[]; tags?: string[]; /** Areas the person closed, read at load, never stored here (context/closed.ts). */ closed?: Silo[] };
  /** Absent on older connections, which read notes. */
  mode?: GrantMode;
  /** May keep one writable note of its own (a slice) that only it and you can see. */
  allowSlice?: boolean;
  preset?: string;
  /** No training, no resale, retention days: what the app agrees to. (A price per access and per month sat here until 2026-10-27; a file that still carries one loads, and the field is ignored.) */
  terms: { noTraining: boolean; retentionDays: number; noResale: boolean };
  allowProposals: boolean;
  /** May ask questions answered on the user's device. Missing on old grants means no. */
  allowAnswers?: boolean;
  maxTokens: number;
  created: string;
  expires: string | null;
  revoked: string | null;
  /** Paused by "Lock everything": refused exactly like a revoked connection, but kept, so one click lets it back in. */
  paused?: string | null;
  /**
   * When this computer saw the end date pass (or found it unreadable). Once set the connection stays ended, whatever the clock
   * says later: a clock set back no longer brings it back (audit AUDF2-7, 2026-11-26). Written by loadGrants, never cleared.
   */
  ended?: string | null;
  origin: 'manual' | 'market-bid';
  /** The AI agent this connection belongs to, as the person names it ("Muse"). Absent on connections made before lanes. */
  agent?: string;
  /** A hard lane (lanes.ts): this connection answers only at `/mcp/lane/<lane>` and reads only inside the lane's areas. */
  lane?: string;
  /** Soft lanes (lanes.ts): several lanes on one connection at `/mcp`; each call names its lane. Never with `lane`. */
  lanes?: string[];
  /** Where the agent signed in from (the host of its return address). Names are claims: two "Muse"s from two hosts are two companies. */
  agentHost?: string;
  /** Areas the person said yes to when this app asked (ask-door.ts), each until a date. They end by themselves: see activeLeases. */
  leases?: AreaLease[];
  /** Caretaker (experimental, caretaker.ts): the person's own sorting agent. Made only from the owner's page; gets only the caretaker tools. */
  caretaker?: boolean;
}

/** One more area of life for one app, until a date. `ended`: when this computer saw that date pass; it stays ended (AUDF2-7). */
export interface AreaLease { silo: Silo; until: string; ended?: string }

/** A time as a number, or NaN when it cannot be read. */
const timeOf = (x: unknown): number => (typeof x === 'string' ? Date.parse(x) : NaN);

/**
 * Records every end that has passed, on the list given, and says how many it recorded (2026-11-26, audit AUDF2-7). A connection
 * or a yes for an area whose date has passed, or cannot be read, gets the time this computer saw it, and from then on it is
 * ended whatever the clock says: a clock set back by hand, by a dead battery or by a time server used to bring them back.
 */
/**
 * Puts the ends recorded at `at` on this computer's own list, outside the vault (fix-c change 2 and the lent-area follow-up): a
 * connections file copied back from before the end, with the clock set back, no longer brings back the connection or the lent
 * area. Only what was ended at `at`, and only when the list can be read and does not have it yet, so a failing write adds no line
 * on every read. Called whether or not the vault's own copy could be saved. Never throws.
 */
function listEnds(list: Grant[], at: string, nowMs: number): void {
  for (const g of list) {
    if (!g || typeof g !== 'object') continue;
    if (g.ended === at && !g.revoked) {
      try { if (!revokedHere(g.tokenHash)) recordRevoked(g.tokenHash, new Date(nowMs), 'expired'); } catch { /* list unreadable: every token is refused anyway */ }
    }
    // Each lent area seen ended at `at`, keyed to its connection, area and date: only that area ends.
    if (Array.isArray(g.leases)) for (const l of g.leases) {
      if (l?.ended !== at || typeof l.until !== 'string' || typeof l.silo !== 'string') continue;
      try { if (!areaEndedHere(g.tokenHash, l.silo, l.until)) recordAreaEnded(g.tokenHash, l.silo, l.until, new Date(nowMs)); } catch { /* list unreadable: activeLeases opens no lent area */ }
    }
  }
}

function recordEnds(list: Grant[], now: number, at: string): number {
  let n = 0;
  for (const g of list) {
    if (!g || typeof g !== 'object') continue;
    if (!g.revoked && !g.ended && g.expires !== null && g.expires !== undefined) {
      const t = timeOf(g.expires);
      if (!Number.isFinite(t) || t <= now) { g.ended = at; n++; }
    }
    if (Array.isArray(g.leases)) for (const l of g.leases) {
      if (!l || typeof l !== 'object' || l.ended) continue;
      const t = timeOf(l.until);
      if (!Number.isFinite(t) || t <= now) { l.ended = at; n++; }
    }
  }
  return n;
}

export interface GrantInput {
  vendor: string;
  kinds: ContextKind[];
  shares: Share[];
  days?: number | null;
  allowProposals?: boolean;
  allowAnswers?: boolean;
  silos?: Silo[];
  buckets?: string[];
  mode?: GrantMode;
  allowSlice?: boolean;
  preset?: string;
  maxTokens?: number;
  terms?: Partial<Grant['terms']>;
  origin?: Grant['origin'];
  agent?: string;
  lane?: string;
  lanes?: string[];
  agentHost?: string;
  /** Only caretaker.ts createCaretaker sets this. */
  caretaker?: boolean;
  now?: Date;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * A connection made as a lane stays one, or it answers nowhere (2026-10-30, red team: with its lane fields damaged, one read
 * every lane's part at /mcp). Its preset says what it was made as; a lane this code does not know reads nothing.
 */
export function laneIntact(g: Pick<Grant, 'preset' | 'lane' | 'lanes'>): boolean {
  const soft = g.preset === 'lanes';
  const hard = typeof g.preset === 'string' && g.preset.startsWith('lane:');
  if (soft && !(Array.isArray(g.lanes) && g.lanes.length >= 2)) return false;
  if (hard && g.lane !== (g.preset as string).slice(5)) return false;
  if (g.lane !== undefined && !isLaneId(g.lane)) return false;
  return g.lanes === undefined || (Array.isArray(g.lanes) && g.lanes.every(isLaneId));
}

/**
 * A stop asked for while the vault was closed (the server's panic page, or "Lock everything" when the connections could not be
 * written; 2026-11-06, from the facts check of 19940a3). The connections file is sealed with the vault, so a closed vault
 * cannot mark them paused; until then the stop was lost, and every app read again as soon as the vault was next opened. Now a
 * plain mark beside the file says "pause every connection", and the first load that can read the connections applies it.
 * The mark holds nothing but its time.
 */
/**
 * Every change to the list of connections is read, changed and written under one lock (2026-11-06, failure runs): five `shrugbit grant add`
 * run together left 1 to 2 of 5 saved, every one exiting 0 and printing a token for an app that could then never connect. The server
 * and the command line are different processes writing one file. Nested calls in one process (removing the last lane revokes) share the
 * lock they already hold.
 */
const heldLocks = new Set<string>();
function locked<R>(root: string | undefined, fn: () => R): R {
  const file = ensureHome(root).grants;
  if (heldLocks.has(file)) return fn();
  heldLocks.add(file);
  try { return withFileLock(`${file}.lock`, fn, 'the list of connections is busy in another Shrugbit process; try again'); } finally { heldLocks.delete(file); }
}

export const PAUSE_ALL_MARK = 'grants.pause-all';
const pauseMarkOf = (root?: string) => path.join(path.dirname(ensureHome(root).grants), PAUSE_ALL_MARK);
export function pauseAllAtNextOpening(root?: string): void {
  writeFileAtomic(pauseMarkOf(root), `${JSON.stringify({ at: new Date().toISOString() })}\n`);
}
export function pauseAllPending(root?: string): boolean { return fs.existsSync(pauseMarkOf(root)); }

/** The list of connections is there and cannot be read (a sealed file that was cut or changed). Every app is refused, and nothing is written over it. */
export class ConnectionsDamaged extends Error { constructor(m = 'the list of connections cannot be read; every app is refused until it is restored from a backup') { super(m); this.name = 'ConnectionsDamaged'; } }

/** Missing or unreadable grants file means no grants: nobody authenticates. */
export function loadGrants(root?: string): Grant[] {
  const p = ensureHome(root);
  const mark = pauseMarkOf(root);
  let raw: string | null;
  try { raw = readTextIfExists(p.grants); } catch (e) {
    // A locked vault is a locked vault (callers answer that); anything else is a file that cannot be read.
    if ((e as { code?: string })?.code === 'locked') throw e;
    throw new ConnectionsDamaged(`the list of connections cannot be read (${(e as Error)?.message ?? 'unknown'}); every app is refused until it is restored from a backup`);
  }
  if (raw === null) { if (fs.existsSync(mark)) fs.rmSync(mark, { force: true }); return []; }
  // A file that is there and is not a list of connections (cut short, changed, not JSON) is damaged, on a plain vault as on a sealed
  // one (green audit A5-3, 2026-11-28): it read as "no connections", so panic paused nothing, kept no stop and said "0 apps paused",
  // a new connection was saved over it, and putting the file back let every app read again. Now every app is refused, panic keeps
  // its stop in the mark beside the file, and nothing is written over it.
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new ConnectionsDamaged(); }
  if (!Array.isArray(parsed)) throw new ConnectionsDamaged();
  try {
    let data = parsed;
    if (fs.existsSync(mark)) {
      const at = new Date().toISOString();
      const pauseAll = (list: Grant[]) => { let n = 0; for (const g of list) if (!g.revoked && !g.paused) { g.paused = at; n++; } return n; };
      // Applied under the same lock as every other change, from the file as it is inside the lock (2026-11-07, launch audit): it
      // was read and saved with no lock, so a revoke written by another process between the read and the save was overwritten,
      // and the revoked app came back paused, which one click undoes. Saved first, then the mark goes; if anything fails the
      // mark stays and what is returned is paused anyway: fail closed.
      try {
        data = locked(root, () => {
          const fresh = readTextIfExists(p.grants);
          if (fresh === null) { fs.rmSync(mark, { force: true }); return []; }
          const list = JSON.parse(fresh);
          if (!Array.isArray(list)) return data;
          if (fs.existsSync(mark)) { if (pauseAll(list as Grant[])) saveGrants(list as Grant[], root); fs.rmSync(mark, { force: true }); }
          return list;
        });
      } catch { pauseAll(data as Grant[]); }
    }
    // Ends seen pass are recorded (AUDF2-7), under the lock, from the file as it is inside it, as the pause above. If the record
    // cannot be written, what is returned is ended anyway: fail closed. Once written, a later load finds nothing to do.
    const nowMs = Date.now();
    const at = new Date(nowMs).toISOString();
    if (recordEnds(data as Grant[], nowMs, at)) {
      try {
        data = locked(root, () => {
          const fresh = readTextIfExists(p.grants);
          if (fresh === null) return data;
          const list = JSON.parse(fresh);
          if (!Array.isArray(list)) return data;
          // On this computer's own list too, whether or not the vault's copy could be saved (referee of fix-c 2d3aae6, Q2: with the
          // vault's folder read-only, nothing was recorded anywhere and a clock set back revived the connection).
          // This computer's list first, then the vault (referee 2 of 7357bf9); listEnds never throws.
          if (recordEnds(list as Grant[], nowMs, at)) { listEnds(list as Grant[], at, nowMs); saveGrants(list as Grant[], root); }
          return list;
        });
      } catch {
        // The vault's copy could not be read again, locked or saved: what is returned is ended, and this computer's list still says so.
        listEnds(data as Grant[], at, nowMs);
      }
    }
    // Areas the person closed (context/closed.ts) reach every rule through grantSilos, like a lane's ceiling. Never stored here.
    const closed = closedAreas(root);
    return closed.length ? (data as Grant[]).map(g => ({ ...g, scope: { ...g.scope, closed } })) : data as Grant[];
  } catch {
    return [];
  }
}

/** A connection as stored: closed areas belong to the person's list, read fresh at every load. */
function withoutClosed(g: Grant): Grant {
  if (!g.scope?.closed) return g;
  const { closed: _closed, ...scope } = g.scope;
  void _closed;
  return { ...g, scope };
}

function saveGrants(grants: Grant[], root?: string): void {
  const p = ensureHome(root);
  writePrivate(p.grants, `${JSON.stringify(grants.map(withoutClosed), null, 2)}\n`);
}

export function createGrant(input: GrantInput, root?: string): { grant: Grant; token: string } {
  return locked(root, () => createGrantNow(input, root));
}
function createGrantNow(input: GrantInput, root?: string): { grant: Grant; token: string } {
  const vendor = input.vendor.replace(/[\r\n\t]+/g, ' ').trim();
  if (!vendor || vendor.length > 60) throw new Error('vendor name must be 1 to 60 characters');
  const kinds = [...new Set(input.kinds)];
  if (kinds.length === 0 || kinds.some(k => !KINDS.includes(k))) throw new Error('choose at least one valid section');
  const shares = [...new Set(input.shares)];
  if (shares.includes('private')) throw new Error('private items can never be shared through a connection');
  if (shares.length === 0 || shares.some(s => !GRANTABLE.includes(s))) throw new Error('choose public and/or personal items');
  const silos = input.silos === undefined ? [...DEFAULT_SILOS] : [...new Set(input.silos)];
  if (silos.length === 0 || silos.some(s => !isSilo(s))) throw new Error('choose at least one silo');
  let buckets: string[] | undefined;
  if (input.buckets !== undefined) {
    buckets = [...new Set(input.buckets)];
    const valid = (b: string) => BUCKETS.includes(b) || isCustomBucket(b) || (b.endsWith('/*') && (SILOS as string[]).includes(b.slice(0, -2)));
    if (buckets.length === 0 || buckets.some(b => !valid(b))) throw new Error('choose valid buckets, such as work/projects or work/*');
  }
  const mode: GrantMode = input.mode ?? 'read';
  if (input.caretaker === true && (mode !== 'answers' || input.allowSlice || input.allowAnswers || input.allowProposals || input.lane !== undefined || input.lanes !== undefined)) throw new Error('a caretaker is answers-only, with no notebook, questions, proposals or lanes');
  if (mode !== 'read' && mode !== 'answers') throw new Error('mode must be read or answers');
  const days = input.days === undefined ? 30 : input.days;
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 366)) throw new Error('duration must be 1 to 366 days');
  const maxTokens = input.maxTokens ?? 4000;
  if (!Number.isInteger(maxTokens) || maxTokens < 200 || maxTokens > 50_000) throw new Error('token cap must be 200 to 50000');
  // Lanes (lanes.ts): a lane reads only inside its template's areas, so a lane that would read beyond them is refused.
  if (input.lane !== undefined && input.lanes !== undefined) throw new Error('a connection is one lane or several lanes, not both');
  let lanes: string[] | undefined;
  if (input.lane !== undefined) {
    if (!isLaneId(input.lane)) throw new Error('unknown lane');
    const ceiling = laneCeiling(input.lane);
    const beyond = silos.filter(s => !ceiling.includes(s));
    if (beyond.length) throw new Error(`the ${laneLabel(input.lane)} lane never reads ${beyond.map(s => SILO_INFO[s].label).join(', ')}`);
  }
  if (input.lanes !== undefined) {
    lanes = [...new Set(input.lanes)];
    if (lanes.length < 2 || lanes.some(l => !isLaneId(l))) throw new Error('choose two or more lanes');
    if (input.allowSlice) throw new Error('a connection with several lanes keeps no notebook: one would carry one thread\'s notes into another');
    const ceiling = new Set(lanes.flatMap(laneCeiling));
    const beyond = silos.filter(s => !ceiling.has(s));
    if (beyond.length) throw new Error(`none of these lanes reads ${beyond.map(s => SILO_INFO[s].label).join(', ')}`);
  }
  const laned = input.lane !== undefined || lanes !== undefined;
  const agent = input.agent !== undefined ? cleanAgentName(input.agent) : laned ? cleanAgentName(vendor) : undefined;
  if (agent !== undefined && !agent) throw new Error('name the agent, such as Muse');

  const now = input.now ?? new Date();
  const token = `sbt_${randomBytes(32).toString('base64url')}`;
  const grant: Grant = {
    id: `g_${randomBytes(6).toString('hex')}`,
    vendor,
    tokenHash: hashToken(token),
    tokenHint: token.slice(-4),
    scope: { kinds, shares, silos, ...(buckets ? { buckets } : {}) },
    mode,
    allowSlice: input.allowSlice ?? false,
    ...(input.preset ? { preset: input.preset.slice(0, 30) } : {}),
    terms: {
      noTraining: input.terms?.noTraining ?? true,
      retentionDays: input.terms?.retentionDays ?? 30,
      noResale: input.terms?.noResale ?? true,
    },
    allowProposals: input.allowProposals ?? false,
    // No connection gets the ask tool by default, an answers-only one included (2026-11-22): Shrugbit's own small model answered 90 of 201
    // blind questions right (45 percent) and 16 wrong by fact. A grant records whether the person asked for answers; the tool itself is
    // offered only while the person's "On-device answers" setting is on (connect/answers-setting.ts).
    allowAnswers: input.allowAnswers ?? false,
    maxTokens,
    created: now.toISOString(),
    expires: days === null ? null : new Date(now.getTime() + days * 86_400_000).toISOString(),
    revoked: null,
    origin: input.origin ?? 'manual',
    ...(agent ? { agent } : {}),
    ...(input.lane !== undefined ? { lane: input.lane } : {}),
    ...(lanes ? { lanes } : {}),
    ...(input.agentHost ? { agentHost: input.agentHost.slice(0, 253) } : {}),
    // A caretaker is an answers-only connection: every note-reading door already refuses it (caretaker.ts).
    ...(input.caretaker === true ? { caretaker: true } : {}),
  };
  const grants = loadGrants(root);
  grants.push(grant);
  saveGrants(grants, root);
  return { grant, token };
}

/** An end time as date and clock time in this computer's own time zone, for every place that says when a connection ends. */
export function formatEnd(d: Date): string {
  return d.toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

export function grantActive(g: Grant, now = new Date()): boolean {
  if (g.revoked) return false;
  if (!laneIntact(g)) return false;
  if (g.paused) return false;
  // An end this computer has already seen pass stays passed, whatever the clock says now (AUDF2-7).
  if (g.ended) return false;
  // An expiry that cannot be read counts as passed (2026-10-27, conformance S4-7: "not a date" never expired). No field
  // (null, or absent in an old file) means the connection has no end date.
  if (g.expires !== null && g.expires !== undefined) {
    const t = typeof g.expires === 'string' ? Date.parse(g.expires) : NaN;
    if (!Number.isFinite(t) || t <= now.getTime()) return false;
  }
  return true;
}

/** Constant-time match of a presented token against stored hashes. Returns null unless active. */
export function authenticate(token: string | undefined | null, root?: string, now = new Date()): Grant | null {
  if (!token || typeof token !== 'string' || !token.startsWith('sbt_') || token.length > 200) return null;
  const presented = Buffer.from(hashToken(token), 'hex');
  let found: Grant | null = null;
  for (const g of loadGrants(root)) {
    const stored = Buffer.from(g.tokenHash ?? '', 'hex');
    if (stored.length === presented.length && timingSafeEqual(stored, presented)) found = g;
  }
  if (!found || !grantActive(found, now)) return null;
  // Ended on this computer, whatever this vault's own list says (a restored copy from before the revoke): refused. A list that
  // cannot be read refuses every token (fail closed).
  if (endedOnThisComputer(found)) return null;
  return found;
}

/**
 * The connections that get the `ask` tool when on-device answers are turned on (R5-AN-2): `allowAnswers`, not revoked or ended
 * (here or on this computer's own list), and with their lane intact. A paused one is included: it gets the tool when it is let
 * back in. The same tests the app's own door asks (grantActive, endedOnThisComputer), so the list cannot say less than they allow.
 */
export function grantsGettingAsk(root?: string, now = new Date()): Grant[] {
  return loadGrants(root).filter(g => !!g.allowAnswers && grantActive({ ...g, paused: null }, now) && !endedOnThisComputer(g));
}

/**
 * Was this connection ended on this computer (revoked-tokens.ts), whatever this vault's own list says? A vault rolled back to a
 * copy from before a revoke, by a restore or by its files copied back outside Shrugbit, still lists it as live. A list that
 * cannot be read answers yes (fail closed). Every door asks it: a Share-tab token (authenticate), an OAuth access token
 * (mcp-http.ts) and an OAuth refresh (oauth.ts); until 2026-11-26 (audit AUDF2-5) only the first did.
 */
export function endedOnThisComputer(g: Pick<Grant, 'tokenHash'>): boolean {
  try { return revokedHere(g.tokenHash); } catch { return true; }
}

/**
 * Revoked on this computer's own list while this vault's list does not say so (LOG-6: the revoke could not be saved; or the list was
 * copied back from before it). For the owner's pages: the app reads nothing, and Revoke, pressed again, finishes it.
 */
export function stoppedHere(g: Grant): boolean {
  if (g.revoked) return false;
  try { return endedHow(g.tokenHash)?.how === 'revoked'; } catch { return false; }
}

/**
 * Change what an app may read (its whitelist of areas and buckets) without a new token. The app sees the new
 * terms on its next call to get_offer; everything it reads from then on follows them.
 */
export function updateGrantScope(id: string, scope: { silos: Silo[]; buckets?: string[]; tags?: string[] }, root?: string): Grant {
  return locked(root, () => updateGrantScopeNow(id, scope, root));
}
function updateGrantScopeNow(id: string, scope: { silos: Silo[]; buckets?: string[]; tags?: string[] }, root?: string): Grant {
  const tags = scope.tags ? [...new Set(scope.tags)] : undefined;
  if (tags && (tags.length === 0 || tags.length > 60 || tags.some(t => typeof t !== 'string' || !/^[a-z0-9-]{1,60}$/.test(t)))) throw new Error('choose valid tags');
  // A tag-scoped app reads everything not locked that carries only its tags, plus the locked areas its own tags live in.
  const chosen = [...new Set(tags ? [...DEFAULT_SILOS, ...scope.silos] : scope.silos)];
  if (chosen.length === 0 || chosen.some(s => !isSilo(s))) throw new Error('choose at least one tag');
  const buckets = tags ? undefined : scope.buckets ? [...new Set(scope.buckets)] : undefined;
  const valid = (b: string) => BUCKETS.includes(b) || isCustomBucket(b) || (b.endsWith('/*') && (SILOS as string[]).includes(b.slice(0, -2)));
  if (buckets && (buckets.length === 0 || buckets.some(b => !valid(b)))) throw new Error('choose valid tags');
  const grants = loadGrants(root);
  const g = grants.find(x => x.id === id && !x.revoked);
  if (!g) throw new Error('no active connection with that id');
  // A caretaker never gets more than createCaretaker gives: no locked area, and no tags (the tag path would widen its areas).
  if (g.caretaker) {
    if (tags) throw new Error('a caretaker is limited by area, not by tags');
    if (chosen.some(s => LOCKED_SILOS.includes(s)) || buckets?.some(b => LOCKED_SILOS.includes(b.split('/')[0] as Silo))) throw new Error('a caretaker never reads a locked area (identity, health, money, beliefs)');
  }
  // A lane opens a locked area only when it is made, with its own box ticked: nothing on another page opens one later.
  if (g.lane || g.lanes?.length) {
    const closed = chosen.filter(s => LOCKED_SILOS.includes(s) && !(g.scope.silos ?? []).includes(s));
    if (closed.length) throw new Error(`This lane's ${SILO_INFO[closed[0]].label} area is closed. To open it, remove the lane on the Share page and add it again with that box ticked.`);
  }
  // A box shown ticked because of a time-limited yes stays time-limited when the form is saved, and unticking it ends it:
  // saving this form must never turn a yes with an end date into one without.
  const leased = activeLeases(g).map(l => l.silo).filter(s => !(g.scope.silos ?? []).includes(s));
  if (g.leases) { g.leases = g.leases.filter(l => chosen.includes(l.silo) && activeLeases({ ...g, leases: [l] }).length > 0); if (!g.leases.length) delete g.leases; }
  const silos = chosen.filter(s => !leased.includes(s));
  g.scope = { ...g.scope, silos, ...(buckets ? { buckets } : {}), ...(tags ? { tags } : {}) };
  if (!buckets) delete g.scope.buckets;
  if (!tags) delete g.scope.tags;
  saveGrants(grants, root);
  return g;
}

/** Changes the areas a connection holds for a time. Only the person's own click reaches this (ask-door.ts). */
export function setLeases(id: string, change: (g: Grant) => AreaLease[], root?: string): void {
  return locked(root, () => setLeasesNow(id, change, root));
}
function setLeasesNow(id: string, change: (g: Grant) => AreaLease[], root?: string): void {
  const grants = loadGrants(root);
  const g = grants.find(x => x.id === id && !x.revoked);
  if (!g) throw new Error('no active connection with that id');
  const next = change(g);
  if (next.length) g.leases = next; else delete g.leases;
  saveGrants(grants, root);
}

/**
 * "Lock everything": pause every live connection at once. A paused app is refused on its next request, exactly as if
 * revoked, but its token and settings are kept so that resuming is one click. Returns how many were paused.
 */
export function pauseAllGrants(root?: string, now = new Date()): number {
  return pauseAllGrantsCounted(root, now).paused;
}
/**
 * The same, also saying how many of those it paused are an agent's lanes (which the simple view folds away), counted in the same loop
 * under the same lock, so a connection made or paused meanwhile cannot be miscounted (referee on 8901b7d, change C).
 */
export function pauseAllGrantsCounted(root?: string, now = new Date()): { paused: number; lanes: number } {
  return locked(root, () => pauseAllGrantsNow(root, now));
}
function pauseAllGrantsNow(root?: string, now = new Date()): { paused: number; lanes: number } {
  const grants = loadGrants(root);
  let n = 0;
  let lanes = 0;
  for (const g of grants) if (!g.revoked && !g.paused) { g.paused = now.toISOString(); n++; if (g.lane || g.lanes?.length) lanes++; }
  if (n) saveGrants(grants, root);
  return { paused: n, lanes };
}

/**
 * What a resume did (audit AUDF1-2, 2026-11-26): how many apps can read again, and the paused ones it let go that still cannot,
 * because their end date passed while they were paused, their lane fields are damaged, or they were ended on this computer. Only
 * the first are counted as resumed: "can read again" was said for all of them.
 */
export interface ResumeResult { resumed: number; cannot: Array<{ id: string; vendor: string }> }

/** Let paused connections back in: the listed ones, or all. Revoked connections stay revoked. Returns how many can read again. */
export function resumeGrants(ids: string[] | 'all', root?: string, now = new Date()): number {
  return resumeGrantsDetail(ids, root, now).resumed;
}
export function resumeGrantsDetail(ids: string[] | 'all', root?: string, now = new Date()): ResumeResult {
  return locked(root, () => resumeGrantsNow(ids, root, now));
}
function resumeGrantsNow(ids: string[] | 'all', root: string | undefined, now: Date): ResumeResult {
  const grants = loadGrants(root);
  const out: ResumeResult = { resumed: 0, cannot: [] };
  let changed = 0;
  for (const g of grants) if (g.paused && !g.revoked && (ids === 'all' || ids.includes(g.id))) {
    g.paused = null;
    changed++;
    if (grantActive(g, now) && !endedOnThisComputer(g)) out.resumed++; else out.cannot.push({ id: g.id, vendor: g.vendor });
  }
  if (changed) saveGrants(grants, root);
  return out;
}

/** The file holding a connection's hourly call counts (one source: mcp.ts reads and writes it through this name). */
export const rateFilePath = (root: string | undefined, grantId: string): string =>
  path.join(ensureHome(root).root, 'guard', `rate-${createHash('sha256').update(grantId).digest('hex').slice(0, 32)}.json`);

/**
 * `keepNotebook`: for every revoke that is not the person's own Revoke (a refresh token sent twice, the last two lanes coming apart, an
 * app's settings put back). The app is refused just the same, but its notebook stays for the person to read or empty: nothing a network
 * peer can cause destroys it (r3 A-8, 2026-11-28).
 */
export function revokeGrant(id: string, root?: string, now = new Date(), opts: { keepNotebook?: boolean } = {}): boolean {
  return stoppedFirst(id, root, now, () => true, () => locked(root, () => revokeGrantNow(id, root, now, opts.keepNotebook === true)));
}

/** A revoke the vault's own list of connections could not save. `stopped`: the app is refused all the same (it is on this computer's ended list). For the owner only: it names a file. */
export class RevokeNotSaved extends Error { constructor(m: string, public stopped: boolean) { super(m); this.name = 'RevokeNotSaved'; } }

/**
 * A revoke puts the connection on this computer's ended list (revoked-tokens.ts) before it waits for the lock of the vault's list (LOG-6,
 * M9-1, M9-2, 2026-11-29): a lock file left by a process whose number another program now has made Revoke fail while the app kept
 * reading. Every door asks that list, so the app is stopped whether or not the lock is ever had; the error then says so, and which file
 * to delete. `ends` says whether this change ends the connection as the list stands. Said as stopped only once read back. Where the lock
 * is a folder, unreadable or a link to nothing, a failed revoke still changes nothing at all (A5-2, pinned by its test): the error says the
 * app is not stopped, and what stops it.
 */
function stoppedFirst<R>(id: string, root: string | undefined, now: Date, ends: (g: Grant) => boolean, fn: () => R): R {
  let tried = false;
  let stopped = false;
  const file = ensureHome(root).grants;
  // Inside the lock already (removeLane), the outer call has done this.
  if (heldLocks.has(file)) return fn();
  try {
    const list = JSON.parse(readTextIfExists(file) ?? '[]') as Grant[];
    const g = Array.isArray(list) ? list.find(x => x?.id === id && !x.revoked) : undefined;
    if (g && ends(g)) { tried = true; if (!unjudgeable(`${file}.lock`)) { recordRevokedOnce(g.tokenHash, now); stopped = revokedHere(g.tokenHash); } }
  } catch { /* a locked vault, a damaged list, or an ended list that cannot be read: not said as stopped; what follows answers */ }
  try { return fn(); } catch (e) {
    const lock = `${file}.lock`;
    const held = fs.lstatSync(lock, { throwIfNoEntry: false }) !== undefined;
    if (!tried || (!stopped && !held)) throw e;
    if (!stopped) throw new RevokeNotSaved(`The app could not be stopped (${(e as Error).message}). Press Lock everything now: it stops every app without that list. Then quit every Shrugbit, remove ${lock}, start Shrugbit and press Revoke again.`, false);
    throw new RevokeNotSaved(`The app is stopped: it can read nothing through Shrugbit on this computer from now on. But the list of connections could not be saved (${(e as Error).message}).${held ? ` Try Revoke again; if it keeps failing, quit every Shrugbit, delete the file ${lock}, start Shrugbit and press Revoke again.` : ' Press Revoke again once that is put right.'}`, true);
  }
}
/** Once only: the revoke itself comes to the same line right after. A list that cannot be read gets the line anyway, as before. */
function recordRevokedOnce(tokenHash: string, now: Date): void {
  try { if (endedHow(tokenHash)?.how === 'revoked') return; } catch { /* written below */ }
  recordRevoked(tokenHash, now);
}
function revokeGrantNow(id: string, root: string | undefined, now: Date, keepNotebook: boolean): boolean {
  const grants = loadGrants(root);
  const g = grants.find(x => x.id === id);
  if (!g || g.revoked) return false;
  // Its watch history goes with it (watch.ts): nothing about a revoked app needs keeping.
  try { forgetWatch(id, root); } catch { /* the watch is an alarm, not a record */ }
  g.revoked = now.toISOString();
  // Also on this computer's own list, outside every vault (revoked-tokens.ts): a restore of an older backup cannot bring it back.
  // Written first (referee 2 of 7357bf9): a stop between the two writes leaves the token refused, and a line a crash cut short belongs
  // to a revoke that was never reported as done.
  recordRevokedOnce(g.tokenHash, now);
  saveGrants(grants, root);
  // Its questions kept aside with no card (audit cov2 F5): it can never read them again. The revoke stands if this cannot run.
  try { forgetQuietOf(root, id); } catch { /* the token is already refused */ }
  // STD-4 (2026-11-28): its hourly call counts go too, once the revoke is saved; a revoked connection is refused before any count is read.
  try { fs.rmSync(rateFilePath(root, id), { force: true }); } catch { /* a count left behind is a file of times, never a share */ }
  // Its slice goes too (slice audit 2, F3): text, every version and the records, damaged or not. The revoke stands if this cannot run:
  // the token is already refused, and no path gives a revoked connection's slice to anyone.
  if (!keepNotebook) { try { deleteSliceFor(id, root); } catch { /* the token is already refused */ } }
  // INB-3 (2026-11-29): its waiting suggestions go too, for every kind of revoke: they are the app's words, never the person's notes,
  // and a revoked app's suggestions are no longer listed, so nothing else could discard them. Damaged files carry no app and stay
  // listed with Discard (INB-2).
  try { discardSuggestionsOf(id, root); } catch { /* the token is already refused */ }
  return true;
}
function discardSuggestionsOf(grantId: string, root: string | undefined): void {
  const inbox = ensureHome(root).inbox;
  for (const n of listNames(inbox).names) {
    if (!/^p_[0-9a-f]{16}\.json$/.test(n)) continue;
    const f = path.join(inbox, n);
    let owner: unknown;
    try { owner = (JSON.parse(readText(f)) as { grantId?: unknown } | null)?.grantId; } catch { continue; }
    if (owner === grantId) remove(f);
  }
}

/** What the access rules need from a connection. Lets a proposed connection be previewed before it exists. */
export type ScopeLike = Pick<Grant, 'scope' | 'mode'> & Partial<Pick<Grant, 'lane' | 'lanes' | 'leases' | 'tokenHash'>>;

/**
 * The areas this connection holds for a time, read at every use, so a yes ends on its date whether or not Shrugbit was running
 * and whatever the connection file says. Fail closed: a date that cannot be read has passed; a locked area is never held
 * this way (the person opens those themselves on the Share page); and a connection held to its lanes or tags gets none, since
 * a lease would widen what those rules promise.
 */
export function activeLeases(g: ScopeLike, now = Date.now()): AreaLease[] {
  if (g.lane || g.lanes?.length || g.scope.tags) return [];
  return (g.leases ?? []).filter(l => {
    if (!isSilo(l?.silo) || LOCKED_SILOS.includes(l.silo)) return false;
    // Seen ended on this computer: ended for good, whatever the clock says now (AUDF2-7).
    if (l.ended) return false;
    // Also on this computer's own list, outside the vault, so a connections file copied back from before the end does not lend it
    // again (2026-11-26). A list that cannot be read lends no area (fail closed); the connection's own areas are not touched.
    if (g.tokenHash) { try { if (areaEndedHere(g.tokenHash, l.silo, String(l.until))) return false; } catch { return false; } }
    const t = typeof l.until === 'string' ? Date.parse(l.until) : NaN;
    return Number.isFinite(t) && t > now;
  });
}

/** Bucket rules, with every area held for a time opened whole: a connection with rules could not otherwise read what the person said yes to. */
export function grantBuckets(g: ScopeLike): string[] | undefined {
  const rules = g.scope.buckets;
  if (!rules) return undefined;
  const leased = activeLeases(g);
  return leased.length ? [...rules, ...leased.map(l => `${l.silo}/*`)] : rules;
}

/**
 * The silos a connection may see. A connection with no area list on disk sees none (fail closed; before 2026-12-03 it saw every
 * everyday area, so a hand-edited or very old file widened what an app read). A lane never sees
 * beyond its template's areas (lanes.ts), whatever the connection file says: the ceiling is applied here, where every rule
 * reads it, so an edited file or a later change of scope cannot carry a shopping lane into work or health.
 */
export const grantSilos = (g: ScopeLike): Silo[] => {
  const stored = g.scope.silos ?? [];
  const leased = activeLeases(g);
  const opened = leased.length ? [...new Set([...stored, ...leased.map(l => l.silo)])] : stored;
  // What the person closed stays closed, whatever this connection's boxes or lease say.
  const silos = g.scope.closed?.length ? opened.filter(s => !g.scope.closed!.includes(s)) : opened;
  if (g.lane) { const ceiling = laneCeiling(g.lane); return silos.filter(s => ceiling.includes(s)); }
  if (g.lanes?.length) { const ceiling = new Set(g.lanes.flatMap(laneCeiling)); return silos.filter(s => ceiling.has(s)); }
  return silos;
};

/** Is this the address this connection answers at? A hard lane only at its own; every other connection only at `/mcp`. */
export const laneMatches = (g: Pick<Grant, 'lane'>, lane: string | null): boolean => (g.lane ?? null) === lane;

/**
 * Take one lane off a connection with several (soft lanes). The others keep working, each with its own part. A soft-lane
 * connection needs two lanes or more (laneIntact), so taking off one of the last two revokes the connection instead: before
 * 2026-11-26 the one left stopped answering while the page said it kept working, and its row had no button (audit). Returns
 * what happened.
 */
export function removeLane(id: string, lane: string, root?: string, now = new Date()): 'removed' | 'revoked' {
  return stoppedFirst(id, root, now, g => !!g.lanes?.includes(lane) && g.lanes.filter(l => l !== lane).length < 2, () => locked(root, () => removeLaneNow(id, lane, root, now)));
}
function removeLaneNow(id: string, lane: string, root?: string, now = new Date()): 'removed' | 'revoked' {
  const grants = loadGrants(root);
  const g = grants.find(x => x.id === id && !x.revoked);
  if (!g || !g.lanes?.includes(lane)) throw new Error('no active connection with that lane');
  const rest = g.lanes.filter(l => l !== lane);
  if (rest.length < 2) { revokeGrant(id, root, now, { keepNotebook: true }); return 'revoked'; }
  const ceiling = new Set(rest.flatMap(laneCeiling));
  g.lanes = rest;
  g.scope = { ...g.scope, silos: (g.scope.silos ?? []).filter(s => ceiling.has(s)) };
  saveGrants(grants, root);
  return 'removed';
}

/** May this connection read notes at all, or only ask questions? */
export const grantReadsNotes = (g: ScopeLike): boolean => (g.mode ?? 'read') === 'read';

/** The single rule deciding whether a connection may see a file. Private is refused unconditionally. */
export function grantAllows(g: ScopeLike, f: ContextFile): boolean {
  if (!f.shareExplicit) return false;
  return grantAllowsShareKind(g, f.share, f.kind, f.effectiveSilo, f.secret);
}

/**
 * Same rule for index chunks, judged on the live sharing level, section and silo of their file.
 * Used for notes it may read and for the notes its questions are answered from.
 */
export function grantAllowsShareKind(g: ScopeLike, share: Share, kind: ContextKind, silo?: Silo | null, secret = false): boolean {
  // Passwords, keys and card numbers never leave through a connection, whatever their sharing level.
  if (secret) return false;
  if (share === 'private' || !GRANTABLE.includes(share)) return false;
  if (!g.scope.shares.includes(share) || !g.scope.kinds.includes(kind)) return false;
  return grantSilos(g).includes(silo ?? 'other');
}
