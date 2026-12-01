/**
 * Approve one ask on the phone with Face ID (EXPERIMENTAL, 2026-11-27; not tried on a real phone).
 *
 * When an app connected through phone access asks to see more (request_access, ask-door.ts), the reply can carry a link. The person
 * opens it on their phone, reads in plain words what would open, and approves THAT ONE ask with Face ID (faceid.ts). Nothing else.
 *
 * The rules, each enforced here or at the door (public-entry.ts):
 *  - Off by default. Only an exact `{"on":true}` in a file Shrugbit wrote turns it on, and only the person at the Mac writes it, with
 *    the same proof as adding Face ID (a finger, or the passphrase where Touch ID is off). Off, the three addresses answer 404.
 *  - A link is 32 random bytes, kept here only as a hash, good once, for at most 10 minutes, and bound to one connection and the exact
 *    ask it was made for (its time, areas and days). An ask withdrawn, answered on the Mac, or replaced kills it.
 *  - Approval needs a Face ID answer (user verification required) to a challenge made for this link and this ask. No passphrase here.
 *  - What opens is decided by answerAsk, the same function as the Mac's Yes, with the days the app asked for (never more than 90):
 *    never longer than the Mac would give. Locked areas, a connection held to lanes or tags, and areas the person closed are refused
 *    again here, whatever the ask file says. The Iron Chest is not an area and is never reachable through an ask.
 *  - Every link held here is forgotten when phone access stops or the vault locks (setOrigin(null)).
 *  - The page shows only what the app asked, frozen when the link was made, so an app that opens its own link learns nothing about
 *    the person's earlier answers.
 */
import fs from 'node:fs';
import { steadyNow } from '../secure/steady-clock.js';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { homePaths, writePrivate } from '../home.js';
import { readTextIfExists } from '../secure/vault-fs.js';
import { LOCKED_SILOS, isSilo, type Silo } from '../context/silo.js';
import { MAX_DAYS, answerAsk, cleanReason, doorOpenFor, openAsks } from '../connect/ask-door.js';
import { grantActive, loadGrants, type Grant } from '../connect/grants.js';
import { appendAccess } from '../connect/ledger.js';

export const ASK_LINK_MS = 10 * 60_000;
/** Face ID challenges one link may ask for. */
export const ASK_LINK_BEGINS = 5;
/** Junk requests (links that do not work) a minute for one Shrugbit, and openings of one live link's page in its life. Junk never counts against a live link. */
export const ASK_LINK_REQUESTS_PER_MINUTE = 30;
export const ASK_LINK_PATHS = { page: '/oauth/ask', begin: '/oauth/ask/begin', decide: '/oauth/ask/decide' } as const;
export const ASK_LINK_LABEL = 'Approve app asks on my phone with Face ID (experimental, not tried on a real phone): off unless you turn it on';

const FILE = 'phone-ask-link.json';

/** On only when the setting file is a real file holding exactly {"on":true}. Anything else, an error included, is off. */
export function askLinkOn(root?: string): boolean {
  try {
    const f = path.join(homePaths(root).root, FILE);
    try { if (fs.lstatSync(f).isSymbolicLink()) return false; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false; }
    const raw = readTextIfExists(f);
    if (raw === null) return false;
    const v = JSON.parse(raw) as { on?: unknown } | null;
    return !!v && typeof v === 'object' && v.on === true;
  } catch { return false; }
}

/** Saved by the Mac's own page only, after the person proved it is them. Anything but exactly true is off. */
export function setAskLink(on: boolean, root?: string): void {
  writePrivate(path.join(homePaths(root).root, FILE), `${JSON.stringify({ on: on === true, at: new Date().toISOString() })}\n`);
  if (on !== true) askLinks(root).clear();
}

export interface AskLinkView { vendor: string; areas: Silo[]; days: number; reason: string; until: number }
interface Link extends AskLinkView { grantId: string; askCreated: string | null; used: boolean; begins: number; views: number; origin: string }

const hashOf = (t: string) => createHash('sha256').update(`shrugbit-ask-link\u0000${t}`).digest('hex');
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');

export class AskLinks {
  private links = new Map<string, Link>();
  private origin: string | null = null;
  /** Never behind what this process has seen (night audit A-5, 2026-11-27): a date set back does not revive an expired link. */
  now: () => number = steadyNow;

  /** The public address while phone access is ready; null forgets every link. */
  setOrigin(publicUrl: string | null): void { this.origin = publicUrl ? new URL(publicUrl).origin : null; if (!this.origin) this.clear(); }
  /** Forgets every link, and writes the held count of junk first (phone access stopped, the vault locking, the switch turned off). */
  clear(): void { this.flushJunk(); this.links.clear(); }

  // ---- junk: requests with a link that does not work, or a body that is not one ----
  /** How long a held count waits before it is written by itself. */
  junkFlushMs = 60_000;
  private junkWin = { start: -Infinity, count: 0, written: 0 };
  /** Counts held from a write that could not be made (the vault locked): written with the next one that can be. */
  private junkCarry = 0;
  private junkTimer: NodeJS.Timeout | null = null;
  private junkRoot: string | undefined;
  private junkLine(action: string): boolean {
    try { appendAccess({ grantId: null, vendor: 'someone at the phone address', surface: 'mcp-http', action, ids: [], bytes: 0, outcome: 'denied' }, this.junkRoot); return true; } catch { return false; }
  }
  /** Counts one junk request: the first of each minute is written at once, the rest are held and written as one count. Nothing is refused for it: the count only folds the log (green audit PH-3, 2026-11-28: the old return value, "over the limit", was never read). */
  junk(root: string | undefined): void {
    const t = this.now();
    this.junkRoot = root;
    if (t - this.junkWin.start >= 60_000) {
      this.flushJunk();
      // A count whose write failed is not dropped with its minute: it moves to the carry and goes out with the next write that works.
      this.junkCarry += this.junkWin.count - this.junkWin.written;
      this.junkWin = { start: t, count: 0, written: 0 };
    }
    // If this first line cannot be written, the request stays in count - written and is held like the rest.
    if (++this.junkWin.count === 1 && this.junkLine('phone ask link: a link that does not work, or a request that is not one, was tried')) this.junkWin.written = 1;
    if (!this.junkTimer) { this.junkTimer = setTimeout(() => { this.junkTimer = null; this.flushJunk(); }, this.junkFlushMs); this.junkTimer.unref?.(); }
  }
  /** Writes every held junk count now. A count that cannot be written (the vault locked) stays held for the next write. */
  flushJunk(): void {
    if (this.junkTimer) { clearTimeout(this.junkTimer); this.junkTimer = null; }
    const held = this.junkWin.count - this.junkWin.written + this.junkCarry;
    if (held <= 0) return;
    if (this.junkLine(`phone ask link: ${held} more tries with links that do not work, or requests that are not one`)) { this.junkWin.written = this.junkWin.count; this.junkCarry = 0; }
  }

  /**
   * A link for an app's ask, or null. Made for every ask the door answered "with the person", queued or not, so the reply an app
   * gets says nothing about the person's earlier answers; a link with no waiting ask behind it can never approve anything.
   */
  issue(root: string | undefined, g: Grant, asked: { areas: unknown; reason: unknown; days: unknown }, queued: boolean): string | null {
    if (!this.origin || !askLinkOn(root)) return null;
    const areas = Array.isArray(asked.areas) ? [...new Set(asked.areas.filter(isSilo))] : [];
    if (!areas.length || areas.some(a => LOCKED_SILOS.includes(a))) return null;
    const reason = cleanReason(asked.reason) ?? '';
    const pending = queued ? openAsks(root).find(r => r.grantId === g.id) ?? null : null;
    const days = pending ? pending.days : typeof asked.days === 'number' ? asked.days : 30;
    const t = this.now();
    for (const [k, v] of this.links) if (v.used || t >= v.until || v.grantId === g.id) this.links.delete(k);
    const token = randomBytes(32).toString('base64url');
    this.links.set(hashOf(token), { grantId: g.id, vendor: g.vendor, areas, days, reason, until: t + ASK_LINK_MS, askCreated: pending?.created ?? null, used: false, begins: 0, views: 0, origin: this.origin });
    return `${this.origin}${ASK_LINK_PATHS.page}?t=${token}`;
  }

  private live(token: unknown): Link | null {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const l = this.links.get(hashOf(token));
    if (!l || l.used || this.now() >= l.until || l.origin !== this.origin) return null;
    return l;
  }

  /** What the page shows, or null for a link that does not work (unknown, used, expired, phone access stopped). */
  view(token: unknown): AskLinkView | null { const l = this.live(token); return l ? { vendor: l.vendor, areas: l.areas, days: l.days, reason: l.reason, until: l.until } : null; }

  /** Counts one opening of a live link's page: at most ASK_LINK_REQUESTS_PER_MINUTE in its life (a link lives 10 minutes). */
  countView(token: unknown): boolean { const l = this.live(token); return !!l && ++l.views <= ASK_LINK_REQUESTS_PER_MINUTE; }

  /** What a Face ID challenge for this link is tied to: the link, its connection and the exact ask. */
  binding(token: string, l: Link): string { return createHash('sha256').update(JSON.stringify(['ask-link', hashOf(token), l.grantId, l.askCreated, [...l.areas].sort(), l.days])).digest('hex'); }

  /** A challenge may be asked for: counts it, at most ASK_LINK_BEGINS per link. */
  forBegin(token: unknown): { binding: string } | { refused: string } {
    const l = this.live(token);
    if (!l) return { refused: 'gone' };
    if (++l.begins > ASK_LINK_BEGINS) { l.used = true; return { refused: 'too-many' }; }
    return { binding: this.binding(token as string, l) };
  }

  /** Takes the link: from here on it is used, whatever happens next. */
  take(token: unknown): (Link & { bindingValue: string }) | null {
    const l = this.live(token);
    if (!l) return null;
    l.used = true;
    return { ...l, bindingValue: this.binding(token as string, l) };
  }
}

/**
 * After Face ID checked out: everything the Mac's ask door would check, again, then the Mac's own Yes. Returns what opened, or why not.
 * Refuses unless the ask waiting now is exactly the one the link was made for.
 */
export function grantFromLink(root: string | undefined, l: { grantId: string; areas: Silo[]; days: number; askCreated: string | null }): { ok: true; areas: Silo[]; until: string } | { ok: false; why: string } {
  if (!l.askCreated) return { ok: false, why: 'Nothing from this app is waiting for you now.' };
  const r = openAsks(root).find(x => x.grantId === l.grantId);
  if (!r || r.created !== l.askCreated || !sameList(r.areas, l.areas) || r.days !== l.days) return { ok: false, why: 'This ask was withdrawn, answered or changed. Open Shrugbit on your Mac to see what is waiting.' };
  if (r.areas.some(a => !isSilo(a) || LOCKED_SILOS.includes(a))) return { ok: false, why: 'That area can only be opened on your Mac, on the Share page.' };
  if (!Number.isInteger(r.days) || r.days < 1 || r.days > MAX_DAYS) return { ok: false, why: 'Open Shrugbit on your Mac to answer this one.' };
  const g = loadGrants(root).find(x => x.id === l.grantId);
  if (!g || !grantActive(g) || !doorOpenFor(g)) return { ok: false, why: 'This connection cannot be widened from the phone. Open Shrugbit on your Mac.' };
  if (r.areas.some(a => (g.scope.closed ?? []).includes(a))) return { ok: false, why: 'You closed one of these areas for this app. Open Shrugbit on your Mac to change that.' };
  const done = answerAsk(l.grantId, { decision: 'yes', days: r.days }, root);
  return { ok: true, areas: done.areas, until: done.until! };
}

const registry = new Map<string, AskLinks>();
/** One set of links per Shrugbit folder, shared by the app's ask tool and the phone door. */
export function askLinks(root?: string): AskLinks {
  const k = path.resolve(homePaths(root).root);
  let a = registry.get(k);
  if (!a) { a = new AskLinks(); registry.set(k, a); }
  return a;
}
