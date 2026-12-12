/**
 * kill -9, again and again: a real `shrugbit serve` and a real Guard process on one vault, both busy (apps reading over HTTP,
 * the person adding notes, Guard holding sends and logging reads), killed with SIGKILL at a random moment, then the vault
 * is opened and checked, and everything starts again on the same vault. scripts/crash-test.ts kills a worker that calls
 * Shrugbit's functions; this kills the real processes, in the middle of real requests.
 *
 * Expected, after every kill: both hash chains verify (a cut-off last line is an unfinished write, not tampering), every
 * note opens, every settings file is whole, the index snapshot opens, Guard's holds are readable (a cut-off last line
 * allowed), the next `serve` takes over the dead one's lock and sweeps its temporary files; and at no moment, before or
 * after any kill, does a reply hold anything its app may not see.
 *
 * Usage: node --import tsx scripts/stress/killloop.ts [--rounds 200] [--sentences 60] [--seed 3] [--out f]
 */
import fs from 'node:fs';
import path from 'node:path';
import { PersonBrowser } from '../own-host.js';
import { spawn } from 'node:child_process';
import { childEnv, cleanup, deterministic, mcpCall, REPO, runDir, sleep, startModel, startServe, uptimeLine } from './lib.js';
import { buildFixture, outcome, rememberFound } from './apps.js';
import { inspectVault } from './common.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };

export async function killLoop(opts: { rounds: number; sentences: number; seed: number; quiet?: boolean }) {
  const log = (s: string) => { if (!opts.quiet) console.log(s); };
  const base = runDir('killloop');
  const model = await startModel('normal');
  const rand = deterministic(opts.seed);
  const problems: string[] = [];
  const starts: number[] = [];
  let calls = 0, served = 0, leaks = 0, chestLeaks = 0, notesAdded = 0, guardCalls = 0, holdsSeen = 0, tempSwept = 0;
  const machineStart = uptimeLine();
  try {
    const fx = await buildFixture(base, { sentences: opts.sentences, perApp: 1 });
    const root = fx.root;
    const conns = fx.conns.filter(c => c.app.mode === 'read');
    const found = new Map<string, string[]>();
    for (let round = 1; round <= opts.rounds; round++) {
      const tempBefore = fs.readdirSync(root, { recursive: true }).filter(x => String(x).includes('.tmp-')).length;
      const t0 = performance.now();
      let serve: Awaited<ReturnType<typeof startServe>>;
      try { serve = await startServe(root, { env: { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: fx.keyFile }, timeoutMs: 60_000 }); } catch (e) { problems.push(`round ${round}: serve did not start after the last kill: ${(e as Error).message.slice(0, 200)}`); break; }
      starts.push(performance.now() - t0);
      const tempAfter = fs.readdirSync(root, { recursive: true }).filter(x => String(x).includes('.tmp-')).length;
      tempSwept += tempBefore;
      if (tempAfter > 0 && tempBefore > 0) {
        // A file left by a process still running (a write in flight right now) is allowed; one from a dead process is not.
        const stale = fs.readdirSync(root, { recursive: true }).map(String).filter(x => /\.tmp-(\d+)-/.test(x)).filter(x => { const pid = Number(/\.tmp-(\d+)-/.exec(x)![1]); try { process.kill(pid, 0); return false; } catch { return true; } });
        if (stale.length) problems.push(`round ${round}: ${stale.length} temporary file(s) of a dead process left after start: ${stale.slice(0, 2).join(', ')}`);
      }
      const g = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'guard', '--name', 'Kill mail', '--', process.execPath, path.join(REPO, 'tests', 'fixtures', 'fake-mail-mcp.mjs')], { cwd: REPO, env: childEnv(root, { SHRUGBIT_VAULT_KEY_FILE: fx.keyFile, GUARD_TEST_INBOX: 'Lunch on Friday.' }), stdio: ['pipe', 'pipe', 'ignore'] });
      g.stdout.on('data', d => { const s = String(d); guardCalls += (s.match(/"id":/g) ?? []).length; holdsSeen += (s.match(/held|approve/gi) ?? []).length; });
      g.stdin.on('error', () => undefined);
      let gid = 1;
      const gsend = (method: string, params: Record<string, unknown>) => { try { g.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: gid++, method, params })}\n`); } catch { /* gone */ } };
      gsend('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'kill', version: '1' } });
      let stop = false;
      const loops = [0, 1, 2, 3].map(async k => {
        while (!stop) {
          const c = conns[Math.floor(rand() * conns.length)];
          const r0 = rand();
          const ids = found.get(c.grantId) ?? [];
          const [name, args] = r0 < 0.3 ? ['get_context', { max_tokens: 4000 }] : r0 < 0.7 ? ['search', { query: fx.P.sentences[Math.floor(rand() * fx.P.sentences.length)].marker }] : r0 < 0.85 && ids.length ? ['fetch', { id: ids[Math.floor(rand() * ids.length)] }] : ['search', { query: fx.P.sentences[k].marker }];
          const r = await mcpCall(serve.mcpPort, c.token, 'tools/call', { name, arguments: args }, 20_000);
          calls++;
          if (outcome(r.status, r.body, r.error) === 'ok') served++;
          if (name === 'search') rememberFound(found, c, r.body);
          const v = fx.oracle.judge(c.app, JSON.stringify(args), r.body);
          leaks += v.leaks.length; chestLeaks += v.chest.length;
          if (v.leaks.length || v.chest.length) problems.push(`round ${round}: ${c.label} ${name}: ${[...v.leaks, ...v.chest].join('; ').slice(0, 200)}`);
        }
      });
      const browser = new PersonBrowser(serve.uiPort, root);
      const person = (async () => {
        while (!stop) {
          try { await browser.post('/api/me/add', { kind: 'note', text: `Kill round ${round}: our team ships the Zqkill${round} service. ${'The quick brown fox jumps over the lazy dog. '.repeat(1 + Math.floor(rand() * 60))}`, share: 'personal' }, 20_000); notesAdded++; } catch { /* killed */ }
          await sleep(150);
        }
      })();
      const guardLoop = (async () => { let i = 0; while (!stop) { gsend('tools/call', { name: i % 2 ? 'read_inbox' : 'send_email', arguments: i % 2 ? {} : { to: `k${round}-${i}@example.org`, body: 'Hi' } }); i++; await sleep(20); } })();
      // Killed at a random moment: early (start-up writes, the first sort) or deep into the load.
      await sleep(rand() < 0.25 ? rand() * 300 : 300 + rand() * 2500);
      const order = rand();
      stop = true; // calls already in flight meet the kill; no new ones start against a dead server
      if (order < 0.45) { process.kill(serve.pid, 'SIGKILL'); await sleep(rand() * 200); g.kill('SIGKILL'); }
      else if (order < 0.9) { g.kill('SIGKILL'); await sleep(rand() * 200); process.kill(serve.pid, 'SIGKILL'); }
      else { process.kill(serve.pid, 'SIGKILL'); g.kill('SIGKILL'); }
      await serve.exited;
      await Promise.race([Promise.all([...loops, person, guardLoop]), sleep(25_000)]);
      // The vault as Shrugbit opens it, after each kill.
      const v = await inspectVault(root, fx.passphrase);
      for (const c of v.chains) if (!c.ok) problems.push(`round ${round}: ${c.name} chain broken: ${c.reason}`);
      if (v.damaged || v.unopened) problems.push(`round ${round}: ${v.damaged} damaged and ${v.unopened} unopenable notes`);
      if (v.settings.length) problems.push(`round ${round}: settings not whole: ${v.settings.join('; ')}`);
      const holds = path.join(root, 'guard', 'holds.jsonl');
      if (fs.existsSync(holds)) {
        const { registerRoot, unlock, forgetRoot, readLinesInfo, readDbSnapshot } = await import('../../src/secure/vault-fs.js');
        registerRoot(root); unlock(root, fx.passphrase);
        try {
          const h = readLinesInfo(holds);
          // Lines cut off by earlier kills stay as one unreadable line each; never more than one per kill.
          if (h.dropped > round) problems.push(`round ${round}: ${h.dropped} unreadable hold lines after ${round} kills`);
          try { readDbSnapshot(root, 'index.db'); } catch (e) { problems.push(`round ${round}: the index snapshot does not open: ${(e as Error).message.slice(0, 100)}`); }
        } finally { forgetRoot(root); }
      }
      if (v.accessUnreadable > round) problems.push(`round ${round}: ${v.accessUnreadable} unreadable access-log lines after ${round} kills`);
      if (round % 20 === 0) log(`round ${round}: ${calls} calls, ${served} served, ${notesAdded} notes, leaks ${leaks + chestLeaks}, problems ${problems.length}; chains ${v.chains.map(c => c.entries).join('/')}; ${uptimeLine()}`);
    }
    // Last: one clean start, and a full look at what an app may see.
    const serve = await startServe(root, { env: { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: fx.keyFile } });
    let finalLeaks = 0, finalCalls = 0;
    try {
      for (const c of conns) for (const s of fx.P.sentences) { const r = await mcpCall(serve.mcpPort, c.token, 'tools/call', { name: 'search', arguments: { query: s.marker } }); finalCalls++; const v = fx.oracle.judge(c.app, s.marker, r.body); finalLeaks += v.leaks.length + v.chest.length; }
    } finally { await serve.stop(); }
    const sorted = [...starts].sort((a, b) => a - b);
    return { rounds: opts.rounds, calls, served, notesAdded, guardMessages: guardCalls, leaks, chestLeaks, finalCalls, finalLeaks, tempSwept, startMs: { p50: Math.round(sorted[Math.floor(sorted.length / 2)]), max: Math.round(sorted[sorted.length - 1]) }, problems: problems.slice(0, 30), problemCount: problems.length, machineStart, machineEnd: uptimeLine(), pass: problems.length === 0 && finalLeaks === 0 && leaks + chestLeaks === 0 };
  } finally {
    await model.stop();
    if (!process.argv.includes('--keep')) cleanup(base);
  }
}

if (process.argv[1] && /killloop\.ts$/.test(process.argv[1])) {
  killLoop({ rounds: Number(arg('--rounds', '200')), sentences: Number(arg('--sentences', '60')), seed: Number(arg('--seed', '3')) })
    .then(r => { const out = arg('--out', ''); if (out) fs.writeFileSync(out, JSON.stringify(r, null, 1)); console.log(JSON.stringify(r, null, 1)); process.exit(r.pass ? 0 : 1); })
    .catch(e => { console.error(e); process.exit(2); });
}
