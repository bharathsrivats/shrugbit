/**
 * A restore never loosens anything the person tightened after the backup was taken.
 *
 * A backup is a copy from the past. Restored as it was, it brought back a connection the person had ended since (the app active
 * again, its old token working) and a Guard address the person had taken back (sends there going out with no hold). The rule now:
 * for every protection a backup carries, the restored vault gets the STRICTER of the backup and the vault the person uses now on
 * this computer (`current`). Allow lists keep only what both allow; deny lists keep what either denies; a flag keeps its stricter
 * value. Nothing is ever added that the backup did not allow.
 *
 * Three cases:
 * - compared: the current vault was read; every protection below is merged, and each tightening is said in plain words.
 * - none (a fresh computer, or no vault in the home folder): the backup applies, except that every connection comes back paused
 * and waits for the person's one tap to resume.
 * - locked (a current vault is there and cannot be read: locked, or damaged): connections come back paused, allow lists from the
 * backup (Guard approvals, approved profile files, standing yes answers) are set aside, and the result says plainly which
 * tightenings could not be compared, so the person checks them.
 * In every case, a connection on this computer's own list of ended connections (connect/revoked-tokens.ts) comes back ended.
 *
 * The merge works on the backup's files in memory, before anything is written, except the sorting decisions (merged through
 * their own journal right after the files are written, and before the connections file, which is written last: a restore cut off
 * before that leaves a vault no app can open).
 */
import path from 'node:path';
import fs from 'node:fs';
import { SILOS, isSilo, type Silo } from '../context/silo.js';
import { exists, listNames, readLines, readTextIfExists, vaultStatus } from '../secure/vault-fs.js';
import { revokedHere } from '../connect/revoked-tokens.js';
import { loadState, type SentinelState } from '../sentinel/state.js';
import { listChest, type ChestItem } from '../chest/chest.js';
import { DESTROY_REL } from '../standby/destroy-file.js';
import { PAUSE_ALL_MARK } from '../connect/grants.js';
import { onDeviceAnswersOnIn } from '../connect/answers-setting.js';
import { AGENT_REWARDS_FILE, agentRewardsOnIn } from '../demand/rewards-setting.js';
import { AUTO_CLAIM_DEFAULT } from '../demand/holder.js';
import { loadRulesIn, parseRules, PRICING_FILE } from '../demand/rewards-pricing.js';
import { askLinkOn } from '../phone/ask-link.js';
import { MAX_KEPT, caretakerOn } from '../connect/caretaker.js';
import { helperOnIn } from '../connect/helper.js';
import { checkedConfig } from '../sentinel/whole-note-config.js';
import { foldName } from './name-fold.js';
import { mergeNotes } from './restore-notes.js';

export type CurrentMode = 'compared' | 'none' | 'locked';

export interface StrictReport {
  /** Whether the vault in use on this computer was compared: compared, none (a fresh start) or locked (there, but not readable). */
  current: CurrentMode;
  /** The connections that come back paused, by app name: each waits for the person's one tap to resume. */
  paused: string[];
  /** Connections that come back ended, by app name. */
  ended: string[];
  /** What this restore kept stricter than the backup, in plain words. */
  tightened: string[];
  /** Where this restore may be looser than what the person has now, in plain words. Never left out. */
  mayLoosen: string[];
}

/** A vault folder: it holds the notes folder or the encryption settings (as home.ts holdsVault). */
export const holdsVault = (dir: string): boolean => fs.existsSync(path.join(dir, 'context')) || fs.existsSync(path.join(dir, 'vault.json'));

const te = new TextEncoder();
const td = new TextDecoder();
const asJson = (b: Uint8Array | undefined): unknown => { if (!b) return undefined; try { return JSON.parse(td.decode(b)); } catch { return undefined; } };
const toBytes = (v: unknown, pretty = false): Buffer => Buffer.from(te.encode(pretty ? `${JSON.stringify(v, null, 2)}\n` : JSON.stringify(v)));
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : []);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Which state the current vault is in, for this restore. */
export function currentMode(current: string | null | undefined, target: string): CurrentMode {
  if (!current) return 'none';
  const abs = path.resolve(current);
  if (abs === path.resolve(target) || !holdsVault(abs)) return 'none';
  try { return vaultStatus(abs).unlocked ? 'compared' : 'locked'; } catch { return 'locked'; }
}

/** A file of the current vault by its logical name: its text, null when absent. Throws when it is there and cannot be read. */
function readCur(current: string, rel: string): string | null {
  return readTextIfExists(path.join(current, ...rel.split('/')));
}
function readCurJson(current: string, rel: string): { ok: true; value: unknown } | { ok: false } {
  let raw: string | null;
  try { raw = readCur(current, rel); } catch { return { ok: false }; }
  if (raw === null) return { ok: true, value: undefined };
  try { return { ok: true, value: JSON.parse(raw) }; } catch { return { ok: false }; }
}

// ---------------------------------------------------------------- connections

type G = Record<string, unknown> & { id?: unknown; vendor?: unknown; tokenHash?: unknown; revoked?: unknown; paused?: unknown };
const name = (g: G) => (typeof g.vendor === 'string' && g.vendor ? g.vendor : String(g.id ?? 'an app'));
const inter = <T>(a: T[] | undefined, b: T[] | undefined): T[] | undefined => (a === undefined ? b : b === undefined ? a : a.filter(x => b.includes(x)));
// A connection with no area list reads none, so the narrower of two keeps none.
const effectiveSilos = (x: unknown): Silo[] => (Array.isArray(x) ? x.filter(isSilo) : []);
const time = (x: unknown): number | null => (x === null || x === undefined ? null : typeof x === 'string' && Number.isFinite(Date.parse(x)) ? Date.parse(x) : NaN);

/** The narrower of two settings of one connection that is in both vaults. Returns what got narrower, in words. */
function narrow(b: G, c: G, at: string): string[] {
  const why: string[] = [];
  const bs = isObj(b.scope) ? b.scope : {};
  const cs = isObj(c.scope) ? c.scope : {};
  const scope: Record<string, unknown> = { ...bs };
  delete scope.closed;
  const before = JSON.stringify(scope);
  scope.kinds = inter(strs(bs.kinds), strs(cs.kinds));
  scope.shares = inter(strs(bs.shares), strs(cs.shares));
  if (bs.silos !== undefined || cs.silos !== undefined) scope.silos = effectiveSilos(bs.silos).filter(s => effectiveSilos(cs.silos).includes(s));
  const buckets = inter(bs.buckets === undefined ? undefined : strs(bs.buckets), cs.buckets === undefined ? undefined : strs(cs.buckets));
  if (buckets !== undefined) scope.buckets = buckets; else delete scope.buckets;
  const tags = inter(bs.tags === undefined ? undefined : strs(bs.tags), cs.tags === undefined ? undefined : strs(cs.tags));
  if (tags !== undefined) scope.tags = tags; else delete scope.tags;
  b.scope = scope;
  if (JSON.stringify(scope) !== before) why.push('what it may read');
  if (c.mode === 'answers' && b.mode !== 'answers') { b.mode = 'answers'; why.push('answers only'); }
  for (const k of ['allowSlice', 'allowProposals', 'allowAnswers'] as const) if (b[k] === true && c[k] !== true) { b[k] = false; why.push(k === 'allowSlice' ? 'its own notebook' : k === 'allowProposals' ? 'proposing notes' : 'asking questions'); }
  if (typeof c.maxTokens === 'number' && (typeof b.maxTokens !== 'number' || c.maxTokens < b.maxTokens)) { b.maxTokens = c.maxTokens; why.push('how much it reads at once'); }
  const be = time(b.expires); const ce = time(c.expires);
  // The earlier end; an end that is not a date counts as passed (grants.ts grantActive), so it is the earliest of all.
  if (ce !== null && (be === null || (Number.isFinite(ce) && Number.isFinite(be) && ce < be) || Number.isNaN(ce))) { b.expires = c.expires; why.push('its end date'); }
  if (isObj(b.terms) && isObj(c.terms)) {
    const t = { ...b.terms };
    if (c.terms.noTraining === true && t.noTraining !== true) t.noTraining = true;
    if (c.terms.noResale === true && t.noResale !== true) t.noResale = true;
    if (typeof c.terms.retentionDays === 'number' && (typeof t.retentionDays !== 'number' || c.terms.retentionDays < t.retentionDays)) t.retentionDays = c.terms.retentionDays;
    if (JSON.stringify(t) !== JSON.stringify(b.terms)) { b.terms = t; why.push('its terms'); }
  }
  // Areas it said yes to when the app asked: only those in both, each to the earlier date.
  if (Array.isArray(b.leases)) {
    const cl = Array.isArray(c.leases) ? c.leases.filter(isObj) : [];
    const kept = b.leases.filter(isObj).flatMap(l => {
      const m = cl.find(x => x.silo === l.silo);
      if (!m) return [];
      return [{ ...l, until: String(m.until) < String(l.until) ? m.until : l.until }];
    });
    if (JSON.stringify(kept) !== JSON.stringify(b.leases)) { b.leases = kept; why.push('areas it was lent'); }
  }
  // Lanes: only those in both. A lane connection whose lanes no longer hold together answers nowhere (grants.ts laneIntact).
  if (b.lane !== c.lane && b.lane !== undefined) { b.paused = b.paused || at; why.push('its lane'); }
  if (Array.isArray(b.lanes)) {
    const kept = strs(b.lanes).filter(l => strs(c.lanes).includes(l));
    if (kept.length !== b.lanes.length) { b.lanes = kept; why.push('its lanes'); }
  }
  return why;
}

function mergeGrants(data: Uint8Array, current: string | null, mode: CurrentMode, at: string, rep: StrictReport): Uint8Array {
  const list = asJson(data);
  if (!Array.isArray(list)) return data; // unreadable: lets no app in either way (as backup.ts pausedConnections)
  let cur: G[] | null = null;
  let curFailed = false;
  if (mode === 'compared' && current) {
    const r = readCurJson(current, 'grants.json');
    if (r.ok && (r.value === undefined || Array.isArray(r.value))) cur = (r.value as G[] | undefined) ?? [];
    else curFailed = true;
  }
  // A stop the current vault has not applied yet (its panic page, or "Lock everything" while closed): every connection is paused.
  const pauseMark = !!current && fs.existsSync(path.join(current, PAUSE_ALL_MARK));
  const freshPause = mode !== 'compared' || curFailed;
  let listFailed = false;
  for (const g of list as G[]) {
    if (!isObj(g)) continue;
    let endedHere = false;
    try { endedHere = typeof g.tokenHash === 'string' && revokedHere(g.tokenHash); } catch { listFailed = true; }
    if (endedHere && !g.revoked) { g.revoked = at; g.paused = null; rep.ended.push(name(g)); rep.tightened.push(`${name(g)}: ended on this computer after the backup, so it stays ended.`); continue; }
    if (g.revoked) continue;
    if (cur) {
      const c = cur.find(x => isObj(x) && x.id === g.id);
      if (!c) {
        g.paused = g.paused || at;
        rep.paused.push(name(g));
        rep.tightened.push(`${name(g)}: not in the Shrugbit you use now, so it comes back paused.`);
        continue;
      }
      if (c.revoked) { g.revoked = typeof c.revoked === 'string' ? c.revoked : at; g.paused = null; rep.ended.push(name(g)); rep.tightened.push(`${name(g)}: ended after the backup, so it stays ended.`); continue; }
      const why = narrow(g, c, at);
      if (why.length) rep.tightened.push(`${name(g)}: narrowed after the backup (${why.join(', ')}); the narrower setting is kept.`);
      if (c.paused && !g.paused) { g.paused = typeof c.paused === 'string' ? c.paused : at; rep.tightened.push(`${name(g)}: paused after the backup, so it comes back paused.`); }
    }
    if ((freshPause || pauseMark || listFailed) && !g.paused) g.paused = at;
    if (g.paused) rep.paused.push(name(g));
  }
  if (listFailed) rep.mayLoosen.push('This computer\'s list of ended connections could not be read, so every connection comes back paused: check each one before you resume it.');
  if (curFailed) rep.mayLoosen.push('The connections of the Shrugbit you use now could not be read, so every connection comes back paused: check each one before you resume it.');
  rep.paused = [...new Set(rep.paused)];
  return toBytes(list, true);
}

/**
 * What the tag layer learns from in one copy of tags.json, the same parts tags.ts versionOf hashes (each tag's id, name, description,
 * area and examples, and the sentences taught to starter tags). An absent file is the starter tags with nothing taught. null: unreadable.
 */
function tagTeaching(v: unknown): string | null {
  if (v === undefined) return JSON.stringify([[], []]);
  if (!isObj(v) || v.v !== 1 || !Array.isArray(v.tags)) return null;
  const tags = v.tags.map(t => (isObj(t) ? [t.id, t.name, t.description, t.silo, strs(t.examples)] : null));
  const teach = isObj(v.teach) ? Object.keys(v.teach).sort().flatMap(k => { const e = strs((v.teach as Record<string, unknown>)[k]); return e.length ? [[k, e]] : []; }) : [];
  // The lines taps taught (tags.ts `lessons`) teach the tag layer too, so a difference in them is a difference in teaching.
  // A value that is there but not an object of lists cannot be compared: unreadable (the connections limited to tags come back paused).
  if (v.lessons !== undefined && !isObj(v.lessons)) return null;
  const lessons = isObj(v.lessons) ? Object.keys(v.lessons).sort().flatMap(k => {
    const l = (v.lessons as Record<string, unknown>)[k];
    const e = Array.isArray(l) ? l.flatMap(x => (isObj(x) && typeof x.t === 'string' && typeof x.n === 'string' ? [[x.t, x.n]] : [])) : [];
    return e.length ? [[k, e]] : [];
  }) : [];
  return JSON.stringify(lessons.length ? [tags, teach, lessons] : [tags, teach]);
}

/**
 * Tags taught, made, changed or deleted after the backup. The backup's tag teaching and the tag layer's verdicts come
 * back together, so a line the person moved out of a tag since then carries that tag again. Which tags that touches cannot be bounded: the
 * tag layer weighs every tag against every other, so teaching or making one tag moves lines out of others. What it reaches can: tags gate a
 * read only for a connection limited to tags (sentinel/policy.ts, the `tags` branch of the read check); the area of a line comes from the
 * area decisions, merged on their own (tightenDecisionsFrom). So when the two copies differ, or the copy in use cannot be read, every
 * connection limited to tags that is not ended comes back paused: it reads nothing until the person looks, which is never looser than the
 * vault in use. Re-sorting cannot undo that (a pause lifts only by the person's resume). One already paused keeps its own pause; an ended one
 * stays ended; a connection given areas is left as merged, since tags never decided what it reads.
 */
function pauseForTags(out: Map<string, Buffer>, cur: string, at: string, rep: StrictReport): void {
  const r = readCurJson(cur, 'tags.json');
  const now = r.ok ? tagTeaching(r.value) : null;
  const then = tagTeaching(out.has('tags.json') ? asJson(out.get('tags.json')) : undefined);
  if (now !== null && now === then) return;
  const n = pauseTagLimited(out, at, rep);
  if (!n) return;
  if (now === null) rep.mayLoosen.push(`The tags of the Shrugbit you use now could not be read, so every connection limited to tags comes back paused: a line you moved out of a tag since the backup may carry it again. Check your tags before you resume ${n === 1 ? 'it' : 'them'}.`);
  else rep.tightened.push(`Tags: your tags were taught, made, changed or deleted after the backup, and the restored vault has them as they were then, so a line you moved out of a tag since may carry it again. ${plural(n, 'connection limited to tags', 'connections limited to tags')} ${n === 1 ? 'comes' : 'come'} back paused until you check your tags and resume ${n === 1 ? 'it' : 'them'}.`);
}

/**
 * Pauses every connection limited to tags that is not ended, in the planned grants.json (one already paused keeps its own pause).
 * Returns how many it paused now. Also used after the restore's tag rule held lines (backup.ts, restore-tags.ts).
 */
export function pauseTagLimited(out: Map<string, Buffer>, at: string, rep: StrictReport): number {
  const list = asJson(out.get('grants.json'));
  if (!Array.isArray(list)) return 0;
  let n = 0;
  for (const g of list as G[]) {
    if (!isObj(g) || g.revoked || !isObj(g.scope) || g.scope.tags === undefined) continue;
    if (!g.paused) { g.paused = at; n++; }
    rep.paused.push(name(g));
  }
  rep.paused = [...new Set(rep.paused)];
  if (n) out.set('grants.json', toBytes(list, true));
  return n;
}

/** Sign-in tokens of connected apps (remote mode): only those the current vault still holds, each used if used there. */
function mergeOAuth(data: Uint8Array, current: string, rep: StrictReport): Uint8Array {
  const b = asJson(data);
  if (!isObj(b) || !Array.isArray(b.tokens)) return data;
  const r = readCurJson(current, 'connect/oauth.json');
  const curTokens = r.ok && isObj(r.value) && Array.isArray(r.value.tokens) ? r.value.tokens.filter(isObj) : [];
  const before = b.tokens.length;
  const kept = b.tokens.filter(isObj).flatMap(t => {
    const c = curTokens.find(x => x.hash === t.hash);
    if (!c) return [];
    return [{ ...t, ...(c.used || t.used ? { used: true } : {}) }];
  });
  const gone = before - kept.length;
  if (gone) rep.tightened.push(`${plural(gone, 'app sign-in token')} ended, used up or expired since the backup ${gone === 1 ? 'is' : 'are'} not brought back.`);
  return toBytes({ ...b, tokens: kept });
}

// ---------------------------------------------------------------- Guard

const GUARD_LIST = /^guard\/approved-(everywhere|[a-z0-9-]{1,40}-[0-9a-f]{12})\.json$/;

function mergeGuardList(rel: string, data: Uint8Array, current: string | null, mode: CurrentMode, rep: StrictReport, setAside: { n: number }): Uint8Array {
  const b = asJson(data);
  if (!isObj(b) || b.v !== 1 || !Array.isArray(b.destinations) || !Array.isArray(b.domains)) return data; // damaged: holds every send anyway
  if (mode === 'none') return data;
  const before = b.destinations.length + b.domains.length;
  if (mode === 'locked' || !current) {
    setAside.n += before;
    return toBytes({ ...b, destinations: [], domains: [] });
  }
  const r = readCurJson(current, rel);
  const c = r.ok && isObj(r.value) && r.value.v === 1 && Array.isArray(r.value.destinations) && Array.isArray(r.value.domains) ? r.value : { destinations: [], domains: [] };
  const destinations = strs(b.destinations).filter(x => strs(c.destinations).includes(x));
  const domains = strs(b.domains).filter(x => strs(c.domains).includes(x));
  const gone = before - destinations.length - domains.length;
  if (gone) {
    const list = rel.includes('approved-everywhere') ? 'for every tool' : `for ${typeof b.name === 'string' ? b.name : 'one tool'}`;
    rep.tightened.push(`Guard: ${plural(gone, 'approved address', 'approved addresses')} ${list} ${gone === 1 ? 'was' : 'were'} taken back after the backup, so ${gone === 1 ? 'it stays' : 'they stay'} taken back (a send there is held for your yes).`);
  }
  return toBytes({ ...b, destinations, domains });
}

// ---------------------------------------------------------------- Guard's alarms

const PROBE_FILE = /^probe-[0-9a-f]{32}\.json$/;
const GUESS_FILE = /^guesses-[a-z0-9-]+\.json$/;
type Pair = [string, number];
const pairs = (x: unknown): Pair[] => (Array.isArray(x) ? x.filter((p): p is Pair => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'number') : []);
/** Two lists of (code, first seen) as one: every code, at its earliest time. */
const unionPairs = (a: unknown, b: unknown): Pair[] => {
  const m = new Map<string, number>();
  for (const [k, t] of [...pairs(a), ...pairs(b)]) m.set(k, Math.min(m.get(k) ?? Infinity, t));
  return [...m.entries()];
};
const minDefined = (a: unknown, b: unknown): number | undefined => {
  const xs = [a, b].filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  return xs.length ? Math.min(...xs) : undefined;
};

/** One app's enumeration counts from both vaults (connect/probe.ts File): null when they belong to different vault secrets (then the current one is kept as it is). */
function mergeProbe(b: Record<string, unknown>, c: Record<string, unknown>): Record<string, unknown> | null {
  if (b.grant !== c.grant || b.chk !== c.chk || !isObj(b.templates) || !isObj(c.templates)) return { ...c };
  const templates: Record<string, unknown> = {};
  for (const code of new Set([...Object.keys(b.templates), ...Object.keys(c.templates)])) {
    const x = isObj(b.templates[code]) ? b.templates[code] as Record<string, unknown> : null;
    const y = isObj(c.templates[code]) ? c.templates[code] as Record<string, unknown> : null;
    if (!x || !y) { templates[code] = x ?? y; continue; }
    const held = minDefined(x.held, y.held);
    templates[code] = {
      ...x, u: Math.max(Number(x.u) || 0, Number(y.u) || 0), f: unionPairs(x.f, y.f), n: unionPairs(x.n, y.n),
      ...(held !== undefined ? { held, show: typeof y.show === 'string' ? y.show : x.show } : {}),
      ...(x.count !== undefined || y.count !== undefined ? { count: Math.max(Number(x.count) || 0, Number(y.count) || 0) } : {}),
    };
  }
  const all = minDefined(b.all, c.all); const gh = minDefined(b.gh, c.gh);
  const out: Record<string, unknown> = { ...b, templates, c: [...new Set([...(Array.isArray(b.c) ? b.c : []), ...(Array.isArray(c.c) ? c.c : [])])], d: unionPairs(b.d, c.d), g: unionPairs(b.g, c.g) };
  if (all !== undefined) out.all = all; else delete out.all;
  if (gh !== undefined) out.gh = gh; else delete out.gh;
  // Questions the person allowed to carry many numbers: only those allowed in both.
  if (Array.isArray(b.a) || Array.isArray(c.a)) out.a = strs(b.a).filter(x => strs(c.a).includes(x));
  return out;
}

/** One tool server's guess counts from both vaults (guard/guesses.ts Counts): every number seen, the earliest time over a limit, the earlier reset. */
function mergeGuesses(b: Record<string, unknown>, c: Record<string, unknown>): Record<string, unknown> | null {
  if (b.server !== c.server || !isObj(b.seen) || !isObj(c.seen) || !isObj(b.over) || !isObj(c.over)) return { ...c };
  const seen: Record<string, Pair[]> = {};
  for (const k of new Set([...Object.keys(b.seen), ...Object.keys(c.seen)])) seen[k] = unionPairs(b.seen[k], c.seen[k]);
  const over: Record<string, number> = {};
  for (const k of new Set([...Object.keys(b.over), ...Object.keys(c.over)])) { const t = minDefined(b.over[k], c.over[k]); if (t !== undefined) over[k] = t; }
  const out: Record<string, unknown> = { ...b, seen, over };
  const reset = minDefined(b.resetAt, c.resetAt);
  if (reset !== undefined) out.resetAt = reset; else delete out.resetAt;
  return out;
}

// ---------------------------------------------------------------- the caretaker's record (connect/caretaker.ts)

const CARE_RECORD = 'caretaker-record.json';
type CareEntry = Record<string, unknown> & { id: string };
const careList = (x: unknown): x is CareEntry[] => Array.isArray(x) && x.every(careEntry);
/** What the app itself accepts as a record (caretaker.ts readRecord): the two lists. */
const careLists = (x: unknown): x is { changes: unknown[]; suggestions: unknown[] } => isObj(x) && Array.isArray(x.changes) && Array.isArray(x.suggestions);
const careEntry = (e: unknown): e is CareEntry => isObj(e) && typeof e.id === 'string';
const isCareRecord = (x: unknown): x is { changes: CareEntry[]; suggestions: CareEntry[] } => isObj(x) && careList(x.changes) && careList(x.suggestions);
/**
 * The backup's entries in their order, then those made since; of one entry in both, the one in use now, with the answers of either.
 * A full list drops only entries the person answered, so beside a full one the backup's entries missing from it stay out.
 */
function mergeCare(all: CareEntry[], c: CareEntry[], answers: string[]): CareEntry[] {
  const b = c.length >= MAX_KEPT ? all.filter(e => c.some(y => y.id === e.id)) : all;
  return [...new Map([...b, ...c].map(e => [e.id, e])).keys()].map(id => {
    const x = b.find(e => e.id === id);
    const e: CareEntry = { ...(c.find(y => y.id === id) ?? x!) };
    for (const k of answers) if (e[k] === undefined && x?.[k] !== undefined) e[k] = x[k];
    return e;
  });
}

// ---------------------------------------------------------------- the merge

export interface StrictPlan {
  files: Map<string, Buffer>;
  report: StrictReport;
  /** Run after every file but the connections is written, before them: the sorting decisions, merged through their own journal. */
  decisions: SentinelState | null;
  /** Written last: the connections file and the sign-in tokens. */
  last: string[];
}

/**
 * The backup's files as the restore will write them: every protection the stricter of the backup and `current`. `encrypted` says
 * whether the restored vault will be encrypted (the Iron Chest lives only in one). Throws, before anything is written, when the
 * stricter result cannot be written (Iron Chest items in the current vault and a restore asked for in plain text).
 */
export function planStrictRestore(files: Map<string, Buffer>, current: string | null, mode: CurrentMode, at: string, encrypted: boolean): StrictPlan {
  const rep: StrictReport = { current: mode, paused: [], ended: [], tightened: [], mayLoosen: [] };
  // Every step below finds its file by its exact name. A name spelled any other way (Grants.json: one file on a Mac) would skip
  // its step and then be written over the file it protects, so it is refused here too, whoever calls this.
  const odd = [...files.keys()].find(rel => !rel.startsWith('context/') && !rel.startsWith('trash/') && rel !== foldName(rel));
  if (odd !== undefined) throw new Error(`This backup cannot be restored: ${JSON.stringify(odd)} is not a name Shrugbit writes. Nothing was written.`);
  const out = new Map(files);
  const cur = mode === 'compared' ? current : null;
  const setAside = { n: 0 };

  // Notes: the sharing level, the whole-note area, the section and the Trash (restore-notes.ts).
  if (cur) mergeNotes(out, cur, at, rep);
  else if (mode === 'locked') rep.mayLoosen.push('Notes: the sharing levels, whole-note areas and Trash of the Shrugbit you use now could not be compared, so a note you made private or put in the Trash since the backup comes back as it was then. Check your notes before you resume any connection.');

  // Connections (only in a backup made with them).
  if (out.has('grants.json')) out.set('grants.json', Buffer.from(mergeGrants(out.get('grants.json')!, current, mode, at, rep)));
  if (cur && out.has('grants.json')) pauseForTags(out, cur, at, rep);
  if (cur && out.has('connect/oauth.json')) out.set('connect/oauth.json', Buffer.from(mergeOAuth(out.get('connect/oauth.json')!, cur, rep)));

  // Guard: approved lists (allow), the per-tool choice (stricter on), passes (allow), "keep blocked" answers (deny).
  for (const rel of [...out.keys()]) if (GUARD_LIST.test(rel)) out.set(rel, Buffer.from(mergeGuardList(rel, out.get(rel)!, current, mode, rep, setAside)));
  if (cur) {
    let curPerTool: boolean;
    try {
      const raw = readCur(cur, 'guard/settings.json');
      const j = raw === null ? null : JSON.parse(raw) as { v?: unknown; perTool?: unknown };
      curPerTool = raw === null ? false : !(j && j.v === 1 && typeof j.perTool === 'boolean') ? true : j.perTool === true;
    } catch { curPerTool = true; }
    const b = asJson(out.get('guard/settings.json'));
    const bPerTool = out.has('guard/settings.json') ? !(isObj(b) && b.v === 1 && typeof b.perTool === 'boolean') || b.perTool === true : false;
    if (curPerTool && !bPerTool) { out.set('guard/settings.json', toBytes({ v: 1, perTool: true })); rep.tightened.push('Guard: approvals are kept per tool, as you set after the backup.'); }
    if (out.has('guard/allow-once.json')) {
      const r = readCurJson(cur, 'guard/allow-once.json');
      const ct = r.ok && isObj(r.value) && Array.isArray(r.value.tickets) ? r.value.tickets.map(t => JSON.stringify(t)) : [];
      const bj = asJson(out.get('guard/allow-once.json'));
      if (isObj(bj) && Array.isArray(bj.tickets)) {
        const kept = bj.tickets.filter(t => ct.includes(JSON.stringify(t)));
        if (kept.length !== bj.tickets.length) { out.set('guard/allow-once.json', toBytes({ ...bj, tickets: kept })); rep.tightened.push(`Guard: ${plural(bj.tickets.length - kept.length, 'one-time pass', 'one-time passes')} used or cancelled since the backup ${bj.tickets.length - kept.length === 1 ? 'is' : 'are'} not brought back.`); }
      }
    }
    // "Keep blocked" answers: every one from either vault.
    try {
      const curLines = readLines(path.join(cur, 'guard', 'kept-blocked.jsonl'));
      const bl = out.has('guard/kept-blocked.jsonl') ? td.decode(out.get('guard/kept-blocked.jsonl')!).split('\n').filter(l => l.trim()) : [];
      const add = curLines.filter(l => !bl.includes(l));
      if (add.length) out.set('guard/kept-blocked.jsonl', Buffer.from(te.encode([...bl, ...add].map(l => `${l}\n`).join(''))));
    } catch { /* an unreadable answers list only keeps the page asking (destinations.ts keptBlocked) */ }
  } else if (mode === 'locked' && out.has('guard/allow-once.json')) {
    out.set('guard/allow-once.json', toBytes({ v: 2, tickets: [] }));
  }
  if (setAside.n) rep.mayLoosen.push(`Guard: ${plural(setAside.n, 'approved address', 'approved addresses')} from the backup ${setAside.n === 1 ? 'was' : 'were'} set aside, because the Shrugbit you use now could not be read to check them. A send to ${setAside.n === 1 ? 'it' : 'any of them'} is held until you approve it again.`);

  // On-device answers: a backup that has the setting on turns it on again only when the vault in use now has it on too.
  // A new computer (nothing to compare), a vault that cannot be read now, or a current vault that has it off keeps it off: a restore never
  // loosens, so the person who turned it off after the backup, or who restores onto a new machine, is not made to answer with a small model.
  if (out.has('on-device-answers.json')) {
    let curOn = false;
    if (cur) curOn = onDeviceAnswersOnIn(cur); // the same reading the app uses: a link, an unreadable or a damaged file is off
    const bj = asJson(out.get('on-device-answers.json'));
    const bOn = isObj(bj) && bj.on === true;
    if (bOn && !curOn) {
      out.set('on-device-answers.json', toBytes({ on: false, at }));
      rep.tightened.push(mode === 'compared' ? 'On-device answers: off, as you have it now (the backup had it on).' : 'On-device answers: off. The backup had it on, and a restore never turns it on; turn it on again in the Advanced settings of the Ask page if you want it.');
    } else if (!bOn && out.has('on-device-answers.json') && !isObj(bj)) {
      out.set('on-device-answers.json', toBytes({ on: false, at }));
    }
  }

  // Agent-priced requests: the same rule as on-device answers. On only when both the backup and
  // the vault in use now have it on; a new computer, a vault that cannot be read now, or a damaged backup copy keeps it off.
  if (out.has(AGENT_REWARDS_FILE)) {
    const curOn = cur ? agentRewardsOnIn(cur) : false; // the same reading the app uses: a link, an unreadable or a damaged file is off
    const bj = asJson(out.get(AGENT_REWARDS_FILE));
    const bOn = isObj(bj) && bj.on === true;
    if (bOn && !curOn) {
      out.set(AGENT_REWARDS_FILE, toBytes({ on: false, at }));
      rep.tightened.push(mode === 'compared' ? 'Agent-priced requests (simulated): off, as you have it now (the backup had it on).' : 'Agent-priced requests (simulated): off. The backup had it on, and a restore never turns it on; turn it on again on the Proofs page if you want it.');
    } else if (!bOn && !isObj(bj)) {
      out.set(AGENT_REWARDS_FILE, toBytes({ on: false, at }));
    }
  }

  // Pricing rules of the same experiment: a floor stops a question being answered below it, so the higher floor per area
  // and the fair-asker rule from either vault stay; the proof percentage is the one in use now. Rules in use now that cannot be read
  // stay unreadable (no priced question answered until saved again); a damaged backup copy is left as it is, which reads the same way.
  if (cur) {
    const now = loadRulesIn(cur);
    const has = out.has(PRICING_FILE);
    const old = has ? parseRules(asJson(out.get(PRICING_FILE))) : null;
    if (!now) {
      out.set(PRICING_FILE, toBytes({ v: 0, at }));
      rep.tightened.push('Pricing rules (simulated): those you use now cannot be read, so no priced question is answered until you save them again.');
    } else if ((!has && readCur(cur, PRICING_FILE) !== null) || old) {
      const floors: Record<string, number> = { ...(old?.floors ?? {}) };
      for (const [k, v] of Object.entries(now.floors)) floors[k] = Math.max(v, floors[k] ?? 0);
      const merged = { v: 1, proofPercent: now.proofPercent, floors, fairAsker: now.fairAsker || old?.fairAsker === true, at };
      const stricter = Object.entries(floors).some(([k, v]) => v !== old?.floors[k]) || merged.fairAsker !== (old?.fairAsker === true);
      out.set(PRICING_FILE, toBytes(merged));
      if (stricter) rep.tightened.push('Pricing rules (simulated): the higher floors you have now, or had in the backup, are kept.');
    }
  }

  // Phone ask-link switch: it offers approval links to apps, and only the person at the Mac may turn it on, with proof.
  // A restore never turns it on: on only when both the backup and the vault in use now have it on; a new computer, a vault with no file,
  // a vault that cannot be read now, or a damaged backup copy keeps it off.
  if (out.has('phone-ask-link.json')) {
    const curOn = cur ? askLinkOn(cur) : false; // the same reading the app uses: a link, an unreadable or a damaged file is off
    const bj = asJson(out.get('phone-ask-link.json'));
    const bOn = isObj(bj) && bj.on === true;
    if (bOn && !curOn) {
      out.set('phone-ask-link.json', toBytes({ on: false, at }));
      rep.tightened.push(mode === 'compared' ? 'Phone ask links: off, as you have it now (the backup had it on).' : 'Phone ask links: off. The backup had it on, and a restore never turns it on; turn it on again on the phone page if you want it.');
    } else if (!bOn && !isObj(bj)) {
      out.set('phone-ask-link.json', toBytes({ on: false, at }));
    }
  }

  // Caretaker. The record of its changes and suggestions: every entry from either vault, and an answer given in
  // either (undone, kept, answered) stays given, so a restore never asks again or offers an undo already used. A record in use now that
  // cannot be read stops the caretaker there, so the switch comes back off. A backup copy without its two lists is left as it is: the app
  // then takes nothing from a caretaker; an entry in it with no id is left out. An undo made since stays an undo: a line or
  // note the backup held comes back held (a restore never loosens), and only the person's own filing releases it.
  let careOff = false;
  const careRecord = cur ? readCurJson(cur, CARE_RECORD) : null;
  if (careRecord && !(careRecord.ok && (careRecord.value === undefined || isCareRecord(careRecord.value)))) careOff = true;
  else if (careRecord?.ok && isCareRecord(careRecord.value)) {
    const has = out.has(CARE_RECORD);
    const b = has ? asJson(out.get(CARE_RECORD)) : { changes: [], suggestions: [] };
    if (careLists(b)) {
      const before = JSON.stringify(b);
      const changes = b.changes.filter(careEntry);
      const merged = { ...b, changes: mergeCare(changes, careRecord.value.changes, ['undone', 'kept']), suggestions: mergeCare(b.suggestions.filter(careEntry), careRecord.value.suggestions, ['done']) };
      if (JSON.stringify(merged) !== before) out.set(CARE_RECORD, toBytes(merged));
    }
  }
  // Its switch (deny): on only when both the backup and the vault in use now have it on, as the phone ask-link switch above.
  if (out.has('caretaker.json')) {
    const bj = asJson(out.get('caretaker.json'));
    if (careOff || !cur || !caretakerOn(cur)) { // the same reading the app uses: a link, an unreadable or a damaged file is off
      out.set('caretaker.json', toBytes({ on: false, at }));
      if (isObj(bj) && bj.on === true) rep.tightened.push(careOff ? 'Caretaker: off. The record of its changes in the Shrugbit you use now cannot be read; turn it on again only after you have looked at what it changed.'
        : mode === 'compared' ? 'Caretaker: off, as you have it now (the backup had it on).' : 'Caretaker: off. The backup had it on, and a restore never turns it on; turn it on again if you want it.');
    }
  }

  // Helper. Its switch: on only when both the backup and the vault in use now have it on. The agreements
  // it stored are never brought back (they are only suggestions, and the sentences, tags and first guesses they were made for may have
  // changed since): the restored vault starts with none. The model's name, when a vault is in use now, is the one named there.
  // With no choice saved the helper turns itself on when a supported model is installed; a restore never turns it on,
  // so a backup without a choice restores as off.
  if (!out.has('helper.json')) out.set('helper.json', toBytes({ on: false, at }));
  else {
    const bj = asJson(out.get('helper.json'));
    if (!cur || !helperOnIn(cur)) {
      out.set('helper.json', toBytes({ on: false, at }));
      if (isObj(bj) && bj.on === true) rep.tightened.push(mode === 'compared' ? 'Helper: off, as you have it now (the backup had it on).' : 'Helper: off. The backup had it on, and a restore never turns it on; turn it on again on the Review page if you want it.');
    }
  }
  // Its locked-areas switch (a loosening): a restore never brings it back. Off after every restore.
  if (out.has('helper-locked.json')) { out.set('helper-locked.json', toBytes({ on: false, at })); rep.tightened.push('Helper: locked areas off. A restore never turns them on.'); }
  if (out.has('helper-suggestions.json')) out.set('helper-suggestions.json', toBytes({ v: 1, items: {} }));
  // Its standing rules (connect/helper-rule.ts; a loosening the person grants per tag): a restore never brings one back, nor the list of what a rule approved.
  // Its "never again" list (a restore emptied it, so a rule granted again could approve a sentence the person had
  // taken back): it is a deny list, so the restored vault keeps every key either vault holds. Unsealed is fine: read keeps it as is.
  if (out.has('helper-rule.json') || cur) {
    const neverOf = (v: unknown): string[] => (isObj(v) && Array.isArray(v.never) ? v.never.filter((k): k is string => typeof k === 'string') : []);
    const never = new Set(out.has('helper-rule.json') ? neverOf(asJson(out.get('helper-rule.json'))) : []);
    const had = out.has('helper-rule.json');
    let curNever = 0;
    if (cur) {
      const r = readCurJson(cur, 'helper-rule.json');
      if (r.ok) { for (const k of neverOf(r.value)) { if (!never.has(k)) curNever++; never.add(k); } }
      else rep.mayLoosen.push('Helper: the standing rules of the Shrugbit you use now could not be read, so sentences you took back from a rule since the backup are not known here. A rule granted again may suggest them.');
    } else if (mode === 'locked') rep.mayLoosen.push('Helper: sentences you took back from a standing rule since the backup are not known here, because the Shrugbit you use now is locked.');
    if (had || never.size) out.set('helper-rule.json', toBytes({ v: 1, grants: {}, recent: [], never: [...never] }));
    if (had) rep.tightened.push('Helper: standing rules off. A restore never turns one on.');
    if (curNever) rep.tightened.push(`Helper: ${plural(curNever, 'sentence')} you took back from a standing rule after the backup ${curNever === 1 ? 'is' : 'are'} never approved by a rule again.`);
  }
  if (mode !== 'none' && cur) {
    let named: string | null = null;
    try { named = readCur(cur, 'helper-model.json'); } catch { named = null; }
    if (named === null) out.delete('helper-model.json'); else out.set('helper-model.json', Buffer.from(te.encode(named)));
  }

  // Its sorting preferences: the caretaker app reads them, so words the person removed since the backup must not come
  // back. Compared: exactly the copy in use (none there means none here; one that cannot be read means empty). Locked: empty, since the copy
  // in use cannot be read. A fresh computer (nothing to compare) keeps the backup's; the switch above comes back off there anyway.
  if (mode !== 'none') {
    const PREFS = 'caretaker-preferences.txt';
    let now: string | null = null;
    if (cur) { try { now = readCur(cur, PREFS); } catch { now = ''; } } else now = '';
    const then = out.has(PREFS) ? td.decode(out.get(PREFS)!) : null;
    if (now === null) out.delete(PREFS); else out.set(PREFS, Buffer.from(te.encode(now)));
    if (then && then !== (now ?? '')) {
      rep.tightened.push(cur ? 'Caretaker: its sorting preferences are the ones you have now (the backup had other words).' : 'Caretaker: its sorting preferences are left empty, because those of the Shrugbit you use now could not be read. Write them again if you want.');
    }
  }

  // Sorting strictness and the second opinion: the stricter of the two (strict, then balanced, then relaxed), and
  // the second opinion off only when both have it off. A vault in use now with no file, or one that cannot be read, counts as the app
  // reads it: strict, second opinion on. A new computer (nothing to compare) keeps the backup's. A damaged backup copy is left as it is:
  // the app reads it as strict with the second opinion on.
  // Tags made since the backup (N2): their ids stay retired, so a new tag of the same name never takes over the answers given to the old one.
  const curTags = cur ? readCurJson(cur, 'tags.json') : { ok: false as const };
  const madeSince = curTags.ok && isObj(curTags.value) && Array.isArray(curTags.value.tags) ? curTags.value.tags.flatMap(t => (isObj(t) && typeof t.id === 'string' ? [t.id] : [])) : [];
  if (!out.has('tags.json') && cur && (madeSince.length || (curTags.ok && isObj(curTags.value) && strs(curTags.value.retired).length))) out.set('tags.json', toBytes({ v: 1, strictness: 'strict', tags: [] }, true));
  if (out.has('tags.json') && mode !== 'none') {
    const bj = asJson(out.get('tags.json'));
    if (isObj(bj) && bj.v === 1 && Array.isArray(bj.tags)) {
      const RANK = { strict: 0, balanced: 1, relaxed: 2 } as const;
      const rank = (x: unknown): number => (typeof x === 'string' && Object.prototype.hasOwnProperty.call(RANK, x) ? RANK[x as keyof typeof RANK] : 0);
      const r = cur ? readCurJson(cur, 'tags.json') : { ok: false as const };
      const c = r.ok && isObj(r.value) && r.value.v === 1 && Array.isArray(r.value.tags) ? r.value : null;
      const cRank = c ? rank(c.strictness) : 0;
      const cOff = !!c && c.secondOpinion === false;
      const next: Record<string, unknown> = { ...bj };
      const said: string[] = [];
      if (rank(bj.strictness) > cRank) {
        next.strictness = (['strict', 'balanced', 'relaxed'] as const)[cRank];
        said.push(`strictness ${String(next.strictness)} (the backup had ${String(bj.strictness)})`);
      } else if (rank(bj.strictness) === 0 && bj.strictness !== 'strict') next.strictness = 'strict';
      if (bj.secondOpinion === false && !cOff) { delete next.secondOpinion; said.push('the second opinion on (the backup had it off)'); }
      else if (bj.secondOpinion !== undefined && bj.secondOpinion !== false) delete next.secondOpinion;
      // Strict filing: off only when both the backup and the vault in use have it off
      // by the person's own setting. A vault in use with no file, a damaged one, one that cannot be read, or one that does not say off: on,
      // written as on, so it stays on whatever the default becomes.
      const cSfOff = !!c && c.strictFiling === false;
      if (bj.strictFiling === false && !cSfOff) { next.strictFiling = true; said.push('strict filing on (the backup had it off)'); }
      else if (bj.strictFiling !== undefined && bj.strictFiling !== false && bj.strictFiling !== true) next.strictFiling = true;
      const retired = [...new Set([...strs(bj.retired), ...(c ? strs(c.retired) : []), ...madeSince.filter(id => !(bj.tags as unknown[]).some(t => isObj(t) && t.id === id))])];
      if (retired.length) next.retired = retired;
      if (said.length || JSON.stringify(next) !== JSON.stringify(bj)) out.set('tags.json', toBytes(next, true));
      if (said.length) rep.tightened.push(mode === 'compared' ? `Tags: ${said.join(' and ')}, as you have it now.` : `Tags: ${said.join(' and ')}: your current vault could not be read, so the stricter setting is kept; change it on the Review page if you want.`);
    }
  }
  // A line a tap taught comes back only with its note. A lesson whose note is not a live note of the restored vault (put
  // in the Trash since the backup, so merged into the Trash above, or not in the backup at all) is dropped, so its text is not written back
  // into the tag layer where trashing could no longer take it out. Every mode. Dropping one only takes the tag layer back toward what it
  // knew before the tap; the connections limited to tags are paused whenever the teaching differs (pauseForTags).
  if (out.has('tags.json')) {
    const bj = asJson(out.get('tags.json'));
    if (isObj(bj) && isObj(bj.lessons)) {
      const live = new Set([...out.keys()].flatMap(rel => { const m = /^context\/([^/]+)\.(md|markdown|txt)$/i.exec(rel); return m && !m[1].startsWith('.') ? [m[1]] : []; }));
      let dropped = 0;
      const next: Record<string, unknown[]> = {};
      for (const [k, l] of Object.entries(bj.lessons)) {
        const keep = Array.isArray(l) ? l.filter(x => isObj(x) && typeof x.n === 'string' && live.has(x.n)) : [];
        dropped += (Array.isArray(l) ? l.length : 0) - keep.length;
        if (keep.length) next[k] = keep;
      }
      if (dropped) {
        const { lessons: _l, ...rest } = bj;
        out.set('tags.json', toBytes(Object.keys(next).length ? { ...rest, lessons: next } : rest, true));
        rep.tightened.push(`Tags: ${dropped === 1 ? 'a line' : `${dropped} lines`} your taps taught came from notes that are not in the restored vault (in the Trash or gone), so ${dropped === 1 ? 'it is' : 'they are'} not restored.`);
      }
    }
  }

  // The RX release: an experimental opt-in that a restore never turns on by itself. It
  // comes back on only when both the backup and the vault in use have it on by the person's own setting; a new computer, a vault in use
  // that is locked, damaged, or does not say on, and any odd value in the backup: off (the key is dropped, which reads as off). Every mode.
  if (out.has('tags.json')) {
    const bj = asJson(out.get('tags.json'));
    if (isObj(bj) && 'rxRelease' in bj) {
      const r = mode === 'compared' && cur ? readCurJson(cur, 'tags.json') : { ok: false as const };
      const bothOn = bj.rxRelease === true && r.ok && isObj(r.value) && r.value.v === 1 && Array.isArray(r.value.tags) && r.value.rxRelease === true;
      if (!bothOn) {
        const { rxRelease: was, ...next } = bj;
        out.set('tags.json', toBytes(next, true));
        if (was === true) rep.tightened.push(mode === 'compared' ? 'Tags: automatic filing past the extra holds (experimental) off; the backup had it on and the Shrugbit you use now does not.' : 'Tags: automatic filing past the extra holds (experimental) off; the backup had it on, and a restore never turns it on by itself. You can turn it on again yourself.');
      }
    }
  }

  // Automatic filing (sentinel/automatic-filing.ts): the whole-note reader's setting is its switch. Like strict filing's
  // loosening and the RX release, a restore never turns it on by itself: it comes back only when both the backup and the vault in use
  // have the reader on with a setting that reads as valid (whole-note-config.ts checkedConfig). A new computer, a vault in use that is
  // locked, damaged, or has it off, and any odd value in the backup: the key is dropped, which reads as off. Every mode.
  if (out.has('tags.json')) {
    const bj = asJson(out.get('tags.json'));
    if (isObj(bj) && 'wholeNote' in bj) {
      const r = mode === 'compared' && cur ? readCurJson(cur, 'tags.json') : { ok: false as const };
      // Only rule RX (the measured configuration the switch sets) counts as on; any other rule, even one checkedConfig accepts (J4, G1,
      // S2, which no screen sets), reads as off here. When both are on, the vault in use's own setting is written, never the
      // backup's, so the backup cannot bring in its reader rule or its token.
      const valid = (x: unknown) => { try { return checkedConfig(x as never)?.rule === 'RX'; } catch { return false; } };
      const bothOn = valid(bj.wholeNote) && r.ok && isObj(r.value) && r.value.v === 1 && Array.isArray(r.value.tags) && valid(r.value.wholeNote);
      if (bothOn && r.ok && isObj(r.value)) {
        if (JSON.stringify(bj.wholeNote) !== JSON.stringify(r.value.wholeNote)) out.set('tags.json', toBytes({ ...bj, wholeNote: r.value.wholeNote }, true));
      } else {
        const { wholeNote: was, ...next } = bj;
        out.set('tags.json', toBytes(next, true));
        if (valid(was)) rep.tightened.push(mode === 'compared' ? 'Tags: automatic filing off; the backup had it on and the Shrugbit you use now does not.' : 'Tags: automatic filing off; the backup had it on, and a restore never turns it on by itself. You can turn it on again yourself on the Review page.');
      }
    }
  }

  // Closed areas (deny): every area closed in either vault. A current record that cannot be read closes every area, as it does there.
  if (cur) {
    const r = readCurJson(cur, 'closed-areas.json');
    const cAreas: Array<Record<string, unknown>> = !r.ok ? SILOS.map(silo => ({ silo, said: '', at }))
      : r.value === undefined ? [] : isObj(r.value) && r.value.v === 1 && Array.isArray(r.value.closed) && r.value.closed.every(x => isObj(x) && isSilo(x.silo)) ? (r.value.closed as Array<Record<string, unknown>>) : SILOS.map(silo => ({ silo, said: '', at }));
    const bj = asJson(out.get('closed-areas.json'));
    const bAreas: Array<Record<string, unknown>> = out.has('closed-areas.json') ? (isObj(bj) && Array.isArray(bj.closed) ? bj.closed.filter(isObj) : null) ?? [] : [];
    const bDamaged = out.has('closed-areas.json') && !(isObj(bj) && bj.v === 1 && Array.isArray(bj.closed));
    if (!bDamaged) {
      const add = cAreas.filter(c => !bAreas.some(b => b.silo === c.silo));
      if (add.length) {
        out.set('closed-areas.json', toBytes({ v: 1, closed: [...bAreas, ...add] }, true));
        rep.tightened.push(`Closed areas: ${add.map(a => String(a.silo)).join(', ')} ${add.length === 1 ? 'was' : 'were'} closed after the backup, so ${add.length === 1 ? 'it stays' : 'they stay'} closed.`);
      }
    }
  }

  // The Iron Chest (deny): every item from either vault; an item's "apps may ask about it" only where both allow it, to the lower limit.
  if (cur) {
    let curItems: ChestItem[] | null = null;
    try { curItems = listChest(cur); } catch { curItems = null; }
    if (curItems === null) rep.mayLoosen.push('Iron Chest: the chest of the Shrugbit you use now could not be read, so items added there since the backup are not in the restored vault. Add them again.');
    else {
      const bj = asJson(out.get('chest/chest.json'));
      const bDamaged = out.has('chest/chest.json') && !(isObj(bj) && bj.v === 1 && Array.isArray(bj.items));
      if (!bDamaged) {
        const stored = (isObj(bj) ? bj : { v: 1, items: [] }) as { v: 1; n?: number; items: ChestItem[] };
        const items = stored.items.map(i => ({ ...i }));
        let added = 0; let askTightened = 0;
        // Deleted since the backup: kept in the chest (it only protects), but apps may not ask about it again (control 229).
        for (const b of items) if (b.ask && !curItems.some(c => c.id === b.id)) { delete b.ask; askTightened++; }
        for (const c of curItems) {
          const b = items.find(i => i.id === c.id);
          if (!b) { items.push({ ...c }); added++; continue; }
          if (b.ask && !c.ask) { delete b.ask; askTightened++; } else if (b.ask && c.ask && c.ask.limit < b.ask.limit) { b.ask = { ...b.ask, limit: c.ask.limit }; askTightened++; }
        }
        if (added || askTightened) {
          if (!encrypted) throw new Error('The Shrugbit you use now has Iron Chest items that the restored vault must keep, and the Iron Chest is kept only in an encrypted vault: restore it encrypted (on the command line, add --encrypt). Nothing was written.');
          out.set('chest/chest.json', toBytes({ ...stored, items }));
          // The second record of the chest describes the backup's chest; the restored vault records the merged one at its first save.
          out.delete('sentinel/chest-record.json');
          if (added) rep.tightened.push(`Iron Chest: ${plural(added, 'item')} added after the backup ${added === 1 ? 'is' : 'are'} kept in the restored vault too.`);
          if (askTightened) rep.tightened.push(`Iron Chest: ${plural(askTightened, 'item')} that apps may no longer ask about, or may ask about less, ${askTightened === 1 ? 'keeps' : 'keep'} the stricter setting.`);
        }
      }
    }
  }

  // Approved profile files (allow): only a file approved in both, word for word.
  if (out.has('profile/approved.json') && mode !== 'none') {
    const bj = asJson(out.get('profile/approved.json'));
    if (isObj(bj) && Array.isArray(bj.files)) {
      let cFiles: Array<Record<string, unknown>> = [];
      if (cur) {
        const r = readCurJson(cur, 'profile/approved.json');
        cFiles = r.ok && isObj(r.value) && Array.isArray(r.value.files) ? r.value.files.filter(isObj) : [];
      }
      const kept = bj.files.filter(f => isObj(f) && cFiles.some(c => c.path === f.path && c.sha256 === f.sha256));
      const gone = bj.files.length - kept.length;
      if (gone) {
        out.set('profile/approved.json', toBytes({ ...bj, files: kept }));
        if (cur) rep.tightened.push(`Profile: ${plural(gone, 'approved file')} taken back or changed after the backup ${gone === 1 ? 'is' : 'are'} not given to apps until you approve ${gone === 1 ? 'it' : 'them'} again.`);
        else rep.mayLoosen.push(`Profile: ${plural(gone, 'approved file')} from the backup ${gone === 1 ? 'was' : 'were'} set aside, because the Shrugbit you use now could not be read to check them. Approve ${gone === 1 ? 'it' : 'them'} again on the Profile page.`);
      }
    }
  }

  // Verify: standing answers (a "yes" only where both say it, every "no" from either), questions still waiting only where they still wait.
  if (out.has('verify/wallet.json') && mode !== 'none') {
    const w = asJson(out.get('verify/wallet.json'));
    if (isObj(w)) {
      let cw: Record<string, unknown> | null = null;
      if (cur) { const r = readCurJson(cur, 'verify/wallet.json'); cw = r.ok && isObj(r.value) ? r.value : {}; }
      const cRules = cw && Array.isArray(cw.rules) ? cw.rules.filter(isObj) : [];
      if (Array.isArray(w.rules)) {
        const before = w.rules.length;
        const rules = w.rules.filter(isObj).filter(r => r.decision !== 'allow' || cRules.some(c => c.id === r.id && c.decision === 'allow'));
        const addDeny = cRules.filter(c => c.decision === 'deny' && !rules.some(r => r.id === c.id));
        w.rules = [...rules, ...addDeny];
        const dropped = before - rules.length;
        if (dropped && cur) rep.tightened.push(`Verify: ${plural(dropped, 'standing yes', 'standing yeses')} you took back after the backup ${dropped === 1 ? 'is' : 'are'} not brought back.`);
        else if (dropped) rep.mayLoosen.push(`Verify: ${plural(dropped, 'standing yes', 'standing yeses')} from the backup ${dropped === 1 ? 'was' : 'were'} set aside, because the Shrugbit you use now could not be read to check them.`);
      } else if (cRules.some(c => c.decision === 'deny')) w.rules = cRules.filter(c => c.decision === 'deny');
      if (cw && isObj(w.pending)) {
        const cp = isObj(cw.pending) ? cw.pending : {};
        for (const id of Object.keys(w.pending)) if (!(id in cp)) delete (w.pending as Record<string, unknown>)[id];
      }
      if (cw && Array.isArray(w.log) && Array.isArray(cw.log)) {
        const seen = new Set(w.log.map(e => JSON.stringify(e)));
        for (const e of cw.log) if (!seen.has(JSON.stringify(e))) (w.log as unknown[]).push(e);
      }
      out.set('verify/wallet.json', toBytes(w));
    }
  }

  // Standby: ended standby connections from either vault stay ended; paused ones stay paused; off in either is off.
  if (out.has('standby/state.json')) {
    const s = asJson(out.get('standby/state.json'));
    if (isObj(s) && Array.isArray(s.slots) && Array.isArray(s.removed)) {
      let c: Record<string, unknown> | null = null;
      let cFailed = false;
      if (cur) { const r = readCurJson(cur, 'standby/state.json'); if (r.ok) c = isObj(r.value) ? r.value : null; else cFailed = true; }
      const removed = new Set(strs(s.removed));
      for (const x of strs(c?.removed)) removed.add(x);
      const paused = new Set([...strs(s.paused), ...strs(c?.paused)]);
      const slots = s.slots.filter(x => isObj(x) && !removed.has(String(x.id)));
      const endedNow = s.slots.length - slots.length;
      const on = s.on === true && (mode === 'none' || (!!c && c.on === true));
      // What the backup remembers about the copy it had sent says nothing about the one on the server now: the first send that can go,
      // goes, whether or not the content equals the backup's.
      const next = { ...s, slots, removed: [...removed], paused: [...paused].filter(x => !removed.has(x)), on, seq: Math.max(Number(s.seq) || 0, Number(c?.seq) || 0), revokePending: true, lastPackSha: null, copyPending: true };
      out.set('standby/state.json', toBytes(next, true));
      if (endedNow) rep.tightened.push(`Standby: ${plural(endedNow, 'standby connection')} ended after the backup ${endedNow === 1 ? 'stays' : 'stay'} ended.`);
      // The destroy key in use beside this restore is the one the server still accepts: it comes along (it can only remove and stop).
      if (cur) { try { const k = readCur(cur, DESTROY_REL); if (k !== null) out.set(DESTROY_REL, Buffer.from(k)); } catch { /* the backup's own stays */ } }
      // A backup carries neither the standby key nor the server's SSH key, so the restored vault can send nothing to the server.
      if (s.on === true || c?.on === true) rep.mayLoosen.push('Standby: this restored Shrugbit holds neither of the keys to your server (a backup never carries them), so the copy on your server stays as it was last sent, and apps can read it whenever it is opened there, for up to 30 days from when it was made. ' + (out.has(DESTROY_REL)
        ? 'To remove it and stop it being served, run "shrugbit standby destroy" in this restored Shrugbit: it holds a key that can only do that (it stops working if standby was set up again since).'
        : 'This backup has no destroy key (it was made before Shrugbit kept one, or standby was set up before then): to remove the copy, run "shrugbit standby off" in the Shrugbit that sent it, or delete the server in your provider\'s console.'));
      if (s.on === true && !on) {
        if (cur && !cFailed) rep.tightened.push('Standby: turned off after the backup, so it stays off.');
        else rep.mayLoosen.push('Standby: left off, because the Shrugbit you use now could not be read to check it. Turn it on again if you want it.');
      }
    }
  }

  // Notes for one app (allow: what the person gives an app): an app's note only where the vault in use has it, word for word. A note for a
  // feed stays on this device and reaches no app, so it is kept as backed up.
  if (out.has('app-notes.json') && mode !== 'none') {
    const bj = asJson(out.get('app-notes.json'));
    if (isObj(bj) && isObj(bj.notes)) {
      let cn: Record<string, unknown> = {};
      if (cur) { const r = readCurJson(cur, 'app-notes.json'); cn = r.ok && isObj(r.value) && isObj(r.value.notes) ? r.value.notes : {}; }
      const notes: Record<string, unknown> = {};
      let gone = 0;
      for (const [k, v] of Object.entries(bj.notes)) {
        const toApp = !k.startsWith('feed:');
        const c = cn[k];
        if (!toApp || (isObj(v) && isObj(c) && c.text === v.text)) notes[k] = v; else gone++;
      }
      if (gone) {
        out.set('app-notes.json', toBytes({ ...bj, notes }));
        if (cur) rep.tightened.push(`App notes: ${plural(gone, 'note for an app', 'notes for apps')} deleted or changed after the backup ${gone === 1 ? 'is' : 'are'} not served again until you save ${gone === 1 ? 'it' : 'them'} again.`);
        else rep.mayLoosen.push(`App notes: ${plural(gone, 'note for an app', 'notes for apps')} from the backup ${gone === 1 ? 'was' : 'were'} set aside, because the Shrugbit you use now could not be read to check them. Save ${gone === 1 ? 'it' : 'them'} again on the Profile page.`);
      }
    }
  }

  // App notebooks: a notebook the person emptied or put back to an earlier version after the backup
  // stays as they left it; one gone from the vault in use (its connection ended or removed) does not come back; one that cannot be
  // read there is set aside (fail closed). Only the person's own changes count (versions written "by user" after the backup's last);
  // an app's own later writes change nothing here, so the backup's notebook is kept as it was.
  {
    const ids = [...new Set([...out.keys()].map(r => /^slices\/(g_[0-9a-f]{12})\//.exec(r)?.[1]).filter((x): x is string => !!x))];
    let kept = 0; let gone = 0; let aside = 0;
    const drop = (gid: string) => { for (const k of [...out.keys()]) if (k.startsWith(`slices/${gid}/`)) out.delete(k); };
    const versionsOf = (raw: string): Array<{ v: number; by: unknown }> => raw.split('\n').flatMap(l => { try { const e = JSON.parse(l) as { v?: unknown; by?: unknown }; return Number.isSafeInteger(e.v) ? [{ v: e.v as number, by: e.by }] : []; } catch { return []; } });
    for (const gid of ids) {
      if (!cur) {
        // No vault to compare: the connections come back paused (above), and the person resumes each one knowingly.
        if (mode === 'locked') { drop(gid); aside++; }
        continue;
      }
      // A log of lines (sealed line by line in an encrypted vault): read as Shrugbit reads it (slices.ts readVersions).
      let curRaw: string | null;
      try {
        const f = path.join(cur, 'slices', gid, 'versions.jsonl');
        curRaw = exists(f) ? `${readLines(f).filter(l => l.trim()).join('\n')}\n` : null;
      } catch { drop(gid); aside++; continue; }
      if (curRaw === null) { drop(gid); gone++; continue; }
      const bRaw = out.get(`slices/${gid}/versions.jsonl`);
      const bMax = bRaw ? versionsOf(bRaw.toString('utf8')).reduce((m, e) => Math.max(m, e.v), 0) : 0;
      if (!versionsOf(curRaw).some(e => e.v > bMax && e.by === 'user')) continue;
      // The person's notebook as it is now, file for file.
      let files: Array<[string, string]>;
      try {
        const vNames = listNames(path.join(cur, 'slices', gid, 'v')).names.filter(n => /^\d{6}\.md$/.test(n));
        files = [['versions.jsonl', curRaw]];
        const c = readCur(cur, `slices/${gid}/current.md`);
        if (c !== null) files.push(['current.md', c]);
        for (const n of vNames) { const t = readCur(cur, `slices/${gid}/v/${n}`); if (t !== null) files.push([`v/${n}`, t]); }
      } catch { drop(gid); aside++; continue; }
      drop(gid);
      for (const [rel, t] of files) out.set(`slices/${gid}/${rel}`, Buffer.from(te.encode(t)));
      kept++;
    }
    if (kept) rep.tightened.push(`App notebooks: ${plural(kept, 'notebook')} you emptied or put back to an earlier version after the backup ${kept === 1 ? 'stays' : 'stay'} as you left ${kept === 1 ? 'it' : 'them'}.`);
    if (gone) rep.tightened.push(`App notebooks: ${plural(gone, 'notebook')} removed after the backup ${gone === 1 ? 'does' : 'do'} not come back.`);
    if (aside) rep.mayLoosen.push(`App notebooks: ${plural(aside, 'notebook')} from the backup ${aside === 1 ? 'was' : 'were'} set aside, because the Shrugbit you use now could not be read to check ${aside === 1 ? 'it' : 'them'}. The app starts ${aside === 1 ? 'it' : 'them'} again empty.`);
  }

  // Wishes and rewards (it had no step, so "Claim rewards automatically" turned off after the backup came
  // back on, and a wish withdrawn or switched off could be sent again). Compared: the switch is on only if both vaults have it on; a wish
  // the vault in use no longer has does not come back; a wish is shared only if both share it. Not comparable (locked or unreadable): the
  // switch is off and no wish is shared until the person turns them on. A fresh computer keeps the backup's (nothing to compare).
  if (out.has('demand.json') && mode !== 'none') {
    const bj = asJson(out.get('demand.json'));
    if (isObj(bj)) {
      const on = (v: unknown) => v !== false && (v === true || AUTO_CLAIM_DEFAULT);
      const bw = Array.isArray(bj.wishes) ? (bj.wishes as Array<Record<string, unknown>>).filter(isObj) : [];
      const r = cur ? readCurJson(cur, 'demand.json') : { ok: false as const };
      let wishes: Array<Record<string, unknown>>;
      let auto: boolean;
      let dropped = 0; let unshared = 0;
      if (r.ok && (r.value === undefined || isObj(r.value))) {
        const cj = r.value as Record<string, unknown> | undefined;
        const cw = new Map((cj && Array.isArray(cj.wishes) ? (cj.wishes as unknown[]).filter(isObj) as Array<Record<string, unknown>> : []).map(w => [w.id, w]));
        auto = on(bj.autoClaim) && on(cj?.autoClaim);
        wishes = bw.flatMap(w => {
          const c = cw.get(w.id);
          if (!c) { dropped++; return []; }
          const share = w.share === true && c.share === true;
          if (w.share === true && !share) unshared++;
          return [{ ...w, share }];
        });
        if (on(bj.autoClaim) && !auto) rep.tightened.push('Rewards: "Claim rewards automatically" stays off, as you turned it off after the backup.');
        if (dropped) rep.tightened.push(`Wishes: ${plural(dropped, 'wish', 'wishes')} you deleted after the backup ${dropped === 1 ? 'does' : 'do'} not come back.`);
        if (unshared) rep.tightened.push(`Wishes: ${plural(unshared, 'wish', 'wishes')} you switched off after the backup ${unshared === 1 ? 'stays' : 'stay'} off.`);
      } else {
        auto = false;
        wishes = bw.map(w => { if (w.share === true) unshared++; return { ...w, share: false }; });
        rep.mayLoosen.push('Wishes and rewards: those of the Shrugbit you use now could not be read, so "Claim rewards automatically" and every wish come back switched off. Turn on the ones you want.');
      }
      out.set('demand.json', toBytes({ ...bj, wishes, autoClaim: auto }));
    }
  }

  // Guard's alarms (deny): the enumeration alarm's counts and holds per app (guard/probe-*.json, connect/probe.ts) and the guess budget's
  // counts per tool server (guard/guesses-*.json, guard/guesses.ts). Every count and every hold from either vault; a question the person
  // allowed to carry many numbers only where both allow it. A count file of the vault in use that cannot be read is copied as it is (it holds
  // that app's reads there, and here).
  if (cur) {
    let names: string[] = [];
    try { names = listNames(path.join(cur, 'guard')).names.filter(n => PROBE_FILE.test(n) || GUESS_FILE.test(n)); } catch { rep.mayLoosen.push('Guard: the alarm counts of the Shrugbit you use now could not be listed, so holds set there since the backup are not in the restored vault.'); }
    let added = 0; let merged = 0;
    for (const n of names) {
      const rel = `guard/${n}`;
      let raw: string | null;
      try { raw = readCur(cur, rel); } catch { raw = null; }
      if (raw === null) continue;
      const c = (() => { try { return JSON.parse(raw) as unknown; } catch { return undefined; } })();
      const b = out.has(rel) ? asJson(out.get(rel)) : undefined;
      if (!out.has(rel) || !isObj(c) || !isObj(b)) { if (!out.has(rel) || !isObj(c)) { out.set(rel, Buffer.from(te.encode(raw))); added++; } continue; }
      const m = PROBE_FILE.test(n) ? mergeProbe(b, c) : mergeGuesses(b, c);
      if (m) { out.set(rel, toBytes(m)); merged++; }
    }
    if (added || merged) rep.tightened.push(`Guard: the alarms for apps trying many numbers keep every count and hold made since the backup (${plural(added + merged, 'count file')}).`);
  }

  // The sorting decisions: merged right after the files are written (sentinel/state.ts tightenDecisionsFrom).
  let decisions: SentinelState | null = null;
  if (cur) {
    try {
      const st = loadState(cur);
      if (st.damaged) rep.mayLoosen.push(`Sorting decisions: those of the Shrugbit you use now are damaged (${st.damaged}), so a "keep private" made there since the backup is not known to the restored vault. Check the lines you keep private.`);
      else decisions = st.state;
    } catch (e) {
      rep.mayLoosen.push(`Sorting decisions: those of the Shrugbit you use now could not be read (${(e as Error).message}), so a "keep private" made there since the backup is not known to the restored vault. Check the lines you keep private.`);
    }
  }

  if (mode === 'locked') {
    rep.mayLoosen.push('The Shrugbit you use now is locked, so this restore could not compare: closed areas, "keep private" lines, Iron Chest items and other stops made there since the backup are not in the restored vault. Unlock it and restore again to keep them, or check each one.');
  }
  return { files: out, report: rep, decisions, last: ['grants.json', 'connect/oauth.json'].filter(p => out.has(p)) };
}

/** The report as lines for a person: what came back paused or ended, what was kept stricter, and anything that may be looser. */
export function reportLines(r: StrictReport): string[] {
  const lines: string[] = [];
  if (r.paused.length) lines.push(`${plural(r.paused.length, 'connection')} ${r.paused.length === 1 ? 'comes' : 'come'} back paused: ${r.paused.join(', ')}. Each waits for you to resume it on the Apps page (or "shrugbit resume <id>" with SHRUGBIT_HOME set to the restored folder).`);
  lines.push(...r.tightened);
  for (const m of r.mayLoosen) lines.push(`Check: ${m}`);
  return lines;
}
