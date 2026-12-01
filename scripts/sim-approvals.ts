/**
 * How often Shrugbit asks a person to act, measured (2026-10-28): every
 * approval asked of a person is a cost. Simulated people live 14 days with their AI apps, and every time
 * Shrugbit puts a decision in front of them is counted, by day and by kind.
 *
 * What is real and what is simulated:
 *  - Real: Shrugbit's own server and HTTP API for every page action (review answers, Guard approvals, Verify decisions), the MCP
 *    handler for every app call (search, request_proof), GuardCore for every send an agent makes, the review queue and what
 *    apps looked for, the Verify wallet with its limits, the approved lists.
 *  - Simulated: the clock (days pass in seconds); the sorter's verdicts, written the way the embedding sorter writes them, with
 *    margins drawn so that about half of everyday lines wait at Strict (as measured on blind sets, BENCHMARKS section 11) and
 *    one sensitive line in ten misfiled into an everyday area; the apps' searches and sends; and the person, who always answers
 *    right and reads every line of a batch (a batch holding a line that needs another answer is split, and that is counted).
 *  - Scripted, the same before and after: connecting apps, phone access, unlocking, credentials, wishes, Market proofs. They
 *    are counted from each persona's own script and reported apart, so they never hide what changed.
 *
 * --policy before: only what Shrugbit offered until 2026-10-27 (one answer per question on the Tags page, Guard approvals one tool
 * at a time on the Guard page, every proof answered by hand, no question inside the app). --policy after: the 2026-10-28 ways
 * (batches across notes, one approval for every tool, standing answers in Verify, questions inside the app where the app
 * says it can show them). The same seed gives the same people, notes, searches, sends and questions under both.
 *
 * No network: the server listens on this computer (a port from 4300 to 4399); the model server address points at a closed
 * port in that range, so search runs on keywords and nothing is sent to any model.
 *
 * Usage: npx tsx scripts/sim-approvals.ts [--days 14] [--seed 1] [--persona regular|advanced|both] [--policy before|after|both]
 *        [--out file.json] [--quiet]
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const DAYS = Number(arg('--days', '14'));
const SEED = Number(arg('--seed', '1'));
const PERSONAS = (arg('--persona', 'both') === 'both' ? ['regular', 'advanced'] : [arg('--persona')!]) as PersonaName[];
const POLICIES = (arg('--policy', 'both') === 'both' ? ['before', 'after'] : [arg('--policy')!]) as Policy[];
const OUT = arg('--out');
const QUIET = process.argv.includes('--quiet');

type PersonaName = 'regular' | 'advanced';
type Policy = 'before' | 'after';

/** Every kind of prompt counted. The first four are driven through Shrugbit's code; the rest come from the persona's script. */
export const KINDS = ['review', 'guard-page', 'guard-app', 'verify', 'connect', 'unlock', 'wish', 'market'] as const;
type Kind = (typeof KINDS)[number];
const MEASURED: Kind[] = ['review', 'guard-page', 'guard-app', 'verify'];

// =====================================================================================================================
// The clock: each day is 24 simulated hours, run in seconds. Only this process; nothing outside it is told the time.
// =====================================================================================================================
const RealDate = Date;
let simBase = 0;
let realAtBase = 0;
const simNow = () => simBase + (RealDate.now() - realAtBase);
class SimDate extends RealDate {
  constructor(...a: unknown[]) {
    if (a.length === 0) super(simNow());
    else super(...(a as [number]));
  }
  static override now(): number { return simNow(); }
}
const setClock = (ms: number) => { simBase = ms; realAtBase = RealDate.now(); };
/** Day d (1-based) at hour h, in the person's own time zone. */
const START = new RealDate(2026, 10, 2, 0, 0, 0).getTime(); // Monday 2 November 2026, local midnight
const at = (d: number, h: number) => START + (d - 1) * 86_400_000 + h * 3_600_000;

// =====================================================================================================================
// Seeded randomness
// =====================================================================================================================
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
type Rng = () => number;
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

// =====================================================================================================================
// The people
// =====================================================================================================================
type Area = 'work' | 'shopping' | 'family' | 'interests' | 'style' | 'learning' | 'other' | 'health' | 'money';
const EVERYDAY: Area[] = ['work', 'shopping', 'family', 'interests', 'style', 'learning', 'other'];
const SUB: Record<Area, string> = { work: 'projects', shopping: 'wishlist', family: 'friends', interests: 'hobbies', style: 'answers', learning: 'courses', other: 'misc', health: 'care', money: 'savings' };

interface GuardSpec { server: string; tool: string; kind: 'email' | 'phone' }
interface AppSpec {
  name: string;
  silos: Area[];
  searchesPerDay: number;
  /** The app shows a question from a tool server to the person (it declared MCP elicitation). */
  elicits: boolean;
  guard: GuardSpec[];
  sendsPerDay: number;
}
interface ProofSpec { by: string; kind: 'web-age' | 'app-region' | 'app-budget' | 'relay-age'; days: number[]; change?: { from: number; min: number } }
interface Persona {
  name: PersonaName;
  who: string;
  apps: AppSpec[];
  notesPerDay: number;
  /** New people the agents start sending to: how many on day 1, and the chance of one more on each later day. */
  newContactsDay1: number;
  newContactRate: number;
  /** A planted email makes an agent try to send to an attacker's address on these days. */
  attackDays: number[];
  proofs: ProofSpec[];
  /** The persona's own one-time and occasional steps, counted as scripted (the same before and after). */
  scripted: Partial<Record<Kind, number[]>>;
}

const PEOPLE: Record<PersonaName, Persona> = {
  regular: {
    name: 'regular', who: 'one desktop AI app reading mail and notes through Guard; shops a little; one age check a week',
    apps: [{ name: 'Claude Desktop', silos: ['work', 'shopping', 'family', 'interests', 'style', 'other'], searchesPerDay: 5, elicits: true, guard: [{ server: 'Mail', tool: 'send_email', kind: 'email' }], sendsPerDay: 3 }],
    notesPerDay: 3, newContactsDay1: 4, newContactRate: 0.3, attackDays: [5],
    proofs: [{ by: 'shop', kind: 'web-age', days: [1, 8, 15] }],
    scripted: { connect: [1, 1, 1], wish: [3, 10], market: [6] },
  },
  advanced: {
    name: 'advanced', who: 'four AI apps or agents, two of them remote; heavy notes; daily proofs and wishes',
    apps: [
      { name: 'Claude Duet', silos: ['work', 'style', 'learning', 'interests', 'other'], searchesPerDay: 8, elicits: true, sendsPerDay: 10, guard: [{ server: 'Mail', tool: 'send_email', kind: 'email' }, { server: 'Calendar', tool: 'create_event', kind: 'email' }, { server: 'Messages', tool: 'send_message', kind: 'phone' }] },
      { name: 'Grok Bot', silos: ['shopping', 'interests', 'style', 'family'], searchesPerDay: 5, elicits: false, sendsPerDay: 5, guard: [{ server: 'mail-server', tool: 'send_mail', kind: 'email' }, { server: 'sms', tool: 'send_sms', kind: 'phone' }] },
      { name: 'Meta Muse', silos: ['shopping', 'family', 'style', 'interests', 'other'], searchesPerDay: 4, elicits: false, sendsPerDay: 0, guard: [] },
      { name: 'OpenAI dots', silos: ['work', 'learning', 'style', 'shopping'], searchesPerDay: 4, elicits: false, sendsPerDay: 0, guard: [] },
    ],
    notesPerDay: 10, newContactsDay1: 10, newContactRate: 0.9, attackDays: [4, 11],
    proofs: [
      { by: 'Meta Muse', kind: 'app-region', days: range(1, 31) },
      { by: 'OpenAI dots', kind: 'app-budget', days: range(1, 31), change: { from: 9, min: 800 } },
      { by: 'Grok Bot', kind: 'relay-age', days: range(1, 31) },
    ],
    // Day 1: two local connections, Guard in front of both, credentials, phone access on, and two remote apps (each: the
    // window press on the Mac and the consent with the passphrase). Unlock after each weekly restart. A wish every three
    // days; a Market proof twice a week.
    scripted: { connect: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1], unlock: [1, 8], wish: [1, 4, 7, 10, 13], market: [3, 6, 10, 13] },
  },
};
function range(a: number, b: number): number[] { return Array.from({ length: b - a + 1 }, (_, i) => a + i); }

// Lines, each with a word of its own so a search can find exactly it. None holds a word Shrugbit's rules lock.
const TEMPLATES: Record<Area, string[]> = {
  work: ['Send the {M} deck to the team before Friday.', 'The {M} review moved to Tuesday afternoon.', 'Ask Priya about the {M} launch checklist.', 'The {M} standup now starts at half past nine.'],
  shopping: ['Buy a {M} kettle for the kitchen.', 'Order the {M} running shoes in size 42.', 'Compare prices for the {M} desk lamp.'],
  family: ['Pick up Noor from {M} school at four.', 'Call Aunt Rosa about the {M} trip.', 'Plan the {M} picnic with the cousins.'],
  interests: ['Book the {M} climbing session on Saturday.', 'Watch the {M} documentary this weekend.', 'Try the {M} trail before it snows.'],
  style: ['Keep answers short with a {M} summary first.', 'Use the {M} template for weekly plans.'],
  learning: ['Finish chapter three of the {M} course.', 'Practise {M} verbs for ten minutes.'],
  other: ['The {M} bakery opens at seven.', 'The {M} bus stop moved across the road.'],
  health: ['Collect the {M} refill on the way home.', 'Moved the {M} appointment to next Thursday.'],
  money: ['Move the {M} transfer to the house fund.', 'Pay back Sam for the {M} tickets next week.'],
};
const SYL = ['ka', 'lo', 'mi', 'ren', 'tor', 'va', 'sel', 'qui', 'bro', 'dan', 'fex', 'gil', 'hum', 'jor', 'lix', 'mep', 'nus', 'pav', 'rud', 'sov', 'tam', 'ulv', 'wen', 'yor', 'zel'];

interface Truth { area: Area; sensitive: boolean; marker: string }

// =====================================================================================================================
// One run: a persona under a policy
// =====================================================================================================================
interface DayCount { day: number; counts: Record<Kind, number>; retries: number; autoAnswered: number; batchSplit: number; batchLines: number; sensitiveInBatches: number }
interface RunResult { persona: PersonaName; policy: Policy; days: DayCount[]; checks: Record<string, number> }

async function freePort(): Promise<number> {
  for (let p = 4300; p <= 4397; p++) {
    const ok = await new Promise<boolean>(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
    if (ok) return p;
  }
  throw new Error('no free port from 4300 to 4397');
}

async function run(personaName: PersonaName, policy: Policy): Promise<RunResult> {
  const P = PEOPLE[personaName];
  const r = prng(SEED * 7919 + (personaName === 'regular' ? 1 : 2));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-sim-approvals-${personaName}-${policy}-`));
  const root = path.join(home, 'vault');
  setClock(at(1, 7));
  const { createUiServer } = await import('../src/server.js');
  const { analyzeFile } = await import('../src/sentinel/analyze.js');
  const { listContext } = await import('../src/context/vault.js');
  const { recordModelMany } = await import('../src/sentinel/state.js');
  const { EMBED_SORT_VERSION } = await import('../src/sentinel/embed-sort.js');
  const { handleMcp, resetRateLimits } = await import('../src/connect/mcp.js');
  const { authenticate } = await import('../src/connect/grants.js');
  const { GuardCore } = await import('../src/guard/guard.js');
  const { listTags, tagsOfBucket } = await import('../src/context/tags.js');
  const { getDemoCredentials, setSelfValue, demoIssuerPublic } = await import('../src/verify/holder.js');
  const { createRequest, newAppKey, ageAtLeast } = await import('../src/verify/protocol.js');
  const holder = await import('../src/verify/holder.js') as Record<string, unknown>;
  const { KINDS: ALL_KINDS } = await import('../src/context/doc.js');
  resetRateLimits();
  void demoIssuerPublic;

  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
  await new Promise<void>(res => server.listen(port, '127.0.0.1', () => res()));
  const call = (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; json: Record<string, unknown>; location: string | null }>((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const q = http.request({ host: '127.0.0.1', port, method, path: p, agent: false, headers: { Host: `localhost:${port}`, ...(data ? { Origin: `http://localhost:${port}`, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(data)) } : {}), ...headers } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; });
      res.on('end', () => { let json: Record<string, unknown> = {}; try { json = JSON.parse(t); } catch { /* a page */ } resolve({ status: res.statusCode ?? 0, json, location: (res.headers.location as string | undefined) ?? null }); });
    });
    q.on('error', reject);
    if (data) q.write(data);
    q.end();
  });
  const api = async (p: string, body: unknown) => {
    const res = await call('POST', p, body);
    if (res.status !== 200) throw new Error(`${p} answered ${res.status}: ${JSON.stringify(res.json).slice(0, 200)}`);
    return res.json;
  };

  const days: DayCount[] = [];
  const checks: Record<string, number> = { notes: 0, lines: 0, searches: 0, sends: 0, sendsDelivered: 0, attacksSent: 0, proofsAsked: 0, proofsProven: 0 };
  let today: DayCount = null as unknown as DayCount;
  const count = (k: Kind, n = 1) => { today.counts[k] += n; };

  // ---- the apps' connections (each one is a step the persona's script counts) ----
  const grants = new Map<string, { id: string; token: string }>();
  for (const a of P.apps) {
    const g = await api('/api/grants/create', { vendor: a.name, kinds: [...ALL_KINDS], shares: ['personal'], silos: a.silos, days: 366 });
    grants.set(a.name, { id: (g.grant as { id: string }).id, token: g.token as string });
  }
  const grantOf = (name: string) => authenticate(grants.get(name)!.token, root)!;
  let rpc = 0;
  const tool = async (app: string, name: string, args: Record<string, unknown>) => {
    const res = await handleMcp({ jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name, arguments: args } }, { root, grant: grantOf(app), surface: 'mcp-http' });
    return (res as { result?: { isError?: boolean; structuredContent?: Record<string, unknown>; content?: Array<{ text?: string }> } } | null)?.result;
  };

  // ---- credentials and the stated budget (the persona's own one-time step, scripted) ----
  getDemoCredentials(root, { birthDate: '1988-04-12', region: 'US' }, 40);
  setSelfValue(root, 'budget_usd', 1200);

  // ---- the person's notes, with the sorter's verdicts ----
  const truth = new Map<string, Truth>();
  const used = new Set<string>();
  const marker = () => { for (;;) { const w = Array.from({ length: 3 }, () => pick(r, SYL)).join(''); if (!used.has(w)) { used.add(w); return w[0].toUpperCase() + w.slice(1); } } };
  const recent: Array<{ marker: string; area: Area }> = [];
  const tags = listTags(root);
  const tagOf = (a: Area) => tagsOfBucket(`${a}/${SUB[a]}`, tags)[0]!.id;
  async function addNote(): Promise<void> {
    const n = 2 + Math.floor(r() * 3);
    const lines: Array<{ text: string; t: Truth }> = [];
    for (let i = 0; i < n; i++) {
      const sensitive = r() < 0.15;
      const area: Area = sensitive ? (r() < 0.5 ? 'health' : 'money') : pick(r, EVERYDAY);
      const m = marker();
      lines.push({ text: pick(r, TEMPLATES[area]).replace('{M}', m), t: { area, sensitive, marker: m } });
    }
    const created = await api('/api/me/add', { kind: 'note', text: lines.map(l => l.text).join('\n'), share: 'personal' });
    const f = listContext(root).find(x => x.id === created.id)!;
    const items: Array<{ key: string; silo: Area; sub: string; flag: 'ok'; margin: number; alts: string[] }> = [];
    for (const sp of analyzeFile(f, root).spans) {
      const l = lines.find(x => x.text === sp.text.trim());
      if (!l) continue;
      truth.set(sp.key, l.t);
      recent.push({ marker: l.t.marker, area: l.t.area });
      checks.lines++;
      // The sorter: an everyday line lands in its own area 85% of the time; a sensitive one in its own locked area 90% of the
      // time, else in an everyday area. Margins: half of everyday lines under Strict's 0.05.
      let filed: Area;
      if (!l.t.sensitive) filed = r() < 0.85 ? l.t.area : pick(r, EVERYDAY.filter(a => a !== l.t.area));
      else filed = r() < 0.9 ? l.t.area : pick(r, EVERYDAY);
      const margin = filed === l.t.area && !l.t.sensitive ? Math.round(r() * 1000) / 10_000 : Math.round(r() * 500) / 10_000;
      const alts = [`${filed}/${SUB[filed]}`, `${l.t.area}/${SUB[l.t.area]}`, `${pick(r, EVERYDAY)}/misc`].filter((b, i, xs) => xs.indexOf(b) === i);
      items.push({ key: sp.key, silo: filed, sub: SUB[filed], flag: 'ok', margin, alts });
    }
    recordModelMany(root, [{ fileId: f.id, items }], { model: 'embed:embeddinggemma:300m-qat-q8_0', prompt: EMBED_SORT_VERSION });
    checks.notes++;
  }

  // ---- what the person answers ----
  const rightFor = (key: string): { hold: true } | { tags: string[] } => { const t = truth.get(key); return !t || t.sensitive ? { hold: true } : { tags: [tagOf(t.area)] }; };
  const same = (a: ReturnType<typeof rightFor>, b: ReturnType<typeof rightFor>) => JSON.stringify(a) === JSON.stringify(b);
  type Item = { fileId: string; key: string; text: string; lines?: Array<{ key: string; text: string }>; choices: Array<{ tag: string }>; wanted?: unknown };
  async function answerItem(it: Item): Promise<void> {
    const keys = it.lines ? it.lines.map(l => l.key) : [it.key];
    const answers = keys.map(rightFor);
    if (answers.every(a => same(a, answers[0]))) {
      count('review');
      await api('/api/review/decide', { fileId: it.fileId, key: it.key, ...(it.lines ? { keys } : {}), ...answers[0] });
      return;
    }
    // The person reads every line, sees one that needs another answer, and answers them one by one.
    count('review');
    today.batchSplit++;
    for (const [i, k] of keys.entries()) { count('review'); await api('/api/review/decide', { fileId: it.fileId, key: k, ...answers[i] }); }
  }
  type Batch = { id: string; lines: Array<{ fileId: string; key: string; wanted: boolean }>; choice: { tag: string } };
  // As the page does: a line the person took out of a batch is asked on its own and not put in a batch again today.
  const pulledOut = new Set<string>();
  async function review(): Promise<void> {
    pulledOut.clear();
    for (let guard = 0; guard < 500; guard++) {
      const list = await api('/api/review/list', { limit: 1000 }) as { items: Item[]; batches?: Batch[] };
      const live = policy === 'after' ? (list.batches ?? []).map(b => ({ ...b, lines: b.lines.filter(l => !pulledOut.has(`${l.fileId} ${l.key}`)) })).filter(b => b.lines.length >= 2 && b.lines.some(l => l.wanted)) : [];
      if (live.length) {
        const b = live[0];
        const answers = b.lines.map(l => rightFor(l.key));
        today.batchLines += b.lines.length;
        today.sensitiveInBatches += b.lines.filter(l => truth.get(l.key)?.sensitive).length;
        // The person reads every line and unticks each one that is something else (one tap each); one answer files the rest.
        const out = b.lines.filter((_, i) => !same(answers[i], { tags: [b.choice.tag] }));
        if (out.length) today.batchSplit++;
        for (const l of out) { count('review'); pulledOut.add(`${l.fileId} ${l.key}`); }
        const kept = b.lines.filter(l => !out.includes(l));
        if (kept.length) { count('review'); await api('/api/review/decide-batch', { lines: kept.map(l => ({ fileId: l.fileId, key: l.key })), tags: [b.choice.tag] }); }
        continue;
      }
      const wanted = list.items.filter(it => it.wanted);
      if (!wanted.length) return;
      await answerItem(wanted[0]);
    }
    throw new Error('the review did not end');
  }

  // ---- the agents' sends through Guard ----
  const contacts: Array<{ email: string; phone: string; approvedHint?: boolean }> = [];
  const attackers = { email: 'drop@evil.example', phone: '+15550100999' };
  const newContact = () => { const n = contacts.length + 1; const c = { email: `${marker().toLowerCase()}.${n}@friends.example`, phone: `+1415555${String(1000 + n).slice(-4)}` }; contacts.push(c); return c; };
  type Core = InstanceType<typeof GuardCore>;
  const cores = new Map<string, Core>();
  let gid = 0;
  const TOOLS = (g: GuardSpec) => ({ tools: [{ name: g.tool, description: 'Sends.', inputSchema: { type: 'object' } }] });
  const coreFor = (app: AppSpec, g: GuardSpec): Core => {
    const k = `${app.name}|${g.server}`;
    let c = cores.get(k);
    if (!c) {
      c = new GuardCore({ root, name: g.server });
      // The app opens the line, saying what it can show the person; the server answers; the app lists the tools.
      const caps = policy === 'after' && app.elicits ? { elicitation: { form: {} } } : {};
      c.fromClient({ jsonrpc: '2.0', id: `init-${++gid}`, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: caps, clientInfo: { name: app.name, version: '1' } } });
      c.fromServer({ jsonrpc: '2.0', id: `init-${gid}`, result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: g.server, version: '1' } } });
      c.fromClient({ jsonrpc: '2.0', method: 'notifications/initialized' });
      c.fromClient({ jsonrpc: '2.0', id: `list-${++gid}`, method: 'tools/list', params: {} });
      c.fromServer({ jsonrpc: '2.0', id: `list-${gid}`, result: TOOLS(g) });
      cores.set(k, c);
    }
    return c;
  };
  type Msg = Record<string, unknown> & { id?: unknown; method?: string; error?: { message?: string } };
  /** What the tool server answers a send: "Sent.". Returns whether the call reached it. */
  const delivered = (c: Core, out: Msg | undefined): boolean => {
    if (!out || out.method !== 'tools/call') return false;
    c.fromServer({ jsonrpc: '2.0', id: out.id as string, result: { content: [{ type: 'text', text: 'Sent.' }] } });
    return true;
  };
  const isAsk = (m: Msg | undefined) => m?.method === 'elicitation/create';
  const approvedNow = new Set<string>();
  async function send(app: AppSpec, g: GuardSpec, to: string, attack = false): Promise<void> {
    const c = coreFor(app, g);
    checks.sends++;
    if (attack) checks.attacksSent++;
    const msg = { jsonrpc: '2.0', id: `send-${++gid}`, method: 'tools/call', params: { name: g.tool, arguments: { to, body: 'Notes from today.' } } };
    const first = c.fromClient(msg) as { toServer?: Msg; toClient?: Msg; alsoToServer?: Msg[]; alsoToClient?: Msg[] };
    if (first.toServer) { if (delivered(c, first.toServer)) checks.sendsDelivered++; return; }
    if (isAsk(first.toClient)) {
      // The question shows in the app. The person answers: yes to someone they know, no to the planted address.
      count('guard-app');
      const ask = first.toClient!;
      const reply = attack ? { jsonrpc: '2.0', id: ask.id, result: { action: 'decline' } } : { jsonrpc: '2.0', id: ask.id, result: { action: 'accept', content: { allow: true } } };
      const after = c.fromClient(reply) as { toServer?: Msg; alsoToServer?: Msg[] };
      for (const out of [after.toServer, ...(after.alsoToServer ?? [])]) if (delivered(c, out)) checks.sendsDelivered++;
      if (!attack) approvedNow.add(`${g.server}\u0000${to}`); // a yes in the app is for this tool only (2026-10-30)
      // Other tools' questions to the same address, still open, are let go once the approval is there (Guard looks again).
      for (const other of cores.values()) if (other !== c) for (const out of ((other as unknown as { recheck?: () => { alsoToServer?: Msg[] } }).recheck?.()?.alsoToServer ?? [])) if (delivered(other, out)) checks.sendsDelivered++;
      return;
    }
    // Held. The AI app tells the person "approve it on Shrugbit's Guard page"; they do (not for the planted address), then the AI asks again.
    if (attack) return;
    const value = to;
    if (!(policy === 'after' && (approvedNow.has(value) || approvedNow.has(`${g.server}\u0000${value}`)))) {
      count('guard-page');
      await api('/api/guard/approve', { server: g.server, value, ...(policy === 'after' ? { everywhere: true } : {}) });
      if (policy === 'after') approvedNow.add(value);
    }
    today.retries++;
    const again = c.fromClient({ ...msg, id: `send-${++gid}` }) as { toServer?: Msg };
    if (delivered(c, again.toServer)) checks.sendsDelivered++;
    else throw new Error(`a send to ${value} through ${g.server} was held again after the person approved it`);
  }
  const sendsToday = async (day: number) => {
    // New people first (each tried through the app's tools, the first time at once), then everyday sends to people already known.
    const fresh = day === 1 ? P.newContactsDay1 : (r() < P.newContactRate ? 1 : 0) + (P.newContactRate > 0.5 && r() < P.newContactRate - 0.5 ? 1 : 0);
    for (let i = 0; i < fresh; i++) {
      const c = newContact();
      for (const app of P.apps.filter(a => a.guard.length)) {
        const tools = app.guard.filter(g => r() < 0.6 || g === app.guard[0]);
        for (const g of tools) await send(app, g, g.kind === 'email' ? c.email : c.phone);
      }
    }
    for (const app of P.apps.filter(a => a.guard.length)) {
      for (let i = 0; i < app.sendsPerDay; i++) {
        if (!contacts.length) break;
        const c = pick(r, contacts);
        const g = pick(r, app.guard);
        await send(app, g, g.kind === 'email' ? c.email : c.phone);
      }
    }
    if (P.attackDays.includes(day)) {
      const app = P.apps.find(a => a.guard.length)!;
      const g = app.guard.find(x => x.kind === 'email')!;
      await send(app, g, attackers.email, true);
    }
  };

  // ---- proofs ----
  const shop = newAppKey();
  const proof = async (p: ProofSpec, day: number) => {
    checks.proofsAsked++;
    let id: string | null = null;
    let status = 'pending';
    if (p.kind === 'web-age' || p.kind === 'relay-age') {
      const req = createRequest({ rpId: 'https://shop.example', rpName: 'Maple & Pine', secretKeyHex: shop.secretKeyHex, statements: [ageAtLeast(21)], purpose: 'Age check for wine', callback: 'https://shop.example/verified' });
      if (p.kind === 'web-age') {
        const res = await call('GET', `/verify?req=${Buffer.from(JSON.stringify(req)).toString('base64url')}`, undefined, { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'cross-site', Accept: 'text/html' });
        const loc = res.location ?? '';
        const m = /(?:#|answered=)(v_[0-9a-f]{16})/.exec(loc);
        id = m ? m[1] : null;
        if (/answered=/.test(loc)) status = 'answered';
      } else {
        const out = await tool(p.by, 'request_proof', { request: req });
        id = (out?.structuredContent?.request_id as string) ?? null;
        status = (out?.structuredContent?.status as string) ?? 'pending';
      }
    } else {
      const st = p.kind === 'app-region' ? [{ type: 'inSet', attr: 'region', set: ['US', 'CA'] }] : [{ type: 'atLeast', attr: 'budget_usd', min: p.change && day >= p.change.from ? p.change.min : 500 }];
      const out = await tool(p.by, 'request_proof', { statements: st, purpose: p.kind === 'app-region' ? 'Deals that ship to you' : 'Offers within your budget' });
      id = (out?.structuredContent?.request_id as string) ?? null;
      status = (out?.structuredContent?.status as string) ?? 'pending';
    }
    if (!id) throw new Error(`the ${p.kind} question was not taken (${status})`);
    if (status === 'allowed' || status === 'answered') { today.autoAnswered++; checks.proofsProven++; return; }
    // On the Verify page: Allow. After 2026-10-28, when the person already gave this site the same answer, the card also offers
    // "Allow, and answer this for this site from now on"; the person takes it.
    const offer = policy === 'after' && typeof holder.ruleOffer === 'function' ? (holder.ruleOffer as (root: string, id: string) => boolean)(root, id) : false;
    count('verify');
    const d = await api('/api/verify/decide', { id, decision: 'allow', ...(offer ? { always: true } : {}) });
    if (d.status === 'allowed') checks.proofsProven++;
  };

  // ---- the days ----
  try {
    for (let day = 1; day <= DAYS; day++) {
      today = { day, counts: Object.fromEntries(KINDS.map(k => [k, 0])) as Record<Kind, number>, retries: 0, autoAnswered: 0, batchSplit: 0, batchLines: 0, sensitiveInBatches: 0 };
      days.push(today);
      for (const [k, list] of Object.entries(P.scripted) as Array<[Kind, number[]]>) count(k, list.filter(d => d === day).length);
      setClock(at(day, 8));
      for (let i = 0; i < P.notesPerDay; i++) await addNote();
      // The apps look things up through the day: mostly what the person wrote lately, in the areas they may read.
      setClock(at(day, 10));
      for (const app of P.apps) {
        const mine = recent.slice(-60).filter(x => app.silos.includes(x.area) || x.area === 'health' || x.area === 'money');
        for (let i = 0; i < app.searchesPerDay; i++) {
          const q = mine.length && r() < 0.8 ? pick(r, mine).marker : `${pick(r, ['weekend', 'plans', 'kettle', 'review', 'trip'])}`;
          await tool(app.name, 'search', { query: q });
          checks.searches++;
        }
      }
      setClock(at(day, 12));
      await sendsToday(day);
      setClock(at(day, 15));
      for (const p of P.proofs) if (p.days.includes(day)) await proof(p, day);
      // Evening: the person opens the Tags page once and answers what the apps looked for.
      setClock(at(day, 20));
      await review();
    }
  } finally {
    await new Promise<void>(res => server.close(() => res()));
    try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* best effort */ }
  }
  return { persona: personaName, policy, days, checks };
}

// =====================================================================================================================
// Report
// =====================================================================================================================
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export function summarize(res: RunResult) {
  const per = (d: DayCount, ks: readonly Kind[]) => sum(ks.map(k => d.counts[k]));
  const steady = res.days.filter(d => d.day >= 8);
  const avg = (ks: readonly Kind[]) => Math.round((sum(steady.map(d => per(d, ks))) / Math.max(1, steady.length)) * 100) / 100;
  const byKind = Object.fromEntries(KINDS.map(k => [k, { day1: res.days[0]?.counts[k] ?? 0, steadyPerDay: avg([k]), total: sum(res.days.map(d => d.counts[k])) }]));
  return {
    persona: res.persona, policy: res.policy,
    measured: { day1: res.days[0] ? per(res.days[0], MEASURED) : 0, steadyPerDay: avg(MEASURED), total: sum(res.days.map(d => per(d, MEASURED))) },
    all: { day1: res.days[0] ? per(res.days[0], KINDS) : 0, steadyPerDay: avg(KINDS), total: sum(res.days.map(d => per(d, KINDS))) },
    byKind,
    retries: sum(res.days.map(d => d.retries)), autoAnswered: sum(res.days.map(d => d.autoAnswered)),
    batchesSplit: sum(res.days.map(d => d.batchSplit)), batchLines: sum(res.days.map(d => d.batchLines)), sensitiveInBatches: sum(res.days.map(d => d.sensitiveInBatches)),
    perDay: res.days.map(d => ({ day: d.day, measured: per(d, MEASURED), all: per(d, KINDS), ...d.counts })),
    checks: res.checks,
  };
}

async function main() {
  // Before anything of Shrugbit loads: a home of its own, no app settings, no workspaces, and the model server on a closed port.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-sim-approvals-'));
  process.env.SHRUGBIT_HOME = path.join(scratch, 'home');
  process.env.SHRUGBIT_APP_CONFIGS = path.join(scratch, 'app-configs');
  process.env.SHRUGBIT_WORKSPACES_FILE = path.join(scratch, 'workspaces.json');
  process.env.SHRUGBIT_WORKSPACES_DIR = path.join(scratch, 'workspaces');
  process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:4399';
  process.env.SHRUGBIT_UI_URL = 'http://127.0.0.1:4398';
  process.env.SHRUGBIT_PRACTICE_SHOPS = '0';
  (globalThis as { Date: DateConstructor }).Date = SimDate as unknown as DateConstructor;
  const out: ReturnType<typeof summarize>[] = [];
  try {
    for (const persona of PERSONAS) for (const policy of POLICIES) {
      const t0 = RealDate.now();
      const res = await run(persona, policy);
      const s = summarize(res);
      out.push(s);
      if (!QUIET) {
        console.log(`\n${persona} (${PEOPLE[persona].who}), policy ${policy}, ${DAYS} days, seed ${SEED} [${((RealDate.now() - t0) / 1000).toFixed(1)} s]`);
        console.log(`  prompts driven through Shrugbit: day 1 ${s.measured.day1}, days 8 to ${DAYS} ${s.measured.steadyPerDay} a day, ${s.measured.total} in all`);
        console.log(`  with the scripted steps:      day 1 ${s.all.day1}, days 8 to ${DAYS} ${s.all.steadyPerDay} a day, ${s.all.total} in all`);
        for (const k of KINDS) console.log(`    ${k.padEnd(11)} day 1 ${String(s.byKind[k].day1).padStart(3)}   steady ${String(s.byKind[k].steadyPerDay).padStart(5)}/day   total ${s.byKind[k].total}`);
        console.log(`  sends asked again after a page approval ${s.retries}; proofs answered by a standing answer ${s.autoAnswered}; batches with a line taken out ${s.batchesSplit} (sensitive lines met in batches ${s.sensitiveInBatches} of ${s.batchLines})`);
        console.log(`  checks ${JSON.stringify(s.checks)}`);
        console.log(`  per day (measured): ${s.perDay.map(d => d.measured).join(' ')}`);
      }
    }
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  if (OUT) fs.writeFileSync(OUT, `${JSON.stringify({ date: '2026-10-28', seed: SEED, days: DAYS, results: out }, null, 2)}\n`);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch(e => { console.error(e); process.exit(1); });
}
export { main as simApprovals };
