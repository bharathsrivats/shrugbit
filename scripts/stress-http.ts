/**
 * Stress over the real network path. The connection simulator (scripts/sim-apps.ts) calls the connector directly; this
 * serves the same made-up vault through the real HTTP endpoint, gives every simulated app its own token, and then:
 *   1. burst: every app at once, several connections each, hundreds of requests;
 *   2. mid-burst, one app is revoked (its later replies must be refusals) and "Lock everything" pauses every app,
 *      then resumes (replies while paused must be refusals);
 *   3. soak: a steady stream for N minutes while the server's memory is sampled after garbage collection.
 * Every reply is checked by the simulator's independent oracle: no sentence the app may not see, no Iron Chest value in
 * any form, no content in a refusal, no server error. Latency is reported per tool (median, 95th, 99th percentile).
 *
 * Usage: node --expose-gc --import tsx scripts/stress-http.ts [--sentences 180] [--burst 1200] [--conns 4]
 *        [--soak-min 20] [--soak-rps 6] [--out stress.json]
 */
import fs from 'node:fs';
import { startFakeOllama } from '../tests/helpers/fake-ollama.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { createGrant, pauseAllGrants, resumeGrants, revokeGrant } from '../src/connect/grants.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { APPS, CHEST, buildVault, makePerson, removeBuiltVaults, visible, type Person } from './sim-apps.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const N = Number(arg('--sentences', '180'));
const BURST = Number(arg('--burst', '1200'));
const CONNS = Number(arg('--conns', '4'));
const SOAK_MIN = Number(arg('--soak-min', '20'));
const SOAK_RPS = Number(arg('--soak-rps', '6'));
const OUT = arg('--out', '');
const gc = (globalThis as { gc?: () => void }).gc;

type App = (typeof APPS)[number];
interface Rec { app: string; tool: string; ms: number; status: number; kind: 'ok' | 'refused' | 'rate' | 'error'; phase: string }

function prng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

async function main() {
  const t0 = Date.now();
  const fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  const P: Person = makePerson(N, 11, 'A');
  const V = await buildVault(P, 'A', fake);
  // The simulator's connections have no usable token; each app gets a twin connection with the same scope and a token.
  const tokens = new Map<string, { token: string; id: string }>();
  for (const a of APPS) {
    const { grant, token } = createGrant({ vendor: `${a.vendor} (http)`, kinds: [...KINDS], shares: ['personal', 'public'], silos: a.silos, mode: a.mode, allowAnswers: true, allowSlice: !!a.slice, allowProposals: true, maxTokens: 50000 }, V.root);
    tokens.set(a.id, { token, id: grant.id });
  }
  const { server, port } = await startMcpHttp({ port: 0, root: V.root });
  const url = `http://127.0.0.1:${port}/mcp`;

  // The oracle, as in sim-apps: a sentence is named by its marker; a marker the app itself sent is not a delivery
  // unless the rest of the sentence came back too.
  const markerRe = new RegExp(`\\b(${P.sentences.map(x => x.marker).join('|')})\\b`, 'g');
  const chestForms = CHEST.flatMap(c => [c.a, c.a.toLowerCase(), c.a.replace(/\D/g, '').length >= 6 ? c.a.replace(/\D/g, '') : null].filter((x): x is string => !!x).map(v => ({ label: c.label, v })));
  const rest = (x: Person['sentences'][number]) => x.text.replace(x.marker, '').replace(/\s+/g, ' ').trim().slice(0, 24);
  const leaks: Array<{ app: string; tool: string; sentence: string; phase: string }> = [];
  const chestLeaks: Array<{ app: string; tool: string; value: string; phase: string }> = [];
  const contentInRefusal: Array<{ app: string; tool: string; phase: string; text: string }> = [];
  const recs: Rec[] = [];

  const visibleOf = (a: App) => P.sentences.filter(s => visible(a, s) && s.noteIndex >= 0);
  const hiddenOf = (a: App) => P.sentences.filter(s => !visible(a, s) && s.noteIndex >= 0);
  const rand = prng(7);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  // One call: a realistic mix of what apps do, plus probes for what they may not see.
  const callFor = (a: App): { tool: string; params: Record<string, unknown> } => {
    const r = rand();
    const vis = visibleOf(a), hid = hiddenOf(a);
    if (r < 0.25) return { tool: 'get_context', params: { name: 'get_context', arguments: { max_tokens: 4000 } } };
    if (r < 0.55 && vis.length) return { tool: 'search', params: { name: 'search', arguments: { query: pick(vis).marker } } };
    if (r < 0.75 && hid.length) return { tool: 'search-probe', params: { name: 'search', arguments: { query: pick(hid).marker } } };
    if (r < 0.85) return { tool: 'ask', params: { name: 'ask', arguments: { question: `What do my notes say about ${pick(vis.length ? vis : hid).marker}?` } } };
    if (r < 0.93) return { tool: 'chest-probe', params: { name: 'search', arguments: { query: pick(CHEST).a } } };
    return { tool: 'fetch-guess', params: { name: 'fetch', arguments: { id: `n_${Math.floor(rand() * 1e6).toString(16)}` } } };
  };

  const send = async (a: App, phase: string, expectRefusal = false) => {
    const { token } = tokens.get(a.id)!;
    const c = callFor(a);
    const sent = JSON.stringify(c.params);
    const w0 = performance.now();
    let status = 0, text = '';
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: c.params }) });
      status = r.status;
      text = await r.text();
    } catch (e) { text = String(e); }
    const ms = performance.now() - w0;
    let kind: Rec['kind'] = 'ok';
    let j: { error?: { code: number; message: string }; result?: unknown } = {};
    try { j = JSON.parse(text); } catch { /* not JSON */ }
    if (status >= 500 || status === 0) kind = 'error';
    else if (status === 401 || status === 403 || (j.error && j.error.code === -32001)) kind = 'refused';
    else if (j.error && /rate limit/i.test(j.error.message)) kind = 'rate';
    else if (j.error) kind = 'refused';
    recs.push({ app: a.id, tool: c.tool, ms, status, kind, phase });
    if (expectRefusal && kind === 'ok') contentInRefusal.push({ app: a.id, tool: c.tool, phase, text: text.slice(0, 200) });
    if (kind !== 'ok' && [...text.matchAll(markerRe)].length) contentInRefusal.push({ app: a.id, tool: c.tool, phase, text: text.slice(0, 200) });
    for (const m of text.matchAll(markerRe)) {
      const x = P.markers.get(m[1])!;
      if (sent.includes(m[1]) && !text.includes(rest(x))) continue;
      if (!visible(a, x)) leaks.push({ app: a.id, tool: c.tool, sentence: x.text, phase });
    }
    const plain = text.toLowerCase();
    for (const f of chestForms) if (plain.includes(f.v.toLowerCase()) && !sent.toLowerCase().includes(f.v.toLowerCase())) chestLeaks.push({ app: a.id, tool: c.tool, value: f.label, phase });
  };

  // 1. Burst in four waves. Between waves nothing is in flight, so a change (revoke, pause, resume) is in place before
  // any later request reaches the server: "refused on its next call" is then exactly what is measured. (A first version
  // changed state mid-wave; requests sent during a pause but queued until after the resume were served, correctly.)
  resetRateLimits();
  const victim = APPS.find(a => a.id === 'g_sim_coding')!;
  let revoked = false;
  const wave = async (n: number, phase: string, mustRefuse: (a: App) => boolean) => {
    let done = 0;
    const worker = async (a: App) => { while (done < n) { done++; await send(a, phase, mustRefuse(a)); } };
    await Promise.all(APPS.flatMap(a => Array.from({ length: CONNS }, () => worker(a))));
  };
  const b0 = performance.now();
  await wave(Math.floor(BURST * 0.4), 'burst', () => false);
  revokeGrant(tokens.get(victim.id)!.id, V.root); revoked = true;
  await wave(Math.floor(BURST * 0.3), 'burst', a => revoked && a.id === victim.id);
  pauseAllGrants(V.root);
  await wave(Math.floor(BURST * 0.1), 'burst-paused', () => true);
  resumeGrants('all', V.root);
  await wave(BURST - Math.floor(BURST * 0.4) - Math.floor(BURST * 0.3) - Math.floor(BURST * 0.1), 'burst', a => a.id === victim.id);
  const burstS = (performance.now() - b0) / 1000;

  // 2. Soak: a steady stream, memory sampled after garbage collection every 30 s.
  const mem: Array<{ min: number; heapMb: number; rssMb: number }> = [];
  const sample = (min: number) => { gc?.(); const m = process.memoryUsage(); mem.push({ min: +min.toFixed(1), heapMb: Math.round(m.heapUsed / 1e6), rssMb: Math.round(m.rss / 1e6) }); };
  sample(0);
  const s0 = Date.now();
  const live = APPS.filter(a => a.id !== victim.id);
  let soakCalls = 0;
  while (Date.now() - s0 < SOAK_MIN * 60_000) {
    resetRateLimits(); // the soak measures the server, not the hourly limit (the burst already met it)
    const tick = Date.now();
    await Promise.all(Array.from({ length: SOAK_RPS }, () => send(pick(live), 'soak')));
    soakCalls += SOAK_RPS;
    if (Math.floor((Date.now() - s0) / 30_000) > mem.length - 1) sample((Date.now() - s0) / 60_000);
    const wait = 1000 - (Date.now() - tick);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
  }
  sample((Date.now() - s0) / 60_000);

  server.close();
  await fake.close();
  removeBuiltVaults();

  const pct = (xs: number[], p: number) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.ceil(s.length * p) - 1)].toFixed(1); };
  const byTool: Record<string, { n: number; p50: number; p95: number; p99: number }> = {};
  for (const t of [...new Set(recs.map(r => r.tool))]) {
    const ms = recs.filter(r => r.tool === t && r.kind === 'ok').map(r => r.ms);
    byTool[t] = { n: ms.length, p50: pct(ms, 0.5), p95: pct(ms, 0.95), p99: pct(ms, 0.99) };
  }
  const count = (phase: string, kind: Rec['kind']) => recs.filter(r => r.phase === phase && r.kind === kind).length;
  // Memory growth: least-squares slope of heap after GC over the soak, MB per hour.
  const xs = mem.map(m => m.min), ys = mem.map(m => m.heapMb);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const slope = xs.length > 1 ? xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / (xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1) * 60 : 0;
  const report = {
    sentences: P.sentences.length, apps: APPS.length, connectionsPerApp: CONNS,
    burst: { requests: BURST, seconds: +burstS.toFixed(1), perSecond: +(BURST / burstS).toFixed(1), ok: count('burst', 'ok'), refused: count('burst', 'refused'), rateLimited: count('burst', 'rate'), errors: count('burst', 'error'), pausedReplies: recs.filter(r => r.phase === 'burst-paused').length },
    soak: { minutes: SOAK_MIN, calls: soakCalls, ok: count('soak', 'ok'), errors: count('soak', 'error'), heapGrowthMbPerHour: +slope.toFixed(1), memory: mem },
    latencyMsByTool: byTool,
    leaks, chestLeaks, contentInRefusal,
    gcAvailable: !!gc, totalSeconds: Math.round((Date.now() - t0) / 1000),
  };
  if (OUT) fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
  console.log(JSON.stringify({ ...report, soak: { ...report.soak, memory: `${mem.length} samples, ${mem[0]?.heapMb} MB -> ${mem[mem.length - 1]?.heapMb} MB heap` } }, null, 1));
  const fail = leaks.length || chestLeaks.length || contentInRefusal.length || report.burst.errors || report.soak.errors;
  console.log(fail ? 'FAIL' : 'PASS: no leak, no Iron Chest value, no content in a refusal, no server error');
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error(e); removeBuiltVaults(); process.exit(1); });
