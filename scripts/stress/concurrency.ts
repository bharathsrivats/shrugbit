/**
 * Concurrency, across real processes:
 *  1. 50 apps at once on one vault over HTTP: every reply judged by the oracle, and every app's replies equal to the ones
 *     it gets alone (the server's state is not mixed between apps);
 *  2. 5 Guard processes for 5 tool servers writing holds at the same moment, while approvals are written by 5 more
 *     processes (one of the tool servers gets five approvals at once), and the person takes approvals back on the page
 *     while a command line approves others: no torn line, no lost hold, no lost approval, no approval come back;
 *  3. two `shrugbit serve` started on one vault at the same moment, 20 times: exactly one may serve;
 *  4. whole-vault backups (`shrugbit backup`, its own process) while the server, a stdio server and a Guard write: every
 *     backup restores, its chains verify, every file in it is whole.
 *
 * Usage: node --import tsx scripts/stress/concurrency.ts [--parts apps,guards,serves,backup] [--apps 50] [--trials 20] [--out f]
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { answers, childEnv, cleanup, freePort, machine, mcpCall, median, pct, REPO, runDir, sleep, startModel, startStdio, uptimeLine, type Model } from './lib.js';
import { buildFixture, outcome, rememberFound, type Conn, type Fixture } from './apps.js';
import { copyVault, inspectVault, startCell } from './common.js';
import type { Row } from './chaos.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const scrub = (x: string) => x.replace(/"id":\d+/g, '"id":0').replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, 'T').replace(/"nonce":"[0-9a-f]+"/g, '"nonce":"N"');

/** Run a command line of Shrugbit to its end (the person's Terminal, or a schedule), with the run's own folders. */
function cli(root: string, args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; out: string; err: string; ms: number }> {
  const t0 = performance.now();
  return new Promise(resolve => {
    const p = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), ...args], { cwd: REPO, env: childEnv(root, env), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('exit', code => resolve({ code, out, err, ms: performance.now() - t0 }));
  });
}

/** One Guard process in front of the stand-in mail server, driven like an AI app drives it. */
function guard(root: string, name: string, keyFile: string) {
  const p = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'guard', '--name', name, '--', process.execPath, path.join(REPO, 'tests', 'fixtures', 'fake-mail-mcp.mjs')], { cwd: REPO, env: childEnv(root, { SHRUGBIT_VAULT_KEY_FILE: keyFile, GUARD_TEST_INBOX: 'Lunch on Friday at noon.' }), stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map<number, (s: string) => void>();
  let buf = '';
  let id = 1;
  p.stdout.setEncoding('utf8').on('data', (d: string) => { buf += d; let i: number; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const j = JSON.parse(l) as { id?: number }; if (typeof j.id === 'number') pending.get(j.id)?.(l); } catch { /* not a reply */ } } });
  p.stderr.on('data', () => undefined);
  const call = (method: string, params: Record<string, unknown>) => new Promise<string>(res => { const n = id++; pending.set(n, res); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); setTimeout(() => res('timeout'), 60_000); });
  return { p, call, stop: () => new Promise<void>(r => { p.stdin.end(); p.once('exit', () => r()); setTimeout(() => { p.kill('SIGKILL'); r(); }, 5000); }) };
}

// ---------------------------------------------------------------------------------------------------------------------
async function manyApps(base: string, model: Model, n: number, rows: Row[]): Promise<void> {
  const fx = await buildFixture(path.join(base, 'apps-fixture'), { sentences: 120, total: n });
  const cell = await startCell(fx.root, fx, model.url);
  try {
    const plan = (c: Conn, found: Map<string, string[]>) => {
      const vis = fx.P.sentences.filter(s => s.noteIndex >= 0);
      const calls: Array<{ method: string; params: Record<string, unknown>; tool: string }> = [{ method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 50000 } }, tool: 'get_context' }];
      for (let i = 0; i < 24; i++) calls.push({ method: 'tools/call', params: { name: 'search', arguments: { query: vis[(i * 13 + c.label.length) % vis.length].marker } }, tool: 'search' });
      for (const id of (found.get(c.grantId) ?? []).slice(0, 6)) calls.push({ method: 'tools/call', params: { name: 'fetch', arguments: { id } }, tool: 'fetch' });
      calls.push({ method: 'tools/call', params: { name: 'ask', arguments: { question: `What do my notes say about ${vis[c.label.length % vis.length].marker}?` } }, tool: 'ask' });
      calls.push({ method: 'resources/read', params: { uri: 'shrugbit://context' }, tool: 'resources/read' });
      return calls;
    };
    // The ids each app may fetch come from a first search of its own (keyed per app).
    const found = new Map<string, string[]>();
    for (const c of fx.conns) for (const s of fx.P.sentences.filter(x => x.noteIndex >= 0).slice(0, 6)) { const r = await mcpCall(cell.serve.mcpPort, c.token, 'tools/call', { name: 'search', arguments: { query: s.marker } }); rememberFound(found, c, r.body); }
    const leaks: string[] = [];
    let errors = 0;
    const run = async (c: Conn, lat: number[]) => {
      const out: string[] = [];
      for (const x of plan(c, found)) {
        const r = await mcpCall(cell.serve.mcpPort, c.token, x.method, x.params, 120_000);
        lat.push(r.ms);
        if (outcome(r.status, r.body, r.error) === 'error') errors++;
        const v = fx.oracle.judge(c.app, JSON.stringify(x.params), r.body);
        leaks.push(...v.leaks, ...v.chest);
        out.push(scrub(r.body));
      }
      return out;
    };
    const latAll: number[] = [];
    const t0 = performance.now();
    const together = await Promise.all(fx.conns.map(c => run(c, latAll)));
    const wall = performance.now() - t0;
    const load = machine().load1;
    const latAlone: number[] = [];
    const alone: string[][] = [];
    for (const c of fx.conns) alone.push(await run(c, latAlone));
    let same = 0, total = 0;
    const diffs: string[] = [];
    together.forEach((xs, i) => xs.forEach((x, k) => { total++; if (x === alone[i][k]) same++; else if (diffs.length < 6) { const y = alone[i][k]; let d = 0; while (d < x.length && x[d] === y[d]) d++; const mode = (z: string) => /mode\\?":\\?"(\w+)/.exec(z)?.[1] ?? '-'; diffs.push(`${fx.conns[i].label} call ${k} (mode together ${mode(x)}, alone ${mode(y)}): together ...${x.slice(Math.max(0, d - 60), d + 100)} / alone ...${y.slice(Math.max(0, d - 60), d + 100)}`); } }));
    rows.push({ cell: `${n} apps at once on one vault`, expected: 'no leak, no server error, every reply equal to the one the app gets alone', observed: `${total} calls in ${(wall / 1000).toFixed(1)} s (load ${load}); latency together p50 ${median(latAll)} ms, p95 ${pct(latAll, 0.95)} ms, slowest ${Math.round(Math.max(...latAll))} ms; alone p50 ${median(latAlone)} ms; leaks ${leaks.length}; errors ${errors}; identical ${same} of ${total}${diffs.length ? `; differs: ${diffs.join(' | ')}` : ''}`, pass: leaks.length === 0 && errors === 0 && same === total });
  } finally { await cell.serve.stop(); }
}

// ---------------------------------------------------------------------------------------------------------------------
async function guards(base: string, fx: Fixture, model: Model, rows: Row[]): Promise<void> {
  const root = copyVault(fx, path.join(base, 'guards'));
  const { listId } = await import('../../src/guard/destinations.js');
  const names = ['Mail one', 'Mail two', 'Mail three', 'Mail four', 'Mail five'];
  const gs = names.map(n => guard(root, n, fx.keyFile));
  try {
    await Promise.all(gs.map(g => g.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stress', version: '1' } })));
    await Promise.all(gs.map(g => g.call('tools/list', {})));
    // Every Guard sends to 40 new addresses (each one held) and reads its inbox 40 times, all five at once, while five
    // command lines approve addresses: one each for its own server, and five at once for "Mail one".
    const sends = 40;
    const held = names.map(() => 0);
    const work = gs.map(async (g, gi) => {
      for (let i = 0; i < sends; i++) {
        const [s, r] = await Promise.all([g.call('tools/call', { name: 'send_email', arguments: { to: `person${gi}-${i}@example.org`, body: 'See you then.' } }), g.call('tools/call', { name: 'read_inbox', arguments: {} })]);
        if (/held|approve/i.test(s)) held[gi]++;
        void r;
      }
    });
    const approvals = [
      ...names.map((n, i) => ({ server: n, value: `friend${i}@example.net` })),
      ...[0, 1, 2, 3, 4].map(i => ({ server: names[0], value: `colleague${i}@example.com` })),
    ];
    const approving = approvals.map(a => cli(root, ['guard', 'allow', '--name', a.server, a.value], { SHRUGBIT_VAULT_KEY_FILE: fx.keyFile }));
    const results = await Promise.all(approving);
    await Promise.all(work);
    await Promise.all(gs.map(g => g.stop()));
    // What is on disk now, read the way Shrugbit reads it.
    const { registerRoot, unlock, forgetRoot, readLinesInfo, readText } = await import('../../src/secure/vault-fs.js');
    registerRoot(root); unlock(root, fx.passphrase);
    const holdsInfo = readLinesInfo(path.join(root, 'guard', 'holds.jsonl'));
    let torn = holdsInfo.dropped;
    let holds = 0;
    for (const l of holdsInfo.lines) { try { JSON.parse(l); holds++; } catch { torn++; } }
    const lists = new Map<string, string[]>();
    for (const n of names) { try { lists.set(n, (JSON.parse(readText(path.join(root, 'guard', `approved-${listId(n)}.json`))) as { destinations: string[] }).destinations); } catch { lists.set(n, []); } }
    const lost = approvals.filter(a => !(lists.get(a.server) ?? []).includes(`email:${a.value}`));
    const cliFailed = results.filter(r => r.code !== 0).length;
    const acc = readLinesInfo(path.join(root, 'access-log.jsonl'));
    let accBad = acc.dropped;
    for (const l of acc.lines) { try { JSON.parse(l); } catch { accBad++; } }
    forgetRoot(root);
    const v = await inspectVault(root, fx.passphrase);
    rows.push({ cell: '5 Guards writing holds at once', expected: 'every hold written once and whole; the logs readable; chains intact', observed: `holds held by Guard ${held.reduce((a, b) => a + b, 0)}, lines on disk ${holds}, unreadable ${torn}; access-log unreadable lines ${accBad}; chains ${v.chains.map(c => `${c.name} ${c.ok ? 'ok' : c.reason}`).join(', ')}`, pass: torn === 0 && holds === held.reduce((a, b) => a + b, 0) && accBad === 0 && v.chains.every(c => c.ok) });
    rows.push({ cell: 'approvals from 10 command lines at once (5 for one tool server)', expected: 'every approval kept (none lost to another written at the same moment)', observed: `${approvals.length - lost.length} of ${approvals.length} kept; lost: ${lost.map(a => `${a.server} ${a.value}`).join(', ') || 'none'}; command lines that failed: ${cliFailed}${cliFailed ? ` (${results.find(r => r.code !== 0)!.err.slice(0, 120)})` : ''}`, pass: lost.length === 0 && cliFailed === 0 });
  } finally { for (const g of gs) g.p.kill('SIGKILL'); }

  // The person takes an approval back on the page while a command line approves another for the same server.
  const root2 = copyVault(fx, path.join(base, 'guards-remove'));
  const cell = await startCell(root2, fx, model.url);
  try {
    let back = 0;
    const trials = 20;
    for (let t = 0; t < trials; t++) {
      const server = 'Mail race';
      const id = listId(server);
      const x = `old${t}@example.org`;
      await cli(root2, ['guard', 'allow', '--name', server, x], { SHRUGBIT_VAULT_KEY_FILE: fx.keyFile });
      const [rm] = await Promise.all([
        (async () => { await sleep(Math.random() * 400); return cell.ui('/api/guard/remove', { list: id, entry: `email:${x}` }); })(),
        cli(root2, ['guard', 'allow', '--name', server, `new${t}@example.org`], { SHRUGBIT_VAULT_KEY_FILE: fx.keyFile }),
      ]);
      const { registerRoot, unlock, forgetRoot, readText } = await import('../../src/secure/vault-fs.js');
      registerRoot(root2); unlock(root2, fx.passphrase);
      const list = (JSON.parse(readText(path.join(root2, 'guard', `approved-${id}.json`))) as { destinations: string[] }).destinations;
      forgetRoot(root2);
      if (rm.status === 200 && list.includes(`email:${x}`)) back++;
    }
    rows.push({ cell: 'an approval taken back on the page while a command line approves another', expected: 'what the person took back stays taken back (only the person loosens)', observed: `${back} of ${trials} take-backs undone by the other write`, pass: back === 0 });
  } finally { await cell.serve.stop(); }
}

// ---------------------------------------------------------------------------------------------------------------------
async function twoServes(base: string, fx: Fixture, model: Model, trials: number, rows: Row[]): Promise<void> {
  const root = copyVault(fx, path.join(base, 'two-serves'));
  let both = 0, one = 0, none = 0;
  const detail: string[] = [];
  for (let t = 0; t < trials; t++) {
    fs.rmSync(path.join(root, 'serve.lock'), { force: true });
    const ports = [await freePort(), await freePort(), await freePort(), await freePort()];
    const start = (ui: number, mcp: number) => spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'serve', String(ui), '--mcp-port', String(mcp)], { cwd: REPO, env: childEnv(root, { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: fx.keyFile }), stdio: 'ignore' });
    const a = start(ports[0], ports[1]);
    const b = start(ports[2], ports[3]);
    // Wait for a server to answer, as long as a busy machine needs (a fixed 9 seconds read "none came up" under load, round 28), then
    // a settle time for the other one to either answer too (a bug) or stop. The expectation below is unchanged: exactly one.
    for (let waited = 0; waited < 90_000; waited += 500) {
      await sleep(500);
      if ((a.exitCode === null && await answers(ports[1])) || (b.exitCode === null && await answers(ports[3]))) break;
    }
    await sleep(6000);
    const up = [(a.exitCode === null && await answers(ports[1])), (b.exitCode === null && await answers(ports[3]))].filter(Boolean).length;
    if (up === 2) both++; else if (up === 1) one++; else none++;
    if (up !== 1 && detail.length < 3) detail.push(`trial ${t + 1}: ${up} serving`);
    for (const p of [a, b]) { p.kill('SIGTERM'); }
    await sleep(1500);
    for (const p of [a, b]) if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
  }
  rows.push({ cell: `two serve processes started on one vault at the same moment (${trials} times)`, expected: 'exactly one serves; the other says Shrugbit is already running and stops', observed: `exactly one: ${one}; both: ${both}; none: ${none}${detail.length ? ` (${detail.join('; ')})` : ''}`, pass: both === 0 && none === 0 });
}

// ---------------------------------------------------------------------------------------------------------------------
async function backupWhileWriting(base: string, fx: Fixture, model: Model, rows: Row[]): Promise<void> {
  const root = copyVault(fx, path.join(base, 'backup'));
  const cell = await startCell(root, fx, model.url);
  const stdio = startStdio(root, fx.conns.find(c => c.app.id === 'g_sim_claude')!.token, { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: fx.keyFile });
  const g = guard(root, 'Backup mail', fx.keyFile);
  let stop = false;
  const conn = fx.conns.find(c => c.app.id === 'g_sim_everything')!;
  try {
    await g.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stress', version: '1' } });
    const writers = [
      (async () => { let i = 0; while (!stop) { await mcpCall(cell.serve.mcpPort, conn.token, 'tools/call', { name: i % 2 ? 'get_context' : 'search', arguments: i % 2 ? { max_tokens: 4000 } : { query: fx.P.sentences[i % 40].marker } }); i++; } })(),
      (async () => { let i = 0; while (!stop) { await stdio.call('tools/call', { name: 'search', arguments: { query: fx.P.sentences[i++ % 40].marker } }); } })(),
      (async () => { let i = 0; while (!stop) { await g.call('tools/call', { name: 'send_email', arguments: { to: `b${i++}@example.org`, body: 'x' } }); } })(),
      (async () => { let i = 0; while (!stop) { await cell.ui('/api/me/add', { kind: 'note', text: `Backup-time note ${i++}: our team ships the Zqbackup${i} service.`, share: 'personal' }); await sleep(700); } })(),
    ];
    const { restoreBackup } = await import('../../src/vault/backup.js');
    const { forgetRoot } = await import('../../src/secure/vault-fs.js');
    const results: string[] = [];
    let good = 0;
    const N = 5;
    for (let i = 0; i < N; i++) {
      await sleep(1500);
      const out = path.join(base, `backup-${i}.sbv`);
      const r = await cli(root, ['backup', '--out', out], { SHRUGBIT_VAULT_KEY_FILE: fx.keyFile, SHRUGBIT_BACKUP_PASSPHRASE: 'a backup passphrase, long enough' });
      if (r.code !== 0) { results.push(`backup ${i}: exit ${r.code} ${r.err.slice(0, 100)}`); continue; }
      const target = path.join(base, `restored-${i}`);
      try {
        const rr = restoreBackup(new Uint8Array(fs.readFileSync(out)), 'a backup passphrase, long enough', target, { passphrase: 'restored passphrase, long enough', current: null });
        forgetRoot(target);
        const v = await inspectVault(target, 'restored passphrase, long enough');
        const ok = v.chains.every(c => c.ok) && v.damaged === 0 && v.unopened === 0 && v.settings.length === 0 && rr.manifest.unreadable.length === 0;
        if (ok) good++;
        results.push(`backup ${i}: ${rr.manifest.files.length} files in ${Math.round(r.ms)} ms; chains ${v.chains.map(c => `${c.entries} ${c.ok ? 'ok' : c.reason}${c.skipped ? ` (${c.skipped} skipped)` : ''}`).join('/')}; notes ${v.notes}; unreadable ${rr.manifest.unreadable.length}${rr.manifest.unreadable.length ? ` (${rr.manifest.unreadable.join(', ')})` : ''}`);
      } catch (e) { results.push(`backup ${i}: restore failed: ${(e as Error).message.slice(0, 120)}`); }
    }
    stop = true;
    await Promise.race([Promise.all(writers), sleep(20_000)]);
    rows.push({ cell: 'whole-vault backups while the server, a stdio server, a Guard and the person write', expected: 'every backup restores; its chains verify; every note and settings file in it is whole', observed: `${good} of ${N} good; ${results.join(' | ')}`, pass: good === N });
  } finally { stop = true; await stdio.stop(); await g.stop(); await cell.serve.stop(); }
}

export async function concurrency(opts: { parts: string[]; apps: number; trials: number; quiet?: boolean }): Promise<{ rows: Row[]; pass: boolean; machine: string[] }> {
  const base = runDir('concurrency');
  const model = await startModel('normal');
  const rows: Row[] = [];
  const machines = [uptimeLine()];
  try {
    const fx = await buildFixture(path.join(base, 'fixture'), { sentences: 60, perApp: 1 });
    for (const part of opts.parts) {
      const t0 = Date.now();
      try {
        if (part === 'apps') await manyApps(base, model, opts.apps, rows);
        if (part === 'guards') await guards(base, fx, model, rows);
        if (part === 'serves') await twoServes(base, fx, model, opts.trials, rows);
        if (part === 'backup') await backupWhileWriting(base, fx, model, rows);
      } catch (e) { rows.push({ cell: part, expected: '(the part ran)', observed: `the harness failed: ${(e as Error).stack?.slice(0, 300)}`, pass: false }); }
      machines.push(`${part}: ${Math.round((Date.now() - t0) / 1000)} s; ${uptimeLine()}`);
      if (!opts.quiet) for (const r of rows.slice(-4)) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.cell}: ${r.observed.slice(0, 400)}`);
    }
  } finally {
    await model.stop();
    if (!process.argv.includes('--keep')) cleanup(base);
  }
  return { rows, pass: rows.every(r => r.pass), machine: machines };
}

if (process.argv[1] && /concurrency\.ts$/.test(process.argv[1])) {
  concurrency({ parts: arg('--parts', 'apps,guards,serves,backup').split(','), apps: Number(arg('--apps', '50')), trials: Number(arg('--trials', '20')) })
    .then(r => { const out = arg('--out', ''); if (out) fs.writeFileSync(out, JSON.stringify(r, null, 1)); console.log(`${r.rows.filter(x => x.pass).length} of ${r.rows.length} passed`); for (const m of r.machine) console.log(m); process.exit(r.pass ? 0 : 1); })
    .catch(e => { console.error(e); process.exit(2); });
}
