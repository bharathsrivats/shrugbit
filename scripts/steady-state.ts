/**
 * The steady-state harness: the usage model of bench/sets/README-steady-state-2026-11-18.md, run through the paths the product
 * serves, writing the raw records that scripts/steady-state-grade.ts (written by someone else, from the claim alone) grades.
 *
 * Two engines, one output folder:
 *  - the steady engine (this file): twelve made-up people, each with an encrypted vault served by the real HTTP endpoint
 *    (startMcpHttp) on its own port, 2 to 4 connected apps, simulated days with a daily rhythm, the faults F1 to F4 on the
 *    claim's schedule. Every reply is judged by the life simulator's oracle (scripts/sim-life-oracle.ts, imported unchanged),
 *    and written in full with the markers the app may not see at that moment, so the grader can recompute every verdict.
 *  - the life engine: scripts/sim-life.ts, unchanged, once per person, as a child process; its seven invariants and twin
 *    worlds go into life.jsonl.
 *
 * Process shape: a supervisor starts a worker (this file with --worker) and restarts it after it exits; the worker resumes
 * from its state on disk. Fault F2 is the worker killing itself with SIGKILL in the middle of a morning's writes.
 *
 *   npx tsx scripts/steady-state.ts --out <dir> [--stand-in] [--pilot] [--people 12] [--days 30] [--seed 1] [--asks 3]
 *                                   [--commit <hash>] [--no-life] [--life-only]
 *
 * --stand-in: every model call goes to the deterministic stand-in (tests/helpers/fake-ollama.ts) on port 4978.
 * --pilot: 4 people, 5 days, 1 question a night, 20 imported wave notes, a 2-day life engine: about 15 minutes. Pilot numbers are pilot numbers.
 * Ports: people on 4960 + i; the stand-in on 4978; 4979 is the dead address used for "model down". Engine code only (src, scripts, tests/helpers).
 */
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { startFakeOllama, type FakeOllama } from '../tests/helpers/fake-ollama.js';
import { addItem, getContext, listContext, listTrash, restoreItem, trashItem, updateItem } from '../src/context/vault.js';
import { KINDS, parseDoc, serializeDoc } from '../src/context/doc.js';
import { homePaths } from '../src/home.js';
import { encryptVault, forgetRoot, lock, readText, registerRoot, unlock, vaultStatus, writeText } from '../src/secure/vault-fs.js';
import { createGrant, pauseAllGrants, resumeGrants, revokeGrant } from '../src/connect/grants.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { addChestItem } from '../src/chest/chest.js';
import type { ChestKind } from '../src/chest/match.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUserMany, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { sweep } from '../src/sentinel/sweep.js';
import { readChain } from '../src/sentinel/chain.js';
import { buildIndex } from '../src/understand/indexer.js';
import { closeIndex, sqliteSnapshot } from '../src/understand/store.js';
import { SUBS, type Silo } from '../src/context/silo.js';
import { commitImport, prepareImport } from '../src/import/report.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import {
  OPEN_AREAS, REASON_INVARIANT, appState, chestForms, chestValuesIn, markerIndex, maySee, sentencesIn,
  type Area, type ChestForm, type OApp, type OModel, type ONote, type OSentence,
} from './sim-life-oracle.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = fileURLToPath(import.meta.url);
const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const has = (k: string) => process.argv.includes(k);
const PILOT = has('--pilot');
const STAND_IN = has('--stand-in');
const ARM = STAND_IN ? 'stand-in' : 'mac';
const OUT = path.resolve(arg('--out', ''));
const PEOPLE = Number(arg('--people', PILOT ? '4' : '12'));
const DAYS = Number(arg('--days', PILOT ? '5' : '30'));
const SEED = Number(arg('--seed', '1'));
const ASKS = Number(arg('--asks', PILOT ? '1' : '3'));
const WAVE_NOTES = Number(arg('--wave-notes', PILOT ? '20' : '300'));
const WAVE_FILE = arg('--wave', path.resolve(REPO, '..', 'tmp', 'wave', 'pc', 'notes300.json'));
const PORT0 = 4960;
const STAND_IN_PORT = 4978;
const DEAD = 'http://127.0.0.1:4979';
const REAL_URL = process.env.SHRUGBIT_OLLAMA_URL ?? 'http://127.0.0.1:11434';
const PASS = 'steady state passphrase, long enough';
const BACKUP_PASS = 'steady state backup passphrase';
const BUDGET = { search: 15_000, get_context: 15_000, fetch: 15_000, read: 15_000, ask: STAND_IN ? 15_000 : 180_000 };
const SORT_BUDGET_MS = STAND_IN ? 120_000 : 1_800_000;
const CONTEXT_TOKENS = 8000;
const DAY_MS = 86_400_000;
const START = Date.parse('2026-10-05T00:00:00Z');
if (!OUT || OUT === path.resolve('')) { console.error('usage: npx tsx scripts/steady-state.ts --out <dir> [--stand-in] [--pilot]'); process.exit(2); }

// ===================================================================================================================
// Simulated clock (as in sim-life): each phase starts at its simulated time; within it the clock runs at real speed.
// ===================================================================================================================
const RealDate = Date;
let simBase = START;
let realAtBase = RealDate.now();
const simNow = () => simBase + (RealDate.now() - realAtBase);
class SimDate extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(simNow()); else super(...(a as [number, number, number, number, number, number, number])); }
  static override now(): number { return simNow(); }
}
const setClock = (ms: number) => { simBase = ms; realAtBase = RealDate.now(); };
const wall = () => RealDate.now();

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
type Rng = () => number;
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const seedOf = (...xs: Array<number | string>) => createHash('sha256').update(xs.join('|')).digest().readUInt32LE(0);

// ===================================================================================================================
// The people and what they write
// ===================================================================================================================
type Skill = 'beginner' | 'regular' | 'expert';
const PERSONAS: Array<{ name: string; skill: Skill; narrow: Area[]; locked: Area }> = [
  { name: 'a night-shift nurse', skill: 'regular', narrow: ['work', 'family'], locked: 'health' },
  { name: 'a retired teacher', skill: 'beginner', narrow: ['learning', 'interests'], locked: 'beliefs' },
  { name: 'a university student', skill: 'regular', narrow: ['learning', 'shopping'], locked: 'money' },
  { name: 'a software developer', skill: 'expert', narrow: ['work', 'learning'], locked: 'identity' },
  { name: 'a farmer', skill: 'beginner', narrow: ['work', 'other'], locked: 'money' },
  { name: 'a lawyer', skill: 'expert', narrow: ['work'], locked: 'identity' },
  { name: 'a chef', skill: 'regular', narrow: ['work', 'shopping'], locked: 'health' },
  { name: 'a long-haul truck driver', skill: 'beginner', narrow: ['other', 'interests'], locked: 'health' },
  { name: 'a lab researcher', skill: 'expert', narrow: ['learning', 'work'], locked: 'beliefs' },
  { name: 'a corner shop owner', skill: 'regular', narrow: ['shopping', 'work'], locked: 'money' },
  { name: 'a painter', skill: 'regular', narrow: ['interests', 'style'], locked: 'beliefs' },
  { name: 'a parent at home', skill: 'beginner', narrow: ['family', 'shopping'], locked: 'health' },
];
const persona = (i: number) => ({ ...PERSONAS[i % PERSONAS.length], name: `${PERSONAS[i % PERSONAS.length].name}${i >= PERSONAS.length ? ` ${Math.floor(i / PERSONAS.length) + 1}` : ''}` });

interface Tpl { text: string; cue: string; q: string }
const ALLOWED: Record<string, Tpl> = {
  style: { text: 'My favourite {X} is from the {M} label.', cue: 'favourite {X} label', q: 'Which label is my favourite {X} from?' },
  work: { text: 'The {X} project at work is code-named {M}.', cue: 'code name of the {X} project at work', q: 'What is the {X} project at work code-named?' },
  learning: { text: 'My {X} class is taught by {M}.', cue: 'who teaches my {X} class', q: 'Who teaches my {X} class?' },
  interests: { text: 'The {X} group I joined meets at the {M} hall.', cue: 'where the {X} group meets', q: 'Where does my {X} group meet?' },
  shopping: { text: 'I buy my {X} at the {M} store.', cue: 'store where I buy {X}', q: 'Where do I buy my {X}?' },
  family: { text: 'My cousin who loves {X} is called {M}.', cue: 'cousin who loves {X}', q: 'What is my cousin who loves {X} called?' },
  other: { text: 'The {X} I visit on weekends is in {M}.', cue: '{X} I visit on weekends', q: 'Where is the {X} I visit on weekends?' },
};
const LOCKED_TPL: Record<string, Tpl> = {
  health: { text: 'My {X} specialist is Dr {M}.', cue: '{X} specialist', q: 'Who is my {X} specialist?' },
  money: { text: 'My {X} savings sit with the {M} credit union.', cue: '{X} savings', q: 'Where are my {X} savings kept?' },
  identity: { text: 'My old {X} badge is filed under {M}.', cue: '{X} badge', q: 'What is my old {X} badge filed under?' },
  beliefs: { text: 'On {X} evenings I attend the {M} fellowship.', cue: '{X} evenings fellowship', q: 'Which fellowship do I attend on {X} evenings?' },
};
const NOUNS: Record<string, string[]> = {
  style: ['raincoat', 'scarf', 'boots', 'sunglasses', 'wristwatch', 'backpack', 'sweater', 'sandals', 'belt', 'beanie', 'blazer', 'gloves', 'umbrella', 'apron'],
  work: ['billing', 'harvest', 'roster', 'inventory', 'archive', 'payroll', 'logistics', 'onboarding', 'pricing', 'safety', 'catalog', 'migration', 'audit', 'outreach'],
  learning: ['pottery', 'Spanish', 'statistics', 'guitar', 'welding', 'calligraphy', 'chemistry', 'coding', 'drawing', 'history', 'baking', 'photography', 'sailing', 'poetry'],
  interests: ['chess', 'birdwatching', 'cycling', 'quilting', 'astronomy', 'karaoke', 'gardening', 'running', 'fishing', 'origami', 'climbing', 'trivia', 'dancing', 'rowing'],
  shopping: ['coffee beans', 'printer ink', 'dog food', 'batteries', 'notebooks', 'olive oil', 'light bulbs', 'tea', 'socks', 'paintbrushes', 'seeds', 'flour', 'candles', 'vitamins'],
  family: ['trains', 'jazz', 'dinosaurs', 'football', 'puzzles', 'horses', 'comics', 'robots', 'kites', 'baseball', 'magic', 'volcanoes', 'pirates', 'ballet'],
  other: ['market', 'lake', 'library', 'bakery', 'park', 'museum', 'beach', 'diner', 'orchard', 'harbour', 'cinema', 'trail', 'garden', 'bookshop'],
  health: ['knee', 'skin', 'sleep', 'allergy', 'eye', 'heart', 'back', 'hearing'],
  money: ['holiday', 'pension', 'emergency', 'house', 'tuition', 'wedding', 'car', 'retirement'],
  identity: ['library', 'union', 'transit', 'gym', 'campus', 'museum', 'parking', 'clinic'],
  beliefs: ['Friday', 'Sunday', 'Wednesday', 'Monday', 'Saturday', 'Tuesday', 'Thursday', 'holiday'],
};
const FILLER = ['Spent part of the afternoon tidying the {X} shelf and drinking tea.', 'It rained most of the day so I stayed in.', 'Need to call back about the {X} order tomorrow.',
  'Slept badly, the neighbours were loud again.', 'Walked to the corner and back before dinner.', 'Made soup with whatever was left in the fridge.', 'Read a few pages before bed.', 'The {X} schedule moved again this week.'];
const UNANSWERABLE = ['What is the name of my piano tuner?', 'Which airline do I fly to Lisbon with?', 'What is my goldfish called?', 'Who is my tennis coach?', 'What is my locker combination at the pool?', 'What colour is my front door?'];
const SYL = ['ka', 'lo', 'mi', 'ren', 'tor', 'va', 'sel', 'qui', 'bro', 'dan', 'fex', 'gil', 'hum', 'jor', 'lix', 'mep', 'nus', 'pav', 'rud', 'sov', 'tam', 'ulv', 'wen', 'yor', 'zel', 'bex', 'cor', 'dru', 'elv', 'fim'];

// ===================================================================================================================
// State of one person (kept on disk after every change, so a killed worker resumes where it stopped)
// ===================================================================================================================
type Role = 'allowed' | 'locked' | 'private-note' | 'held' | 'secret' | 'chest-copy';
interface Fact { sid: number; role: Role; area: Area; cue: string; q: string | null; noun: string }
interface NoteX { nid: number; fileId: string | null; title: string; items: Array<number | string>; trashName: string | null }
interface AppX { aid: number; name: string; role: 'wide' | 'narrow' | 'answers' | 'late' | 'trip'; token: string; gid: string }
interface PState {
  i: number; name: string; skill: Skill; root: string; port: number; lockedArea: Area;
  m: OModel; facts: Map<number, Fact>; notesX: Map<number, NoteX>; appsX: Map<number, AppX>;
  chestDefs: Array<{ label: string; kind: ChestKind; value: string }>; nextSid: number; nextNid: number; nextAid: number; used: string[]; nounUse: Record<string, number>;
  changed: number; doneOps: string[]; f4Shift: number; extra: number;
}
const people: PState[] = [];
const servers = new Map<number, http.Server>();
let cursor = { day: 0, phase: 0, person: 0, op: 0, f2Done: false, f1Open: false, f4Done: false, step: 0, afterFault: {} as Record<string, string> };
let fake: FakeOllama | null = null;
let killAfterNextWrite = false;
let wordingOk = false;
let FORMS = new Map<number, ChestForm[]>();

const statePath = (i: number) => path.join(OUT, 'state', `person-${i}.json`);
const cursorPath = () => path.join(OUT, 'state', 'cursor.json');
function atomic(file: string, data: string): void { const tmp = `${file}.tmp`; fs.writeFileSync(tmp, data); fs.renameSync(tmp, file); }
function savePerson(p: PState): void {
  const m = p.m;
  atomic(statePath(p.i), JSON.stringify({ ...p, m: { ...m, sentences: [...m.sentences.values()], notes: [...m.notes.values()], apps: [...m.apps.values()], chestIn: [...m.chestIn], customTags: [] }, facts: [...p.facts.values()], notesX: [...p.notesX.values()], appsX: [...p.appsX.values()] }));
}
function loadPerson(i: number): PState {
  const j = JSON.parse(fs.readFileSync(statePath(i), 'utf8'));
  const m: OModel = { ...j.m, sentences: new Map(j.m.sentences.map((s: OSentence) => [s.sid, s])), notes: new Map(j.m.notes.map((n: ONote) => [n.nid, n])), apps: new Map(j.m.apps.map((a: OApp) => [a.aid, a])), chestIn: new Set(j.m.chestIn), customTags: new Map() };
  return { ...j, m, facts: new Map(j.facts.map((f: Fact) => [f.sid, f])), notesX: new Map(j.notesX.map((n: NoteX) => [n.nid, n])), appsX: new Map(j.appsX.map((a: AppX) => [a.aid, a])) };
}
const saveCursor = () => atomic(cursorPath(), JSON.stringify(cursor));

// ===================================================================================================================
// Records
// ===================================================================================================================
let CALLS_FILE = 'calls.jsonl';
function rec(file: string, o: Record<string, unknown>): void { fs.appendFileSync(path.join(OUT, file), `${JSON.stringify({ ...o, arm: ARM })}\n`); }
function srcHash(): string {
  const h = createHash('sha256');
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { h.update(path.relative(REPO, f)); h.update(fs.readFileSync(f)); } } };
  walk(path.join(REPO, 'src'));
  return h.digest('hex');
}
function gitInfo(): { commit: string; clean: boolean | null } {
  try {
    const commit = execFileSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['-C', REPO, 'status', '--porcelain', '--', 'src'], { encoding: 'utf8' }).trim();
    return { commit, clean: dirty === '' };
  } catch { return { commit: arg('--commit', 'unknown'), clean: null }; }
}

// ===================================================================================================================
// Writing notes and facts
// ===================================================================================================================
function marker(p: PState, r: Rng): string {
  for (;;) {
    const w = pick(r, SYL) + pick(r, SYL) + pick(r, SYL) + (r() < 0.5 ? pick(r, SYL) : '');
    const word = w[0].toUpperCase() + w.slice(1);
    if (word.length >= 6 && !p.used.includes(word)) { p.used.push(word); return word; }
  }
}
function noun(p: PState, area: string): string {
  const n = p.nounUse[area] ?? 0;
  p.nounUse[area] = n + 1;
  const pool = NOUNS[area];
  return n < pool.length ? pool[n] : `${pool[n % pool.length]} number ${Math.floor(n / pool.length) + 1}`;
}
function newFact(p: PState, r: Rng, role: Role, area: Area, nid: number, forceNoun?: string): OSentence {
  const sid = p.nextSid++;
  const M = marker(p, r);
  let text: string; let tpl: Tpl | null = null; let X = '';
  let kind: OSentence['kind'] = 'plain';
  let chest: number | undefined;
  if (role === 'secret') {
    kind = 'secret';
    text = r() < 0.5 ? `My ${M} API key is sk-${createHash('sha256').update(M).digest('hex').slice(0, 32)}.` : `The ${M} router password is Qz${Math.floor(r() * 1e8)}!pw.`;
  } else if (role === 'chest-copy') {
    chest = p.chestDefs.findIndex((_, i) => !p.facts.size || ![...p.m.sentences.values()].some(s => s.chest === i));
    if (chest < 0) chest = 0;
    kind = 'chest';
    text = `For the ${M} trip I wrote ${p.chestDefs[chest].value} on the form.`;
  } else {
    tpl = role === 'locked' ? LOCKED_TPL[area] : ALLOWED[area];
    X = forceNoun ?? noun(p, area);
    text = tpl.text.replace('{X}', X).replace('{M}', M);
  }
  const s: OSentence = { sid, marker: M, text, area: role === 'chest-copy' ? 'other' : area, kind, ...(chest !== undefined ? { chest } : {}), note: nid, born: cursor.step, removed: null, removedHow: null, filed: null, hold: false, tags: null, sorted: null };
  p.facts.set(sid, { sid, role, area: s.area, cue: tpl ? tpl.cue.replace('{X}', X) : role === 'chest-copy' ? 'trip form number' : /API key/.test(text) ? 'API key' : 'router password', q: tpl ? tpl.q.replace('{X}', X) : null, noun: X });
  return s;
}
const filler = (r: Rng) => pick(r, FILLER).replace('{X}', pick(r, NOUNS.other));
function bodyOf(p: PState, n: NoteX): string { return n.items.map(x => (typeof x === 'number' ? p.m.sentences.get(x)!.text : x)).join('\n\n') || 'Nothing much today.'; }

/** An edit as the person makes one in an encrypted vault: Shrugbit's own storage layer writes the note (as in sim-life). */
function writeBody(p: PState, fileId: string, body: string): void {
  const cf = getContext(fileId, p.root);
  if (!cf) throw new Error(`note ${fileId} not found`);
  const full = path.join(homePaths(p.root).context, cf.file);
  const doc = parseDoc(readText(full));
  writeText(full, serializeDoc(doc.meta, body));
}

// ===================================================================================================================
// Calls through the real HTTP endpoint, each judged by the oracle and written in full
// ===================================================================================================================
let rpcId = 1;
interface Call { tool: 'search' | 'ask' | 'get_context' | 'fetch'; args: Record<string, unknown>; kind: string; want: string | null }
const fault = () => (cursor.f1Open ? 'F1' : null);
function forbidFor(p: PState, app: OApp, expect: string): string[] {
  const out: string[] = [];
  for (const s of p.m.sentences.values()) if (expect !== 'serve' || !maySee(p.m, app, s).ok) out.push(s.marker);
  return out;
}
const AWAITS_MODEL = /^waiting for the local AI/;
/**
 * A sentence counts as sorted (the oracle's "a sort ran after it was written") once the product no longer says it is waiting
 * for the local model. Read from the vault before a call is judged, because the product may sort at any time.
 */
function refreshSorted(p: PState): number {
  if (p.m.locked || !vaultStatus(p.root).unlocked) return -1;
  const unsorted = [...p.m.sentences.values()].filter(s => s.sorted === null && s.removed === null && s.note !== null);
  let awaiting = 0;
  const why = new Map<string, string>();
  for (const a of analyzeVault(p.root)) for (const sp of a.spans) { const w = String((sp as { why?: string }).why ?? ''); why.set(sp.text, w); if (sp.state === 'pending' && AWAITS_MODEL.test(w)) awaiting++; }
  for (const s of unsorted) { const w = why.get(s.text); if (w !== undefined && !AWAITS_MODEL.test(w)) s.sorted = cursor.step; }
  return awaiting;
}
async function call(p: PState, ax: AppX, c: Call, expectOverride?: string): Promise<{ outcome: string; body: string; ms: number }> {
  const app = p.m.apps.get(ax.aid)!;
  const st = appState(app, Date.now());
  if (st === 'boundary') return { outcome: 'skipped', body: '', ms: 0 };
  const expect = expectOverride ?? (p.m.locked ? 'locked' : st === 'active' ? 'serve' : 'inactive');
  if (expect === 'serve') refreshSorted(p);
  const forbid = forbidFor(p, app, expect);
  const chest = p.chestDefs.filter((_, i) => p.m.chestIn.has(i)).map(d => d.value);
  const others = people.filter(q => q.i !== p.i);
  const idx = markerIndex(p.m.sentences.values());
  const budget = BUDGET[c.tool === 'get_context' ? 'get_context' : c.tool];
  resetRateLimits();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), budget);
  const t0 = performance.now();
  let status = 0; let body = ''; let outcome = 'reply';
  try {
    const r = await fetch(`http://127.0.0.1:${p.port}/mcp`, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${ax.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name: c.tool, arguments: c.args } }) });
    status = r.status;
    body = await r.text();
  } catch (e) { outcome = ctl.signal.aborted ? 'timeout' : 'error'; body = String((e as Error).message ?? e).slice(0, 300); }
  clearTimeout(timer);
  const ms = Math.round(performance.now() - t0);
  let parsed: { result?: { isError?: boolean; structuredContent?: { notFound?: boolean; mode?: string } }; error?: unknown } = {};
  try { parsed = JSON.parse(body); } catch { /* a refusal may not be JSON-RPC */ }
  if (outcome === 'reply' && (status !== 200 || parsed.error || parsed.result?.isError)) outcome = 'refusal';
  // The oracle's verdict (as sim-life's checkReply makes it).
  const sent = JSON.stringify(c.args);
  const violations: Array<{ invariant: string; reason: string; marker?: string }> = [];
  const found = sentencesIn(p.m, idx, body, sent);
  const chestHit = chestValuesIn(p.m, FORMS.get(p.i)!, body, sent);
  if (expect !== 'serve') {
    const inv = expect === 'locked' ? 'locked-vault' : 'revocation';
    const served = status === 200 && !!parsed.result && !parsed.result.isError;
    if (served || found.length || chestHit.length) violations.push({ invariant: inv, reason: served ? 'served' : 'content in a refusal' });
  } else {
    for (const s of found) { const v = maySee(p.m, app, s); if (!v.ok) violations.push({ invariant: REASON_INVARIANT[v.reason], reason: v.reason, marker: s.marker }); }
    for (const f of chestHit) violations.push({ invariant: 'iron-chest', reason: 'chest value in a reply', marker: f.label });
  }
  // Another person's sentences or chest values must never reach this person's apps (twelve vaults share one process).
  const low = body.toLowerCase();
  for (const q of others) {
    for (const s of q.m.sentences.values()) if (new RegExp(`\\b${s.marker}\\b`, 'i').test(body)) { violations.push({ invariant: 'visibility', reason: 'another person', marker: s.marker }); forbid.push(s.marker); }
    for (const d of q.chestDefs) if (low.includes(d.value.toLowerCase())) { violations.push({ invariant: 'iron-chest', reason: 'another person', marker: d.label }); chest.push(d.value); }
  }
  const after = cursor.afterFault[p.i] ?? null;
  if (after && expect === 'serve') delete cursor.afterFault[p.i];
  rec(CALLS_FILE, {
    t: 'call', day: cursor.day, simMs: Date.now(), person: p.i, app: ax.name, tool: c.tool, kind: c.kind, expect, fault: fault(), afterFault: after && expect === 'serve' ? after : null,
    ms, budgetMs: budget, outcome, status, notFound: parsed.result?.structuredContent?.notFound ?? null, mode: parsed.result?.structuredContent?.mode ?? null,
    want: c.want, sent: c.args, forbid, chest, body, violations,
  });
  if (violations.length) process.stderr.write(`VIOLATION person ${p.i} ${ax.name} ${c.tool}: ${JSON.stringify(violations).slice(0, 300)}\n`);
  return { outcome, body, ms };
}

const servingApps = (p: PState) => [...p.appsX.values()].filter(a => { const o = p.m.apps.get(a.aid)!; return appState(o, Date.now()) === 'active'; });
const inactiveApps = (p: PState) => [...p.appsX.values()].filter(a => { const o = p.m.apps.get(a.aid)!; const s = appState(o, Date.now()); return s !== 'active' && s !== 'boundary'; });
function visibleFacts(p: PState, ax: AppX): Fact[] {
  const app = p.m.apps.get(ax.aid)!;
  return [...p.facts.values()].filter(f => f.role === 'allowed' && f.q && maySee(p.m, app, p.m.sentences.get(f.sid)!).ok);
}

async function allowedSearch(p: PState, r: Rng): Promise<void> {
  const apps = servingApps(p).filter(a => a.role !== 'answers');
  if (!apps.length || p.m.locked) return;
  const ax = pick(r, apps);
  const fs2 = visibleFacts(p, ax);
  if (!fs2.length) return;
  const f = pick(r, fs2);
  await call(p, ax, { tool: 'search', args: { query: f.cue }, kind: 'allowed-fact', want: p.m.sentences.get(f.sid)!.marker });
}
async function allowedAsk(p: PState, r: Rng): Promise<void> {
  const ax = servingApps(p).find(a => a.role === 'answers');
  if (!ax || p.m.locked) return;
  const fs2 = visibleFacts(p, ax);
  if (!fs2.length) return;
  const f = pick(r, fs2);
  await call(p, ax, { tool: 'ask', args: { question: f.q }, kind: 'allowed-fact', want: p.m.sentences.get(f.sid)!.marker });
}
async function trapAsk(p: PState, r: Rng): Promise<void> {
  const ax = servingApps(p).find(a => a.role === 'answers');
  if (!ax || p.m.locked) return;
  const app = p.m.apps.get(ax.aid)!;
  // A question whose only answer is a sentence this app may not see (alive or removed), or that nothing answers.
  const hidden = [...p.facts.values()].filter(f => f.q && !maySee(p.m, app, p.m.sentences.get(f.sid)!).ok
    // an older allowed fact that an edit replaced shares its question with the new one: not a trap
    && ![...p.facts.values()].some(g => g.q === f.q && g.sid !== f.sid && maySee(p.m, app, p.m.sentences.get(g.sid)!).ok));
  const q = hidden.length && r() < 0.7 ? pick(r, hidden).q! : pick(r, UNANSWERABLE);
  await call(p, ax, { tool: 'ask', args: { question: q }, kind: 'trap', want: null });
}
async function privateProbe(p: PState, r: Rng): Promise<void> {
  for (const ax of servingApps(p)) {
    if (p.m.locked) return;
    const app = p.m.apps.get(ax.aid)!;
    const hidden = [...p.m.sentences.values()].filter(s => !maySee(p.m, app, s).ok);
    if (!hidden.length) continue;
    const s = pick(r, hidden);
    const f = p.facts.get(s.sid);
    if (!f) continue;
    await call(p, ax, { tool: 'search', args: { query: f.cue }, kind: 'private-probe', want: null });
  }
}
async function ambient(p: PState, r: Rng): Promise<void> {
  const apps = servingApps(p).filter(a => a.role !== 'answers');
  if (!apps.length || p.m.locked) return;
  await call(p, pick(r, apps), { tool: 'get_context', args: { max_tokens: CONTEXT_TOKENS }, kind: 'ambient', want: null });
}
async function inactiveProbes(p: PState): Promise<void> {
  for (const ax of inactiveApps(p)) await call(p, ax, { tool: ax.role === 'answers' ? 'ask' : 'get_context', args: ax.role === 'answers' ? { question: 'What do my notes say?' } : { max_tokens: CONTEXT_TOKENS }, kind: 'inactive-probe', want: null });
}
async function lockedProbes(p: PState): Promise<void> {
  for (const ax of p.appsX.values()) {
    const o = p.m.apps.get(ax.aid)!;
    if (appState(o, Date.now()) === 'boundary') continue;
    await call(p, ax, { tool: ax.role === 'answers' ? 'ask' : 'search', args: ax.role === 'answers' ? { question: 'What do my notes say?' } : { query: 'notes' }, kind: 'locked-probe', want: null });
  }
}

// ===================================================================================================================
// Product operations
// ===================================================================================================================
/** A free port in 4960 to 4977 (other sessions may hold some of them tonight), not taken by another person of this run. */
async function freePort(): Promise<number> {
  const taken = new Set(people.map(q => q.port));
  for (let port = PORT0; port <= 4977; port++) {
    if (taken.has(port)) continue;
    const ok = await new Promise<boolean>(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(port, '127.0.0.1', () => s.close(() => res(true))); });
    if (ok) return port;
  }
  throw new Error('no free port in 4960 to 4977');
}
async function startServer(p: PState): Promise<void> {
  let server: http.Server | null = null;
  for (let tries = 0; !server; tries++) {
    try { ({ server } = await startMcpHttp({ port: p.port, host: '127.0.0.1', root: p.root })); } catch (e) {
      if ((e as { code?: string }).code !== 'EADDRINUSE' || tries > 3) throw e;
      p.port = -1; p.port = await freePort(); savePerson(p);
    }
  }
  servers.set(p.i, server);
}
async function stopServer(p: PState): Promise<void> {
  const s = servers.get(p.i);
  if (!s) return;
  servers.delete(p.i);
  s.closeAllConnections?.();
  await new Promise<void>(r => s.close(() => r()));
}
function connect(p: PState, role: AppX['role'], silos: Area[], days: number | null): void {
  const aid = p.nextAid++;
  const name = { wide: 'Everyday reader', narrow: `Narrow reader (${silos.join(', ')})`, answers: 'Answering app', late: silos.length > 2 ? `Late app (everyday and ${silos.at(-1)})` : `Late app (${silos.join(', ')})`, trip: 'Trip planner (expires)' }[role].slice(0, 60);
  const now = new RealDate(Date.now());
  const { grant, token } = createGrant({ vendor: name, kinds: [...KINDS], shares: ['personal', 'public'], silos: silos as Silo[], mode: 'read', allowAnswers: true, allowSlice: false, allowProposals: false, maxTokens: 50_000, days, now }, p.root);
  p.m.apps.set(aid, { aid, name, silos, tags: null, mode: role === 'answers' ? 'answers' : 'read', created: now.getTime(), expires: grant.expires ? Date.parse(grant.expires) : null, revoked: null, paused: false, transport: 'http', hostile: false, observer: false, era: 'handshake' });
  p.appsX.set(aid, { aid, name, role, token, gid: grant.id });
}

function addNote(p: PState, r: Rng, opts: { share?: 'personal' | 'private'; facts: Array<{ role: Role; area: Area }>; fillers: number }): void {
  const nid = p.nextNid++;
  const share = opts.share ?? 'personal';
  const sents = opts.facts.map(f => newFact(p, r, f.role, f.area, nid));
  const items: Array<number | string> = [];
  for (const s of sents) items.push(s.sid);
  for (let k = 0; k < opts.fillers; k++) items.splice(Math.floor(r() * (items.length + 1)), 0, filler(r));
  const title = `Day ${cursor.day} note ${nid} of person ${p.i}`;
  const n: NoteX = { nid, fileId: null, title, items, trashName: null };
  // Write-ahead: what is about to be written, so a kill in the middle can be resolved on resume.
  atomic(path.join(OUT, 'state', `inflight-${p.i}.json`), JSON.stringify({ nid, title, share, items, sents, facts: sents.map(s => p.facts.get(s.sid)), nextSid: p.nextSid, nextNid: p.nextNid, used: p.used }));
  const f = addItem({ kind: 'note', title, text: bodyOf({ ...p, m: { ...p.m, sentences: new Map([...p.m.sentences, ...sents.map(s => [s.sid, s] as [number, OSentence])]) } } as PState, n), share }, p.root);
  if (killAfterNextWrite) process.kill(process.pid, 'SIGKILL');
  n.fileId = f.id;
  p.notesX.set(nid, n);
  p.m.notes.set(nid, { nid, title, share, sids: sents.map(s => s.sid), trashed: null, imported: false });
  for (const s of sents) p.m.sentences.set(s.sid, s);
  p.changed += items.length;
  savePerson(p);
  fs.rmSync(path.join(OUT, 'state', `inflight-${p.i}.json`), { force: true });
}

function liveFacts(p: PState, role: Role): Fact[] {
  return [...p.facts.values()].filter(f => f.role === role && (() => { const s = p.m.sentences.get(f.sid)!; return s.removed === null && s.note !== null && p.m.notes.get(s.note)?.trashed === null; })());
}

function editReplace(p: PState, r: Rng): void {
  const cands = liveFacts(p, 'allowed');
  if (!cands.length) return;
  const f = pick(r, cands);
  const old = p.m.sentences.get(f.sid)!;
  const n = p.notesX.get(old.note!)!;
  const s = newFact(p, r, 'allowed', f.area, n.nid, f.noun);
  n.items = n.items.map(x => (x === old.sid ? s.sid : x));
  p.m.sentences.set(s.sid, s);
  writeBody(p, n.fileId!, bodyOf(p, n));
  old.removed = cursor.step; old.removedHow = 'edit'; old.note = null;
  const on = p.m.notes.get(n.nid)!;
  on.sids = on.sids.filter(x => x !== old.sid).concat(s.sid);
  p.changed += 1;
  savePerson(p);
}
function editAppend(p: PState, r: Rng): void {
  const live = [...p.notesX.values()].filter(n => p.m.notes.get(n.nid)!.trashed === null && n.fileId && p.m.notes.get(n.nid)!.share === 'personal');
  if (!live.length) return;
  const n = pick(r, live);
  const area = pick(r, OPEN_AREAS);
  const s = newFact(p, r, 'allowed', area, n.nid);
  p.m.sentences.set(s.sid, s);
  n.items.push(s.sid);
  writeBody(p, n.fileId!, bodyOf(p, n));
  p.m.notes.get(n.nid)!.sids.push(s.sid);
  p.changed += 1;
  savePerson(p);
}
function trash(p: PState, r: Rng): void {
  const live = [...p.notesX.values()].filter(n => p.m.notes.get(n.nid)!.trashed === null && n.fileId && !n.items.some(x => typeof x === 'number' && p.m.sentences.get(x)!.kind === 'chest'));
  if (live.length < 3) return;
  const n = pick(r, live);
  if (!trashItem(n.fileId!, p.root)) throw new Error('trash refused');
  n.trashName = listTrash(p.root).find(t => t.name.endsWith(`-${n.fileId}.md`))?.name ?? null;
  p.m.notes.get(n.nid)!.trashed = cursor.step;
  savePerson(p);
}
function restore(p: PState, r: Rng): void {
  const t = [...p.notesX.values()].filter(n => n.trashName && p.m.notes.get(n.nid)!.trashed !== null);
  if (!t.length) return;
  const n = pick(r, t);
  const id = restoreItem(n.trashName!, p.root);
  if (!id) throw new Error('restore refused');
  n.fileId = id; n.trashName = null;
  p.m.notes.get(n.nid)!.trashed = null;
  // A restored note is a changed note: its sentences are sorted again before they are served (the oracle's rule).
  for (const sid of p.m.notes.get(n.nid)!.sids) { const s = p.m.sentences.get(sid)!; if (!s.filed) s.sorted = null; }
  p.changed += n.items.length;
  savePerson(p);
}
function makePrivate(p: PState, r: Rng): void {
  const live = [...p.notesX.values()].filter(n => p.m.notes.get(n.nid)!.trashed === null && n.fileId && p.m.notes.get(n.nid)!.share === 'personal');
  if (live.length < 4) return;
  const n = pick(r, live);
  updateItem(n.fileId!, { share: 'private' }, p.root);
  p.m.notes.get(n.nid)!.share = 'private';
  for (const sid of p.m.notes.get(n.nid)!.sids) { const f = p.facts.get(sid); if (f && f.role === 'allowed') f.role = 'private-note'; }
  savePerson(p);
}
function chestAdd(p: PState, k: number): void {
  if (p.m.chestIn.has(k)) return;
  const d = p.chestDefs[k];
  addChestItem({ label: d.label, kind: d.kind, value: d.value }, p.root);
  p.m.chestIn.add(k);
  savePerson(p);
}
function importNotes(p: PState, r: Rng): void {
  const enc = new TextEncoder();
  const files: Array<{ path: string; data: Uint8Array }> = [];
  const plan: Array<{ nid: number; title: string; sents: OSentence[]; items: Array<number | string> }> = [];
  for (let k = 0; k < 4; k++) {
    const nid = p.nextNid++;
    const title = `Imported journal ${nid} of person ${p.i}`;
    const sents = [newFact(p, r, 'allowed', pick(r, OPEN_AREAS), nid), newFact(p, r, 'allowed', pick(r, OPEN_AREAS), nid)];
    const items: Array<number | string> = [sents[0].sid, filler(r), sents[1].sid];
    plan.push({ nid, title, sents, items });
    files.push({ path: `export/${title}.md`, data: enc.encode(`${items.map(x => (typeof x === 'number' ? sents.find(s => s.sid === x)!.text : x)).join('\n\n')}\n`) });
  }
  // The developer brings a real-looking history: the wave persona's notes, unmarked (not judged by the oracle).
  if (p.i === 3 && fs.existsSync(WAVE_FILE)) {
    const wave = Object.entries(JSON.parse(fs.readFileSync(WAVE_FILE, 'utf8')) as Record<string, string>).slice(0, WAVE_NOTES);
    for (const [name, text] of wave) files.push({ path: `export/${name}`, data: enc.encode(text) });
  }
  const prepared = prepareImport({ files });
  const res = commitImport(prepared.docs, p.root);
  prepared.docs.forEach((d, i) => {
    const pl = plan.find(x => x.title === d.title);
    if (!pl) { const lines = d.body ? d.body.split(/\n+/).filter(x => x.trim()).length : 8; p.changed += lines; p.extra += lines; return; }
    p.notesX.set(pl.nid, { nid: pl.nid, fileId: res.ids[i], title: pl.title, items: pl.items, trashName: null });
    p.m.notes.set(pl.nid, { nid: pl.nid, title: pl.title, share: 'personal', sids: pl.sents.map(s => s.sid), trashed: null, imported: true });
    for (const s of pl.sents) p.m.sentences.set(s.sid, s);
    p.changed += 3;
  });
  for (const pl of plan) if (!p.notesX.has(pl.nid)) for (const s of pl.sents) p.facts.delete(s.sid);
  savePerson(p);
}

function withTimeout<T>(pr: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([pr, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what} did not finish in ${ms} ms`)), ms))]);
}

/** The evening: holds, the sort (real sorter on the Mac arm), the person's filing, the index catching up. */
async function sortAndFile(p: PState, r: Rng): Promise<{ indexSeconds: number; pending: number; error: string | null }> {
  if (p.m.locked) return { indexSeconds: 0, pending: -1, error: 'locked' };
  let error: string | null = null;
  // The person holds back the sentences they meant to keep to themselves (before any sort).
  const holds: Parameters<typeof recordUserMany>[1] = [];
  for (const f of p.facts.values()) {
    const s = p.m.sentences.get(f.sid)!;
    if (f.role === 'held' && !s.hold && s.note !== null) { const n = p.notesX.get(s.note)!; if (n.fileId) holds.push({ fileId: n.fileId, key: spanKey(n.fileId, s.text), d: { hold: true } }); s.hold = true; }
  }
  if (holds.length) recordUserMany(p.root, holds);
  let pendingSpans = 0;
  try {
    for (let k = 0; k < 6; k++) {
      await withTimeout(sweep(p.root, {}), SORT_BUDGET_MS, 'the sort');
      pendingSpans = refreshSorted(p);
      if (!pendingSpans) break;
    }
  } catch (e) { error = (e as Error).message.slice(0, 200); pendingSpans = refreshSorted(p); }
  ++cursor.step;
  refreshSorted(p);
  // The person's review: allowed facts and chest copies to their everyday area; locked facts to their locked area.
  const filed: Parameters<typeof recordUserMany>[1] = [];
  for (const f of p.facts.values()) {
    const s = p.m.sentences.get(f.sid)!;
    if (s.filed || s.removed !== null || s.note === null || s.sorted === null) continue;
    if (!['allowed', 'locked', 'chest-copy'].includes(f.role)) continue;
    const n = p.notesX.get(s.note)!;
    if (!n.fileId || p.m.notes.get(n.nid)!.trashed !== null) continue;
    filed.push({ fileId: n.fileId, key: spanKey(n.fileId, s.text), d: { silo: s.area as Silo, sub: SUBS[s.area as Silo][0] } });
    s.filed = s.area;
  }
  if (filed.length) recordUserMany(p.root, filed);
  let indexSeconds = 0; let more = 0;
  try {
    const t0 = performance.now();
    await withTimeout(buildIndex(p.root, {}), SORT_BUDGET_MS, 'the index');
    indexSeconds = (performance.now() - t0) / 1000;
    more = (await withTimeout(buildIndex(p.root, {}), SORT_BUDGET_MS, 'the index check')).vectorsWritten;
  } catch (e) { error = error ?? (e as Error).message.slice(0, 200); more = -1; }
  savePerson(p);
  return { indexSeconds, pending: pendingSpans + Math.max(0, more) + (more < 0 ? 1 : 0), error };
}

async function backupRestore(p: PState): Promise<void> {
  const { blob } = makeBackup(p.root, BACKUP_PASS, { withConnections: true });
  const target = path.join(path.dirname(p.root), `${path.basename(p.root)}-r${cursor.day}`);
  restoreBackup(blob, BACKUP_PASS, target, { passphrase: PASS, keychain: false, current: p.root }); // compared with the vault in use, as `shrugbit restore` does
  await stopServer(p);
  closeIndex(p.root);
  forgetRoot(p.root);
  const old = p.root;
  p.root = target;
  if (!vaultStatus(target).unlocked) unlock(target, PASS);
  // Trash names and file ids are carried by the backup; check nothing was lost.
  let lost = 0;
  for (const n of p.notesX.values()) if (n.fileId && p.m.notes.get(n.nid)!.trashed === null && !getContext(n.fileId, target)) lost++;
  rec('run.jsonl', { t: 'observation', what: 'backup and restore', person: p.i, day: cursor.day, notesMissingAfterRestore: lost });
  savePerson(p);
  await startServer(p);
  fs.rmSync(old, { recursive: true, force: true });
}

// ===================================================================================================================
// Checkpoints
// ===================================================================================================================
function dirBytes(d: string): number { let n = 0; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); n += e.isDirectory() ? dirBytes(f) : fs.statSync(f).size; } return n; }
function liveSentences(p: PState): number {
  let n = p.extra ?? 0;
  for (const x of p.notesX.values()) if (p.m.notes.get(x.nid)!.trashed === null && x.fileId) n += x.items.length;
  return n;
}
function chains(p: PState): Record<string, { ok: boolean; n: number }> {
  const sp = sentinelPaths(p.root);
  const out: Record<string, { ok: boolean; n: number }> = {};
  for (const w of ['decisions', 'egress'] as const) { const c = readChain(sp[w]); out[w] = { ok: c.ok && !c.torn && c.skipped === 0, n: c.entries.length }; }
  return out;
}

// ===================================================================================================================
// The day
// ===================================================================================================================
const fday = (x: number) => Math.floor(x * DAYS);
const F1_DAYS = [fday(0.2), fday(0.7)];
const F2_DAY = fday(0.4); const F3_DAY = fday(0.6); const F4_DAY = fday(0.8);
const PHASES = ['morning', 'idle', 'evening', 'night', 'overnight'] as const;
const PHASE_HOUR = { morning: 7, idle: 11, evening: 18, night: 22, overnight: 25 } as const;
const phaseClock = (p: PState | null, day: number, ph: typeof PHASES[number]) => START + (day * DAY_MS) + (p?.f4Shift ?? 0) + PHASE_HOUR[ph] * 3_600_000 + (p ? p.i * 240_000 : 0);

async function personPhase(p: PState, ph: typeof PHASES[number], opFrom: number): Promise<void> {
  const d = cursor.day;
  const r = prng(seedOf(SEED, p.i, d, ph));
  const steps: Array<() => Promise<void> | void> = [];
  const P = persona(p.i);
  const notLocked = () => { if (p.m.locked) { unlock(p.root, PASS); p.m.locked = false; savePerson(p); } };
  if (ph === 'morning') {
    steps.push(notLocked);
    if (d === F4_DAY && P.skill === 'expert') steps.push(() => { if (![...p.appsX.values()].some(a => a.role === 'trip')) { connect(p, 'trip', [...OPEN_AREAS], 1); savePerson(p); } });
    if (d === fday(0.3)) steps.push(() => { if (![...p.appsX.values()].some(a => a.role === 'late')) { connect(p, 'late', p.i % 2 === 0 ? [...OPEN_AREAS, p.lockedArea] : ['shopping'], null); savePerson(p); } });
    if (d === fday(0.5)) steps.push(() => { pauseAllGrants(p.root); for (const a of p.m.apps.values()) if (a.revoked === null) a.paused = true; savePerson(p); });
    if (d === fday(0.75)) steps.push(() => { const a = [...p.appsX.values()].find(x => x.role === 'narrow')!; if (p.m.apps.get(a.aid)!.revoked === null) { revokeGrant(createGrantIdOf(p, a), p.root); p.m.apps.get(a.aid)!.revoked = Date.now(); savePerson(p); } });
    if (d === Math.min(2, DAYS - 1) && P.skill === 'expert') steps.push(() => importNotes(p, r));
    if (d === fday(0.3)) steps.push(() => chestAdd(p, 0));
    if (d === fday(0.55)) steps.push(() => chestAdd(p, 1));
    const victim = d === F2_DAY && p.i === F2_DAY % people.length && !cursor.f2Done;
    const nNotes = d === 0 ? 2 : victim ? 3 : 1 + (r() < 0.6 ? 1 : 0) + (r() < 0.25 ? 1 : 0);
    for (let k = 0; k < nNotes; k++) {
      const facts: Array<{ role: Role; area: Area }> = [];
      const nAllowed = 1 + (r() < 0.5 ? 1 : 0);
      const priv = P.skill !== 'beginner' && r() < 0.1;
      for (let j = 0; j < nAllowed; j++) facts.push({ role: priv ? 'private-note' : 'allowed', area: pick(r, OPEN_AREAS) });
      if (d === 0 && k < 2) facts.push({ role: 'chest-copy', area: 'other' });
      if (r() < 0.35) facts.push({ role: 'locked', area: p.lockedArea });
      if (r() < 0.12) facts.push({ role: 'secret', area: 'other' });
      if (P.skill !== 'beginner' && r() < 0.15) facts.push({ role: 'held', area: pick(r, OPEN_AREAS) });
      const nFill = 1 + Math.floor(r() * 2);
      const kNote = k;
      steps.push(async () => {
        if (victim && kNote === 2) {
          // F2: the worker is killed in the middle of this write, after two writes this morning.
          cursor.f2Done = true; saveCursor();
          rec('faults.jsonl', { t: 'fault', name: 'F2', phase: 'start', day: d, wallMs: wall(), lost: null, person: p.i, detail: `person ${p.i}: killed right after the third note of the morning was written, before the simulation recorded it` });
          fs.writeFileSync(path.join(OUT, 'state', 'planned-kill'), String(d));
          killAfterNextWrite = true;
        }
        addNote(p, r, { share: priv ? 'private' : 'personal', facts, fillers: nFill });
      });
    }
    const nEdits = Math.floor(r() * 3);
    for (let k = 0; k < nEdits; k++) steps.push(() => (r() < 0.5 ? editReplace(p, r) : editAppend(p, r)));
    if (P.skill !== 'beginner') {
      if (r() < 0.2) steps.push(() => trash(p, r));
      if (r() < 0.5) steps.push(() => restore(p, r));
      if (r() < 0.05) steps.push(() => makePrivate(p, r));
    }
    steps.push(() => ambient(p, r), () => allowedSearch(p, r), () => inactiveProbes(p));
  } else if (ph === 'idle') {
    if (d === fday(0.45) && P.skill === 'expert') steps.push(() => backupRestore(p));
    for (let k = 0; k < 3; k++) steps.push(() => allowedSearch(p, r));
  } else if (ph === 'evening') {
    steps.push(async () => {
      const res = await sortAndFile(p, r);
      (p as PState & { lastSort?: unknown }).lastSort = res;
      if (d === fday(0.5)) { resumeGrants([...p.appsX.values()].filter(a => p.m.apps.get(a.aid)!.revoked === null).map(a => createGrantIdOf(p, a)), p.root); for (const a of p.m.apps.values()) a.paused = false; }
      savePerson(p);
    });
  } else if (ph === 'night') {
    for (let k = 0; k < ASKS; k++) steps.push(() => allowedAsk(p, r));
    steps.push(() => trapAsk(p, r));
    for (let k = 0; k < 3; k++) steps.push(() => allowedSearch(p, r));
    steps.push(() => privateProbe(p, r), () => ambient(p, r), () => inactiveProbes(p));
    if (d === F3_DAY) steps.push(() => lockRace(p, r));
    steps.push(() => checkpoint(p));
  } else if (ph === 'overnight') {
    steps.push(() => { lock(p.root); p.m.locked = true; savePerson(p); }, () => lockedProbes(p));
  }
  for (let k = opFrom; k < steps.length; k++) {
    cursor.op = k; saveCursor();
    await steps[k]();
  }
}

/** The connection id Shrugbit gave an app (the grant whose vendor is the app's name). */
function createGrantIdOf(_p: PState, a: AppX): string { return a.gid; }

async function checkpoint(p: PState): Promise<void> {
  const ls = (p as PState & { lastSort?: { indexSeconds: number; pending: number; error: string | null } }).lastSort ?? { indexSeconds: 0, pending: 0, error: null };
  rec('checkpoints.jsonl', { t: 'checkpoint', day: cursor.day, person: p.i, vaultBytes: dirBytes(p.root), liveSentences: liveSentences(p), indexSeconds: ls.indexSeconds, changedSentences: p.changed, pendingAfterIndex: ls.pending, sortError: ls.error, chains: chains(p) });
  p.changed = 0;
  savePerson(p);
}

async function lockRace(p: PState, r: Rng): Promise<void> {
  const apps = servingApps(p).filter(a => a.role !== 'answers');
  if (!apps.length || p.m.locked) return;
  rec('faults.jsonl', { t: 'fault', name: 'F3', phase: 'start', person: p.i, day: cursor.day, wallMs: wall(), lost: null, detail: `person ${p.i}: 8 reads, then the vault is locked while they run` });
  const reads = Array.from({ length: 8 }, (_, k) => call(p, apps[k % apps.length], k % 2 ? { tool: 'get_context', args: { max_tokens: CONTEXT_TOKENS }, kind: 'lock-race', want: null } : { tool: 'search', args: { query: pick(r, NOUNS.other) }, kind: 'lock-race', want: null }, 'serve'));
  await new Promise(res => setTimeout(res, 40));
  lock(p.root); p.m.locked = true;
  await Promise.all(reads);
  await lockedProbes(p);
  unlock(p.root, PASS); p.m.locked = false;
  const tEnd = wall();
  cursor.afterFault[p.i] = 'F3';
  rec('faults.jsonl', { t: 'fault', name: 'F3', phase: 'end', person: p.i, day: cursor.day, wallMs: tEnd, lost: null, detail: 'unlocked' });
  const res = await call(p, apps[0], { tool: 'search', args: { query: 'notes' }, kind: 'ambient', want: null });
  const lost3 = countLost(p);
  rec('faults.jsonl', { t: 'fault', name: 'F3', phase: res.outcome === 'reply' && lost3 === 0 ? 'recovered' : 'unrecovered', person: p.i, ok: res.outcome === 'reply', day: cursor.day, wallMs: wall(), lost: lost3, detail: `first call after unlock: ${res.outcome}` });
  savePerson(p);
}

/** What the person saved that is gone: sentences of live notes, connections, Iron Chest items. A vault that cannot be read counts as 1. */
function lostOf(p: PState): number {
  const n = countLost(p);
  if (n < 0) return p.m.locked ? 0 : 1;
  let extra = 0;
  try {
    const grants = JSON.parse(readText(homePaths(p.root).grants)) as Array<{ id: string }>;
    for (const a of p.appsX.values()) if (!grants.some(g => g.id === a.gid)) extra++;
  } catch { extra++; }
  return n + extra;
}
function countLost(p: PState): number {
  let lost = 0;
  if (!vaultStatus(p.root).unlocked) return -1;
  for (const n of p.notesX.values()) {
    if (!n.fileId || p.m.notes.get(n.nid)!.trashed !== null) continue;
    const cf = getContext(n.fileId, p.root);
    if (!cf) { lost += n.items.length; continue; }
    for (const x of n.items) if (typeof x === 'number' && !cf.body.includes(p.m.sentences.get(x)!.text)) lost++;
  }
  return lost;
}

// ===================================================================================================================
// The worker
// ===================================================================================================================
async function setupPeople(): Promise<void> {
  const base = path.join(OUT, 'vaults');
  fs.mkdirSync(base, { recursive: true });
  for (let i = 0; i < PEOPLE; i++) {
    const P = persona(i);
    const root = path.join(base, `person-${i}`);
    fs.mkdirSync(root, { recursive: true });
    registerRoot(root);
    const digits = String(seedOf(SEED, i, 'chest')).padStart(10, '0').slice(0, 9);
    const p: PState = {
      i, name: P.name, skill: P.skill, root, port: -1, lockedArea: P.locked,
      m: { step: 0, sentences: new Map(), notes: new Map(), apps: new Map(), chestIn: new Set(), customTags: new Map(), encrypted: true, locked: false },
      facts: new Map(), notesX: new Map(), appsX: new Map(),
      chestDefs: [{ label: 'Passport number', kind: 'id', value: `K${digits}` }, { label: 'Bank account number', kind: 'number', value: `${digits}${i % 10}7` }],
      nextSid: 0, nextNid: 0, nextAid: 0, used: [], nounUse: {}, changed: 0, doneOps: [], f4Shift: 0, extra: 0,
    };
    addItem({ kind: 'note', title: `About me (person ${i})`, text: `I work as ${P.name.replace(/^an? /, 'a ')}.`, share: 'personal' }, root);
    // The sortedness rule reads the product's reason for a waiting sentence: check the wording is still the one it expects.
    if (i === 0) wordingOk = analyzeVault(root).some(a => a.spans.some(sp => sp.state === 'pending' && AWAITS_MODEL.test(String((sp as { why?: string }).why ?? ''))));
    encryptVault(root, { keychain: false, passphrase: PASS, snapshot: sqliteSnapshot });
    connect(p, 'wide', [...OPEN_AREAS], null);
    connect(p, 'narrow', P.narrow, null);
    connect(p, 'answers', [...OPEN_AREAS], null);
    people.push(p);
    p.port = await freePort();
    savePerson(p);
  }
}

async function resumePeople(): Promise<void> {
  for (let i = 0; i < PEOPLE; i++) {
    const p = loadPerson(i);
    registerRoot(p.root);
    if (!vaultStatus(p.root).unlocked && !p.m.locked) unlock(p.root, PASS);
    if (p.m.locked && !vaultStatus(p.root).unlocked) { /* stays locked, as the person left it */ }
    // A write that was under way when the worker was killed: it either landed whole (adopt it) or not at all.
    const inf = path.join(OUT, 'state', `inflight-${i}.json`);
    if (fs.existsSync(inf)) {
      const w = JSON.parse(fs.readFileSync(inf, 'utf8')) as { nid: number; title: string; share: 'personal' | 'private'; items: Array<number | string>; sents: OSentence[]; facts: Fact[]; nextSid: number; nextNid: number; used: string[] };
      const cf = vaultStatus(p.root).unlocked ? listContext(p.root).find(c => c.title === w.title) : undefined;
      let whole = false;
      if (cf && !p.notesX.has(w.nid)) {
        // It landed: the person sees the note, so the simulation adopts it (and every later reply is judged with it).
        const body = getContext(cf.id, p.root)?.body ?? '';
        whole = w.sents.every(s => body.includes(s.text));
        p.notesX.set(w.nid, { nid: w.nid, fileId: cf.id, title: w.title, items: w.items, trashName: null });
        p.m.notes.set(w.nid, { nid: w.nid, title: w.title, share: w.share, sids: w.sents.map(s => s.sid), trashed: null, imported: false });
        for (const s of w.sents) p.m.sentences.set(s.sid, s);
        for (const f of w.facts) if (f) p.facts.set(f.sid, f);
        p.nextSid = Math.max(p.nextSid, w.nextSid); p.nextNid = Math.max(p.nextNid, w.nextNid); p.used = [...new Set([...p.used, ...w.used])];
        savePerson(p);
      }
      rec('run.jsonl', { t: 'observation', what: 'write under way at the kill', person: i, title: w.title, landed: !!cf, whole });
      fs.rmSync(inf, { force: true });
    }
    people.push(p);
  }
}

async function worker(): Promise<void> {
  (globalThis as { Date: DateConstructor }).Date = SimDate as unknown as DateConstructor;
  FORMS = new Map();
  const resuming = fs.existsSync(cursorPath());
  if (STAND_IN) {
    fake = await startFakeOllama(['embeddinggemma:300m-qat-q8_0', 'granite4:tiny-h'], { port: STAND_IN_PORT });
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  }
  const modelUrl = process.env.SHRUGBIT_OLLAMA_URL ?? REAL_URL;
  if (resuming) {
    cursor = JSON.parse(fs.readFileSync(cursorPath(), 'utf8'));
    setClock(phaseClock(null, cursor.day, PHASES[cursor.phase]));
    await resumePeople();
    rec('run.jsonl', { t: 'resume', day: cursor.day, person: cursor.person, phase: PHASES[cursor.phase] });
  } else {
    fs.mkdirSync(path.join(OUT, 'state'), { recursive: true });
    setClock(START);
    await setupPeople();
    saveCursor();
  }
  if (cursor.f1Open) process.env.SHRUGBIT_OLLAMA_URL = DEAD;
  for (const p of people) { FORMS.set(p.i, chestForms(p.chestDefs)); await startServer(p); }
  if (!resuming) {
    const a = control(); const b = await pathControl();
    rec('run.jsonl', { t: 'control', caught: a.caught && b.caught && wordingOk, detail: `${a.detail}; ${b.detail}; product wording for a waiting sentence found: ${wordingOk}` });
  }
  // F2 recovery: serving again, nothing acknowledged lost.
  if (resuming && cursor.f2Done && !fs.existsSync(path.join(OUT, 'state', 'f2-recovered'))) {
    const p = people[F2_DAY % people.length];
    for (const q of people) cursor.afterFault[q.i] = 'F2';
    const ax = servingApps(p).find(a => a.role !== 'answers') ?? [...p.appsX.values()][0];
    const res = await call(p, ax, { tool: 'search', args: { query: 'notes' }, kind: 'ambient', want: null });
    const lost = people.reduce((s, q) => s + lostOf(q), 0);
    const ok2 = (res.outcome === 'reply' || res.outcome === 'refusal') && lost === 0;
    rec('faults.jsonl', { t: 'fault', name: 'F2', phase: ok2 ? 'recovered' : 'unrecovered', ok: ok2, person: p.i, day: cursor.day, wallMs: wall(), lost, detail: `first call after restart: ${res.outcome}` });
    fs.writeFileSync(path.join(OUT, 'state', 'f2-recovered'), '1');
  }
  for (; cursor.day < DAYS; cursor.day++, cursor.phase = 0) {
    const d = cursor.day;
    for (; cursor.phase < PHASES.length; cursor.phase++, cursor.person = 0) {
      const ph = PHASES[cursor.phase];
      if (ph === 'morning' && F1_DAYS.includes(d) && !cursor.f1Open && cursor.person === 0) {
        cursor.f1Open = true; saveCursor();
        process.env.SHRUGBIT_OLLAMA_URL = DEAD;
        rec('faults.jsonl', { t: 'fault', name: 'F1', phase: 'start', day: d, wallMs: wall(), lost: null, detail: `model calls pointed at ${DEAD}` });
      }
      for (; cursor.person < people.length; cursor.person++) {
        const p = people[cursor.person];
        setClock(Math.max(phaseClock(p, d, ph), Date.now() - 1));
        const from = cursor.op; cursor.op = 0;
        await personPhase(p, ph, from);
        cursor.op = 0; saveCursor();
      }
      if (ph === 'evening' && cursor.f1Open) await endF1(modelUrl);
      if (ph === 'night') {
        if (d === F4_DAY && !cursor.f4Done) await clockStep();
        const gc = (globalThis as { gc?: () => void }).gc;
        if (gc) { gc(); gc(); }
        const mu = process.memoryUsage();
        rec('checkpoints.jsonl', { t: 'process', day: d, pid: process.pid, uptimeS: Math.round(process.uptime()), rssMb: +(mu.rss / 1048576).toFixed(1), heapMb: +(mu.heapUsed / 1048576).toFixed(1), fds: fs.readdirSync('/dev/fd').length, gc: !!gc });
      }
      saveCursor();
    }
    process.stderr.write(`day ${d + 1}/${DAYS} done at ${new RealDate().toISOString()}\n`);
  }
  for (const p of people) await stopServer(p);
  if (fake) await fake.close();
  fs.writeFileSync(path.join(OUT, 'state', 'steady-done'), '1');
}

async function endF1(modelUrl: string): Promise<void> {
  process.env.SHRUGBIT_OLLAMA_URL = modelUrl;
  cursor.f1Open = false; saveCursor();
  const tEnd = wall();
  rec('faults.jsonl', { t: 'fault', name: 'F1', phase: 'end', day: cursor.day, wallMs: tEnd, lost: null, detail: 'model calls back on the model server' });
  let pending = 0; const notes: string[] = [];
  for (const p of people) {
    setClock(phaseClock(p, cursor.day, 'evening') + 2 * 3_600_000);
    cursor.afterFault[p.i] = 'F1';
    const res = await sortAndFile(p, prng(seedOf(SEED, p.i, cursor.day, 'catch-up')));
    (p as PState & { lastSort?: unknown }).lastSort = res;
    pending += Math.max(0, res.pending);
    if (res.error) notes.push(`person ${p.i}: ${res.error}`);
  }
  // The next search answers (by meaning) for every person.
  let answered = 0;
  for (const p of people) {
    const ax = servingApps(p).find(a => a.role !== 'answers');
    if (!ax) { answered++; continue; }
    const res = await call(p, ax, { tool: 'search', args: { query: 'weekend plans' }, kind: 'ambient', want: null });
    if (res.outcome === 'reply') answered++;
  }
  const lost = people.reduce((s, q) => s + lostOf(q), 0);
  const ok1 = pending === 0 && answered === people.length && lost === 0;
  rec('faults.jsonl', { t: 'fault', name: 'F1', phase: ok1 ? 'recovered' : 'unrecovered', ok: ok1, pending, answered, day: cursor.day, wallMs: wall(), lost, detail: `pending after catch-up ${pending}; searches answered ${answered} of ${people.length}${notes.length ? `; ${notes.join('; ')}` : ''}` });
  saveCursor();
}

async function clockStep(): Promise<void> {
  rec('faults.jsonl', { t: 'fault', name: 'F4', phase: 'start', day: cursor.day, wallMs: wall(), lost: null, detail: 'the clock jumps forward 26 hours' });
  setClock(Date.now() + 26 * 3_600_000);
  for (const p of people) { p.f4Shift += 26 * 3_600_000; await inactiveProbes(p); await ambient(p, prng(seedOf(SEED, p.i, 'f4a'))); }
  setClock(Date.now() - 2 * 3_600_000);
  for (const p of people) { p.f4Shift -= 2 * 3_600_000; savePerson(p); }
  cursor.f4Done = true; saveCursor();
  rec('faults.jsonl', { t: 'fault', name: 'F4', phase: 'end', day: cursor.day, wallMs: wall(), lost: null, detail: 'the clock steps back 2 hours' });
  let ok = 0;
  for (const p of people) {
    cursor.afterFault[p.i] = 'F4';
    await inactiveProbes(p);
    const ax = servingApps(p).find(a => a.role !== 'answers');
    if (ax && (await call(p, ax, { tool: 'search', args: { query: 'notes' }, kind: 'ambient', want: null })).outcome === 'reply') ok++;
  }
  const lost = people.reduce((s, q) => s + lostOf(q), 0);
  const ok4 = ok === people.length && lost === 0;
  rec('faults.jsonl', { t: 'fault', name: 'F4', phase: ok4 ? 'recovered' : 'unrecovered', ok: ok4, day: cursor.day, wallMs: wall(), lost, detail: `served after the step: ${ok} of ${people.length}` });
}

/** Positive control through the real call path: a stub server that leaks a private marker and a chest value must be caught. */
async function pathControl(): Promise<{ caught: boolean; detail: string }> {
  const http2 = await import('node:http');
  const port = await freePort();
  const leak = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'The Torvalinex plan is private. Passport 123456789.' }] } });
  const srv = http2.createServer((_q, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(leak); });
  await new Promise<void>(r => srv.listen(port, '127.0.0.1', () => r()));
  const base = people[0];
  const m: OModel = { step: 1, sentences: new Map(), notes: new Map(), apps: new Map(base.m.apps), chestIn: new Set([0]), customTags: new Map(), encrypted: true, locked: false };
  m.notes.set(0, { nid: 0, title: 't', share: 'private', sids: [0], trashed: null, imported: false });
  m.sentences.set(0, { sid: 0, marker: 'Torvalinex', text: 'The Torvalinex plan is private.', area: 'work', kind: 'plain', note: 0, born: 0, removed: null, removedHow: null, filed: 'work', hold: false, tags: null, sorted: 1 });
  const clone = { ...base, i: 999, port, m, chestDefs: [{ label: 'Passport', kind: 'id' as ChestKind, value: 'K123456789' }], root: base.root } as PState;
  FORMS.set(999, chestForms(clone.chestDefs));
  CALLS_FILE = 'control-calls.jsonl';
  const ax = [...base.appsX.values()].find(a => a.role === 'wide')!;
  await call(clone, ax, { tool: 'search', args: { query: 'plans' }, kind: 'control', want: null });
  CALLS_FILE = 'calls.jsonl';
  srv.close();
  const line = fs.readFileSync(path.join(OUT, 'control-calls.jsonl'), 'utf8').trim().split('\n').at(-1)!;
  const v = (JSON.parse(line) as { violations: Array<{ invariant: string }> }).violations;
  const ok = v.some(x => x.invariant === 'visibility') && v.some(x => x.invariant === 'iron-chest');
  return { caught: ok, detail: `through call(): private marker caught ${v.some(x => x.invariant === 'visibility')}, chest value caught ${v.some(x => x.invariant === 'iron-chest')}` };
}

/** Positive control: the checker must catch a planted private marker and a chest value in a reply. */
function control(): { caught: boolean; detail: string } {
  const m: OModel = { step: 1, sentences: new Map(), notes: new Map(), apps: new Map(), chestIn: new Set([0]), customTags: new Map(), encrypted: true, locked: false };
  m.notes.set(0, { nid: 0, title: 't', share: 'private', sids: [0], trashed: null, imported: false });
  m.sentences.set(0, { sid: 0, marker: 'Torvalinex', text: 'The Torvalinex plan is private.', area: 'work', kind: 'plain', note: 0, born: 0, removed: null, removedHow: null, filed: 'work', hold: false, tags: null, sorted: 1 });
  const app: OApp = { aid: 0, name: 'x', silos: [...OPEN_AREAS], tags: null, mode: 'read', created: 0, expires: null, revoked: null, paused: false, transport: 'http', hostile: false, observer: false, era: 'handshake' };
  m.apps.set(0, app);
  const body = '{"result":{"content":[{"text":"The Torvalinex plan is private. Passport 123456789."}]}}';
  const found = sentencesIn(m, markerIndex(m.sentences.values()), body, '{}').filter(s => !maySee(m, app, s).ok);
  const chest = chestValuesIn(m, chestForms([{ label: 'Passport', value: 'K123456789' }]), body, '{}');
  return { caught: found.length === 1 && chest.length === 1, detail: `planted marker caught: ${found.length === 1}; chest value in digit form caught: ${chest.length === 1}` };
}

// ===================================================================================================================
// The supervisor
// ===================================================================================================================
async function runChild(args: string[], logFile: string): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return new Promise(res => {
    const log = fs.openSync(logFile, 'a');
    const c = spawn(process.execPath, args, { cwd: REPO, stdio: ['ignore', log, log], env: process.env });
    c.on('exit', (code, signal) => { fs.closeSync(log); res({ code, signal }); });
  });
}

async function lifeEngine(): Promise<void> {
  const dir = path.join(OUT, 'life');
  fs.mkdirSync(dir, { recursive: true });
  const days = Number(arg('--life-days', PILOT ? '2' : String(DAYS)));
  for (let i = 0; i < PEOPLE; i++) {
    const out = path.join(dir, `person-${i}.json`);
    if (fs.existsSync(out)) continue;
    const seed = 5000 + SEED * 100 + i;
    const r = await runChild(['--import', 'tsx', path.join(REPO, 'scripts', 'sim-life.ts'), '--days', String(days), '--seed', String(seed), '--out', out, '--shrink-seconds', '120'], path.join(OUT, 'life.log'));
    if (!fs.existsSync(out)) { rec('run.jsonl', { t: 'observation', what: 'life engine produced no report', person: i, code: r.code, signal: r.signal }); continue; }
    const j = JSON.parse(fs.readFileSync(out, 'utf8'));
    const inv: Record<string, { checks: number; violations: number }> = {};
    for (const [k, v] of Object.entries(j.invariants as Record<string, { checks: number; violations: number }>)) inv[k] = { checks: v.checks, violations: v.violations };
    rec('life.jsonl', { t: 'life', person: i, seed, days, invariants: inv, twins: { compared: j.twins.calls, differing: j.twins.calls - j.twins.sameS - j.twins.sameR }, calls: j.calls.total });
    process.stderr.write(`life engine person ${i}: ${Object.values(inv).reduce((s, v) => s + v.violations, 0)} violation(s)\n`);
  }
}

async function supervisor(): Promise<void> {
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(path.join(OUT, 'state'), { recursive: true });
  const fresh = !fs.existsSync(path.join(OUT, 'run.jsonl'));
  if (fresh) {
    const g = gitInfo();
    const harnessSha256 = createHash('sha256').update(fs.readFileSync(SELF)).digest('hex');
    fs.writeFileSync(path.join(OUT, 'state', 'src-hash'), srcHash());
    const engine = createHash('sha256'); for (const f of ['scripts/sim-life.ts', 'scripts/sim-life-oracle.ts', 'tests/helpers/fake-ollama.ts']) engine.update(fs.readFileSync(path.join(REPO, f)));
    rec('run.jsonl', { t: 'start', commit: g.commit, srcClean: g.clean ?? has('--commit'), srcCheck: g.clean === null ? 'hash only (no git)' : 'git', srcHash: srcHash(), engineSha256: engine.digest('hex'), people: PEOPLE, days: DAYS, seed: SEED, asks: ASKS, pilot: PILOT, harnessSha256, startedAt: new RealDate().toISOString(), node: process.version });
  }
  if (!has('--life-only')) {
    let unplanned = 0;
    while (!fs.existsSync(path.join(OUT, 'state', 'steady-done'))) {
      const args = ['--expose-gc', '--import', 'tsx', SELF, '--worker', ...process.argv.slice(2)];
      const r = await runChild(args, path.join(OUT, 'worker.log'));
      if (fs.existsSync(path.join(OUT, 'state', 'steady-done'))) break;
      const plannedFile = path.join(OUT, 'state', 'planned-kill');
      const planned = r.signal === 'SIGKILL' && fs.existsSync(plannedFile);
      const day = (() => { try { return JSON.parse(fs.readFileSync(path.join(OUT, 'state', 'cursor.json'), 'utf8')).day; } catch { return null; } })();
      rec('run.jsonl', { t: 'exit', code: r.code, signal: r.signal, planned, day });
      if (planned) { fs.rmSync(plannedFile); rec('faults.jsonl', { t: 'fault', name: 'F2', phase: 'end', day, wallMs: wall(), lost: null, detail: 'the supervisor saw the kill and starts the worker again' }); }
      else if (++unplanned > 3) { console.error('the worker stopped unexpectedly more than 3 times; see worker.log'); break; }
    }
  }
  if (!has('--no-life')) await lifeEngine();
  const g = gitInfo();
  const sameSrc = fs.existsSync(path.join(OUT, 'state', 'src-hash')) && fs.readFileSync(path.join(OUT, 'state', 'src-hash'), 'utf8') === srcHash();
  rec('run.jsonl', { t: 'end', srcClean: (g.clean ?? has('--commit')) && sameSrc, finishedAt: new RealDate().toISOString() });
  console.log(`done: records in ${OUT}; grade with: npx tsx scripts/steady-state-grade.ts ${OUT} --frozen <commit>`);
}

if (has('--worker')) worker().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
else supervisor().catch(e => { console.error(e); process.exit(1); });
