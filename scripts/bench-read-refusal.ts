/**
 * Why a read an AI app made can be refused under heavy load (2026-11-14, benchmark section 54). The setup of
 * tests/sim-life-findings.test.ts "two Shrugbit processes reading at once": one note, two connections, the real HTTP server in
 * this process and the real stdio server (`shrugbit mcp`) as child processes, reads fired 5 + 5 at a time. Around them, other
 * Shrugbit processes do lock work on the same files (appending to the egress log, saving the list of connections, saving the
 * sorting decisions with the same decision again) and optional busy processes load the CPU. Every reply is classified by its JSON-RPC error code and fixed
 * message (never the note's text is kept), and the lock counters of src/sentinel/chain.ts (lockStats) and the refusal counters of
 * src/connect/mcp.ts (readStats) say how long the log's lock was waited for and which refusal fired.
 *   npx tsx scripts/bench-read-refusal.ts [--runs 3] [--rounds 30] [--stdio 1] [--writers 4] [--cpu 0] [--prefill 0] [--writer-pause-ms 0] [--kinds egress,grants,state,egress]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { createGrant, updateGrantScope } from '../src/connect/grants.js';
import { readStats, resetReadStats } from '../src/connect/mcp.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import * as chainMod from '../src/sentinel/chain.js';
const { appendChained, lockStats, readChain, resetLockStats } = chainMod;
// How appends found the newest entry (from memory, from the anchor, or by checking the whole chain): absent before 2026-11-15.
const chainStats = (): unknown => (chainMod as { chainStats?: () => unknown }).chainStats?.() ?? null;
const resetChainStats = () => (chainMod as { resetChainStats?: () => void }).resetChainStats?.();
import { decisionReadStats, recordUser, resetDecisionReadStats, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { forgetRoot } from '../src/secure/vault-fs.js';
import { KINDS } from '../src/context/doc.js';

const REPO = path.join(import.meta.dirname, '..');
const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const TSX = path.join(REPO, 'node_modules', '.bin', 'tsx');
const PLANTED = 'Kalomidan';
let emptySeen = 0;
const q = (xs: number[], p: number) => xs.length ? xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : 0;

// ---- child roles -------------------------------------------------------------------------------------------------------
if (arg('--child', '') === 'writer') {
  // Lock work on the files a read also locks, until the parent closes stdin; then this process's lock counters on stdout.
  const root = arg('--root', '');
  const kind = arg('--kind', 'egress');
  const pauseMs = Number(arg('--pause', '0'));
  const grantId = arg('--grant', '');
  let stop = false;
  process.stdin.on('end', () => { stop = true; }).resume();
  let n = 0, failed = 0;
  const tick = () => {
    const until = Date.now() + 20;
    while (!stop && Date.now() < until) {
      try {
        if (kind === 'egress') appendChained(sentinelPaths(root).egress, 'bench-other-work', { n: n++ });
        else if (kind === 'grants') { updateGrantScope(grantId, { silos: ['style'] }, root); n++; }
        else { recordUser(root, arg('--file', ''), arg('--key', ''), { silo: 'style', sub: 'answers' }); n++; }
      } catch { failed++; }
      if (pauseMs) break;
    }
    if (stop) { process.stdout.write(`${JSON.stringify({ kind, n, failed, locks: lockStats(), appends: chainStats() })}\n`); process.exit(0); }
    setTimeout(tick, pauseMs);
  };
  tick();
} else if (arg('--child', '') === 'cpu') {
  process.stdin.on('end', () => process.exit(0)).resume();
  const spin = () => { const t = Date.now() + 50; while (Date.now() < t) Math.sqrt(Math.random()); setImmediate(spin); };
  spin();
} else {
  await main();
}

// ---- the benchmark -----------------------------------------------------------------------------------------------------
function classify(reply: string): string {
  if (reply === '') return 'no reply in 30 s';
  if (reply.includes(PLANTED)) return 'answered';
  try {
    const j = JSON.parse(reply) as { error?: { code?: number; message?: string }; result?: { isError?: boolean } };
    if (j.error) return `error ${j.error.code}: ${String(j.error.message).slice(0, 70)}`;
    if (j.result?.isError) return 'tool error';
    // What an empty success held, without any text: how many notes and tokens it says it carried.
    const sc = (j.result as { structuredContent?: { items?: number; tokens?: number } } | undefined)?.structuredContent;
    if (emptySeen++ < 3) console.log(`  empty success: items ${sc?.items}, tokens ${sc?.tokens}`);
    return 'empty success (no note)';
  } catch { return 'not JSON'; }
}

function stdioServer(root: string, token: string) {
  const child = spawn(TSX, [path.join(REPO, 'src', 'index.ts'), 'mcp'], { env: { ...process.env, SHRUGBIT_HOME: root, SHRUGBIT_TOKEN: token }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  const waiting = new Map<number, (line: string) => void>();
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const id = (JSON.parse(line) as { id: number }).id; waiting.get(id)?.(line); waiting.delete(id); } catch { /* not a reply */ } }
  });
  return {
    call: (id: number) => new Promise<string>(r => {
      const t = setTimeout(() => { waiting.delete(id); r(''); }, 30_000);
      waiting.set(id, line => { clearTimeout(t); r(line); });
      child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_context', arguments: {} } })}\n`);
    }),
    close: () => new Promise<void>(r => { if (child.exitCode !== null || child.signalCode !== null) return r(); child.once('exit', () => r()); child.kill(); }),
  };
}

function startChild(args: string[]): { child: ChildProcess; out: Promise<string> } {
  const child = spawn(TSX, [path.join(REPO, 'scripts', 'bench-read-refusal.ts'), ...args], { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (d: string) => { out += d; });
  return { child, out: new Promise(r => child.once('exit', () => r(out))) };
}


async function main(): Promise<void> {
  const runs = Number(arg('--runs', '3'));
  const rounds = Number(arg('--rounds', '30'));
  const stdioN = Number(arg('--stdio', '1'));
  const writers = Number(arg('--writers', '4'));
  const cpu = Number(arg('--cpu', '0'));
  const prefill = Number(arg('--prefill', '0'));
  const writerPause = arg('--writer-pause-ms', '0');
  console.log(`setup: ${runs} runs x ${rounds} rounds x (5 stdio + 5 HTTP reads at once); ${stdioN} stdio server process(es); ${writers} other-work processes (egress, grants, state, egress, ...), pause ${writerPause} ms; ${cpu} busy CPU processes; egress log prefilled with ${prefill} entries; ${os.cpus().length} CPUs; load ${os.loadavg().map(x => x.toFixed(1)).join(' ')}`);
  const totals = new Map<string, number>();
  const latHttp: number[] = [], latStdio: number[] = [];
  for (let run = 1; run <= runs; run++) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-read-refusal-'));
    try {
      const f = addItem({ kind: 'note', title: 'Note one', text: `I like answers that end with a ${PLANTED} checklist.`, share: 'personal' }, root);
      recordUser(root, f.id, spanKey(f.id, `I like answers that end with a ${PLANTED} checklist.`), { silo: 'style', sub: 'answers' });
      const mk = (vendor: string) => createGrant({ vendor, kinds: [...KINDS], shares: ['personal'], silos: ['style'], days: null, allowAnswers: true }, root);
      const stdioTok = mk('Desktop app').token, httpTok = mk('Web app').token, spare = mk('Spare app');
      // The log is filled in batches of 1,000 (setup only, not measured; the same chain as one append at a time, made faster).
      if (prefill) { const eg = sentinelPaths(root).egress; for (let i = 0; i < prefill; i += 1000) chainMod.appendChainedMany(eg, Array.from({ length: Math.min(1000, prefill - i) }, (_, k) => ({ type: 'bench-prefill', data: { i: i + k } }))); }
      resetLockStats(); resetReadStats(); resetDecisionReadStats(); resetChainStats();
      const kinds = arg('--kinds', 'egress,grants,state,egress').split(',');
      const others = Array.from({ length: writers }, (_, i) => startChild(['--child', 'writer', '--root', root, '--kind', kinds[i % kinds.length], '--grant', spare.grant.id, '--file', f.id, '--key', spanKey(f.id, `I like answers that end with a ${PLANTED} checklist.`), '--pause', writerPause]));
      const spinners = Array.from({ length: cpu }, () => startChild(['--child', 'cpu']));
      const { server, port } = await startMcpHttp({ port: 0, root });
      const stdios = Array.from({ length: stdioN }, () => stdioServer(root, stdioTok));
      const viaHttp = (id: number) => { const t = performance.now(); return fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${httpTok}` }, body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_context', arguments: {} } }) }).then(x => x.text()).catch(() => 'fetch failed').then(x => { latHttp.push(performance.now() - t); return x; }); };
      const viaStdio = (id: number) => { const t = performance.now(); return stdios[id % stdios.length].call(id).then(x => { latStdio.push(performance.now() - t); return x; }); };
      const counts = new Map<string, number>();
      try {
        await Promise.all(stdios.map((s, i) => s.call(1_000_000 + i)));
        let id = 1;
        for (let round = 0; round < rounds; round++) {
          const replies = await Promise.all([...Array.from({ length: 5 }, () => viaStdio(id++)), ...Array.from({ length: 5 }, () => viaHttp(id++))]);
          for (const x of replies) { const c = classify(x); counts.set(c, (counts.get(c) ?? 0) + 1); }
        }
      } finally {
        await Promise.all(stdios.map(s => s.close()));
        server.closeAllConnections(); server.close();
      }
      for (const s of spinners) s.child.stdin!.end();
      for (const o of others) o.child.stdin!.end();
      const reports = (await Promise.all(others.map(o => o.out))).map(x => { try { return JSON.parse(x.trim().split('\n').at(-1)!) as { kind: string; n: number; failed: number; locks: Record<string, { taken: number; maxWaitMs: number; busy: number; maxHoldMs: number }>; appends?: unknown }; } catch { return null; } });
      await Promise.all(spinners.map(s => s.out));
      const chain = readChain(sentinelPaths(root).egress);
      const mine = lockStats();
      const eg = mine['egress.jsonl.lock'];
      console.log(`run ${run}: replies ${JSON.stringify(Object.fromEntries(counts))}`);
      console.log(`  HTTP server process: reads ${readStats().requests}, refusals ${JSON.stringify(readStats().refusals)}, max handler ${readStats().maxMs.toFixed(0)} ms; egress lock taken ${eg?.taken ?? 0}, retries ${eg?.retries ?? 0}, wait mean ${eg ? (eg.waitMs / eg.taken).toFixed(1) : 0} ms max ${eg?.maxWaitMs.toFixed(0) ?? 0} ms, hold max ${eg?.maxHoldMs.toFixed(0) ?? 0} ms, waits over 1 s ${eg?.waitsOver1s ?? 0}, busy ${eg?.busy ?? 0}, stale taken ${eg?.staleTaken ?? 0}`);
      for (const r of reports) {
        if (!r) { console.log('  other-work process: no report'); continue; }
        const l = Object.entries(r.locks).map(([k, v]) => `${k} taken ${v.taken} max wait ${v.maxWaitMs.toFixed(0)} ms hold max ${v.maxHoldMs.toFixed(0)} ms busy ${v.busy}`).join('; ');
        console.log(`  other-work (${r.kind}): ${r.n} done, ${r.failed} failed; ${l}${r.appends ? `; log appends ${JSON.stringify(r.appends)}` : ''}`);
      }
      console.log(`  decision reads in the HTTP server process: ${JSON.stringify(decisionReadStats())}`);
      if (chainStats()) console.log(`  log appends in the HTTP server process: ${JSON.stringify(chainStats())}`);
      console.log(`  egress log: ${chain.entries.length} entries, verifies ${chain.ok}${chain.ok ? '' : ` (${chain.reason})`}`);
      for (const [k, v] of counts) totals.set(k, (totals.get(k) ?? 0) + v);
    } finally {
      try { forgetRoot(root); } catch { /* gone */ }
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  console.log(`TOTAL over ${runs} runs (${runs * rounds * 10} reads): ${JSON.stringify(Object.fromEntries(totals))}`);
  console.log(`latency HTTP p50 ${q(latHttp, 0.5).toFixed(0)} p95 ${q(latHttp, 0.95).toFixed(0)} max ${Math.max(0, ...latHttp).toFixed(0)} ms; stdio p50 ${q(latStdio, 0.5).toFixed(0)} p95 ${q(latStdio, 0.95).toFixed(0)} max ${Math.max(0, ...latStdio).toFixed(0)} ms`);
}
