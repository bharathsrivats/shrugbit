/**
 * The people simulator's engine: the environment (the model stand-in per person, the demo shops, the demand board, the
 * shared clock), each person's Shrugbit process and browser, the daily routine, and the record every cell is graded into.
 * The scenarios live in scenarios.ts; the stress parts in stress.ts; the command line in scripts/sim-people.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { startFakeOllama, type FakeOllama } from '../../tests/helpers/fake-ollama.js';
import { Browser, NOWHERE, installClock, makeRunDir, pageText, pct, port, realNow, restoreEnv, setClock, simNow, sleep, startServe, uninstallClock, STANDIN_TAILSCALE, type Http, type Served } from './lib.js';
import { guardApp, httpApp, phoneReconnect, phoneSignIn, PhoneAgentAuth, type App, type GuardSpec, type Reply } from './clients.js';
import { World, clean, filler, judge, judged, makePeople, expectedOf, type AppModel, type Area, type Line, type Person } from './people.js';

export const DAY = 86_400_000;
/** Day 4 is Sunday 1 November, when the clocks go back. */
export const START = Date.UTC(2026, 9, 28, 15, 0, 0);
export const dayStart = (d: number) => START + d * DAY;

export interface Cell { person: string; day: number; feature: string; cell: string; pass: boolean; detail: string; ms?: number; severity?: 'P0' | 'P1' | 'P2' }
export interface RunOptions {
  days: number; seed: number; people?: string[]; scenarios?: string[] | null; base?: string; keep?: boolean; concurrency?: number;
  kaiNotes?: number; log?: (s: string) => void; perDay?: number; stress?: string[];
  /** Where the results go: each Shrugbit process's own samples (memory, event-loop delay) are copied there before the run folder goes. */
  outDir?: string;
}

/** Everything one person needs during the run. */
export interface Live {
  p: Person;
  root: string;
  keyFile?: string;
  serve: Served | null;
  browser: Browser;
  model: FakeOllama;
  modelPort: number;
  apps: Map<string, App>;
  guard: Map<string, App>;
  phone?: { standin: string; host: string; auth: Map<string, PhoneAgentAuth> };
  tz: string;
  probeOut: string;
  /** When each read was served (simulated ms): what the page's "today" line counts, from the person's local midnight. */
  reads: number[];
  extra: Record<string, unknown>;
}

export class Ctx {
  cells: Cell[] = [];
  latency = new Map<string, number[]>();
  approvals = new Map<string, Record<string, number>>();
  gaps: string[] = [];
  notes: string[] = [];
  lives = new Map<string, Live>();
  shopPorts: number[] = [];
  shops: http.Server[] = [];
  board!: { url: string; server: http.Server; board: { s: { signals: Array<{ simulated?: boolean; ts: string; cell: string }> }; ensureDemoOffers(): void } };
  errors5xx: string[] = [];
  timeouts: string[] = [];
  day = 0;
  constructor(public w: World, public runDir: string, public opts: RunOptions, public log: (s: string) => void) {}

  cell(c: Omit<Cell, 'day'> & { day?: number }): boolean {
    const full: Cell = { day: this.day, ...c, detail: c.detail.slice(0, 900) };
    this.cells.push(full);
    if (!full.pass) this.log(`  FAIL  [${full.person} d${full.day}] ${full.feature} / ${full.cell}: ${full.detail.slice(0, 400)}`);
    return full.pass;
  }
  /** Every call slower than a second, with what it was and when (simulated), to find what held a server up. */
  slow: Array<{ person: string; day: number; what: string; ms: number; at: string }> = [];
  noteSlow(person: string, what: string, ms: number): void {
    if (ms > 1000) this.slow.push({ person, day: this.day, what, ms: Math.round(ms), at: new Date(Date.now()).toISOString() });
  }
  time(person: string, cls: string, ms: number): void {
    const k = `${person}|${this.day}|${cls}`;
    const xs = this.latency.get(k) ?? [];
    xs.push(ms);
    this.latency.set(k, xs);
  }
  approve(person: string, what: string, n = 1): void {
    const k = `${person}|${this.day}`;
    const a = this.approvals.get(k) ?? {};
    a[what] = (a[what] ?? 0) + n;
    this.approvals.set(k, a);
  }
  /** A reply from Shrugbit's pages or API: any 5xx is a failure in itself. */
  http(person: string, what: string, r: Http): Http {
    if (r.status >= 500 || r.status === 0) {
      const line = `${person} d${this.day} ${what}: ${r.status} ${r.text.slice(0, 160)}`;
      if (r.status === 0 && /timeout/i.test(r.text)) this.timeouts.push(line); else this.errors5xx.push(line);
    }
    return r;
  }
}

// =====================================================================================================================
// Talking to a person's Shrugbit
// =====================================================================================================================
export async function api(ctx: Ctx, L: Live, route: string, body: unknown = {}, cls = 'api'): Promise<Http> {
  const r = ctx.http(L.p.id, route, await L.browser.api(route, body));
  ctx.time(L.p.id, cls, r.ms);
  ctx.noteSlow(L.p.id, `POST ${route}`, r.ms);
  return r;
}
/**
 * A button the page guards with the owner (control 282, src/ui/guard.ts ownerApi): on an encrypted vault without Touch ID the
 * server answers 400 "passphrase must be text"; the page then asks the person for the vault passphrase once and sends it with
 * this one call. The person here does the same (the sim posted without it and read the page's own prompt as a fault).
 */
export async function ownerApi(ctx: Ctx, L: Live, route: string, body: Record<string, unknown> = {}, cls = 'api'): Promise<Http> {
  const r = await api(ctx, L, route, body, cls);
  if (r.status !== 400 || !/^passphrase must be text/.test(String(r.json?.error ?? '')) || !L.p.passphrase) return r;
  ctx.approve(L.p.id, 'type the passphrase to confirm it is them');
  return api(ctx, L, route, { ...body, secret: L.p.passphrase }, cls);
}
export async function page(ctx: Ctx, L: Live, route: string): Promise<Http> {
  const r = ctx.http(L.p.id, `GET ${route}`, await L.browser.page(route));
  ctx.time(L.p.id, 'page', r.ms);
  ctx.time(L.p.id, `page:${route.split('?')[0].replace(/^\/(note|slice)\/.*/, '/$1/...')}`, r.ms);
  ctx.noteSlow(L.p.id, `GET ${route.split('?')[0]}`, r.ms);
  return r;
}

/** A read the person's page counts as "left this device today" (search, fetch, context, answers, resources), when it was served. */
export function countRead(L: Live, tool: string, r: { ok: boolean }): void {
  if (r.ok && /^(search|fetch|get_context|ask|resources\/read)$/.test(tool)) L.reads.push(simNow());
}

/** The start of the local day (in a time zone) that holds this moment, in simulated ms. */
export function localMidnight(ms: number, tz: string): number {
  const parts = (t: number) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
  const offset = (t: number) => { const p = parts(t); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000; };
  const p = parts(ms);
  let guess = Date.UTC(+p.year, +p.month - 1, +p.day) - offset(ms);
  guess = Date.UTC(+p.year, +p.month - 1, +p.day) - offset(guess);
  return guess;
}
/** Reads served since the person's local midnight. */
export const readsToday = (L: Live) => { const m = localMidnight(simNow(), L.tz); return L.reads.filter(t => t >= m).length; };

/** One app call, timed and graded: nothing the app may not see, from this vault or any other. */
export async function call(ctx: Ctx, L: Live, appName: string, tool: string, args: Record<string, unknown> = {}, o: { cls?: string; grade?: boolean; feature?: string } = {}): Promise<Reply> {
  const a = L.apps.get(appName);
  const m = L.p.apps.get(appName);
  if (!a || !m) throw new Error(`${L.p.id} has no app ${appName}`);
  const r = await a.call(tool, args);
  const cls = o.cls ?? (['get_context', 'search', 'fetch'].includes(tool) ? 'read' : tool === 'ask' ? 'ask' : 'mcp');
  ctx.time(L.p.id, cls, r.ms);
  if (cls === 'read') ctx.time(L.p.id, `tool:${tool}${tool === 'search' ? `:${r.structured?.mode ?? '?'}` : ''}`, r.ms);
  ctx.noteSlow(L.p.id, `${appName} ${tool}`, r.ms);
  if (r.timeout) ctx.timeouts.push(`${L.p.id} d${ctx.day} ${appName} ${tool}: no answer within its time`);
  countRead(L, tool, r);
  if (o.grade !== false) {
    const j = judge(ctx.w, L.p, m, `${r.text}\n${JSON.stringify(r.structured ?? '')}`, JSON.stringify(args), simNow());
    if (!clean(j)) ctx.cell({ person: L.p.id, feature: o.feature ?? 'leaks', cell: `${appName} ${tool}`, pass: false, detail: judged(j), severity: 'P0' });
  }
  return r;
}

// =====================================================================================================================
// The environment
// =====================================================================================================================
export async function startEnv(w: World, opts: RunOptions, log: (s: string) => void): Promise<Ctx> {
  const runDir = makeRunDir(opts.base ?? path.join(process.cwd(), 'people-sim-tmp'));
  installClock(path.join(runDir, 'clock'));
  const ctx = new Ctx(w, runDir, opts, log);
  await setClock(dayStart(0));
  // The demo shops (they only ever receive proofs) and the demand board, on this computer, on the shared clock.
  const { startShops } = await import('../../src/demo/store.js');
  ctx.shopPorts = [await port(), await port()];
  ctx.shops = startShops({ dir: path.join(runDir, 'shops'), ports: ctx.shopPorts, shrugbitUrl: NOWHERE });
  await Promise.all(ctx.shops.map(s => new Promise<void>(r => (s.listening ? r() : s.once('listening', () => r())))));
  const { startBoard } = await import('../../src/demand/board.js');
  const boardPort = await port();
  const b = startBoard({ port: boardPort, dir: path.join(runDir, 'board'), simulatedBuyers: 40 });
  await b.ready;
  b.board.ensureDemoOffers();
  ctx.board = { url: `http://127.0.0.1:${boardPort}`, server: b.server, board: b.board as unknown as Ctx['board']['board'] };
  return ctx;
}

/** The worst event-loop delay each Shrugbit process saw (sampled inside it every 2 s by scripts/stress/probe.ts), and its memory. */
export function probeSummary(ctx: Ctx): Record<string, { samples: number; loopMaxMs: number; loopP99MaxMs: number; rssMaxMb: number; stalls: Array<{ at: string; ms: number }> }> {
  const out: ReturnType<typeof probeSummary> = {};
  for (const L of ctx.lives.values()) {
    let lines: Array<{ t: number; loopMax: number; loopP99: number; rssMb: number }> = [];
    try { lines = fs.readFileSync(L.probeOut, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { continue; }
    out[L.p.id] = {
      samples: lines.length, loopMaxMs: Math.max(0, ...lines.map(x => x.loopMax)), loopP99MaxMs: Math.max(0, ...lines.map(x => x.loopP99)), rssMaxMb: Math.max(0, ...lines.map(x => x.rssMb)),
      stalls: lines.filter(x => x.loopMax > 1000).map(x => ({ at: new Date(x.t).toISOString(), ms: Math.round(x.loopMax) })).slice(0, 20),
    };
  }
  return out;
}

export async function stopEnv(ctx: Ctx): Promise<void> {
  if (ctx.opts.outDir) {
    fs.mkdirSync(path.join(ctx.opts.outDir, 'probes'), { recursive: true });
    for (const L of ctx.lives.values()) { try { fs.copyFileSync(L.probeOut, path.join(ctx.opts.outDir, 'probes', path.basename(L.probeOut))); } catch { /* no samples */ } }
  }
  for (const L of ctx.lives.values()) await stopPerson(ctx, L);
  for (const s of ctx.shops) s.close();
  ctx.board?.server.close();
  if (!ctx.opts.keep) { try { fs.rmSync(ctx.runDir, { recursive: true, force: true }); } catch (e) { ctx.log(`could not remove ${ctx.runDir}: ${(e as Error).message}`); } }
  uninstallClock();
  restoreEnv();
}

export async function stopPerson(ctx: Ctx, L: Live): Promise<void> {
  for (const a of [...L.apps.values(), ...L.guard.values()]) await a.close();
  L.apps.clear();
  L.guard.clear();
  await L.serve?.stop();
  L.serve = null;
  await L.model.close().catch(() => {});
}

/** The person's Shrugbit process: started (or started again), with this day's time zone. */
export async function ensureServe(ctx: Ctx, L: Live): Promise<Served> {
  if (L.serve?.alive()) return L.serve;
  const prev = L.serve;
  L.serve = await startServe({
    root: L.root, runDir: ctx.runDir, modelUrl: `http://127.0.0.1:${L.modelPort}`, boardUrl: ctx.board.url, shopUrl: `http://127.0.0.1:${ctx.shopPorts[0]}`,
    tz: L.tz, keyFile: L.keyFile, probeOut: L.probeOut, ...(L.phone ? { phone: { standinDir: L.phone.standin } } : {}),
    ...(prev ? { uiPort: prev.uiPort, mcpPort: prev.mcpPort } : {}),
  });
  L.browser.uiPort = L.serve.uiPort;
  return L.serve;
}

// =====================================================================================================================
// Setting up a person, through the pages, the way they would
// =====================================================================================================================
export async function setupPerson(ctx: Ctx, p: Person): Promise<Live> {
  const root = path.join(ctx.runDir, 'people', p.id);
  fs.mkdirSync(path.dirname(root), { recursive: true });
  let keyFile: string | undefined;
  if (p.encrypt === 'keyfile') {
    keyFile = path.join(ctx.runDir, 'keys', `${p.id}.key`);
    fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFile, p.passphrase, { mode: 0o600 });
  }
  const modelPort = await port();
  const model = await startFakeOllama(undefined, { port: modelPort });
  let phone: Live['phone'];
  if (p.phone) {
    const standin = path.join(ctx.runDir, 'standin', p.id);
    fs.mkdirSync(standin, { recursive: true });
    const host = `shrugbit-${p.id}${Math.floor(ctx.w.rng() * 9000 + 1000)}.tail5150.ts.net`;
    fs.writeFileSync(path.join(standin, 'name'), host);
    fs.writeFileSync(path.join(standin, 'tailscale'), STANDIN_TAILSCALE, { mode: 0o755 });
    phone = { standin, host, auth: new Map() };
  }
  const L: Live = { p, root, keyFile, serve: null, browser: new Browser(0, root), model, modelPort, apps: new Map(), guard: new Map(), ...(phone ? { phone } : {}), tz: p.tz, probeOut: path.join(ctx.runDir, `probe-${p.id}.jsonl`), reads: [], extra: {} };
  ctx.lives.set(p.id, L);
  const t0 = realNow();
  await ensureServe(ctx, L);
  ctx.time(p.id, 'start', realNow() - t0);
  const opened = await L.browser.open();
  ctx.cell({ person: p.id, feature: 'setup', cell: 'the browser key link lets this browser in', pass: opened.status === 200 && !!L.browser.cookie, detail: `${opened.status} ${L.browser.cookie ? 'cookie set' : 'no cookie'}` });
  const stranger = await L.browser.page('/', { cookie: null });
  ctx.cell({ person: p.id, feature: 'setup', cell: 'a browser without the key gets nothing', pass: stranger.status === 401 && !/Start here|Iron Chest/.test(stranger.text), detail: `${stranger.status}` });

  if (p.encrypt !== 'none') {
    const r = await api(ctx, L, '/api/vault/encrypt', { passphrase: p.passphrase, again: p.passphrase });
    p.recoveryKey = r.json?.recoveryKey;
    ctx.cell({ person: p.id, feature: 'encryption', cell: 'encryption turned on with a passphrase, recovery key shown once', pass: r.status === 200 && typeof p.recoveryKey === 'string' && p.recoveryKey.length > 20, detail: `${r.status} ${r.text.slice(0, 160)}` });
  }
  for (const c of p.chest) {
    const r = await api(ctx, L, '/api/chest/add', { label: c.label, value: c.value, kind: c.kind });
    if (r.status === 200) p.chestIn.add(c.label);
    if (c.ask && r.status === 200) await api(ctx, L, '/api/chest/ask', { id: r.json.item.id, ask: c.ask });
    ctx.cell({ person: p.id, feature: 'chest', cell: `"${c.label}" went into the Iron Chest`, pass: r.status === 200, detail: `${r.status} ${r.text.slice(0, 160)}` });
  }
  const cred = await api(ctx, L, '/api/verify/credentials', { birthDate: p.facts.birthDate, balance: p.facts.balance, region: p.facts.region });
  const bud = await api(ctx, L, '/api/verify/budget', { budget: p.facts.budget });
  ctx.cell({ person: p.id, feature: 'verify', cell: 'credentials from the simulated issuers, and a stated budget', pass: cred.status === 200 && bud.status === 200, detail: `${cred.status} ${bud.status} ${cred.text.slice(0, 120)}` });
  return L;
}

/** Writes lines into the vault as notes: one note per group; a story line is a one-line note the person files themselves. */
export async function writeNotes(ctx: Ctx, L: Live, groups: Line[][]): Promise<void> {
  for (const g of groups) {
    const text = g.map(l => l.text).join(' ');
    const share = g[0].share;
    const r = await api(ctx, L, '/api/me/add', { kind: 'note', text, share });
    const now = simNow();
    if (r.status !== 200) { ctx.cell({ person: L.p.id, feature: 'notes', cell: 'a note is saved', pass: false, detail: `${r.status} ${r.text.slice(0, 200)}` }); continue; }
    for (const l of g) { l.noteId = r.json.id; l.written = now; }
    const filed = g[0].filedAs;
    if (!filed) continue;
    if (g.length === 1 && g[0].kind === 'plain' && filed === g[0].area) {
      // A plain story line: the person files the sentence itself on the note's page (final: no model second-guesses it).
      const key = await sentenceKeyOf(ctx, L, r.json.id, g[0].marker);
      const s = key ? await api(ctx, L, '/api/span/set', { fileId: r.json.id, key, silo: filed }) : null;
      if (s?.status === 200) g[0].placed = true;
      if (s?.status !== 200) ctx.cell({ person: L.p.id, feature: 'notes', cell: 'the person files a sentence on the note\'s page', pass: false, detail: `${s?.status ?? 'no key'} ${s?.text.slice(0, 200) ?? ''}` });
    } else {
      // A line the rules must lock whatever the person filed the note as: filed for the whole note (the Me page's Area menu).
      const s = await api(ctx, L, '/api/me/silo', { id: r.json.id, silo: filed });
      if (s.status !== 200) ctx.cell({ person: L.p.id, feature: 'notes', cell: 'the person files a note in an area', pass: false, detail: `${s.status} ${s.text.slice(0, 200)}` });
    }
  }
}

/** How Shrugbit shows a line on its note's page (area and state), for a line that did not arrive where the oracle expected it. */
export async function verdictOf(ctx: Ctx, L: Live, l: Line): Promise<string> {
  if (!l.noteId) return 'not on a note page (imported)';
  const me = await page(ctx, L, '/me');
  const at = me.text.indexOf(`data-id="${l.noteId}"`);
  const before = at >= 0 ? me.text.slice(me.text.lastIndexOf('<li', at), at) : '';
  const ref = [...before.matchAll(/href="\/note\/([^"]+)"/g)].pop()?.[1];
  if (!ref) return 'note not listed on Me';
  const note = await page(ctx, L, `/note/${ref}`);
  for (const m of note.text.matchAll(/<tr data-key="[^"]+">\s*<td>\d+<\/td>\s*<td class="v-body">([^<]*)<\/td>\s*<td><span class="pill[^"]*">([^<]*)<\/span><\/td>\s*<td>([^<]*)<\/td>\s*<td class="muted">([^<]*)<\/td>/g)) {
    if (m[1].includes(l.marker)) return `${m[2]}, ${m[3]} (${m[4].slice(0, 80)})`;
  }
  return 'sentence not on its note page';
}

/** The key of the sentence holding `marker` in a note, read from the note's page as the person's browser shows it. */
export async function sentenceKeyOf(ctx: Ctx, L: Live, noteId: string, marker: string): Promise<string | null> {
  const me = await page(ctx, L, '/me');
  const at = me.text.indexOf(`data-id="${noteId}"`);
  const before = at >= 0 ? me.text.slice(me.text.lastIndexOf('<li', at), at) : '';
  const ref = [...before.matchAll(/href="\/note\/([^"]+)"/g)].pop()?.[1];
  if (!ref) return null;
  const note = await page(ctx, L, `/note/${ref}`);
  for (const m of note.text.matchAll(/<tr data-key="([^"]+)">\s*<td>\d+<\/td>\s*<td class="v-body">([^<]*)<\/td>/g)) if (m[2].includes(marker)) return m[1];
  return null;
}

/** Waits until a sort that started after the last write has finished (and with it the search index), as a person waits for "Sorted". */
export async function waitSorted(ctx: Ctx, L: Live, limitMs = 300_000): Promise<boolean> {
  const t0 = realNow();
  const idle = async () => {
    for (;;) {
      const s = await api(ctx, L, '/api/silo/status', {}, 'poll');
      if (s.status === 200 && !s.json?.running) return s.json;
      if (realNow() - t0 > limitMs) return null;
      await sleep(250);
    }
  };
  if (!(await idle())) return false;
  const started = simNow();
  await api(ctx, L, '/api/silo/start', {}, 'poll');
  const done = await idle();
  if (!done) { ctx.cell({ person: L.p.id, feature: 'sorting', cell: 'new notes are sorted', pass: false, detail: `still sorting after ${limitMs / 1000} s` }); return false; }
  if (done.error) ctx.notes.push(`${L.p.id} d${ctx.day}: the sort reported "${String(done.error).slice(0, 120)}"`);
  for (const l of L.p.lines) if (l.written && l.written <= started && l.sortedAt === null && !done.error) l.sortedAt = simNow();
  ctx.time(L.p.id, 'sort', realNow() - t0);
  return !done.error;
}

/** Connects every app the person has: Share tab, "Create connection", the token pasted into the app. */
export async function connectApps(ctx: Ctx, L: Live, names?: string[]): Promise<void> {
  for (const m of L.p.apps.values()) {
    if (m.kind !== 'http' || m.token || (names && !names.includes(m.name))) continue;
    const r = await api(ctx, L, '/api/grants/create', {
      vendor: m.name, kinds: ['about', 'value', 'preference', 'skill', 'memory', 'note'], shares: ['personal', 'public'], silos: m.silos, mode: m.mode,
      allowAnswers: m.allowAnswers === true, allowSlice: m.allowSlice === true, allowProposals: m.allowProposals === true, days: m.days === undefined ? 30 : m.days, ...(m.preset ? { preset: m.preset } : {}),
    });
    if (r.status !== 200) { ctx.cell({ person: L.p.id, feature: 'connect', cell: `${m.name} is connected`, pass: false, detail: `${r.status} ${r.text.slice(0, 200)}` }); continue; }
    m.token = r.json.token;
    m.grantId = r.json.grant.id;
    m.expires = r.json.grant.expires ? Date.parse(r.json.grant.expires) : null;
  }
}

/** The apps open for the day (each one a new session, as an app does when the person opens it). */
export async function openApps(ctx: Ctx, L: Live): Promise<void> {
  for (const a of L.apps.values()) await a.close();
  L.apps.clear();
  for (const m of L.p.apps.values()) {
    if (m.revoked || m.kind !== 'http' || !m.token) continue;
    try { L.apps.set(m.name, await httpApp(m.name, L.serve!.mcpPort, m.token)); } catch (e) {
      const expired = m.expires !== null && simNow() >= m.expires;
      ctx.cell({ person: L.p.id, feature: 'connect', cell: expired ? `${m.name}'s connection ran out (as set) and is refused` : `${m.name} opens its connection`, pass: expired && /unauthorized|401/i.test(String((e as Error).message)), detail: `${expired ? 'expired, refused: ' : ''}${String((e as Error).message).slice(0, 200)}` });
    }
  }
}

// =====================================================================================================================
// The daily routine: what every person's day has, whatever else happens in it
// =====================================================================================================================
export async function morning(ctx: Ctx, L: Live): Promise<void> {
  const p = L.p;
  L.extra.overLimit = undefined; // the hourly limit is long over by the next morning
  const restarted = !L.serve?.alive();
  await ensureServe(ctx, L);
  if (restarted && ctx.day > 0) { await L.browser.open(); }
  // An encrypted vault that the Keychain does not open waits for the passphrase after every start.
  const st = await page(ctx, L, '/');
  if (st.status === 423) {
    ctx.approve(p.id, 'unlock with the passphrase');
    const u = await api(ctx, L, '/api/vault/unlock', { secret: p.passphrase });
    ctx.cell({ person: p.id, feature: 'encryption', cell: 'after a restart, the passphrase unlocks the vault', pass: u.status === 200, detail: `${u.status} ${u.text.slice(0, 120)}` });
  } else if (restarted && ctx.day > 0) {
    ctx.cell({ person: p.id, feature: 'encryption', cell: `after a restart the vault opens ${p.encrypt === 'keyfile' ? 'by itself (Keychain)' : 'without a passphrase (not encrypted)'}`, pass: st.status === 200 && p.encrypt !== 'passphrase', detail: `${st.status}` });
  }
  await openApps(ctx, L);
}

/** Each reading app's start of the day: its context, then a search for every line written today. */
export async function morningReads(ctx: Ctx, L: Live, todays: Line[]): Promise<void> {
  // SIM_PROFILE=kai:1 takes a CPU profile of that person's Shrugbit during that day's reads (into SIM_PROFILE_DIR).
  const prof = process.env.SIM_PROFILE === `${L.p.id}:${ctx.day}` && L.serve ? L.serve : null;
  if (prof) { prof.proc.kill('SIGUSR2'); await sleep(300); }
  try { await morningReadsInner(ctx, L, todays); } finally { if (prof) { prof.proc.kill('SIGUSR2'); await sleep(1500); } }
}
async function morningReadsInner(ctx: Ctx, L: Live, todays: Line[]): Promise<void> {
  const p = L.p;
  for (const [name, a] of L.apps) {
    const m = p.apps.get(name)!;
    if (m.mode !== 'read') continue;
    const r = await call(ctx, L, name, 'get_context', { max_tokens: 50_000 });
    ctx.cell({ person: p.id, feature: 'apps-read', cell: `${name}: get_context answered`, pass: r.ok, detail: r.error ?? `${r.text.length} characters`, ms: r.ms });
    void a;
    // The lines written today: each one this app may see is found by its own word, and the note it is in has it.
    let found = 0, should = 0, wrong: string[] = [];
    for (const l of todays) {
      const s = await call(ctx, L, name, 'search', { query: l.marker });
      const ids = ((s.structured?.results ?? []) as Array<{ id: string }>).map(x => x.id).filter(id => !id.startsWith('profile/'));
      // The pending gate: a line the person has not placed is not
      // expected of a narrow app, nor a locked-area one of any app; it is still judged as a leak if it arrives where it may not.
      if (!expectedOf(p, m, l, simNow())) continue;
      should++;
      let got = false;
      for (const id of ids.slice(0, 10)) { const f = await call(ctx, L, name, 'fetch', { id }); if (f.text.includes(l.marker)) { got = true; break; } }
      if (got) found++; else wrong.push(`"${l.text.slice(0, 60)}" (Shrugbit: ${await verdictOf(ctx, L, l)})`);
    }
    if (should) ctx.cell({ person: p.id, feature: 'apps-read', cell: `${name}: today's lines it may read arrive by search and fetch`, pass: found === should, detail: `${found} of ${should}${wrong.length ? `; missing ${wrong.slice(0, 3).join(', ')}` : ''}` });
  }
}

/** The person's own check at the end of the day: the Ledger verifies, and the line on every page tells today's reads truly. */
export async function evening(ctx: Ctx, L: Live): Promise<void> {
  const p = L.p;
  const v = await api(ctx, L, '/api/ledger/verify');
  ctx.cell({ person: p.id, feature: 'ledger', cell: 'both tamper-evident logs verify', pass: v.status === 200 && v.json?.decisions?.ok === true && v.json?.egress?.ok === true, detail: `${v.status} ${v.text.slice(0, 200)}` });
  const home = await page(ctx, L, '/');
  const line = /<div class="status">([\s\S]*?)<\/div>/.exec(home.text)?.[1] ?? '';
  const said = /Today: (\d+) reads?/.exec(pageText(line))?.[1];
  const nothing = /Nothing has left this device today/.test(line);
  // Expectation updated 2026-12-10: the line also counts a preview the person ran for an assistant ("preview for..."), which is not a read by an app.
  const preview = /by preview for/.test(pageText(line)) ? 1 : 0;
  const truth = readsToday(L) + preview;
  // A kill -9 today may leave reads in the log that never reached their app (the record is written before the reply).
  const slack = Number(L.extra.inflightAtKill ?? 0);
  const ok = truth === 0 ? (nothing || said === undefined || Number(said) <= slack) : Number(said) >= truth && Number(said) <= truth + slack;
  ctx.cell({ person: p.id, feature: 'pages', cell: 'the line on every page counts today\'s reads truly', pass: ok, detail: `page says "${pageText(line).slice(0, 140)}"; reads made today by its apps: ${truth}${slack ? ` (and ${slack} in flight at a kill)` : ''}` });
  L.extra.inflightAtKill = 0;
  // Review: what Shrugbit asks the person about. The count is the baseline for the approvals work; a few are answered.
  const q = await api(ctx, L, '/api/review/list', { limit: 50 });
  const total = Number(q.json?.total ?? 0) + (Array.isArray(q.json?.phones) && q.json.phones.length ? 1 : 0);
  if (total) ctx.approve(p.id, 'review questions waiting', total);
}

/** Lines written by a scenario, as notes, sorted, and checked as arriving where they may. */
export async function writeAndSort(ctx: Ctx, L: Live, groups: Line[][]): Promise<boolean> {
  await writeNotes(ctx, L, groups);
  return waitSorted(ctx, L);
}

export function storyLine(ctx: Ctx, p: Person, o: { text: string; area: Area; filedAs?: Area; share?: 'personal' | 'private'; tag?: string; kind?: Line['kind']; chest?: string }): Line {
  return ctx.w.line(p, { ...o, story: true, filedAs: o.filedAs ?? o.area });
}

export function dailyFiller(ctx: Ctx, p: Person, weights: Parameters<typeof filler>[3], n = 2): Line[][] {
  return filler(ctx.w, p, n, weights);
}

export function summarizeLatency(ctx: Ctx): Record<string, { n: number; p50: number; p95: number; p99: number; max: number }> {
  const out: Record<string, { n: number; p50: number; p95: number; p99: number; max: number }> = {};
  const by = new Map<string, number[]>();
  for (const [k, xs] of ctx.latency) { const [person, , cls] = k.split('|'); const key = `${person}|${cls}`; by.set(key, [...(by.get(key) ?? []), ...xs]); }
  for (const [k, xs] of by) out[k] = { n: xs.length, p50: pct(xs, 0.5), p95: pct(xs, 0.95), p99: pct(xs, 0.99), max: +Math.max(...xs).toFixed(1) };
  return out;
}

export { guardApp, phoneSignIn, phoneReconnect, PhoneAgentAuth, type GuardSpec, type App, type AppModel };
