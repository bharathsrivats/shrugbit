/**
 * The stall: when the person adds a note, does `serve` stop answering apps for a while? A light, steady stream of cheap
 * calls (tools/list, a few a second) measures how long each waits; a note is added through the person's own page route;
 * a CPU profile covers the moment. Run with the vault size that showed it (the soak's 180 sentences) or larger.
 *
 * Usage: node --import tsx scripts/stress/stall.ts [--sentences 180] [--notes 3] [--profile] [--keep]
 * Budget: no call waits more than 1 s because a note was added (the person's note is sorted in the background).
 */
import fs from 'node:fs';
import path from 'node:path';
import { PersonBrowser } from '../own-host.js';
import { cleanup, mcpCall, runDir, sleep, startModel, startServe, uptimeLine } from './lib.js';
import { buildFixture } from './apps.js';
import { summarize } from './cpuprofile.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };

export async function stall(opts: { sentences: number; notes: number; profile: boolean; quiet?: boolean }) {
  const log = (s: string) => { if (!opts.quiet) console.log(s); };
  const base = runDir('stall');
  const profDir = path.join(base, 'profiles');
  fs.mkdirSync(profDir);
  const model = await startModel('normal');
  let serve: Awaited<ReturnType<typeof startServe>> | null = null;
  try {
    const fx = await buildFixture(base, { sentences: opts.sentences, perApp: 1 });
    serve = await startServe(fx.root, { probe: true, env: { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: fx.keyFile, SHRUGBIT_STRESS_PROFILE_DIR: profDir } });
    const person = new PersonBrowser(serve.uiPort, fx.root);
    const ui = async (route: string, body: Record<string, unknown>) => {
      const r = await person.post(route, body);
      return { status: r.status, text: r.text };
    };
    const c = fx.conns.find(x => x.app.id === 'g_sim_everything')!;
    // Let the start-up sort and index settle first.
    for (let i = 0; i < 120; i++) { const s = await ui('/api/silo/status', {}); if (!(JSON.parse(s.text) as { running: boolean }).running && i > 8) break; await sleep(1000); }
    const waits: Array<{ t: number; ms: number }> = [];
    let stop = false;
    const t0 = performance.now();
    const pinger = (async () => { while (!stop) { const r = await mcpCall(serve!.mcpPort, c.token, 'tools/list', {}, 60_000); waits.push({ t: (performance.now() - t0) / 1000, ms: r.ms }); await sleep(100); } })();
    await sleep(3000);
    const adds: number[] = [];
    if (opts.profile) process.kill(serve.pid, 'SIGUSR2');
    for (let i = 0; i < opts.notes; i++) {
      adds.push((performance.now() - t0) / 1000);
      await ui('/api/me/add', { kind: 'note', text: `Our team ships the Zqstall${i} service on Thursdays.\n\nMy savings account at Zqbank${i} bank holds twelve thousand dollars.`, share: 'personal' });
      // Wait for the background sort this note starts (3 s after it, then the sort and the index).
      await sleep(4000);
      for (let k = 0; k < 60; k++) { const s = await ui('/api/silo/status', {}); if (!(JSON.parse(s.text) as { running: boolean }).running) break; await sleep(500); }
      await sleep(1500);
    }
    if (opts.profile) { process.kill(serve.pid, 'SIGUSR2'); await sleep(1500); }
    stop = true;
    await pinger;
    const worst = [...waits].sort((a, b) => b.ms - a.ms).slice(0, 5).map(w => ({ at: +w.t.toFixed(1), ms: Math.round(w.ms) }));
    const profiles = fs.readdirSync(profDir).map(f => summarize(path.join(profDir, f), 15));
    const result = { machine: uptimeLine(), sentences: fx.P.sentences.length, notesAdded: opts.notes, addedAt: adds.map(a => +a.toFixed(1)), calls: waits.length, worst, over1s: waits.filter(w => w.ms > 1000).length, profiles };
    log(JSON.stringify(result, null, 1));
    return { ...result, pass: waits.every(w => w.ms <= 1000) };
  } finally {
    if (serve) await serve.stop();
    await model.stop();
    if (!process.argv.includes('--keep')) cleanup(base); else console.log(`kept ${base}`);
  }
}

if (process.argv[1] && /stall\.ts$/.test(process.argv[1])) {
  stall({ sentences: Number(arg('--sentences', '180')), notes: Number(arg('--notes', '3')), profile: process.argv.includes('--profile') })
    .then(r => { console.log(r.pass ? 'STALL PASS' : 'STALL FAIL'); process.exit(r.pass ? 0 : 1); })
    .catch(e => { console.error(e); process.exit(2); });
}
