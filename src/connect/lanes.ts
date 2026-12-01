/**
 * Lanes (2026-10-28): one connection per thread of a person's AI agent.
 *
 * Personal agents now keep several threads: Meta Muse has a main conversation and side chats with their own memory,
 * OpenAI dots carries context across ChatGPT, Slack and Teams, Claude Duet checks connected accounts every few hours,
 * and xAI Grok Bot allows up to 50 bots per account. A person's shopping thread must never receive their work, health or
 * money notes, and an instruction planted on a store's page that reaches the shopping thread must not be able to pull
 * work notes. A lane is a connection that belongs to an agent and has a purpose: Shopping, Work, Health coach, Travel,
 * Money, Family, Companion or General.
 *
 * Hard lanes: each lane has its own address, `/mcp/lane/<id>`, and its own key (a Share-tab token, or an OAuth token
 * bound to that address by RFC 8707). A key used at another lane's address, or at `/mcp`, is refused. The key decides.
 *
 * Soft lanes: several lanes on one connection, for side chats that share one connector. A call names its lane; a call
 * that names none gets only what all the connection's lanes share; a session stays in the first lane it names. Soft lanes
 * rely on the agent naming the lane honestly: they stop accidental bleed and a hijacked session switching lanes, not an
 * agent that is itself compromised (it could open a new session per lane). Hard lanes are enforced by the key.
 *
 * Templates follow the rule that runs through Shrugbit: code may only tighten. A lane never reads beyond its template's
 * areas (its ceiling, enforced in `grantSilos` whatever the connection file says); the locked areas a lane is for
 * (Health for the Health coach, Money for Money) stay closed until the person opens them for that lane; identity and
 * beliefs are never opened by any lane.
 */
import { steadyNow } from '../secure/steady-clock.js';
import { KINDS, type ContextKind, type Share } from '../context/doc.js';
import { SILO_INFO, bucketMatches, type Silo } from '../context/silo.js';
import { base } from '../chest/match.js';
import type { Grant, GrantInput } from './grants.js';

export const LANE_IDS = ['shopping', 'work', 'health', 'travel', 'money', 'family', 'companion', 'general'] as const;
export type LaneId = (typeof LANE_IDS)[number];

export interface LaneTemplate {
  id: LaneId;
  /** As the person reads it: "Shopping", "Health coach". */
  label: string;
  /** One plain sentence: what the lane gets and what it never gets. */
  line: string;
  kinds: ContextKind[];
  shares: Share[];
  /** The areas it reads from the start. Never a locked one. */
  silos: Silo[];
  /** Locked areas this lane is for, closed until the person opens them for it. No other lane may ever read them. */
  mayOpen: Silo[];
  /** A finer rule inside the areas, as silo/sub or silo/*. Absent: every bucket of its areas. */
  buckets?: string[];
  allowAnswers: boolean;
  allowSlice: boolean;
  allowProposals: boolean;
  days: number;
  terms: { noTraining: boolean; noResale: boolean; retentionDays: number };
}

const ALL_KINDS: ContextKind[] = [...KINDS];
const SHARED: Share[] = ['personal', 'public'];
const TERMS = (retentionDays: number) => ({ noTraining: true, noResale: true, retentionDays });

export const LANES: readonly LaneTemplate[] = [
  {
    id: 'shopping', label: 'Shopping',
    line: 'Gets your wish list, budgets for things to buy, brands and tastes. Never gets work, health, money, family or identity.',
    kinds: ALL_KINDS, shares: SHARED, silos: ['shopping', 'style', 'interests'], mayOpen: [],
    buckets: ['shopping/*', 'style/*', 'interests/hobbies', 'interests/media'],
    allowAnswers: false, allowSlice: false, allowProposals: false, days: 30, terms: TERMS(7),
  },
  {
    id: 'work', label: 'Work',
    line: 'Gets your job, projects, meetings, colleagues and how you like answers. Never gets health, money, family, shopping or identity.',
    kinds: ALL_KINDS, shares: SHARED, silos: ['work', 'style', 'learning'], mayOpen: [],
    allowAnswers: false, allowSlice: true, allowProposals: true, days: 90, terms: TERMS(30),
  },
  {
    id: 'health', label: 'Health coach',
    line: 'Gets your health notes only if you open Health for it, plus your hobbies and how you like answers. Never gets work, money, family, shopping or identity.',
    kinds: ALL_KINDS, shares: SHARED, silos: ['style', 'interests'], mayOpen: ['health'],
    buckets: ['health/*', 'style/*', 'interests/hobbies'],
    allowAnswers: false, allowSlice: true, allowProposals: false, days: 30, terms: TERMS(7),
  },
  {
    id: 'travel', label: 'Travel',
    line: 'Gets the places you live in, visit or plan to see, your interests and how you like answers. Never gets ID or passport numbers, health, money, work or family.',
    kinds: ALL_KINDS, shares: SHARED, silos: ['other', 'interests', 'style'], mayOpen: [],
    buckets: ['other/place', 'interests/*', 'style/*'],
    allowAnswers: false, allowSlice: true, allowProposals: false, days: 30, terms: TERMS(7),
  },
  {
    id: 'money', label: 'Money',
    line: 'Gets your income, savings, debts, taxes and spending only if you open Money for it, plus budgets for things to buy. Never gets health, work, family or identity.',
    kinds: ALL_KINDS, shares: SHARED, silos: ['shopping', 'style'], mayOpen: ['money'],
    buckets: ['money/*', 'shopping/budget', 'style/*'],
    allowAnswers: false, allowSlice: false, allowProposals: false, days: 30, terms: TERMS(7),
  },
  {
    id: 'family', label: 'Family',
    line: 'Gets your partner, children, relatives, friends and home life. Never gets work, health, money or identity.',
    kinds: ALL_KINDS, shares: SHARED, silos: ['family', 'style', 'interests'], mayOpen: [],
    buckets: ['family/*', 'style/*', 'interests/hobbies'],
    allowAnswers: false, allowSlice: true, allowProposals: true, days: 90, terms: TERMS(30),
  },
  {
    id: 'companion', label: 'Companion',
    line: 'Gets your interests, what you are learning, your values and how you like to talk. Never gets work, health, money, family, shopping or identity.',
    kinds: ALL_KINDS, shares: SHARED, silos: ['interests', 'style', 'learning', 'other'], mayOpen: [],
    buckets: ['interests/*', 'style/*', 'learning/*', 'other/values', 'other/misc'],
    allowAnswers: false, allowSlice: true, allowProposals: true, days: 90, terms: TERMS(30),
  },
  {
    id: 'general', label: 'General',
    line: 'Gets how you like answers, what you are learning, what you follow and the places you name. Never gets work, health, money, family, shopping or identity.',
    kinds: ALL_KINDS, shares: SHARED, silos: ['style', 'learning', 'interests', 'other'], mayOpen: [],
    allowAnswers: false, allowSlice: true, allowProposals: true, days: 90, terms: TERMS(30),
  },
];

const BY_ID = new Map<string, LaneTemplate>(LANES.map(t => [t.id, t]));

export const isLaneId = (x: unknown): x is LaneId => typeof x === 'string' && BY_ID.has(x);
export function laneTemplate(id: string): LaneTemplate | null { return BY_ID.get(id) ?? null; }
export const laneLabel = (id: string): string => BY_ID.get(id)?.label ?? id;

/** Every area a lane may ever read: its own, and the locked ones it is for once the person opens them. */
export function laneCeiling(id: string): Silo[] {
  const t = BY_ID.get(id);
  return t ? [...t.silos, ...t.mayOpen] : [];
}

// ---------- addresses ----------

/** The lane's own address, beside `/mcp`. */
export const lanePath = (id: LaneId): string => `/mcp/lane/${id}`;
const BY_PATH = new Map<string, LaneId>(LANE_IDS.map(id => [lanePath(id), id]));
/** Every lane address, exactly as a request must name it (the phone door's list, and the MCP server's). */
export const LANE_PATHS: readonly string[] = [...BY_PATH.keys()];

/**
 * The lane a request names, judged on its target exactly as sent: `/mcp/lane/shopping`, or that with a query. Nothing is
 * tidied first, so `/mcp/lane/shopping/../work`, `/mcp/lane/%77ork`, `//mcp/lane/work`, `/mcp/lane/Work` and
 * `/mcp/lane/work/` name no lane. Undefined when the target is not a lane address.
 */
export function laneOfTarget(rawTarget: string): LaneId | undefined {
  const q = rawTarget.indexOf('?');
  return BY_PATH.get(q === -1 ? rawTarget : rawTarget.slice(0, q));
}

/** A lane's OAuth resource (RFC 8707), from the server's `/mcp` resource. */
export const laneResource = (mcpResource: string, id: LaneId): string => `${mcpResource.replace(/\/+$/, '')}/lane/${id}`;

/**
 * Which address of this server an OAuth `resource` names: null for `/mcp`, a lane id for a lane's address, undefined for
 * anything else (another server, or an address that is not one of these). A trailing slash is ignored, as for `/mcp`.
 */
export function laneOfResource(resource: string, mcpResource: string): LaneId | null | undefined {
  const r = resource.replace(/\/+$/, '');
  const base = mcpResource.replace(/\/+$/, '');
  if (r === base) return null;
  for (const id of LANE_IDS) if (r === laneResource(base, id)) return id;
  return undefined;
}

/** The protected-resource document's address for a lane (RFC 9728, path-aware). */
export const laneMetadataPath = (id: LaneId): string => `/.well-known/oauth-protected-resource${lanePath(id)}`;
export const LANE_METADATA_PATHS: readonly string[] = LANE_IDS.map(laneMetadataPath);
export const laneOfMetadataPath = (p: string): LaneId | undefined => LANE_IDS.find(id => laneMetadataPath(id) === p);

// ---------- names ----------

/** An agent's name as Shrugbit shows it: compatibility forms folded, invisible and control characters removed, 1 to 40 characters. */
export function cleanAgentName(raw: string): string {
  const name = raw.normalize('NFKC').replace(/\p{Cf}+/gu, '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  // Which lane a record is about comes from Shrugbit, never from a name: "Muse (Work lane)" reads as "Muse Work" (2026-10-30, red team).
  const words = name.replace(/[()[\]{}]+/g, ' ').split(/\s+/).filter(w => !/^lanes?$/.test(base(w).replace(/[^a-z]/g, '')));
  // Nor does it come from a lane's own name: "Muse - Health coach" on a Shopping lane would read as a Health connection in the log
  // and the Ledger (2026-11-28, slice audit residual). The lane's name is dropped from the agent's name (a name left empty is
  // refused by the callers), and a dash or colon left standing alone goes with it.
  const laneNames = new Set<string>(LANES.flatMap(t => [t.id, t.label.toLowerCase()]));
  const kept = words.filter(w => !laneNames.has(base(w).replace(/[^a-z]/g, '')));
  if (kept.length !== words.length) return kept.join(' ').replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '').replace(/\s[\p{Pd}:]+(?=\s|$)/gu, '').trim().slice(0, 40);
  return words.join(' ').trim().slice(0, 40);
}

/** The connection's name everywhere it is shown (the access log, the Ledger, a proof request): the agent and its lane. */
export const laneVendor = (agent: string, id: LaneId, extra = ''): string => `${agent.slice(0, 40)} (${laneLabel(id)} lane${extra ? `, ${extra}` : ''})`.slice(0, 60);

/**
 * Agents known to pool what they learn across their threads into one memory. A lane limits what each thread receives from
 * Shrugbit; once received, such an agent may carry it to its other threads, so each lane should get only its part.
 */
export const POOLING = /dots|chatgpt|openai/;
export const POOLING_LINE = 'This agent pools what it learns across its threads into one memory, so anything this lane receives may reach its other threads. Give it only what you would give all of them.';
/** Read the way the name looks, with look-alike letters folded and spaces and marks gone: "Open AI", "Chat GPT", "dots_agent". */
export const poolsMemory = (agent: string): boolean => POOLING.test(base(agent).replace(/[^a-z0-9]+/g, ''));

// ---------- scopes ----------

type Scope = Grant['scope'];

/**
 * Two bucket rules at once: a bucket passes only if both pass it. A whole area (`work/*`) survives only when the other side
 * allows the whole area too; otherwise the other side's exact buckets in it are what both allow.
 */
export function intersectBuckets(a: string[] | undefined, b: string[] | undefined): string[] | undefined {
  if (!a) return b ? [...b] : undefined;
  if (!b) return [...a];
  const allows = (rules: string[], r: string) => (r.endsWith('/*') ? rules.includes(r) : rules.some(x => bucketMatches(x, r)));
  return [...new Set([...a, ...b].filter(r => allows(a, r) && allows(b, r)))];
}

/** A scope narrowed to what one lane's template allows. Tags, when the person set them, only narrow further and are kept. */
function narrow(scope: Scope, t: LaneTemplate): Scope {
  const ceiling = new Set(laneCeiling(t.id));
  const buckets = intersectBuckets(scope.buckets, t.buckets);
  return {
    kinds: scope.kinds.filter(k => t.kinds.includes(k)),
    shares: scope.shares.filter(s => t.shares.includes(s)),
    silos: (scope.silos ?? []).filter(s => ceiling.has(s)),
    ...(scope.closed ? { closed: scope.closed } : {}),
    ...(buckets ? { buckets } : {}),
    ...(scope.tags ? { tags: [...scope.tags] } : {}),
  };
}

/**
 * The connection as one call sees it. A hard lane, or a connection without lanes: as stored (a hard lane's areas are held to
 * its ceiling by `grantSilos`). Soft lanes: the named lane's part, or, when no lane is named, only what every lane of the
 * connection allows. A connection with several lanes keeps no notebook (one notebook would carry one thread's notes into
 * another), and a tool is offered in a lane only when the lane's template offers it.
 */
export function laneView(g: Grant, lane: LaneId | null): Grant {
  if (!g.lanes?.length) return g;
  const ids = lane ? [lane] : g.lanes.filter(isLaneId);
  let scope: Scope = { ...g.scope, silos: [...(g.scope.silos ?? [])] };
  // Answers are the person's choice for the whole connection; suggestions only in lanes whose template takes them.
  let proposals = !!g.allowProposals;
  for (const id of ids) {
    const t = BY_ID.get(id);
    // A lane this code does not know reads nothing.
    if (!t) return { ...g, scope: { ...g.scope, silos: [], kinds: [], shares: [] }, allowSlice: false, allowAnswers: false, allowProposals: false };
    scope = narrow(scope, t);
    proposals &&= t.allowProposals;
  }
  if (!ids.length) scope = { ...scope, silos: [], kinds: [], shares: [] };
  return {
    ...g, scope, allowSlice: false, allowProposals: proposals,
    ...(lane ? { lane, vendor: laneVendor(g.agent ?? g.vendor, lane) } : {}),
  };
}

/**
 * The buckets a lane's template allows, whatever the connection file says and whatever tags the person narrowed it by: tags
 * only narrow (2026-10-30, red team: the Money lane read the wish list once narrowed by a tag). Null: no such rule. A lane this
 * code does not know allows nothing.
 */
export function laneBucketCeiling(g: Pick<Grant, 'lane' | 'lanes'>): string[] | null {
  const ids = g.lane ? [g.lane] : g.lanes ?? [];
  if (!ids.length) return null;
  let rule: string[] | undefined;
  for (const id of ids) {
    const t = BY_ID.get(id);
    if (!t) return [];
    rule = intersectBuckets(rule, t.buckets);
  }
  return rule ?? null;
}

/** A lane's starting point for a new connection. `open`: the locked areas the person opened for it (only its own count). */
export function laneInput(id: LaneId, agent: string, o: { open?: Silo[]; vendorExtra?: string } = {}): GrantInput {
  const t = BY_ID.get(id);
  if (!t) throw new Error('unknown lane');
  const name = cleanAgentName(agent);
  if (!name) throw new Error('name the agent, such as Muse');
  const opened = (o.open ?? []).filter(s => t.mayOpen.includes(s));
  return {
    vendor: laneVendor(name, id, o.vendorExtra), agent: name, lane: id,
    kinds: [...t.kinds], shares: [...t.shares], silos: [...t.silos, ...opened], ...(t.buckets ? { buckets: [...t.buckets] } : {}),
    mode: 'read', allowSlice: t.allowSlice, allowAnswers: t.allowAnswers, allowProposals: t.allowProposals, days: t.days,
    terms: { ...t.terms }, preset: `lane:${id}`,
  };
}

/** Several lanes on one connection (soft lanes): the stored scope holds every lane's part; each call gets its own. */
export function softLanesInput(ids: LaneId[], agent: string, o: { open?: Silo[] } = {}): GrantInput {
  const list = [...new Set(ids)];
  if (list.length < 2 || list.length > LANE_IDS.length || list.some(id => !BY_ID.has(id))) throw new Error('choose two or more lanes');
  const name = cleanAgentName(agent);
  if (!name) throw new Error('name the agent, such as Muse');
  const ts = list.map(id => BY_ID.get(id)!);
  const opened = (o.open ?? []).filter(s => ts.some(t => t.mayOpen.includes(s)));
  const buckets = ts.every(t => t.buckets) ? [...new Set(ts.flatMap(t => t.buckets!))] : undefined;
  return {
    vendor: name, agent: name, lanes: list,
    kinds: [...new Set(ts.flatMap(t => t.kinds))], shares: [...new Set(ts.flatMap(t => t.shares))],
    silos: [...new Set([...ts.flatMap(t => t.silos), ...opened])], ...(buckets ? { buckets } : {}),
    mode: 'read', allowSlice: false, allowAnswers: false, allowProposals: ts.some(t => t.allowProposals),
    days: Math.min(...ts.map(t => t.days)), terms: { noTraining: true, noResale: true, retentionDays: Math.min(...ts.map(t => t.terms.retentionDays)) },
    preset: 'lanes',
  };
}

/** For the pages: each template with its locked areas named. */
export function laneChoices(): Array<{ id: LaneId; label: string; line: string; mayOpen: Array<{ silo: Silo; label: string }> }> {
  return LANES.map(t => ({ id: t.id, label: t.label, line: t.line, mayOpen: t.mayOpen.map(s => ({ silo: s, label: SILO_INFO[s].label })) }));
}

// ---------- sessions (soft lanes) ----------

/**
 * One MCP session of a connection with soft lanes: it stays in the first lane a call names. Kept in memory only; after a
 * restart the app is told its session is gone (404) and starts a new one, which starts in no lane.
 */
export class LaneSession {
  lane: LaneId | null = null;
  last = steadyNow();
  constructor(readonly id: string, readonly grantId: string) {}
  /** True when this call may use `lane`: the session's first lane, or its lane already. */
  latch(lane: LaneId): boolean {
    if (this.lane === null) this.lane = lane;
    return this.lane === lane;
  }
}

/**
 * Sessions of soft-lane connections, newest kept: at most `perConnection` for one connection (night audit A-6, 2026-11-27: one app
 * making sessions pushed every other app's out of a shared table; now it can push out only its own least recently used one), at most
 * `max` in all, each forgotten a day after its last use.
 */
export const LANE_SESSIONS_PER_CONNECTION = 50;
export class LaneSessions {
  private m = new Map<string, LaneSession>();
  constructor(private readonly max = 2000, private readonly idleMs = 24 * 3600_000, private readonly now: () => number = steadyNow, private readonly perConnection = LANE_SESSIONS_PER_CONNECTION) {}
  create(id: string, grantId: string): LaneSession {
    const s = new LaneSession(id, grantId);
    s.last = this.now();
    // The map is in order of last use (get moves a used session to the end), so the first one found is this connection's least recently used.
    let own = 0;
    let oldestOwn: string | null = null;
    for (const [k, v] of this.m) if (v.grantId === grantId) { own++; oldestOwn ??= k; }
    if (own >= this.perConnection && oldestOwn !== null) this.m.delete(oldestOwn);
    this.m.set(id, s);
    while (this.m.size > this.max) this.m.delete(this.m.keys().next().value as string);
    return s;
  }
  /** The session, if it is live and belongs to this connection. */
  get(id: string, grantId: string): LaneSession | null {
    const s = this.m.get(id);
    if (!s) return null;
    if (this.now() - s.last > this.idleMs) { this.m.delete(id); return null; }
    if (s.grantId !== grantId) return null;
    s.last = this.now();
    this.m.delete(id);
    this.m.set(id, s);
    return s;
  }
}

export type LaneCall = { grant: Grant } | { refused: string; detail: string };

/**
 * Which part of the connection one tool call may use. `named`: the call's own `lane` argument (undefined when it has none).
 * A connection without lanes ignores the argument, as before lanes existed. A hard lane serves only its own lane. Soft lanes
 * serve the named lane inside a session, latched to the first lane named; without a name, what every lane shares.
 */
export function resolveLane(g: Grant, named: unknown, session: LaneSession | null): LaneCall {
  const hard = g.lane ?? null;
  const soft = g.lanes?.length ? g.lanes : null;
  if (!hard && !soft) return { grant: g };
  if (named === undefined || named === null) return { grant: soft ? laneView(g, null) : g };
  if (!isLaneId(named)) return { refused: 'There is no lane by that name on this connection.', detail: 'unknown lane named' };
  if (hard) {
    if (named === hard) return { grant: g };
    return { refused: `This address is the ${laneLabel(hard)} lane. The ${laneLabel(named)} lane has its own address and its own key.`, detail: `lane ${named} named at the ${hard} lane's address` };
  }
  if (!soft!.includes(named)) return { refused: `This connection has no ${laneLabel(named)} lane.`, detail: `lane ${named} is not one of this connection's lanes` };
  if (!session) return { refused: 'This connection has several lanes, and a lane can be named only inside a session (the app starts one when it connects). Without a lane, a call gets what all the lanes share.', detail: `lane ${named} named outside a session` };
  if (!session.latch(named)) return { refused: `This session is in the ${laneLabel(session.lane!)} lane and cannot switch to ${laneLabel(named)}. Each thread starts its own session.`, detail: `lane switch refused: ${session.lane} to ${named}` };
  return { grant: laneView(g, named) };
}
