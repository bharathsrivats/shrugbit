/**
 * Data recall (2026-10-21): when a person decides a line or a note should have been private, which connected apps received
 * it, when, and through which tool, from Shrugbit's own records; and, for each app, a request to delete it that the person
 * copies and sends themselves. Like a fab's lot genealogy: every escape traced to every receiver.
 *
 * Read only. Nothing here sends anything, opens a connection or writes a delivery. The one write it can cause is the Iron
 * Chest check's own incident line, when a drafted request would have held a chest item (that draft is then not shown).
 *
 * Two records, and the most precise one is used:
 *  - the egress log (sentinel/egress.jsonl, chained): the keys of the sentences each reply carried. Sentence level.
 *  - the access log (access-log.jsonl): which notes each call read. Note level. Searches and downloads are only here.
 * A read in the access log is matched to the egress entry the same reply wrote (same connection, same tool, within 10 s);
 * a read with no such entry carrying this note's lines is reported at note level, never dropped. A line of either log that
 * cannot be read is counted and reported as "could not be read": it may have been a delivery.
 */
import { ensureHome } from '../home.js';
import { readLinesInfo, VaultError } from '../secure/vault-fs.js';
import { readChain } from '../sentinel/chain.js';
import { unchainAccess } from './access-chain.js';
import { sentinelPaths } from '../sentinel/state.js';
import { analyzeFile, analyzeVault, safeTitle, type FileAnalysis, type SpanView } from '../sentinel/analyze.js';
import { exportSpanGate, fileGate, spanGate } from '../sentinel/policy.js';
import { closedAreas } from '../context/closed.js';
import { listContext, trashedNotes } from '../context/vault.js';
import { LOCKED_SILOS, type Silo } from '../context/silo.js';
import { PRESET_SHARES, type Preset } from '../context/compose.js';
import { CHEST_REASON, ChestBlocked, guardEgress } from '../chest/chest.js';
import { laneIntact, loadGrants, type Grant } from './grants.js';
import { endedHow } from './revoked-tokens.js';
import { publicId } from './mcp.js';

/** Calls that hand an app (or a download) something from the notes, as the access log names them. */
const READS = /^(search|fetch|get_context|ask|resources\/read|resources\/list|caretaker_list_unsorted|export)\b/;
/** An access-log line and the egress entry of the same reply are written one after the other; 10 s is a wide margin. */
const PAIR_MS = 10_000;

export type Precision = 'sentence' | 'note';
/** damaged: the connection's lane fields cannot be trusted, so every request from it is refused (grants.ts laneIntact). */
/** refused: this computer's list of ended connections cannot be read, so every request is refused; it says nothing about who ended what. */
export type ConnectionStatus = 'active' | 'paused' | 'expired' | 'revoked' | 'damaged' | 'refused' | 'download' | 'unknown';

export interface Delivery {
  noteId: string;
  /** The connection, or null for a file the person downloaded (an export). */
  grantId: string | null;
  app: string;
  status: ConnectionStatus;
  /** When it was disconnected, paused or expired. */
  statusAt: string | null;
  ts: string;
  /** As recorded: search, fetch, get_context, ask, resources/read, resources/list, caretaker_list_unsorted, export. */
  tool: string;
  /** The access log's own words for the call ("export shareable"), or the tool. */
  action: string;
  /** sentence: the egress log names the lines that left. note: only that the note was read. */
  precision: Precision;
  /** This note's lines in the reply, by key (sentence precision only). */
  keys: string[];
  /** Asked about one line: whether it was in the reply; null when only the note was recorded. */
  sentence: boolean | null;
  /** The id under which this app knows the note (connections only). */
  appNoteId: string | null;
  /** Lanes (lanes.ts): the agent the connection belongs to, and the lane the delivery went to; null when it had none. */
  agent: string | null;
  lane: string | null;
}

export interface LogProblem {
  log: 'access' | 'egress';
  /** Lines or entries that could not be read. */
  unreadable: number;
  /** The whole log could not be opened. */
  whole: boolean;
  /** The chain is broken: an entry was changed, removed or reordered after it was written. */
  broken: string | null;
}

interface EgressRow { seq: number; ts: string; grant: string; vendor: string; tool: string; keys: string[]; lane: string | null }
interface AccessRow { ts: string; grantId: string | null; vendor: string; action: string; tool: string; ids: string[]; lane: string | null }

export interface DeliveryLogs {
  egress: EgressRow[];
  access: AccessRow[];
  problems: LogProblem[];
  grants: Map<string, Grant>;
  /** Sentence key: the egress rows that carried it. */
  byKey: Map<string, number[]>;
  /** A note id (or a per-app id): the access rows that name it. */
  byId: Map<string, number[]>;
}

const isStr = (x: unknown): x is string => typeof x === 'string';
const push = (m: Map<string, number[]>, k: string, i: number) => { const l = m.get(k); if (l) l.push(i); else m.set(k, [i]); };

/** Both logs, read once, as they are. A locked vault stops here (the page asks to unlock); any other failure is reported. */
export function readDeliveryLogs(root?: string): DeliveryLogs {
  const problems: LogProblem[] = [];
  const egress: EgressRow[] = [];
  const access: AccessRow[] = [];
  const byKey = new Map<string, number[]>();
  const byId = new Map<string, number[]>();

  try {
    const chain = readChain<unknown>(sentinelPaths(root).egress);
    let bad = chain.skipped + (chain.torn ? 1 : 0);
    for (const e of chain.entries) {
      if (e.type !== 'egress') continue;
      const d = e.data as Record<string, unknown> | null;
      // An entry of the right kind that does not say what left is as good as unreadable: it may have been this note.
      if (!d || typeof d !== 'object' || !isStr(d.grant) || !isStr(d.tool) || !Array.isArray(d.delivered) || !isStr(e.ts) || Number.isNaN(Date.parse(e.ts))) { bad++; continue; }
      const keys = (d.delivered as unknown[]).filter(isStr);
      const i = egress.push({ seq: e.seq, ts: e.ts, grant: d.grant, vendor: isStr(d.vendor) ? d.vendor : '', tool: d.tool, keys, lane: isStr(d.lane) ? d.lane : null }) - 1;
      for (const k of new Set(keys)) push(byKey, k, i);
    }
    if (bad || !chain.ok) problems.push({ log: 'egress', unreadable: bad, whole: false, broken: chain.ok ? null : chain.reason });
  } catch (e) {
    if (e instanceof VaultError && e.code === 'locked') throw e;
    problems.push({ log: 'egress', unreadable: 0, whole: true, broken: null });
  }

  try {
    const info = readLinesInfo(ensureHome(root).accessLog);
    let bad = info.dropped;
    for (const line of info.lines) {
      let j: Record<string, unknown>;
      // A chained line gives the read it records; the chain's starting point records none (access-chain.ts).
      try { const r = unchainAccess(JSON.parse(line)); if (r === undefined) continue; j = r as Record<string, unknown>; } catch { bad++; continue; }
      if (!j || typeof j !== 'object' || Array.isArray(j) || !isStr(j.ts) || Number.isNaN(Date.parse(j.ts)) || !isStr(j.action) || !isStr(j.outcome) || !isStr(j.vendor) || !Array.isArray(j.ids)) { bad++; continue; }
      if (j.outcome !== 'ok' || !READS.test(j.action)) continue;
      const ids = (j.ids as unknown[]).filter(isStr);
      const i = access.push({ ts: j.ts, grantId: isStr(j.grantId) ? j.grantId : null, vendor: j.vendor, action: j.action, tool: j.action.split(' ')[0], ids, lane: isStr(j.lane) ? j.lane : null }) - 1;
      for (const id of new Set(ids)) push(byId, id, i);
    }
    if (bad) problems.push({ log: 'access', unreadable: bad, whole: false, broken: null });
  } catch (e) {
    if (e instanceof VaultError && e.code === 'locked') throw e;
    problems.push({ log: 'access', unreadable: 0, whole: true, broken: null });
  }

  return { egress, access, problems, grants: new Map(loadGrants(root).map(g => [g.id, g])), byKey, byId };
}

/**
 * A connection's status as the access rule decides it, with the date the page shows. A date later than now is never shown (referee
 * of fix-c 2d3aae6, Q6): after a clock that ran ahead was put back, even the time Shrugbit saw an end is ahead of the clock, and
 * "expired on" a day still to come is untrue. The page then says "a date Shrugbit did not record".
 */
function statusOf(g: Grant | undefined, now: Date): { status: ConnectionStatus; at: string | null } {
  const st = statusWithDate(g, now);
  return st.at !== null && !(Date.parse(st.at) <= now.getTime()) ? { ...st, at: null } : st;
}
function statusWithDate(g: Grant | undefined, now: Date): { status: ConnectionStatus; at: string | null } {
  if (!g) return { status: 'unknown', at: null };
  if (g.revoked) return { status: 'revoked', at: g.revoked };
  // As the access rule decides it (referee of fix-c, 2026-11-26): a connection ended on this computer's own list (a revoke
  // rolled back by copying the connections file) is revoked, and one whose lane fields are damaged is refused; both read
  // "active", "still connected", before. The list does not keep the time, so no date is given.
  // An end Shrugbit saw pass is also put on that list (fix-c change 2), and reads as expired below; on the list without one, it was
  // revoked.
  // A list that cannot be read is its own status, never revoked (referee of fix-c 2d3aae6, Q5): it made every connection read
  // "disconnected", and the drafted request to delete said "I have since disconnected it" for an app the person never disconnected.
  // The list says how it ended: a revoke reads revoked; an end date seen pass reads expired below, also when the vault's copy no
  // longer has it (a file copied back with the clock set back; referee of fix-c 2d3aae6, Q1).
  let listed: ReturnType<typeof endedHow> = null;
  let unreadable = false;
  try { listed = endedHow(g.tokenHash); } catch { unreadable = true; }
  if (!g.ended && listed?.how === 'revoked') return { status: 'revoked', at: null };
  if (g.paused) return { status: 'paused', at: g.paused };
  if (!laneIntact(g)) return { status: 'damaged', at: null };
  // Ended as the access rule decides it (AUDF2-7, 2026-11-26): an end this computer already saw pass stays passed, however the
  // clock reads now, and an end date that cannot be read has passed (it read "active"). The date shown is the end date when it
  // can be read and has passed, else the time Shrugbit saw it end (never a date still ahead, which "expired on" would make
  // untrue after a clock set back; referee of fix-c, change 3), else none ("a date Shrugbit did not record").
  const due = g.expires === null || g.expires === undefined ? null : typeof g.expires === 'string' ? Date.parse(g.expires) : NaN;
  const readable = due !== null && Number.isFinite(due);
  const passed = readable && (due as number) <= now.getTime();
  if (g.ended || listed?.how === 'expired' || (due !== null && (!readable || passed))) return { status: 'expired', at: passed ? g.expires as string : typeof g.ended === 'string' ? g.ended : listed?.at ?? null };
  if (unreadable) return { status: 'refused', at: null };
  return { status: 'active', at: null };
}

/** The keys of a note's lines as they are now (empty when the note is gone). */
function currentKeys(noteId: string, root?: string): string[] {
  const f = listContext(root).find(x => x.id === noteId);
  return f ? analyzeFile(f, root).spans.map(s => s.key) : [];
}

export interface NoteDeliveries { noteId: string; key: string | null; deliveries: Delivery[]; problems: LogProblem[] }

/**
 * Every delivery of one note, newest first: to which app (and whether it is still connected), when, through which tool,
 * and, where the egress log names the lines, which of this note's lines. With `key`, each delivery also says whether that
 * line was in it (null when only the note was recorded). `keys` are the note's current line keys, when the caller has them.
 */
export function deliveriesOf(noteId: string, opts: { root?: string; key?: string | null; keys?: string[]; logs?: DeliveryLogs; now?: Date } = {}): NoteDeliveries {
  const root = opts.root;
  const now = opts.now ?? new Date();
  const logs = opts.logs ?? readDeliveryLogs(root);
  const keys = new Set(opts.keys ?? currentKeys(noteId, root));
  const key = opts.key ?? null;

  const hits = new Map<number, string[]>();
  for (const k of keys) for (const i of logs.byKey.get(k) ?? []) { const l = hits.get(i); if (l) l.push(k); else hits.set(i, [k]); }
  const sentence = [...hits.entries()].sort((a, b) => a[0] - b[0]).map(([i, ks]) => ({ e: logs.egress[i], keys: ks, paired: false, lane: null as string | null }));

  // The per-app id each connection knows this note by (meaning search logs those, not the note's own id).
  const appId = new Map<string, string>();
  for (const g of logs.grants.values()) { try { appId.set(g.id, publicId(g, noteId, root)); } catch { /* no vault secret: only the note's own id can match */ } }
  const rows = new Set<number>(logs.byId.get(noteId) ?? []);
  for (const [gid, pid] of appId) for (const i of logs.byId.get(pid) ?? []) if (logs.access[i].grantId === gid) rows.add(i);

  // A lane's deliveries are named by its agent (one company, however many lanes), each with the lane it went to (lanes.ts).
  const deliveryBase = (grantId: string | null, vendor: string, lane: string | null) => {
    const g = grantId ? logs.grants.get(grantId) : undefined;
    const st = grantId ? statusOf(g, now) : { status: 'download' as const, at: null };
    // Two connections with one agent's name from two addresses are two companies until shown otherwise (2026-10-30, red team).
    const named = g?.agent && g.agentHost ? `${g.agent} (from ${g.agentHost})` : g?.agent;
    return { noteId, grantId, app: named ?? g?.vendor ?? vendor, status: st.status, statusAt: st.at, appNoteId: grantId ? appId.get(grantId) ?? null : null, agent: g?.agent ?? null, lane: lane ?? g?.lane ?? null };
  };

  const out: Delivery[] = [];
  for (const i of [...rows].sort((a, b) => a - b)) {
    const a = logs.access[i];
    if (a.grantId) {
      const t = Date.parse(a.ts);
      let best: (typeof sentence)[number] | null = null;
      let bestDt = Infinity;
      for (const r of sentence) {
        if (r.paired || r.e.grant !== a.grantId || r.e.tool !== a.tool) continue;
        const dt = Math.abs(Date.parse(r.e.ts) - t);
        if (dt <= PAIR_MS && dt < bestDt) { best = r; bestDt = dt; }
      }
      // The same reply's egress entry names the lines: that is the record to show (with the lane the access log names).
      if (best) { best.paired = true; best.lane = best.e.lane ?? a.lane; continue; }
    }
    out.push({ ...deliveryBase(a.grantId, a.vendor, a.lane), ts: a.ts, tool: a.tool, action: a.action, precision: 'note', keys: [], sentence: null });
  }
  for (const r of sentence) {
    out.push({ ...deliveryBase(r.e.grant, r.e.vendor, r.lane ?? r.e.lane), ts: r.e.ts, tool: r.e.tool, action: r.e.tool, precision: 'sentence', keys: r.keys, sentence: key ? r.keys.includes(key) : null });
  }
  out.sort((x, y) => (x.ts < y.ts ? 1 : x.ts > y.ts ? -1 : 0));
  return { noteId, key, deliveries: out, problems: logs.problems };
}

// ---------------------------------------------------------------------------------------------------------------------
// What is private now but left before.

export type RecallReason = 'chest' | 'secret' | 'held' | 'locked' | 'private';

/** Why a line is now kept from apps, of the reasons recall is about; null if it is not. */
export function recallReason(a: FileAnalysis, s: SpanView): RecallReason | null {
  if (s.detections.some(d => d.reason === CHEST_REASON)) return 'chest';
  if (s.state === 'secret') return 'secret';
  if (s.user?.hold) return 'held';
  if (s.silos.some(x => LOCKED_SILOS.includes(x))) return 'locked';
  if (a.file.share === 'private') return 'private';
  return null;
}

/**
 * Would today's rules keep this line from the app (or the download) that received it? Only then was it delivered before it
 * became private: a health line read by an app the person allowed the health area is not an escape. An app that is no
 * longer in the list of connections, or a record that cannot be judged, counts as held back (it is listed, not hidden).
 */
export function heldBackNow(d: Delivery, a: FileAnalysis, s: SpanView, grants: Map<string, Grant>, closed: readonly Silo[]): boolean {
  if (d.grantId === null) {
    const preset = d.action.split(' ')[1] as Preset | undefined;
    if (d.tool !== 'export' || !preset || !Object.hasOwn(PRESET_SHARES, preset)) return true;
    // The download's own gate (policy.ts), not a copy of it: closed areas included (PER-4, 2026-11-21).
    return exportSpanGate(preset, a.file, s, closed) !== null;
  }
  const g = grants.get(d.grantId);
  if (!g) return true;
  return (fileGate(g, a.file, false) ?? spanGate(g, s)) !== null;
}

/**
 * A read recorded only as a whole note, made after the person chose to keep this line private, cannot have carried it: a
 * line kept private goes to no app and into no download (policy.ts). Returns the time of that choice, or null.
 */
export const keptPrivateSince = (s: SpanView): string | null => (s.user?.hold && s.user.at ? s.user.at : null);
// A read and the choice to keep a line private stamped in the same millisecond cannot be put in order: it is listed as possibly
// read (the stricter reading), never as one that could not have carried the line.
const mayHaveCarried = (d: Delivery, s: SpanView) => { const since = keptPrivateSince(s); return !since || d.ts <= since; };

export interface RecallLine { key: string; text: string; reason: RecallReason; silos: Silo[]; deliveries: Delivery[] }
/** `gone: 'trash'`: the note is in the Trash now (AUDF2-6); its title and lines are shown as placeholders, never their words. */
export interface RecallNote { noteId: string; title: string; lines: RecallLine[]; possible: Delivery[]; gone?: 'trash' }
/**
 * Lines an app received that are in no note any more, the Trash included (edited out, or in a note deleted for good), counted per
 * app (AUDF2-6). Shrugbit no longer has their words, so it cannot say whether they were private; it says how many and when.
 */
export interface RemovedGroup { app: string; download: boolean; connections: Array<{ grantId: string; status: ConnectionStatus; at: string | null }>; deliveries: number; lines: number; first: string; last: string }
export interface RecallView { notes: RecallNote[]; apps: AppGroup[]; removed: RemovedGroup[]; problems: LogProblem[] }

export const TRASHED_TITLE = 'A note you moved to Trash';
export const TRASHED_LINE = '(a line of a note now in your Trash)';

/** A line as the person's own pages show it: a secret as a placeholder, never its text. */
export const shownLine = (s: SpanView): string => (s.state === 'secret' ? '(hidden: looks like a secret)' : s.text.length > 140 ? `${s.text.slice(0, 137)}...` : s.text);

/**
 * Every delivery of anything that is now locked, kept private, secret or in the Iron Chest, to an app (or a download) that
 * today's rules would not give it to: at sentence level where the egress log names the line, and, for notes whose reads
 * were recorded only as a whole, listed as possible.
 */
export function recallView(root?: string, now = new Date()): RecallView {
  const logs = readDeliveryLogs(root);
  const analyses = analyzeVault(root);
  const closed = closedAreas(root);
  const notes: RecallNote[] = [];
  const silosByKey = new Map<string, Silo[]>();
  const never: string[] = [];
  // Notes in the Trash are judged as they were (AUDF2-6, 2026-11-26): moving a note to Trash takes nothing back from the apps
  // that read it, so what Recall listed before stays listed, by placeholder. The newest copy of each id; an id back in the notes
  // is judged there. A trashed copy that cannot be read loses its lines to the count below, never to silence.
  const current = new Set(analyses.map(a => a.file.id));
  const trashed = new Set<string>();
  const inTrash: FileAnalysis[] = [];
  for (const f of trashedNotes(root).notes) {
    if (current.has(f.id) || trashed.has(f.id)) continue;
    trashed.add(f.id);
    try { inTrash.push(analyzeFile(f, root)); } catch (e) { if (e instanceof VaultError && e.code === 'locked') throw e; }
  }
  const known = new Set<string>();
  // A trashed note's id is made from its title when it was written, so the view never carries it: the note and its deliveries get
  // an id that means nothing outside this view ("trashed-1"; referee of fix-c, change 5).
  let trashedN = 0;
  for (const a of [...analyses, ...inTrash]) {
    for (const s of a.spans) known.add(s.key);
    const gone = trashed.has(a.file.id);
    const restricted = a.spans.map(s => [s, recallReason(a, s)] as const).filter((r): r is readonly [SpanView, RecallReason] => r[1] !== null);
    if (!restricted.length) continue;
    const { deliveries } = deliveriesOf(a.file.id, { root, keys: a.spans.map(s => s.key), logs, now });
    if (!deliveries.length) continue;
    const lines: RecallLine[] = restricted.map(([s, reason]) => ({
      key: s.key, text: shownLine(s), reason, silos: s.silos,
      deliveries: deliveries.filter(d => d.precision === 'sentence' && d.keys.includes(s.key) && heldBackNow(d, a, s, logs.grants, closed)),
    })).filter(l => l.deliveries.length);
    const possible = deliveries.filter(d => d.precision === 'note' && restricted.some(([s]) => mayHaveCarried(d, s) && heldBackNow(d, a, s, logs.grants, closed)));
    if (!lines.length && !possible.length) continue;
    if (gone) {
      const opaque = `trashed-${++trashedN}`;
      const hide = (d: Delivery): Delivery => ({ ...d, noteId: opaque });
      notes.push({ noteId: opaque, title: TRASHED_TITLE, lines: lines.map(l => ({ ...l, text: TRASHED_LINE, deliveries: l.deliveries.map(hide) })), possible: possible.map(hide), gone: 'trash' });
    } else notes.push({ noteId: a.file.id, title: safeTitle(a), lines, possible });
    for (const l of lines) silosByKey.set(l.key, l.silos);
    never.push(a.file.title, ...a.spans.map(s => s.text));
  }
  // One delivery that carried two recalled lines is one delivery.
  const seen = new Set<string>();
  const all: Delivery[] = [];
  for (const n of notes) for (const d of [...n.lines.flatMap(l => l.deliveries), ...n.possible]) {
    const id = `${d.noteId}\u0000${d.grantId}\u0000${d.ts}\u0000${d.tool}\u0000${d.precision}`;
    if (seen.has(id)) continue;
    seen.add(id);
    // Only the recalled lines count towards what the request names.
    all.push(d.precision === 'sentence' ? { ...d, keys: d.keys.filter(k => silosByKey.has(k)) } : d);
  }
  return { notes, apps: appGroups(all, { root, silosOf: k => silosByKey.get(k) ?? [], never, now, grants: logs.grants }), removed: removedGroups(logs, known, now), problems: logs.problems };
}

/** Every reply that carried a line no note holds any more, counted per app: how many replies, how many lines, first and last time. */
function removedGroups(logs: DeliveryLogs, known: Set<string>, now: Date): RemovedGroup[] {
  const groups = new Map<string, RemovedGroup & { keys: Set<string> }>();
  for (const e of logs.egress) {
    const gone = [...new Set(e.keys)].filter(k => !known.has(k));
    if (!gone.length) continue;
    const g = logs.grants.get(e.grant);
    const named = g?.agent && g.agentHost ? `${g.agent} (from ${g.agentHost})` : g?.agent;
    const app = named ?? g?.vendor ?? e.vendor;
    const id = `app\u0000${app.trim().toLowerCase()}`;
    let r = groups.get(id);
    if (!r) { r = { app, download: false, connections: [], deliveries: 0, lines: 0, first: e.ts, last: e.ts, keys: new Set() }; groups.set(id, r); }
    r.deliveries++;
    for (const k of gone) r.keys.add(k);
    if (e.ts < r.first) r.first = e.ts;
    if (e.ts > r.last) r.last = e.ts;
    if (!r.connections.some(c => c.grantId === e.grant)) { const st = statusOf(g, now); r.connections.push({ grantId: e.grant, status: st.status, at: st.at }); }
  }
  return [...groups.values()].map(({ keys, ...r }) => ({ ...r, lines: keys.size })).sort((x, y) => (x.last < y.last ? 1 : x.last > y.last ? -1 : x.app.localeCompare(y.app)));
}

// ---------------------------------------------------------------------------------------------------------------------
// One request to delete per app, for the person to copy and send.

export interface Draft { text: string | null; withheld: string | null }
export interface AppGroup {
  /** Grouping key: one company, however many connections it had. */
  id: string;
  app: string;
  download: boolean;
  /** `terms`: what Shrugbit's offer for that connection said about keeping, training on and reselling (fixed when it was made). */
  connections: Array<{ grantId: string; status: ConnectionStatus; at: string | null; terms?: Grant['terms'] }>;
  deliveries: Delivery[];
  draft: Draft;
}

/** The same deliveries a note's page shows, grouped by app, each with its drafted request. */
export function noteRecall(a: FileAnalysis, root?: string, now = new Date(), logs: DeliveryLogs = readDeliveryLogs(root)): NoteDeliveries & { apps: AppGroup[] } {
  const d = deliveriesOf(a.file.id, { root, keys: a.spans.map(s => s.key), logs, now });
  const silos = new Map(a.spans.map(s => [s.key, s.silos]));
  return { ...d, apps: appGroups(d.deliveries, { root, silosOf: k => silos.get(k) ?? [], never: [a.file.title, ...a.spans.map(s => s.text)], now, grants: logs.grants }) };
}

const AREA_WORDS: Record<Silo, string> = {
  identity: 'identity details', health: 'health information', money: 'financial information', beliefs: 'information about my beliefs or background',
  family: 'family and home life', work: 'work', shopping: 'shopping', learning: 'learning', interests: 'interests', style: 'preferences', other: 'general notes',
};
const HOW_WORDS: Record<string, string> = {
  search: 'searches of my notes', fetch: 'reading my notes', get_context: 'the context Shrugbit prepared for it', ask: 'answers to its questions written from my notes',
  'resources/read': 'reading my notes as resources', 'resources/list': 'the list of my notes',
};
const ID_TOOLS = new Set(['search', 'fetch', 'resources/list', 'resources/read', 'ask']);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const day = (iso: string) => { const d = new Date(iso); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** What a download was for, from the access log's name for it; null when Shrugbit cannot know where the file went. */
function downloadAudience(vendor: string): string | null {
  const m = /^download for (.+)$/.exec(vendor);
  return m && m[1].trim() && m[1].trim() !== 'this assistant' ? m[1].trim() : null;
}

/**
 * The request's fixed wording. A line of a note that this wording already holds word for word is not a quote of the note
 * (a note that says "Thank you" must not stop every request).
 */
const FIXED = [
  'To: the privacy contact of', 'Subject: Please delete my personal data', 'Hello,',
  'received personal data about me from my notes through Shrugbit, a program on my computer that I connected to', 'I have since disconnected it.',
  'I gave your service a file of my personal notes, exported from Shrugbit, a program on my computer.',
  'What: parts of my personal notes', 'including', 'When: once', 'times', 'on', 'days from', 'to', 'dates in UTC', 'How:', 'To find it: the Shrugbit connection', 'the notes\' ids as', 'received them',
  'Please delete this data and every copy, summary or other data made from it, including in conversation history, memory, logs and backups, and do not use it to train any model. If you passed it to anyone else, please ask them to delete it too.',
  'I make this request under Article 17 of the EU General Data Protection Regulation (the right to erasure) and section 1798.105 of the California Consumer Privacy Act (the right to delete), whichever applies to me. Please confirm in writing when it is done.',
  "Shrugbit's terms for this connection:", 'keep data from it no more than', 'days', 'not train models on it', 'not resell it',
  'Thank you,', '[your name]', '[the email address of your account with', '[the app you pasted it into]',
  ...Object.values(AREA_WORDS), ...Object.values(HOW_WORDS),
];
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const BOILER = ` ${norm(FIXED.join(' '))} `;
/** Lines shorter than this are words the request may hold for its own reasons ("work", "Hello"). */
const QUOTE_MIN = 8;

/** Does the text hold any of these lines or titles, word for word, beyond the request's own fixed wording? */
export function quotesAny(text: string, never: string[]): boolean {
  const t = ` ${norm(text)} `;
  for (const s of never) {
    const n = norm(s);
    if (n.length < QUOTE_MIN || BOILER.includes(` ${n} `)) continue;
    if (t.includes(` ${n} `)) return true;
  }
  return false;
}

export const DRAFT_WITHHELD = {
  quote: 'Not drafted: the request would have quoted a line of your note (the app\'s name matches it). Write it yourself from the dates above.',
  chest: 'Not drafted: the request would have included something from your Iron Chest. Write it yourself from the dates above, leaving that out.',
  unchecked: 'Not drafted: the Iron Chest check could not run, so no request is shown.',
};

/**
 * One plain, short request to delete: the app, the dates, how it received the data and what kind of information it was,
 * never the words of the note, its title or an Iron Chest value. Checked before it is shown: a request that would quote
 * a line or a title, or that holds a chest item, is withheld with a message.
 */
export function draftRequest(g: Omit<AppGroup, 'draft'>, opts: { root?: string; silosOf: (key: string) => Silo[]; never: string[] }): Draft {
  const ds = g.deliveries;
  const dates = [...new Set(ds.map(d => d.ts.slice(0, 10)))].sort().map(day);
  const areas = [...new Set(ds.flatMap(d => d.keys.flatMap(k => opts.silosOf(k))))].sort((x, y) => Object.keys(AREA_WORDS).indexOf(x) - Object.keys(AREA_WORDS).indexOf(y)).map(s => AREA_WORDS[s]);
  const what = `What: parts of my personal notes${areas.length ? `, including ${list(areas)}` : ''}.`;
  const when = `When: ${ds.length === 1 ? 'once' : `${ds.length} times`}, on ${dates.length > 6 ? `${dates.length} days from ${dates[0]} to ${dates[dates.length - 1]}` : list(dates)} (dates in UTC).`;
  const lines: string[] = [];
  if (g.download) {
    const to = downloadAudience(g.app);
    lines.push(`To: the privacy contact of ${to ?? '[the app you pasted it into]'}`, 'Subject: Please delete my personal data', '', 'Hello,', '',
      'I gave your service a file of my personal notes, exported from Shrugbit, a program on my computer.', '', what, when);
  } else {
    const how = [...new Set(ds.map(d => HOW_WORDS[d.tool] ?? 'reading my notes'))];
    // Only calls that hand the app a note's id (search results, a fetched note, the list, an answer's sources).
    const ids = [...new Set(ds.filter(d => ID_TOOLS.has(d.tool)).map(d => d.appNoteId).filter(isStr))].slice(0, 10);
    // The terms Shrugbit offered on every connection it had, when they agree: the app can be held to them.
    const t = g.connections.map(c => c.terms).filter((x): x is Grant['terms'] => !!x);
    const same = t.length === g.connections.length && t.length > 0 && t.every(x => x.retentionDays === t[0].retentionDays && x.noTraining === t[0].noTraining && x.noResale === t[0].noResale);
    const promised = same ? [`keep data from it no more than ${t[0].retentionDays} ${t[0].retentionDays === 1 ? 'day' : 'days'}`, ...(t[0].noTraining ? ['not train models on it'] : []), ...(t[0].noResale ? ['not resell it'] : [])] : [];
    const gone = g.connections.length > 0 && g.connections.every(c => c.status === 'revoked');
    lines.push(`To: the privacy contact of ${g.app}`, 'Subject: Please delete my personal data', '', 'Hello,', '',
      `${g.app} received personal data about me from my notes through Shrugbit, a program on my computer that I connected to ${g.app}.${gone ? ' I have since disconnected it.' : ''}`, '',
      what, when, `How: ${list(how)}.`,
      `To find it: the Shrugbit connection ${list(g.connections.map(c => c.grantId))}${ids.length ? `; the notes' ids as ${g.app} received them: ${ids.join(', ')}` : ''}.`,
      ...(promised.length ? [`Shrugbit's terms for this connection: ${list(promised)}.`] : []));
  }
  lines.push('',
    'Please delete this data and every copy, summary or other data made from it, including in conversation history, memory, logs and backups, and do not use it to train any model. If you passed it to anyone else, please ask them to delete it too.', '',
    'I make this request under Article 17 of the EU General Data Protection Regulation (the right to erasure) and section 1798.105 of the California Consumer Privacy Act (the right to delete), whichever applies to me. Please confirm in writing when it is done.', '',
    'Thank you,', '[your name]', `[the email address of your account with ${g.download ? downloadAudience(g.app) ?? 'them' : g.app}]`);
  const text = lines.join('\n');
  if (quotesAny(text, opts.never)) return { text: null, withheld: DRAFT_WITHHELD.quote };
  try {
    guardEgress(text, 'a request to delete, drafted on your screen (Shrugbit never sends it)', opts.root);
  } catch (e) {
    return { text: null, withheld: e instanceof ChestBlocked ? DRAFT_WITHHELD.chest : DRAFT_WITHHELD.unchecked };
  }
  return { text, withheld: null };
}

/** Deliveries by app (one company, however many connections), newest first, each with its request. */
export function appGroups(deliveries: Delivery[], opts: { root?: string; silosOf: (key: string) => Silo[]; never: string[]; now?: Date; grants?: Map<string, Grant> }): AppGroup[] {
  const groups = new Map<string, Omit<AppGroup, 'draft'>>();
  for (const d of deliveries) {
    const download = d.grantId === null;
    const id = download ? `download\u0000${d.app}` : `app\u0000${d.app.trim().toLowerCase()}`;
    let g = groups.get(id);
    if (!g) { g = { id, app: d.app, download, connections: [], deliveries: [] }; groups.set(id, g); }
    g.deliveries.push(d);
    if (d.grantId && !g.connections.some(c => c.grantId === d.grantId)) {
      const terms = opts.grants?.get(d.grantId)?.terms;
      g.connections.push({ grantId: d.grantId, status: d.status, at: d.statusAt, ...(terms ? { terms } : {}) });
    }
  }
  const latest = (g: Omit<AppGroup, 'draft'>) => g.deliveries.reduce((m, d) => (d.ts > m ? d.ts : m), '');
  return [...groups.values()]
    .sort((x, y) => (latest(x) < latest(y) ? 1 : latest(x) > latest(y) ? -1 : x.app.localeCompare(y.app)))
    .map(g => ({ ...g, deliveries: [...g.deliveries].sort((x, y) => (x.ts < y.ts ? 1 : x.ts > y.ts ? -1 : 0)), draft: draftRequest(g, opts) }));
}

