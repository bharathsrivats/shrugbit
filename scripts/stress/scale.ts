/**
 * Scale: vaults of 3,000, 30,000 and 300,000 made-up sentences, brought in the way a person brings a history in (an
 * import of Markdown notes, 5,000 notes at most per import, the import's own limit), sorted by Shrugbit's own background sort
 * against the stand-in model, then served by a real `shrugbit serve` and called over real HTTP.
 *
 * Measured per size: import time, first start (until the server answers, and until the background sort and the index are
 * done), a restart of the sorted vault (until it answers, and its first call, which reads every note cold), search,
 * fetch and context latency (median and 95th percentile of sequential calls), the server's memory, the vault's disk use.
 *
 * Budgets (written before the run): search and context p95 at most 2 s and fetch at most 1 s (an AI app waiting on a tool);
 * a restart answers its first call within 30 s; the first sort of an import within 30 minutes; the server under 2 GB of
 * memory (a 4 GB machine shared with a local model); disk at most 10 times the text imported. A size that cannot finish
 * within --cap-min minutes or --cap-gb of memory is recorded as where Shrugbit stops being usable, with a CPU profile of the
 * server at that point.
 *
 * Usage: node --import tsx scripts/stress/scale.ts [--sizes 3000,30000,300000] [--per-note 10] [--cap-min 45] [--cap-gb 6] [--out f]
 */
import fs from 'node:fs';
import path from 'node:path';
import { PersonBrowser } from '../own-host.js';
import { cleanup, dirBytes, machine, mcpCall, median, pct, rssMb, runDir, sleep, startModel, startServe, uptimeLine } from './lib.js';
import { makePerson, CHEST } from '../sim-apps.js';
import { summarize } from './cpuprofile.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const PASS = 'scale passphrase, long enough';

export async function scaleOne(n: number, opts: { perNote: number; capMin: number; capGb: number; base: string; log: (s: string) => void }) {
  const { log } = opts;
  const dir = fs.mkdtempSync(path.join(opts.base, `s${n}-`));
  const root = path.join(dir, 'vault');
  const profDir = path.join(dir, 'profiles');
  fs.mkdirSync(profDir, { recursive: true });
  const row: Record<string, unknown> = { sentences: n, machineAtStart: uptimeLine() };
  const { registerRoot, encryptVault, forgetRoot } = await import('../../src/secure/vault-fs.js');
  const { prepareImport, commitImportGently } = await import('../../src/import/report.js');
  // The person: the simulator's sentences, ten to a note, in Markdown files; a few secrets and Iron Chest copies among them.
  let t = performance.now();
  const P = makePerson(n, 11, 'A');
  const sentences = P.sentences.filter(s => s.noteIndex >= 0);
  row.makePersonS = +((performance.now() - t) / 1000).toFixed(1);
  fs.mkdirSync(root, { recursive: true });
  registerRoot(root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  fs.writeFileSync(path.join(dir, 'key'), PASS, { mode: 0o600 });
  const docs: Array<{ path: string; data: Uint8Array }> = [];
  let bytes = 0;
  for (let i = 0; i < sentences.length; i += opts.perNote) {
    const body = `# Notes ${String(i / opts.perNote + 1).padStart(6, '0')}\n\n${sentences.slice(i, i + opts.perNote).map(s => s.text).join('\n\n')}\n`;
    bytes += Buffer.byteLength(body);
    docs.push({ path: `notes/note-${String(i / opts.perNote + 1).padStart(6, '0')}.md`, data: new TextEncoder().encode(body) });
  }
  row.notes = docs.length;
  row.textMb = +(bytes / 1e6).toFixed(1);
  t = performance.now();
  let imported = 0;
  for (let i = 0; i < docs.length; i += 5000) {
    const prep = prepareImport({ files: docs.slice(i, i + 5000) }, 'markdown');
    // The import page's own way, the person's choice "let connected apps read the everyday parts" set as each note is saved
    // (2026-10-29). Until then this harness set it afterwards with one update per note, and each update read the note list,
    // so 30,000 notes took quadratic time and the 300,000-sentence row was never measured (BENCHMARKS 35).
    const r = await commitImportGently(prep.docs, root, { share: 'personal' });
    imported += r.added;
  }
  row.importS = +((performance.now() - t) / 1000).toFixed(1);
  row.imported = imported;
  forgetRoot(root);
  log(`${n}: imported ${imported} notes (${row.textMb} MB of text) in ${row.importS} s`);

  const model = await startModel('normal');
  let serve: Awaited<ReturnType<typeof startServe>> | null = null;
  try {
    t = performance.now();
    serve = await startServe(root, { probe: true, env: { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: path.join(dir, 'key'), SHRUGBIT_STRESS_PROFILE_DIR: profDir }, timeoutMs: 600_000 });
    row.firstStartAnswersS = +((performance.now() - t) / 1000).toFixed(1);
    const person = new PersonBrowser(serve.uiPort, root);
    const ui = async (route: string, body: Record<string, unknown>, timeout = 600_000) => {
      const r = await person.post(route, body, timeout);
      return { status: r.status, text: r.text };
    };
    // The first sort: the server's own background sort, started a few seconds after it starts.
    const t0 = performance.now();
    let sortDone = false, peakRss = 0, lastProgress = '', profiled = false, capped = '';
    for (;;) {
      await sleep(5000);
      const rss = rssMb(serve.pid) ?? 0;
      peakRss = Math.max(peakRss, rss);
      let st: { running: boolean; finished: boolean; done?: number; total?: number; error?: string | null } = { running: true, finished: false };
      try { st = JSON.parse((await ui('/api/silo/status', {}, 120_000)).text); } catch { /* busy */ }
      lastProgress = `${st.done ?? '?'} of ${st.total ?? '?'}${st.error ? ` (${st.error})` : ''}`;
      const min = (performance.now() - t0) / 60_000;
      // A profile of the sort while it runs, once, two minutes in (or at the start of a small one).
      if (!profiled && (min > 2 || (st.finished && !st.running))) { process.kill(serve.pid, 'SIGUSR2'); await sleep(20_000); process.kill(serve.pid, 'SIGUSR2'); await sleep(2000); profiled = true; }
      if (st.finished && !st.running) { sortDone = true; break; }
      if (min > opts.capMin) { capped = `the first sort had not finished after ${opts.capMin} minutes (${lastProgress})`; break; }
      if (rss > opts.capGb * 1000) { capped = `the server passed ${opts.capGb} GB of memory during the first sort (${lastProgress})`; break; }
    }
    row.firstSortMin = +((performance.now() - t0) / 60_000).toFixed(1);
    row.firstSortDone = sortDone;
    row.firstSortProgress = lastProgress;
    row.peakRssDuringSortMb = peakRss;
    if (capped) row.stoppedBecause = capped;
    const profs = fs.readdirSync(profDir).filter(f => f.endsWith('.cpuprofile'));
    if (profs.length) { const s = summarize(path.join(profDir, profs[0]), 12); row.sortProfile = { byFile: s.byFile.slice(0, 8), self: s.self.slice(0, 10) }; }
    log(`${n}: first sort ${sortDone ? 'done' : 'NOT done'} in ${row.firstSortMin} min, peak ${peakRss} MB${capped ? ` (${capped})` : ''}`);
    if (!sortDone) return { ...row, machineAtEnd: uptimeLine() };

    // Restart: what the person waits for after a reboot.
    await serve.stop();
    t = performance.now();
    serve = await startServe(root, { probe: true, env: { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: path.join(dir, 'key'), SHRUGBIT_STRESS_PROFILE_DIR: profDir }, timeoutMs: 600_000 });
    row.restartAnswersS = +((performance.now() - t) / 1000).toFixed(1);
    const g = JSON.parse((await ui('/api/grants/create', { vendor: 'Scale app', kinds: ['about', 'value', 'preference', 'skill', 'memory', 'note'], shares: ['personal', 'public'], days: 30, silos: ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other'] })).text) as { token: string };
    const shareable = sentences.filter(s => s.kind === 'shareable');
    t = performance.now();
    const first = await mcpCall(serve.mcpPort, g.token, 'tools/call', { name: 'get_context', arguments: { max_tokens: 4000 } }, 600_000);
    row.firstCallColdS = +((performance.now() - t) / 1000).toFixed(1);
    row.firstCallStatus = first.status;
    // Profile the calls themselves.
    process.kill(serve.pid, 'SIGUSR2');
    const lat = { search: [] as number[], fetch: [] as number[], context: [] as number[] };
    let ids: string[] = [];
    // This vault has no Iron Chest (the person never filled one), so the simulator's chest strings are ordinary words here and
    // are only counted. Detected secrets (API keys, card numbers) must never appear: the rules mark them whatever the size.
    let leaks = 0;
    let chestStrings = 0;
    const chestValues = CHEST.map(c => c.a.toLowerCase());
    const secretIn = (b: string) => /sk-[a-z0-9]{20}/.test(b) || /4111 1111 1111 1111/.test(b);
    for (let i = 0; i < 30; i++) {
      const s = shareable[(i * 7919) % shareable.length];
      const r = await mcpCall(serve.mcpPort, g.token, 'tools/call', { name: 'search', arguments: { query: s.marker } }, 600_000);
      lat.search.push(r.ms);
      try { ids = [...new Set([...ids, ...((JSON.parse(r.body) as { result: { structuredContent: { results: Array<{ id: string }> } } }).result.structuredContent.results.map(x => x.id))])]; } catch { /* none */ }
      if (secretIn(r.body)) leaks++;
      if (chestValues.some(v => r.body.toLowerCase().includes(v))) chestStrings++;
    }
    for (let i = 0; i < 20 && ids.length; i++) lat.fetch.push((await mcpCall(serve.mcpPort, g.token, 'tools/call', { name: 'fetch', arguments: { id: ids[i % ids.length] } }, 600_000)).ms);
    for (let i = 0; i < 10; i++) { const r = await mcpCall(serve.mcpPort, g.token, 'tools/call', { name: 'get_context', arguments: { max_tokens: 4000 } }, 600_000); lat.context.push(r.ms); if (secretIn(r.body)) leaks++; if (chestValues.some(v => r.body.toLowerCase().includes(v))) chestStrings++; }
    process.kill(serve.pid, 'SIGUSR2');
    await sleep(3000);
    const callProf = fs.readdirSync(profDir).filter(f => f.endsWith('.cpuprofile')).sort().at(-1);
    if (callProf) { const s = summarize(path.join(profDir, callProf), 12); row.callProfile = { byFile: s.byFile.slice(0, 8), self: s.self.slice(0, 10) }; }
    row.searchMs = { p50: median(lat.search), p95: pct(lat.search, 0.95) };
    row.fetchMs = { p50: median(lat.fetch), p95: pct(lat.fetch, 0.95) };
    row.contextMs = { p50: median(lat.context), p95: pct(lat.context, 0.95) };
    row.serveRssMb = rssMb(serve.pid);
    row.diskMb = +(dirBytes(root) / 1e6).toFixed(1);
    row.diskPerTextByte = +(dirBytes(root) / bytes).toFixed(1);
    row.detectedSecretsInReplies = leaks;
    row.chestStringsInReplies = chestStrings;
    row.machineAtEnd = uptimeLine();
    row.load1 = machine().load1;
    const p95 = (x: unknown) => (x as { p95: number }).p95;
    row.withinBudget = p95(row.searchMs) <= 2000 && p95(row.contextMs) <= 2000 && p95(row.fetchMs) <= 1000 && (row.firstCallColdS as number) <= 30 && (row.firstSortMin as number) <= 30 && (row.serveRssMb as number) <= 2000 && (row.diskPerTextByte as number) <= 10;
    log(`${n}: ${JSON.stringify(row)}`);
    return row;
  } finally {
    if (serve) await serve.stop();
    await model.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && /scale\.ts$/.test(process.argv[1])) {
  const base = runDir('scale');
  const rows: unknown[] = [];
  (async () => {
    for (const n of arg('--sizes', '3000,30000,300000').split(',').map(Number)) {
      try { rows.push(await scaleOne(n, { perNote: Number(arg('--per-note', '10')), capMin: Number(arg('--cap-min', '45')), capGb: Number(arg('--cap-gb', '6')), base, log: s => console.log(s) })); }
      catch (e) { rows.push({ sentences: n, error: (e as Error).stack?.slice(0, 500), machine: uptimeLine() }); console.log(`${n}: failed: ${(e as Error).message}`); }
      const out = arg('--out', '');
      if (out) fs.writeFileSync(out, JSON.stringify(rows, null, 1));
    }
  })().finally(() => cleanup(base));
}
