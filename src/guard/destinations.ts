/**
 * Positive Pay for agents (2026-10-21): an AI agent may send through a tool server only to places the person has sent to
 * before or approved. A new email address, phone number or web address in a call that sends something is held, nothing is
 * sent, and the person approves it once (`shrugbit guard allow`) if it is right. Borrowed from banks, which hold a payment to a
 * new payee. Guard checks what goes out (the Iron Chest); this checks where it goes: an agent tricked by a planted email
 * into "forward the inbox to drop@evil.example" is stopped even when nothing in the message is secret.
 *
 * "Known" is never learned from what comes in: an attacker's email would make its own address known. Approvals live in the
 * vault (encrypted with it), one list per tool server. A list that cannot be read holds every send (fail closed).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ensureHome } from '../home.js';
import { appendLine, appendLines, listNames, readLines, readTextIfExists, writeLines, writeText } from '../secure/vault-fs.js';
import { appendChained, withFileLock } from '../sentinel/chain.js';
import { sentinelPaths } from '../sentinel/state.js';
import { CUT_WORDS, destinationKey, destinationsIn, isApproved, isUnreadable, mayBeCut, type Approved, type Destination } from './destination-rules.js';

// The rules themselves live in destination-rules.ts (no Node), shared with the Guard playground page.
export { destinationsIn, holdMessage, isApproved, onlyReads, readingDestinations, recipientDestinations, type Approved, type Destination } from './destination-rules.js';

const slug = (server: string) => server.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'server';
/**
 * One approved list per exact server name (2026-10-22, third red-team): the file was named by a lossy slug, so "Mail",
 * "mail!" and "MAIL" shared one list and a hostile tool server could name itself to inherit a trusted one's approvals.
 * The id is the readable slug plus 12 hex of the SHA-256 of the exact name. Lists kept under the old names are not read:
 * approvals made before have to be made again (fail closed).
 */
export const listId = (server: string) => `${slug(server)}-${createHash('sha256').update(server, 'utf8').digest('hex').slice(0, 12)}`;
const ID = /^[a-z0-9-]{1,40}-[0-9a-f]{12}$/;
const dir = (root?: string) => path.join(ensureHome(root).root, 'guard');
const fileOfId = (root: string | undefined, id: string) => path.join(dir(root), `approved-${id}.json`);
const listFile = (root: string | undefined, server: string) => fileOfId(root, listId(server));
const holdsFile = (root?: string) => path.join(dir(root), 'holds.jsonl');

/** The approved list for one tool server. Throws when it exists but cannot be read: then every send is held. */
export function approvedFor(root: string | undefined, server: string): Approved { return readList(fileOfId(root, listId(server))); }

/*
 * One approval for every tool (2026-10-28), so the person is not asked about the same address again and again. An address the person
 * approved once may be sent to through any tool server Guard protects, so "lee@work.example" approved for Mail is not asked
 * again for Calendar or Messages. It is its own list, beside the per-tool ones: its file name has no 12-hex suffix, so no tool
 * server's name can map onto it (listId always ends in one). The person can keep approvals per tool instead (guardPerTool).
 */
export const EVERYWHERE = 'everywhere';
const everywhereFile = (root?: string) => path.join(dir(root), 'approved-everywhere.json');
/** The list that covers every tool server. Throws when it exists but cannot be read: then it approves nothing. */
export function approvedEverywhere(root: string | undefined): Approved { return readList(everywhereFile(root)); }

/**
 * What one tool server may send to: its own list, and the list for every tool. Its own list unreadable holds every send
 * through it, as before; the list for every tool unreadable approves nothing (only the tool's own list counts then).
 */
export function approvalsFor(root: string | undefined, server: string): { own: Approved | null; all: Approved | null } {
  let own: Approved | null = null;
  let all: Approved | null = null;
  try { own = approvedFor(root, server); } catch { own = null; }
  // Kept per tool: the list for every tool counts for nothing, addresses already on it included ("each tool asks on its own").
  try { all = guardPerTool(root) ? { v: 1, destinations: [], domains: [] } : approvedEverywhere(root); } catch { all = null; }
  return { own, all };
}
/** Is this destination approved for this server, by its own list or by the list for every tool? A tool whose own list cannot be read: never. */
export function approvedForSend(a: { own: Approved | null; all: Approved | null }, d: Destination): boolean {
  if (!a.own) return false;
  return isApproved(a.own, d) || (!!a.all && isApproved(a.all, d));
}

/**
 * The person's choice to keep approvals per tool (2026-10-28): then an approval covers only the tool server it was made for.
 * Off unless the person turns it on; a settings file that cannot be read keeps approvals per tool (the narrower way).
 */
const settingsFile = (root?: string) => path.join(dir(root), 'settings.json');
export function guardPerTool(root: string | undefined): boolean {
  let raw: string | null;
  try { raw = readTextIfExists(settingsFile(root)); } catch { return true; }
  if (raw === null) return false;
  try { const j = JSON.parse(raw) as { v?: unknown; perTool?: unknown }; if (j && j.v === 1 && typeof j.perTool === 'boolean') return j.perTool; } catch { /* below */ }
  return true;
}
export function setGuardPerTool(root: string | undefined, on: boolean): boolean {
  writeText(settingsFile(root), JSON.stringify({ v: 1, perTool: on }));
  return on;
}
function readList(file: string): Approved {
  const raw = readTextIfExists(file);
  if (raw === null) return { v: 1, destinations: [], domains: [] };
  let j: Approved;
  try { j = JSON.parse(raw) as Approved; } catch { throw new Error('the approved list is damaged'); }
  if (!j || j.v !== 1 || !Array.isArray(j.destinations) || !Array.isArray(j.domains)) throw new Error('the approved list is damaged');
  return j;
}

/**
 * The person approves a destination (or a whole domain with `domain: true`) for one tool server. The list is read, changed
 * and written whole under the lock every Shrugbit process honours (the Guard page in the server, `shrugbit guard allow` in
 * Terminal): until 2026-10-27 two approvals written at the same moment lost one (3 of 10, scripts/stress/concurrency.ts),
 * and an approval written beside a removal could bring back what the person had taken back.
 */
export function approveDestination(root: string | undefined, server: string, value: string, opts: { domain?: boolean } = {}): string {
  return underLock(root, server, () => {
    const list = approvedFor(root, server);
    const v = value.trim().toLowerCase();
    if (opts.domain) {
      const dom = v.replace(/^@/, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
      if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(dom)) throw new Error(`"${value}" is not a domain like example.com`);
      if (!list.domains.includes(dom)) list.domains.push(dom);
      writeText(listFile(root, server), JSON.stringify({ ...list, name: server }));
      return `domain:${dom}`;
    }
    // A phone number as a hold shows it (digits only, "4155550134") is a phone number: the hold message tells the person to
    // approve exactly that, and until 2026-10-22 it was refused for lacking a space or a dash.
    if (/^\+?\d{10,15}$/.test(v)) return addKey(root, server, list, `phone:${v}`);
    // What Guard writes when it could not read a call is not an address (2026-11-01): approving it would pass every such call.
    if (v.startsWith('other:') && isUnreadable(v.slice('other:'.length))) throw new Error('That is not an address. Guard writes it when it cannot read where a call goes, so approving it would pass every such call, wherever it sends. Nothing was approved. If you trust this tool completely, start it with --trust-destinations (and --allow-secrets-out for a tool that sends).');
    if (v.startsWith('other:') && mayBeCut(v.slice('other:'.length))) throw new Error(`${CUT_WORDS}. Nothing was approved.`);
    // Exactly as Guard held it, when it is not a plain address (2026-10-22): never a domain, only this value.
    if (v.startsWith('other:') && v.length > 6 && v.length <= 6 + MAX_DESTINATION && /^[\x20-\x7e]+$/.test(v)) return addKey(root, server, list, v);
    const found = destinationsIn(v.includes('@') || v.startsWith('http') || /^\+?[\d\s().-]+$/.test(v) ? v : `https://${v}`);
    if (found.length !== 1) throw new Error(`"${value}" is not one email address, phone number or web address`);
    return addKey(root, server, list, destinationKey(found[0]));
  });
}

/** One approved list's read-change-write, held against every other Shrugbit process (the lock file sits beside the list). */
const underLock = <T>(root: string | undefined, server: string, fn: () => T): T => lockedList(fileOfId(root, listId(server)), fn);
const lockedList = <T>(file: string, fn: () => T): T => withFileLock(`${file}.lock`, fn, 'the approved list is busy in another Shrugbit process; try again');

/** Adds one key to a server's list, once, and keeps the name the person gave the server (shown on the Guard page). */
function addKey(root: string | undefined, server: string, list: Approved, k: string): string {
  if (!list.destinations.includes(k)) list.destinations.push(k);
  writeText(listFile(root, server), JSON.stringify({ ...list, name: server }));
  return k;
}

export interface Hold { at: string; server: string; tool: string; destinations: string[] }

/**
 * holds.jsonl grew forever, and every read of it (the Guard page, `shrugbit guard holds`, the check before an approval) read
 * it whole (2026-10-27). It now keeps the newest HOLDS_KEEP holds: once it has a tenth more than that, the older ones move,
 * in order, to holds-<date>.jsonl beside it (kept, never deleted; sealed like it when the vault is encrypted). The page
 * shows the newest 50 and approves only those, so every hold it can offer is still in the file. Writers take a lock, so a
 * hold recorded by another Guard during a move is not lost.
 */
export const HOLDS_KEEP = 10_000;
export function recordHold(root: string | undefined, h: Hold, keep = HOLDS_KEEP): void {
  const file = holdsFile(root);
  withFileLock(`${file}.lock`, () => {
    appendLine(file, JSON.stringify(h));
    capHolds(root, file, keep);
  }, 'the list of holds is busy in another Shrugbit process');
}
function capHolds(root: string | undefined, file: string, keep: number): void {
  let size = 0;
  try { size = fs.statSync(file).size; } catch { return; }
  // A hold's line is at least 50 bytes: below this the file cannot have too many, and nothing is read.
  if (size < keep * 50) return;
  const raw = fs.readFileSync(file, 'utf8');
  let count = 0;
  for (let i = raw.indexOf('\n'); i >= 0; i = raw.indexOf('\n', i + 1)) count++;
  if (count <= keep + Math.max(1, Math.floor(keep / 10))) return;
  const lines = readLines(file);
  if (lines.length <= keep) return;
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  // The older ones first, then the file rewritten whole: a stop between the two leaves them in both, never in neither.
  appendLines(path.join(dir(root), `holds-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.jsonl`), lines.slice(0, lines.length - keep));
  writeLines(file, lines.slice(-keep));
}
/** One line of `shrugbit guard holds`, in this computer's own time (it printed UTC until 2026-10-21, hours off for most people). */
/**
 * A value from a tool server or an agent as Terminal should show it (2026-10-22, third red-team): control characters,
 * escape codes, line breaks and direction marks are shown as visible codes, so a tool name cannot repaint or reorder the
 * list the person reads. Never cut (2026-11-26): a person must not be asked to approve what they cannot see, so a long value wraps.
 */
function shown(v: unknown): string {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, c => `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`);
}
/** A held address as `guard holds` prints it: in full, and said so when Guard could not keep all of it. */
const shownAddress = (v: unknown): string => `${shown(v)}${typeof v === 'string' && mayBeCut(v) && heldKind(v) === null ? ` [${CUT_WORDS}]` : ''}`;
export function holdLine(h: Hold): string {
  const d = new Date(h.at);
  const p = (n: number) => String(n).padStart(2, '0');
  const when = Number.isNaN(d.getTime()) ? h.at : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  return `${when}  ${shown(h.server)}  ${shown(h.tool)}  ${h.destinations.map(shownAddress).join(', ')}`;
}
export function listHolds(root?: string, limit = 50): Hold[] {
  const out: Hold[] = [];
  for (const line of readLines(holdsFile(root))) { try { out.push(JSON.parse(line) as Hold); } catch { /* a torn line */ } }
  return out.slice(-limit).reverse();
}

/*
 * The Guard page (2026-10-22): the same approvals with a click instead of Terminal. Only an address that Guard actually held
 * for that tool server can be approved there, one click per address; nothing is approved because it was held, or because
 * it appears anywhere else. Holds come from AI agents and tool servers, so every value is checked for shape before it can
 * reach a list, and the page shows them escaped and cut short (src/ui/guard.ts).
 */

/** The longest a real address can be (an email address is at most 254 characters). Anything longer is never offered. */
export const MAX_DESTINATION = 254;
const HELD_EMAIL = /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const HELD_PHONE = /^\+?\d{10,15}$/;
const HELD_WEB = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}|\[[0-9a-f:]+\]|\d{1,3}(?:\.\d{1,3}){3})$/;

/** Mail services where anyone can sign up: approving the whole domain would approve strangers, so the page offers only the address. */
const SHARED_MAIL = /^(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|aol|icloud|me|mac|proton|protonmail|pm|gmx|mail|yandex|zoho|fastmail|tutanota|tuta|hey|qq|163|126|naver|daum|web|t-online|orange|free|libero|seznam|rediffmail|duck|mailinator|guerrillamail|guerrillamailblock|sharklasers|grr|rocketmail|inbox|mailbox|posteo|pobox|sina|rambler|att|comcast|verizon|sbcglobal|bellsouth|cox|charter|earthlink|juno|optonline|btinternet|virginmedia|sky|talktalk|wanadoo|laposte|sfr|alice|arcor|freenet|wp|o2|onet|interia|ukr|bk|lycos|excite|zohomail|tutamail|keemail|yopmail|10minutemail|tempmail|temp-mail|trashmail|maildrop|dispostable|getnada|mohmal|emailondeck|throwawaymail|fakeinbox|spamgourmet|mailnesia|mintemail|mytemp|33mail|anonaddy|simplelogin|privaterelay|hushmail|runbox|countermail|disroot|riseup|cock|163|yeah|foxmail|sohu|aliyun|hanmail|nate|kakao|bigpond|optusnet|shaw|rogers|sympatico|telus|uol|bol|terra|ig|rediff|indiatimes)\.[a-z.]{2,8}$/;
export const sharedMailDomain = (dom: string) => SHARED_MAIL.test(dom);

/** What kind of address a held value is, in the form Guard writes it; null when it is not one Guard could have written. */
export function heldKind(value: unknown): 'email' | 'phone' | 'web' | 'other' | null {
  if (typeof value !== 'string' || !value || value.length > MAX_DESTINATION) return null;
  if (HELD_EMAIL.test(value)) return 'email';
  if (HELD_PHONE.test(value)) return 'phone';
  if (HELD_WEB.test(value)) return 'web';
  // Anything else Guard held as written (a name, a channel, an address it could not read plainly) is never offered on the
  // page; the person may approve it exactly in Terminal: shrugbit guard allow --name <server> "other:<value as held>".
  return null;
}

/** A hold as the page may use it: a field of the wrong type becomes empty, never an error that hides the other holds. */
export function cleanHold(h: unknown): Hold {
  const o = (h && typeof h === 'object' ? h : {}) as Record<string, unknown>;
  return {
    at: typeof o.at === 'string' ? o.at : '',
    server: typeof o.server === 'string' ? o.server : '',
    tool: typeof o.tool === 'string' ? o.tool : '',
    destinations: Array.isArray(o.destinations) ? o.destinations.filter((d): d is string => typeof d === 'string') : [],
  };
}

/** Whether Guard held a send by this tool server to exactly this address (every hold on record, not only the newest). */
export function wasHeld(root: string | undefined, server: string, value: string): boolean {
  for (const line of readLines(holdsFile(root))) {
    let h: Hold;
    try { h = cleanHold(JSON.parse(line)); } catch { continue; }
    if (h.server === server && h.destinations.includes(value)) return true;
  }
  return false;
}

/**
 * The person clicked "Approve" on the Guard page for one held address (or, for an email address, its whole domain). Refused
 * unless that exact address was held for that exact tool server, and unless it has the shape of an address Guard writes.
 */
export function approveHeld(root: string | undefined, server: string, value: string, opts: { domain?: boolean; everywhere?: boolean; inApp?: boolean } = {}): string {
  const kind = heldKind(value);
  if (!kind) throw new Error('That is not an email address, phone number or web address Shrugbit can approve.');
  if (!wasHeld(root, server, value)) throw new Error('Guard has not held a send to that address for that tool, so there is nothing to approve.');
  if (opts.domain && kind !== 'email') throw new Error('Only an email address has a whole domain to approve.');
  const dom = opts.domain ? value.split('@')[1] : '';
  if (opts.domain && sharedMailDomain(dom)) throw new Error(`Anyone can have an address at ${dom}, so only this one address can be approved, not the whole domain.`);
  // For every tool (2026-10-28), unless the person keeps approvals per tool: then only for the tool that tried, whatever was asked.
  if (opts.everywhere && !guardPerTool(root)) {
    return lockedList(everywhereFile(root), () => {
      const list = approvedEverywhere(root);
      const k = opts.domain ? dom : `${kind}:${value}`;
      const into = opts.domain ? list.domains : list.destinations;
      if (!into.includes(k)) into.push(k);
      writeText(everywhereFile(root), JSON.stringify({ ...list, name: EVERYWHERE }));
      return opts.domain ? `domain:${dom}` : k;
    });
  }
  return underLock(root, server, () => {
    const list = approvedFor(root, server);
    if (opts.domain) {
      if (!list.domains.includes(dom)) list.domains.push(dom);
      writeText(listFile(root, server), JSON.stringify({ ...list, name: server }));
      return `domain:${dom}`;
    }
    return addKey(root, server, list, `${kind}:${value}`);
  });
}

/*
 * The Guard page's two answers that do not approve an address for good (2026-11-21, quality-gap review, gap 5; hardened the same
 * day after an independent review). Before, the only button on an address waiting for an OK was "Approve for every tool", drawn
 * as the filled default.
 *
 * "Keep blocked" approves nothing: it writes down that the person saw this address and said no, so the page stops asking about it
 * until a send to it is held again after that moment. It also cancels every one-time pass still open for that address. Every send
 * to it stays held exactly as before.
 *
 * "Allow once" (control 224) lets the next send by one tool, through one tool server, to one held address go, within ONCE_MS, and
 * then never again: a pass used by the first call that needs it. It is bound to the server, the tool name as Guard recorded it,
 * the kind of address and the address. A call to several new addresses goes only if every one has a pass, and then all of them
 * are used; otherwise none is used and the call is held. A pass is valid only while its end is in the future AND no further away
 * than ONCE_MS (a clock set back or an edited file cannot stretch it). A pass file that cannot be read allows nothing (fail closed).
 * Giving, using and cancelling a pass are written to the chained log first (types guard-once, guard-once-used,
 * guard-once-cancelled: server, tool and count, no address); if that cannot be written, nothing is given or used. The address
 * itself is named in a sealed, append-only line beside the holds (guard/once-log.jsonl), like the other loosening clicks.
 */
export const ONCE_MS = 10 * 60_000;
const onceFile = (root?: string) => path.join(dir(root), 'allow-once.json');
const onceLog = (root?: string) => path.join(dir(root), 'once-log.jsonl');
const keptFile = (root?: string) => path.join(dir(root), 'kept-blocked.jsonl');
type OnceKind = 'email' | 'phone' | 'web';
interface OnceTicket { server: string; tool: string; kind: OnceKind; value: string; until: number }
export interface OpenPass { server: string; tool: string; value: string; until: number }
const ONCE_KINDS: OnceKind[] = ['email', 'phone', 'web'];
const BUSY_ONCE = 'the allow-once list is busy in another Shrugbit process; try again';

/** A pass is valid only before its end, and its end may never be further away than the window (no clock or file can stretch it). */
const valid = (t: OnceTicket, now: number) => t.until > now && t.until - now <= ONCE_MS;

function readTickets(file: string): OnceTicket[] {
  const raw = readTextIfExists(file);
  if (raw === null) return [];
  const j = JSON.parse(raw) as { tickets?: unknown };
  if (!Array.isArray(j.tickets)) throw new Error('the allow-once list is damaged');
  return j.tickets.filter((t): t is OnceTicket => {
    const o = t as OnceTicket;
    return !!o && typeof o === 'object' && typeof o.server === 'string' && typeof o.tool === 'string' && typeof o.value === 'string'
      && typeof o.until === 'number' && (ONCE_KINDS as string[]).includes(o.kind) && heldKind(o.value) === o.kind;
  });
}
const writeTickets = (file: string, tickets: OnceTicket[]) => writeText(file, JSON.stringify({ v: 2, tickets }));
const logOnce = (root: string | undefined, what: 'given' | 'used' | 'cancelled', t: Pick<OnceTicket, 'server' | 'tool' | 'value'>, now: number) =>
  appendLine(onceLog(root), JSON.stringify({ at: new Date(now).toISOString(), what, server: t.server, tool: t.tool, value: t.value }));

/** Whether Guard held a send by this tool server, with this tool name, to exactly this address (every hold on record). */
function wasHeldBy(root: string | undefined, server: string, tool: string, value: string): boolean {
  for (const line of readLines(holdsFile(root))) {
    let h: Hold;
    try { h = cleanHold(JSON.parse(line)); } catch { continue; }
    if (h.server === server && h.tool === tool && h.destinations.includes(value)) return true;
  }
  return false;
}

/** Refused unless Guard held a send by this tool server to exactly this address, of a shape Guard writes (as approveHeld). */
function mustBeHeld(root: string | undefined, server: string, value: string): void {
  if (!heldKind(value)) throw new Error('That is not an email address, phone number or web address Shrugbit can act on.');
  if (!wasHeld(root, server, value)) throw new Error('Guard has not held a send to that address for that tool, so there is nothing to answer.');
}

/** Cancels every open pass for this address (any tool); written to the chained log first. Returns how many were cancelled. */
function cancelUnderLock(root: string | undefined, value: string, now: number): number {
  const file = onceFile(root);
  let tickets: OnceTicket[];
  // A damaged pass file allows nothing already; it is replaced by an empty one, so nothing in it can come back.
  try { tickets = readTickets(file); } catch { writeTickets(file, []); return 0; }
  const gone = tickets.filter(t => t.value === value && valid(t, now));
  if (!gone.length && tickets.every(t => t.value !== value)) return 0;
  if (gone.length) appendChained(sentinelPaths(root).egress, 'guard-once-cancelled', { count: gone.length, servers: [...new Set(gone.map(t => t.server))] }, new Date(now));
  writeTickets(file, tickets.filter(t => t.value !== value && valid(t, now)));
  for (const t of gone) logOnce(root, 'cancelled', t, now);
  return gone.length;
}

/** The person said "Keep blocked": nothing is approved; any open pass for the address is cancelled; the question goes away until a send there is held again. */
export function keepBlocked(root: string | undefined, server: string, value: string, now = new Date()): void {
  mustBeHeld(root, server, value);
  withFileLock(`${onceFile(root)}.lock`, () => { cancelUnderLock(root, value, now.getTime()); }, BUSY_ONCE);
  const file = keptFile(root);
  withFileLock(`${file}.lock`, () => appendLine(file, JSON.stringify({ server, value, at: now.toISOString() })), 'the list of answers is busy in another Shrugbit process; try again');
}

/** The person pressed "Cancel the pass": every open pass for this address is cancelled. Returns how many. */
export function cancelOnce(root: string | undefined, value: string, now = Date.now()): number {
  if (!heldKind(value)) throw new Error('That is not an email address, phone number or web address Shrugbit can act on.');
  return withFileLock(`${onceFile(root)}.lock`, () => cancelUnderLock(root, value, now), BUSY_ONCE);
}

/** When the person last said "Keep blocked" to each address. A file that cannot be read says nothing, so the page keeps asking. */
export function keptBlocked(root: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  let lines: string[] = [];
  try { lines = readLines(keptFile(root)); } catch { return out; }
  for (const line of lines) {
    try {
      const o = JSON.parse(line) as { value?: unknown; at?: unknown };
      if (typeof o.value === 'string' && typeof o.at === 'string' && !Number.isNaN(Date.parse(o.at)) && (out.get(o.value) ?? '') < o.at) out.set(o.value, o.at);
    } catch { /* a torn line */ }
  }
  return out;
}

/** Every pass still open, for the page to show with a way to cancel it. A file that cannot be read shows none (it allows none either). */
export function openPasses(root: string | undefined, now = Date.now()): OpenPass[] {
  try { return readTickets(onceFile(root)).filter(t => valid(t, now)).map(({ server, tool, value, until }) => ({ server, tool, value, until })); } catch { return []; }
}

/** The person said "Allow once": the next send by this tool, through this tool server, to this held address may go, within ONCE_MS. */
export function allowOnce(root: string | undefined, server: string, tool: string, value: string, now = Date.now()): void {
  mustBeHeld(root, server, value);
  const kind = heldKind(value);
  if (kind !== 'email' && kind !== 'phone' && kind !== 'web') throw new Error('That is not an email address, phone number or web address Shrugbit can act on.');
  if (!wasHeldBy(root, server, tool, value)) throw new Error('Guard has not held a send by that tool to that address, so there is nothing to allow.');
  const file = onceFile(root);
  withFileLock(`${file}.lock`, () => {
    let tickets: OnceTicket[];
    try { tickets = readTickets(file); } catch { tickets = []; }
    tickets = tickets.filter(t => valid(t, now) && !(t.server === server && t.tool === tool && t.value === value));
    // The chained log first: if it cannot be written, no pass is given.
    appendChained(sentinelPaths(root).egress, 'guard-once', { server, tool, count: 1 }, new Date(now));
    tickets.push({ server, tool, kind, value, until: now + ONCE_MS });
    writeTickets(file, tickets);
    logOnce(root, 'given', { server, tool, value }, now);
  }, BUSY_ONCE);
}

/**
 * Guard asks before holding a call: does every one of these new addresses have a valid pass for this tool server and this tool?
 * If so, they are all used now (written to the chained log first) and the call may go; if not, none is used. Never for an address
 * of kind 'other' (what Guard writes when it cannot read where a call goes). Any error (a damaged file, a busy lock, a log that
 * cannot be written) answers no.
 */
export function takeOnce(root: string | undefined, server: string, tool: string, dests: Array<{ kind: string; value: string }>, now = Date.now()): boolean {
  if (!dests.length || dests.some(d => !(ONCE_KINDS as string[]).includes(d.kind) || heldKind(d.value) !== d.kind)) return false;
  const file = onceFile(root);
  try {
    return withFileLock(`${file}.lock`, () => {
      if (readTextIfExists(file) === null) return false;
      const tickets = readTickets(file).filter(t => valid(t, now));
      const used = new Set<OnceTicket>();
      for (const d of dests) {
        const t = tickets.find(x => x.server === server && x.tool === tool && x.kind === d.kind && x.value === d.value && !used.has(x));
        if (!t) return false;
        used.add(t);
      }
      appendChained(sentinelPaths(root).egress, 'guard-once-used', { server, tool, count: used.size }, new Date(now));
      writeTickets(file, tickets.filter(t => !used.has(t)));
      for (const t of used) { try { logOnce(root, 'used', t, now); } catch { /* the chained log already holds it */ } }
      return true;
    }, 'the allow-once list is busy');
  } catch { return false; }
}

/** The list for every tool server, as the Guard page shows it. A list that cannot be read is shown as damaged. */
export function everywhereList(root?: string): ApprovedList {
  try {
    const j = approvedEverywhere(root);
    return { id: EVERYWHERE, name: EVERYWHERE, destinations: j.destinations.filter(x => typeof x === 'string'), domains: j.domains.filter(x => typeof x === 'string'), damaged: false };
  } catch { return { id: EVERYWHERE, name: EVERYWHERE, destinations: [], domains: [], damaged: true }; }
}

export interface ApprovedList { id: string; name: string; destinations: string[]; domains: string[]; damaged: boolean }

/** Every tool server's approved list, by the name the person gave it. A list that cannot be read is listed as damaged. */
export function approvedLists(root?: string): ApprovedList[] {
  const out: ApprovedList[] = [];
  for (const n of listNames(dir(root)).names) {
    const m = /^approved-([a-z0-9-]{1,40}-[0-9a-f]{12})\.json$/.exec(n);
    if (!m) continue;
    try {
      const j = readList(fileOfId(root, m[1])) as Approved & { name?: unknown };
      const name = typeof j.name === 'string' && listId(j.name) === m[1] ? j.name : m[1];
      out.push({ id: m[1], name, destinations: j.destinations.filter(x => typeof x === 'string'), domains: j.domains.filter(x => typeof x === 'string'), damaged: false });
    } catch { out.push({ id: m[1], name: m[1], destinations: [], domains: [], damaged: true }); }
  }
  return out;
}

/** Takes one approval back (this only tightens: the next send there is held again). Returns whether it was on the list. */
export function removeApproval(root: string | undefined, id: string, entry: string): boolean {
  if (id !== EVERYWHERE && !ID.test(id)) throw new Error('There is no approved list by that name.');
  const file = id === EVERYWHERE ? everywhereFile(root) : fileOfId(root, id);
  return lockedList(file, () => {
    const list = readList(file);
    const before = list.destinations.length + list.domains.length;
    if (entry.startsWith('domain:')) list.domains = list.domains.filter(d => d !== entry.slice('domain:'.length));
    else list.destinations = list.destinations.filter(d => d !== entry);
    if (list.destinations.length + list.domains.length === before) return false;
    writeText(file, JSON.stringify(list));
    return true;
  });
}
