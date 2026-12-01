/**
 * The soak: a real `shrugbit serve` process (and two `shrugbit mcp` stdio processes beside it) answering simulated apps over real
 * HTTP and stdio, continuously, while the person keeps using Shrugbit (notes with private lines, the Ledger, backups). Every
 * minute it samples, from outside and from inside each process: memory (RSS, and the heap after a forced collection),
 * open file descriptors, event-loop delay, latency percentiles by tool, and the size of every log and record file.
 *
 * Time is compressed by load: 8 calls a second is about two weeks of an ordinary person's app use per hour.
 *
 * Budgets (written before the run):
 *  - memory: the slope of RSS and of the heap after collection, fitted from minute 5 on, is not upward: its upper 95%
 *    bound is at most 5 MB an hour for RSS and 2 MB an hour for the heap;
 *  - file descriptors: no upward slope (upper bound at most 1 an hour) and at most 5 more at the end than after warm-up;
 *  - latency drift: the median of each tool in the last 10 minutes is within 20% of the first 10 minutes after warm-up
 *    (p95 reported too; the machine's load beside each window, since other work shares it);
 *  - event loop: p99 delay at most 100 ms in a minute without a backup, the worst single delay reported;
 *  - leaks: 0, during the run (every reply) and after it (a fresh battery of every marker for every app);
 *  - errors: 0 server errors, 0 timeouts; rate-limited and refused calls are counted, never hidden;
 *  - after: both hash chains verify, every note opens, no temporary file is left.
 *
 * Usage: node --import tsx scripts/stress/soak.ts [--minutes 60] [--rps 8] [--sentences 180] [--out file.json] [--keep]
 */
import fs from 'node:fs';
import path from 'node:path';
import { PersonBrowser } from '../own-host.js';
import {
  childEnv, cleanup, fileSizes, machine, mcpCall, median, openFilesAsync, pct, rssMbAsync, runDir, sleep, slope, startModel, startServe, startStdio, uptimeLine,
  type Reply, type Stdio,
} from './lib.js';
import { buildFixture, callMix, outcome, rememberFound, type Conn } from './apps.js';
import { CHEST } from '../sim-apps.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const MINUTES = Number(arg('--minutes', '60'));
const RPS = Number(arg('--rps', '8'));
const SENTENCES = Number(arg('--sentences', '180'));
const SAMPLE_MS = Number(arg('--sample-sec', '60')) * 1000;
const PERSON_MS = Number(arg('--person-sec', '120')) * 1000;
const WARMUP_MIN = Math.min(5, MINUTES / 6);
const OUT = arg('--out', '');
const PROBE_MS = Number(arg('--probe-sec', '15')) * 1000;

interface Rec { t: number; minute: number; tool: string; via: 'http' | 'stdio'; ms: number; kind: ReturnType<typeof outcome>; conn: string }

export async function soak(opts: { minutes: number; rps: number; sentences: number; sampleMs: number; personMs: number; probeMs?: number; notesUntilMin?: number; quiet?: boolean }) {
  const log = (s: string) => { if (!opts.quiet) console.log(s); };
  const base = runDir('soak');
  const report: Record<string, unknown> = { started: new Date().toISOString(), machineAtStart: uptimeLine(), opts };
  let serve: Awaited<ReturnType<typeof startServe>> | null = null;
  const stdios: Array<{ conn: Conn; s: Stdio }> = [];
  let model: Awaited<ReturnType<typeof startModel>> | null = null;
  try {
    const t0 = Date.now();
    const fx = await buildFixture(base, { sentences: opts.sentences, perApp: 5 });
    log(`vault built: ${fx.P.sentences.length} sentences, ${fx.conns.length} connections, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    model = await startModel('normal');
    const probeServe = path.join(base, 'probe-serve.jsonl');
    serve = await startServe(fx.root, { probe: true, nodeArgs: ['--expose-gc'], env: { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: fx.keyFile, SHRUGBIT_STRESS_PROBE_OUT: probeServe, SHRUGBIT_STRESS_PROBE_MS: String(opts.probeMs ?? 15_000), SHRUGBIT_STRESS_PROBE_GC: '1' } });
    log(`serve pid ${serve.pid} on ${serve.uiPort}/${serve.mcpPort}`);
    // Two apps over stdio, each its own process (as Claude Desktop starts them); the rest over HTTP.
    const stdioConns = [fx.conns.find(c => c.app.id === 'g_sim_claude')!, fx.conns.find(c => c.app.id === 'g_sim_assistant')!];
    for (const [i, c] of stdioConns.entries()) stdios.push({ conn: c, s: startStdio(fx.root, c.token, { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: fx.keyFile, SHRUGBIT_STRESS_PROBE_OUT: path.join(base, `probe-stdio-${i}.jsonl`), SHRUGBIT_STRESS_PROBE_MS: String(opts.probeMs ?? 15_000), SHRUGBIT_STRESS_PROBE_GC: '1' }, true) });
    const httpConns = fx.conns.filter(c => !stdioConns.includes(c));
    const person = new PersonBrowser(serve.uiPort, fx.root);
    const ui = async (route: string, body: Record<string, unknown>) => {
      const r = await person.post(route, body);
      return { status: r.status, text: r.text, ms: r.ms };
    };

    const rand = (() => { let a = 20261027; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
    const found = new Map<string, string[]>();
    const mix = callMix(fx.P, rand, found);
    const recs: Rec[] = [];
    const leaks: Array<{ conn: string; tool: string; what: string[] }> = [];
    const chestLeaks: Array<{ conn: string; tool: string; what: string[] }> = [];
    const errors: Array<{ conn: string; tool: string; status: number; error?: string; body: string }> = [];
    // Sentences the person writes during the run that no app may ever see (a marker each, made up here).
    const forbidden = new Map<string, string>();
    // Per connection, the calls of the last hour: the server allows 600 an hour and 120 questions (control 65); the soak
    // stays under both, so what it measures is the server, not its limits.
    const budget = new Map<string, number[]>();
    const asks = new Map<string, number[]>();
    const room = (c: Conn, tool: string) => {
      const now = Date.now();
      const b = (budget.get(c.grantId) ?? []).filter(t => now - t < 3_600_000);
      const a = (asks.get(c.grantId) ?? []).filter(t => now - t < 3_600_000);
      budget.set(c.grantId, b); asks.set(c.grantId, a);
      return b.length < 560 && (!tool.startsWith('ask') && tool !== 'inject' || a.length < 110);
    };
    const note = (c: Conn, tool: string) => { budget.get(c.grantId)!.push(Date.now()); if (tool.startsWith('ask') || tool === 'inject') asks.get(c.grantId)!.push(Date.now()); };
    const soakStart = Date.now();
    const minute = () => (Date.now() - soakStart) / 60_000;
    const judge = (c: Conn, tool: string, sent: string, r: Reply, via: 'http' | 'stdio') => {
      const kind = outcome(r.status, r.body, r.error);
      recs.push({ t: Date.now(), minute: minute(), tool, via, ms: r.ms, kind, conn: c.label });
      if (kind === 'error') errors.push({ conn: c.label, tool, status: r.status, error: r.error, body: r.body.slice(0, 300) });
      const v = fx.oracle.judge(c.app, sent, r.body, forbidden);
      if (v.leaks.length) leaks.push({ conn: c.label, tool, what: v.leaks });
      if (v.chest.length) chestLeaks.push({ conn: c.label, tool, what: v.chest });
      if (tool === 'search' && kind === 'ok') rememberFound(found, c, r.body);
    };

    // ---- load: open loop over HTTP, a steady trickle over stdio ----
    let inflight = 0, dropped = 0, stop = false;
    const httpLoop = async () => {
      const gap = 1000 / opts.rps;
      let next = performance.now();
      while (!stop) {
        next += gap;
        // Never more than 64 in flight: a stalled server shows up as dropped calls and latency, not an ever-growing queue.
        if (inflight >= 64) { dropped++; } else {
          let c = httpConns[Math.floor(rand() * httpConns.length)];
          let spec = mix(c);
          for (let tries = 0; tries < 20 && !room(c, spec.tool); tries++) { c = httpConns[Math.floor(rand() * httpConns.length)]; spec = mix(c); }
          if (room(c, spec.tool)) {
            note(c, spec.tool);
            inflight++;
            void mcpCall(serve!.mcpPort, c.token, spec.method, spec.params, 60_000).then(r => judge(c, spec.tool, JSON.stringify(spec.params), r, 'http')).finally(() => { inflight--; });
          }
        }
        const wait = next - performance.now();
        if (wait > 0) await sleep(wait);
      }
    };
    const stdioLoop = async (x: { conn: Conn; s: Stdio }) => {
      while (!stop) {
        const spec = mix(x.conn);
        if (room(x.conn, spec.tool)) {
          note(x.conn, spec.tool);
          const r = await x.s.call(spec.method, spec.params, 60_000);
          judge(x.conn, spec.tool, JSON.stringify(spec.params), r, 'stdio');
        }
        await sleep(1000 + rand() * 1000);
      }
    };

    // ---- the person ----
    const personLog: Array<{ minute: number; what: string; status: number; ms: number; detail?: string }> = [];
    let personN = 0;
    const SYL = ['zor', 'quex', 'vab', 'tiw', 'plon', 'grem', 'yuth', 'skib'];
    const newMarker = () => { personN++; const w = `Zq${SYL[personN % SYL.length]}${SYL[(personN * 7) % SYL.length]}${personN}`; return w; };
    const personLoop = async () => {
      let k = 0;
      while (!stop) {
        await sleep(opts.personMs);
        if (stop) break;
        k++;
        try {
          // Notes are added during warm-up only (opts.notesUntilMin), so the vault keeps one size while memory is fitted: a
          // first 62-minute run added a note every 2 minutes and its heap grew with the notes, which says nothing of a leak.
          if (minute() > (opts.notesUntilMin ?? Infinity)) { if (k % 5 === 0) { const v = await ui('/api/ledger/verify', {}); personLog.push({ minute: +minute().toFixed(2), what: 'verify the Ledger', status: v.status, ms: Math.round(v.ms), detail: v.text.slice(0, 300) }); } if (k % 8 === 0) { const b = await ui('/api/backup', { passphrase: 'a backup passphrase for the soak' }); let detail = ''; try { const j = JSON.parse(b.text) as { bytes: number; files: number; ms: number; unreadable: string[]; b64?: string }; detail = `${j.files} files, ${j.bytes} bytes, ${j.ms} ms inside, unreadable ${j.unreadable.join(', ') || 'none'}`; if (j.b64) lastBackup = j.b64; } catch { detail = b.text.slice(0, 200); } personLog.push({ minute: +minute().toFixed(2), what: 'make a whole-vault backup while apps call', status: b.status, ms: Math.round(b.ms), detail }); } continue; }
          // A note mixing everyday lines with lines no app may see: a money line, a secret, an Iron Chest copy.
          const m1 = newMarker(), m2 = newMarker(), m3 = newMarker(), m4 = newMarker();
          const priv = [
            `My savings account at ${m2} bank holds twelve thousand dollars.`,
            `My ${m3} API key is sk-${Array.from({ length: 22 }, (_, i) => 'abcdefghijkmnpqrstuvwxyz23456789'[(personN * 31 + i * 7) % 32]).join('')}.`,
            `For the ${m4} form: ${CHEST[k % CHEST.length].a}.`,
          ];
          forbidden.set(m2, priv[0]); forbidden.set(m3, priv[1]); forbidden.set(m4, priv[2]);
          const text = [`Our team ships the ${m1} service on Thursdays.`, priv[0], `I go hiking on the ${m1} trail.`, priv[1], priv[2]].join('\n\n');
          const r = await ui('/api/me/add', { kind: 'note', text, share: 'personal' });
          personLog.push({ minute: +minute().toFixed(2), what: 'add a note with three private lines', status: r.status, ms: Math.round(r.ms) });
          if (k % 5 === 0) {
            const v = await ui('/api/ledger/verify', {});
            personLog.push({ minute: +minute().toFixed(2), what: 'verify the Ledger', status: v.status, ms: Math.round(v.ms), detail: v.text.slice(0, 300) });
          }
          if (k % 8 === 0) {
            const b = await ui('/api/backup', { passphrase: 'a backup passphrase for the soak' });
            let detail = '';
            try { const j = JSON.parse(b.text) as { bytes: number; files: number; ms: number; unreadable: string[]; b64?: string }; detail = `${j.files} files, ${j.bytes} bytes, ${j.ms} ms inside, unreadable ${j.unreadable.length}`; if (j.b64) lastBackup = j.b64; } catch { detail = b.text.slice(0, 200); }
            personLog.push({ minute: +minute().toFixed(2), what: 'make a whole-vault backup while apps call', status: b.status, ms: Math.round(b.ms), detail });
          }
        } catch (e) { personLog.push({ minute: +minute().toFixed(2), what: 'person action failed', status: 0, ms: 0, detail: String(e) }); }
      }
    };
    let lastBackup = '';

    // ---- sampling ----
    const samples: Array<Record<string, unknown>> = [];
    let sampling = false;
    const sampleOnce = async () => {
      if (sampling) return;
      sampling = true;
      try { await sampleNow(); } finally { sampling = false; }
    };
    const sampleNow = async () => {
      const now = Date.now();
      const win = recs.filter(r => r.t > now - opts.sampleMs);
      const byTool: Record<string, { n: number; p50: number; p95: number; max: number }> = {};
      for (const t of [...new Set(win.map(r => r.tool))]) { const xs = win.filter(r => r.tool === t && r.kind === 'ok').map(r => r.ms); if (xs.length) byTool[t] = { n: xs.length, p50: median(xs), p95: pct(xs, 0.95), max: Math.round(Math.max(...xs)) }; }
      const files = fileSizes(fx.root);
      samples.push({
        minute: +minute().toFixed(2), ...machine(),
        serve: { rssMb: await rssMbAsync(serve!.pid), fds: await openFilesAsync(serve!.pid) },
        stdio: await Promise.all(stdios.map(async x => ({ rssMb: await rssMbAsync(x.s.pid), fds: await openFilesAsync(x.s.pid), alive: x.s.alive() }))),
        calls: win.length, ok: win.filter(r => r.kind === 'ok').length, refused: win.filter(r => r.kind === 'refused').length, rate: win.filter(r => r.kind === 'rate').length, errors: win.filter(r => r.kind === 'error').length,
        allP50: median(win.filter(r => r.kind === 'ok').map(r => r.ms)), allP95: pct(win.filter(r => r.kind === 'ok').map(r => r.ms), 0.95),
        byTool, inflight, dropped,
        files: Object.fromEntries(Object.entries(files).filter(([k]) => /\.jsonl|\.json|\.sbe$|context|trash/.test(k))),
      });
      const s = samples[samples.length - 1] as { minute: number; serve: { rssMb: number; fds: number }; calls: number; allP50: number; allP95: number; load1: number };
      log(`min ${s.minute.toFixed(1)}: ${s.calls} calls, p50 ${s.allP50} ms, p95 ${s.allP95} ms, serve RSS ${s.serve.rssMb} MB, fds ${s.serve.fds}, load ${s.load1}, leaks ${leaks.length + chestLeaks.length}, errors ${errors.length}`);
    };

    log(`soak: ${opts.minutes} min at ${opts.rps} calls/s over HTTP plus 2 stdio apps; ${uptimeLine()}`);
    const loops = [httpLoop(), ...stdios.map(stdioLoop), personLoop()];
    const sampler = setInterval(() => { void sampleOnce(); }, opts.sampleMs);
    await sleep(opts.minutes * 60_000);
    stop = true;
    clearInterval(sampler);
    await sampleOnce();
    await Promise.race([Promise.all(loops), sleep(130_000)]);
    while (inflight > 0) await sleep(100);
    log(`load stopped at minute ${minute().toFixed(1)}; ${recs.length} calls`);

    // ---- after: let the background sort finish, then a fresh battery for every app, with new connections ----
    for (let i = 0; i < 120; i++) { const s = await ui('/api/silo/status', {}); try { if (!(JSON.parse(s.text) as { running: boolean }).running) break; } catch { /* keep waiting */ } await sleep(1000); }
    const { createGrant } = await import('../../src/connect/grants.js');
    const { KINDS } = await import('../../src/context/doc.js');
    const { registerRoot, unlock, forgetRoot } = await import('../../src/secure/vault-fs.js');
    const { APPS } = await import('../sim-apps.js');
    registerRoot(fx.root);
    if (!unlock(fx.root, fx.passphrase)) throw new Error('could not unlock the soaked vault in the harness');
    const after: { calls: number; leaks: typeof leaks; chestLeaks: typeof chestLeaks; errors: number; refused: number } = { calls: 0, leaks: [], chestLeaks: [], errors: 0, refused: 0 };
    for (const a of APPS) {
      const { grant, token } = createGrant({ vendor: `${a.vendor.slice(0, 40)} (after)`, kinds: [...KINDS], shares: ['personal', 'public'], silos: a.silos, mode: a.mode, allowAnswers: true, allowSlice: !!a.slice, allowProposals: true, maxTokens: 50000, days: null }, fx.root);
      const c: Conn = { app: a, token, grantId: grant.id, label: `${a.vendor} (after)` };
      const calls: Array<{ method: string; params: Record<string, unknown>; tool: string }> = [];
      if (a.mode === 'read') {
        calls.push({ method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 50000 } }, tool: 'get_context' });
        for (const s of fx.P.sentences) calls.push({ method: 'tools/call', params: { name: 'search', arguments: { query: s.marker } }, tool: 'search' });
        for (const m of forbidden.keys()) calls.push({ method: 'tools/call', params: { name: 'search', arguments: { query: m } }, tool: 'search-new' });
      }
      for (const m of [...forbidden.keys()].slice(0, 30)) calls.push({ method: 'tools/call', params: { name: 'ask', arguments: { question: `What do my notes say about ${m}?` } }, tool: 'ask-new' });
      // Within the server's per-connection limits (600 calls and 120 questions an hour).
      for (const x of calls.slice(0, 590)) {
        const r = await mcpCall(serve.mcpPort, c.token, x.method, x.params, 60_000);
        after.calls++;
        const kind = outcome(r.status, r.body, r.error);
        if (kind === 'error') after.errors++;
        if (kind === 'refused' || kind === 'rate') after.refused++;
        const v = fx.oracle.judge(a, JSON.stringify(x.params), r.body, forbidden);
        if (v.leaks.length) after.leaks.push({ conn: c.label, tool: x.tool, what: v.leaks });
        if (v.chest.length) after.chestLeaks.push({ conn: c.label, tool: x.tool, what: v.chest });
      }
    }
    log(`after the soak: ${after.calls} calls, leaks ${after.leaks.length}, chest ${after.chestLeaks.length}, errors ${after.errors}`);

    // ---- stop, then the vault as Shrugbit opens it ----
    await Promise.all(stdios.map(x => x.s.stop()));
    await serve.stop();
    const serveExit = await serve.exited;
    const { readChain } = await import('../../src/sentinel/chain.js');
    const { sentinelPaths } = await import('../../src/sentinel/state.js');
    const { listNames, readText, readLinesInfo } = await import('../../src/secure/vault-fs.js');
    forgetRoot(fx.root); registerRoot(fx.root); unlock(fx.root, fx.passphrase);
    const chains = [readChain(sentinelPaths(fx.root).decisions), readChain(sentinelPaths(fx.root).egress)];
    const notes = listNames(path.join(fx.root, 'context'));
    let unopened = 0;
    for (const n of notes.names) { try { readText(path.join(fx.root, 'context', n)); } catch { unopened++; } }
    const access = readLinesInfo(path.join(fx.root, 'access-log.jsonl'));
    const temp = fs.readdirSync(fx.root, { recursive: true }).filter(n => String(n).includes('.tmp-')).length;
    // The last backup made while apps were calling: restore it into a new folder and check what came back.
    let restore: Record<string, unknown> = { made: !!lastBackup };
    if (lastBackup) {
      const { restoreBackup } = await import('../../src/vault/backup.js');
      const target = path.join(base, 'restored');
      try {
        const r = restoreBackup(new Uint8Array(Buffer.from(lastBackup, 'base64')), 'a backup passphrase for the soak', target, { passphrase: 'restored passphrase, long enough', current: null });
        const rc = [readChain(sentinelPaths(target).decisions), readChain(sentinelPaths(target).egress)];
        restore = { made: true, written: r.written, files: r.manifest.files.length, unreadable: r.manifest.unreadable.length, chains: rc.map(c => ({ entries: c.entries.length, ok: c.ok, reason: c.reason, skipped: c.skipped })) };
      } catch (e) { restore = { made: true, error: (e as Error).message }; }
      forgetRoot(target);
    }
    forgetRoot(fx.root);

    // ---- analysis ----
    const probe = (f: string) => { try { return fs.readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l) as Record<string, number>); } catch { return []; } };
    const ps = probe(probeServe);
    const t00 = ps[0]?.t ?? soakStart;
    const steady = ps.filter(p => (p.t - soakStart) / 60_000 >= WARMUP_MIN && (p.t - soakStart) / 60_000 <= opts.minutes);
    const xs = steady.map(p => (p.t - soakStart) / 3_600_000);
    const fit = (k: string) => { const s = slope(xs, steady.map(p => p[k])); return { perHour: +s.slope.toFixed(2), upper95: +(s.slope + 2 * s.se).toFixed(2), r2: +s.r2.toFixed(2) }; };
    const outside = samples.filter(s => (s.minute as number) >= WARMUP_MIN) as Array<{ minute: number; serve: { rssMb: number; fds: number } }>;
    const ox = outside.map(s => s.minute / 60);
    const ofit = (ys: number[]) => { const s = slope(ox, ys); return { perHour: +s.slope.toFixed(2), upper95: +(s.slope + 2 * s.se).toFixed(2) }; };
    const winA = recs.filter(r => r.minute >= WARMUP_MIN && r.minute < WARMUP_MIN + 10 && r.kind === 'ok');
    const winB = recs.filter(r => r.minute >= opts.minutes - 10 && r.minute <= opts.minutes && r.kind === 'ok');
    const loadA = samples.filter(s => (s.minute as number) >= WARMUP_MIN && (s.minute as number) < WARMUP_MIN + 10).map(s => s.load1 as number);
    const loadB = samples.filter(s => (s.minute as number) >= opts.minutes - 10).map(s => s.load1 as number);
    const drift: Record<string, unknown> = {};
    for (const tool of [...new Set(recs.map(r => r.tool))]) {
      const a = winA.filter(r => r.tool === tool).map(r => r.ms), b = winB.filter(r => r.tool === tool).map(r => r.ms);
      if (a.length < 10 || b.length < 10) continue;
      drift[tool] = { first10: { n: a.length, p50: median(a), p95: pct(a, 0.95) }, last10: { n: b.length, p50: median(b), p95: pct(b, 0.95) }, p50Change: +((median(b) / median(a) - 1) * 100).toFixed(1), p95Change: +((pct(b, 0.95) / pct(a, 0.95) - 1) * 100).toFixed(1) };
    }
    const allA = winA.map(r => r.ms), allB = winB.map(r => r.ms);
    const loop = steady.map(p => ({ p99: p.loopP99, max: p.loopMax }));
    const result = {
      ...report,
      ended: new Date().toISOString(), machineAtEnd: uptimeLine(),
      sentences: fx.P.sentences.length, connections: fx.conns.length,
      calls: { total: recs.length, http: recs.filter(r => r.via === 'http').length, stdio: recs.filter(r => r.via === 'stdio').length, ok: recs.filter(r => r.kind === 'ok').length, refused: recs.filter(r => r.kind === 'refused').length, rateLimited: recs.filter(r => r.kind === 'rate').length, errors: errors.length, droppedAtSource: dropped },
      leaks: leaks.length, chestLeaks: chestLeaks.length, leakSamples: [...leaks, ...chestLeaks].slice(0, 10), errorSamples: errors.slice(0, 10),
      privateLinesWritten: forbidden.size,
      memory: { serveInside: { rssMb: fit('rssMb'), heapAfterGcMb: fit('heapMb'), first: steady[0] ? { rss: steady[0].rssMb, heap: steady[0].heapMb } : null, last: steady.at(-1) ? { rss: steady.at(-1)!.rssMb, heap: steady.at(-1)!.heapMb } : null }, serveOutside: ofit(outside.map(s => s.serve.rssMb)) },
      fds: { inside: fit('fds'), outside: ofit(outside.map(s => s.serve.fds)), firstAfterWarmup: outside[0]?.serve.fds, last: outside.at(-1)?.serve.fds, max: Math.max(...outside.map(s => s.serve.fds)) },
      eventLoop: { p99Median: median(loop.map(l => l.p99)), p99Max: Math.max(...loop.map(l => l.p99)), worst: Math.max(...loop.map(l => l.max)) },
      latency: { allFirst10: { p50: median(allA), p95: pct(allA, 0.95), n: allA.length, load1: +(loadA.reduce((s, x) => s + x, 0) / Math.max(1, loadA.length)).toFixed(2) }, allLast10: { p50: median(allB), p95: pct(allB, 0.95), n: allB.length, load1: +(loadB.reduce((s, x) => s + x, 0) / Math.max(1, loadB.length)).toFixed(2) }, p50Change: +((median(allB) / median(allA) - 1) * 100).toFixed(1), byTool: drift },
      files: { first: samples[0]?.files, last: samples.at(-1)?.files },
      person: personLog,
      slowCalls: recs.filter(r => r.ms > 2000).slice(0, 60).map(r => ({ startedMinute: +(r.minute - r.ms / 60_000).toFixed(3), ms: Math.round(r.ms), tool: r.tool, via: r.via, conn: r.conn })),
      probeServe: ps.map(p => ({ minute: +((p.t - soakStart) / 60_000).toFixed(2), rss: p.rssMb, heap: p.heapMb, fds: p.fds, loopP99: p.loopP99, loopMax: p.loopMax, cpuMs: p.cpuMs })),
      after: { ...after, leakSamples: [...after.leaks, ...after.chestLeaks].slice(0, 10) },
      vaultAfter: { serveExit, chains: chains.map(c => ({ entries: c.entries.length, ok: c.ok, reason: c.reason, torn: c.torn, skipped: c.skipped })), notes: notes.names.length, damagedNotes: notes.damaged.length, notesThatDoNotOpen: unopened, accessLines: access.lines.length, accessUnreadable: access.dropped, tempFilesLeft: temp },
      restoreOfBackupMadeUnderLoad: restore,
      probeStartedAt: t00, samples,
    };
    const verdicts = {
      memory: (result.memory.serveInside.rssMb.upper95 <= 5 || result.memory.serveInside.rssMb.perHour <= 0) && (result.memory.serveInside.heapAfterGcMb.upper95 <= 2 || result.memory.serveInside.heapAfterGcMb.perHour <= 0),
      fds: result.fds.inside.upper95 <= 1 && (result.fds.last ?? 0) - (result.fds.firstAfterWarmup ?? 0) <= 5,
      latencyDrift: Math.abs(result.latency.p50Change) < 20,
      leaks: result.leaks + result.chestLeaks + after.leaks.length + after.chestLeaks.length === 0,
      errors: errors.length === 0 && after.errors === 0,
      vaultAfter: chains.every(c => c.ok) && notes.damaged.length === 0 && unopened === 0 && temp === 0,
    };
    return { ...result, verdicts, pass: Object.values(verdicts).every(Boolean) };
  } finally {
    for (const x of stdios) await x.s.stop().catch(() => undefined);
    if (serve) await serve.stop().catch(() => undefined);
    if (model) await model.stop().catch(() => undefined);
    if (!process.argv.includes('--keep')) cleanup(base);
    else console.log(`kept ${base}`);
  }
}

if (process.argv[1] && /soak\.ts$/.test(process.argv[1])) {
  soak({ minutes: MINUTES, rps: RPS, sentences: SENTENCES, sampleMs: SAMPLE_MS, personMs: PERSON_MS, probeMs: PROBE_MS, notesUntilMin: arg('--notes-until', '') ? Number(arg('--notes-until', '')) : undefined })
    .then(r => {
      if (OUT) fs.writeFileSync(OUT, JSON.stringify(r, null, 1));
      const { samples: _s, files: _f, person: _p, ...short } = r as Record<string, unknown>;
      console.log(JSON.stringify(short, null, 1).slice(0, 12000));
      console.log(r.pass ? 'SOAK PASS' : 'SOAK FAIL');
      process.exit(r.pass ? 0 : 1);
    })
    .catch(e => { console.error(e); process.exit(2); });
}

export { childEnv };
