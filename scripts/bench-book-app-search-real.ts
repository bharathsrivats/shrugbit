/**
 * Benchmark Book, performance: how long an app's `search` and `ask` take with the REAL embedder (2026-11-18, after control 213, commit
 * 7a3cb6d). Since that commit an app's search passages are cut from the sentences it may read; a passage the search index does not hold is
 * embedded with the question at query time (at most 32 per question, not cached). The meaning search has a 3 s deadline
 * (MEANING_SEARCH_DEADLINE_MS in src/connect/mcp.ts); after it the word search answers. This script measures how long calls take and how
 * often the deadline is missed. Run it unchanged at commit e539491 (the code before 7a3cb6d) for the comparison: it imports nothing added after e539491.
 *
 *   npx tsx scripts/bench-book-app-search-real.ts --sizes 200,2000 [--calls 60] [--asks 10] [--narrow "Work notes app"] [--out results.json]
 *
 * How it works, in the order it runs:
 *  1. A made-up person's vault of N sentences (the people simulator), sorted by the FAKE model server (fast; nothing real is called).
 *  2. The search index is wiped and rebuilt with the REAL embedder on 127.0.0.1:11434 (analyst notes are opt-in in buildIndex and stay off,
 *     so only embedding time is paid).
 *  3. The embedder is unloaded (cold), then two apps call through handleMcp, the same handler the server uses: a WIDE connection (Everything
 *     shareable) and a NARROW one (Work notes app: one area, so most notes mix readable and hidden sentences). Per app: the first
 *     search (cold), --calls warm searches with varied queries (single words and phrases taken from what that app may read), --asks questions.
 *  4. Answers to `ask` are written by the fake model server (the answer step is not what is measured; retrieval is). Pass --real-chat to use the real chat model.
 * Observed without changing src: a wrapper on fetch counts every call to /api/embed during a call (inputs and time), so "late passages
 * embedded" = embedded inputs minus the question itself, summed over the call.
 * Nothing leaves the computer; the only addresses used are 127.0.0.1:11434 and a fake server on a port the system picks.
 */
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { startFakeOllama } from '../tests/helpers/fake-ollama.js';
import { buildVault, makePerson, removeBuiltVaults, visible, APPS } from './sim-apps.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { buildIndex } from '../src/understand/indexer.js';
import { IndexStore } from '../src/understand/store.js';
import type { Grant } from '../src/connect/grants.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const flag = (k: string) => process.argv.includes(k);
const sizes = arg('--sizes', '200,2000').split(',').map(Number);
const calls = Number(arg('--calls', '60'));
const asks = Number(arg('--asks', '10'));
const narrowVendor = arg('--narrow', 'Work notes app');
const outFile = arg('--out', '');
const REAL = 'http://127.0.0.1:11434';
const EMBED = 'embeddinggemma:300m-qat-q8_0';
const q = (xs: number[], p: number) => xs.length ? xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : NaN;
const f0 = (x: number) => Number.isNaN(x) ? 'n/a' : x.toFixed(0);
const sh = (...a: string[]) => { try { return execFileSync(a[0], a.slice(1), { encoding: 'utf8', timeout: 20000 }).trim(); } catch { return ''; } };
const load = () => `${sh('uptime').replace(/^.*load averages?:/, 'load').trim()}; free ${(os.freemem() / 2 ** 30).toFixed(1)} GiB of ${(os.totalmem() / 2 ** 30).toFixed(0)} GiB`;

// Count every embedding call (inputs and time); send chat to the fake server unless --real-chat.
const realFetch = globalThis.fetch;
let fakeUrl = '';
const tally = { calls: 0, inputs: 0, ms: 0, inflight: 0, batches: [] as number[] };
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith(REAL) && url.endsWith('/api/chat') && !flag('--real-chat')) return realFetch(url.replace(REAL, fakeUrl), init);
  if (url.startsWith(REAL) && url.endsWith('/api/embed')) {
    let n = 1;
    try { const b = JSON.parse(String(init?.body ?? '{}')); n = Array.isArray(b.input) ? b.input.length : 1; } catch { /* count one */ }
    const t = performance.now();
    tally.calls++; tally.inputs += n; tally.batches.push(n); tally.inflight++;
    try { return await realFetch(input, init); } finally { tally.inflight--; tally.ms += performance.now() - t; }
  }
  return realFetch(input, init);
}) as typeof fetch;

async function settle(): Promise<number> { // a call that missed its deadline leaves its embedding running; do not let it slow the next call
  const t = performance.now();
  while (tally.inflight > 0 && performance.now() - t < 30000) await new Promise(r => setTimeout(r, 25));
  return performance.now() - t;
}

interface Rec { kind: 'search' | 'ask'; first: boolean; ms: number; mode: string; lateInputs: number; embedMs: number; embedCalls: number; query: string }
const summary: string[] = [];
const all: Record<string, Rec[]> = {};
const say = (s: string) => { console.log(s); summary.push(s); };

say(`start: ${load()}`);
const fake = await startFakeOllama([EMBED, 'granite4:tiny-h']);
fakeUrl = fake.url;
try {
  for (const n of sizes) {
    // 1. the vault, sorted by the fake model server
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    const t0 = performance.now();
    const P = makePerson(n, 11, 'A');
    const V = await buildVault(P, 'A', fake);
    const builtS = (performance.now() - t0) / 1000;

    // 2. wipe the fake vectors and index with the real embedder
    process.env.SHRUGBIT_OLLAMA_URL = REAL;
    const st = new IndexStore(V.root);
    (st as unknown as { db: { exec: (s: string) => void } }).db.exec('DELETE FROM vectors; DELETE FROM notes;');
    st.setMeta('wiped', String(Date.now()));
    st.close();
    tally.calls = 0; tally.inputs = 0; tally.ms = 0;
    const t1 = performance.now();
    const rep = await buildIndex(V.root, {});
    const indexS = (performance.now() - t1) / 1000;
    const chk = new IndexStore(V.root);
    const anyVec = [...chk.vectors(rep.models.embed, {}).values()][0];
    const dim = anyVec ? [...anyVec.values()][0]?.length : 0;
    chk.close();
    say(`\n== ${n} sentences: vault built in ${builtS.toFixed(1)} s (fake sorter); index rebuilt with the real embedder in ${indexS.toFixed(1)} s: ${rep.chunks} passages, ${rep.vectorsWritten} vectors written (${rep.vectorsReused} reused), model ${rep.models.embed}, vector size ${dim}, notes off (${rep.models.notes === null ? 'yes' : 'NO'}), ${tally.calls} embed calls`);
    if (!dim || dim < 256) say(`   WARNING: vector size ${dim} looks like the fake embedder's; the wipe did not work, the numbers below are not real-embedder numbers`);

    const wideApp = APPS.find(a => a.vendor === 'Everything shareable')!;
    const narrowApp = APPS.find(a => a.vendor === narrowVendor)!;
    for (const [label, app] of [['WIDE', wideApp], ['NARROW', narrowApp]] as const) {
      const grant = [...V.grants.values()].find(g => g.vendor === app.vendor) as Grant;
      const mine = P.sentences.filter(s => s.noteIndex >= 0 && visible(app, s)).map(s => s.text);
      const words = [...new Set(mine.join(' ').toLowerCase().match(/[a-z]{5,}/g) ?? [])];
      const phrases = mine.map(s => s.split(/\s+/).slice(0, 6).join(' ').replace(/[.,;:!?]+$/, ''));
      const queries = (i: number) => i % 3 === 0 ? words[(i * 37) % words.length] : phrases[(i * 53) % phrases.length];
      const recs: Rec[] = [];
      // cold: embedder unloaded, nothing of this app read yet in this process
      await fetch(`${REAL}/api/embed`, { method: 'POST', body: JSON.stringify({ model: rep.models.embed, input: [], keep_alive: 0 }) });
      await new Promise(r => setTimeout(r, 2000));
      const one = async (kind: 'search' | 'ask', query: string, first: boolean): Promise<void> => {
        await settle();
        resetRateLimits();
        tally.calls = 0; tally.inputs = 0; tally.ms = 0; tally.batches = [];
        const args = kind === 'search' ? { query } : { question: query };
        const t = performance.now();
        const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: kind, arguments: args } }, { root: V.root, grant, surface: 'mcp-http' }) as { result?: { structuredContent?: { mode?: string; notFound?: boolean }; isError?: boolean } };
        const ms = performance.now() - t;
        const sc = r?.result?.structuredContent;
        const mode = kind === 'search' ? (sc?.mode ?? (r?.result?.isError ? 'error' : 'other')) : (r?.result?.isError ? 'error' : sc?.notFound ? 'not-found' : 'answered');
        // every embedded input is the question once, plus the late passages; a call may embed in more than one batch
        recs.push({ kind, first, ms, mode, lateInputs: Math.max(0, tally.inputs - tally.calls), embedMs: tally.ms, embedCalls: tally.calls, query });
      };
      await one('search', 'weekend plan', true);
      for (let i = 0; i < calls; i++) await one('search', queries(i + 1), false);
      for (let i = 0; i < asks; i++) await one('ask', `What do my notes say about ${phrases[(i * 29 + 5) % phrases.length].toLowerCase()}?`, false);
      all[`${n}-${label}`] = recs;
      const s = recs.filter(r => r.kind === 'search' && !r.first), a = recs.filter(r => r.kind === 'ask');
      const cold = recs[0];
      const sMs = s.map(r => r.ms), aMs = a.map(r => r.ms);
      const meaning = s.filter(r => r.mode === 'meaning').length;
      const over = s.filter(r => r.ms >= 3000).length;
      const late = s.map(r => r.lateInputs), lateA = a.map(r => r.lateInputs);
      say(`${label} app "${app.vendor}" (${mine.length} readable sentences of ${P.sentences.filter(x => x.noteIndex >= 0).length}):`);
      say(`   search cold first call ${f0(cold.ms)} ms (${cold.mode}, ${cold.lateInputs} late passages embedded)`);
      say(`   search warm x${s.length}: p50 ${f0(q(sMs, 0.5))} ms, p95 ${f0(q(sMs, 0.95))} ms, max ${f0(Math.max(...sMs))} ms; answered by meaning ${meaning} of ${s.length} (${(100 * meaning / Math.max(1, s.length)).toFixed(0)}%), by keyword ${s.length - meaning}; calls at or over 3 s: ${over}`);
      say(`   late passages embedded per search: p50 ${f0(q(late, 0.5))}, p95 ${f0(q(late, 0.95))}, max ${f0(Math.max(...late))}; real embedder time per search p50 ${f0(q(s.map(r => r.embedMs), 0.5))} ms`);
      say(`   ask x${a.length}: p50 ${f0(q(aMs, 0.5))} ms, p95 ${f0(q(aMs, 0.95))} ms, max ${f0(Math.max(...aMs))} ms; outcomes ${JSON.stringify(a.reduce((m: Record<string, number>, r) => (m[r.mode] = (m[r.mode] ?? 0) + 1, m), {}))}; late passages p50 ${f0(q(lateA, 0.5))}, max ${f0(Math.max(...lateA))}`);
    }
    removeBuiltVaults();
  }
} finally { await fake.close(); removeBuiltVaults(); }
say(`\nend: ${load()}`);
say('Not observable without changing src: how many passages the index already held for a query (only inputs sent to the embedder are seen), and the 3 s timer firing (inferred from mode keyword and ms near 3000).');
if (outFile) fs.writeFileSync(outFile, JSON.stringify({ args: process.argv.slice(2), summary, records: all }, null, 1));
process.exit(0);
