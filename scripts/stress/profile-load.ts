/**
 * Where a busy `serve` spends its time: the soak's load (simulated apps over HTTP) against a real `serve` process, with
 * two CPU profiles of that process, an early one and a late one, so what grows between them stands out.
 *
 * Usage: node --import tsx scripts/stress/profile-load.ts [--minutes 6] [--rps 8] [--sentences 180] [--keep]
 */
import fs from 'node:fs';
import path from 'node:path';
import { cleanup, mcpCall, runDir, sleep, startModel, startServe, uptimeLine } from './lib.js';
import { buildFixture, callMix, rememberFound } from './apps.js';
import { summarize } from './cpuprofile.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const MIN = Number(arg('--minutes', '6'));
const RPS = Number(arg('--rps', '8'));

async function main() {
  const base = runDir('profile-load');
  const prof = path.join(base, 'profiles');
  fs.mkdirSync(prof);
  const model = await startModel('normal');
  let serve: Awaited<ReturnType<typeof startServe>> | null = null;
  try {
    const fx = await buildFixture(base, { sentences: Number(arg('--sentences', '180')), perApp: 5 });
    serve = await startServe(fx.root, { probe: true, env: { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: fx.keyFile, SHRUGBIT_STRESS_PROFILE_DIR: prof } });
    let a = 99;
    const rand = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const found = new Map<string, string[]>();
    const mix = callMix(fx.P, rand, found);
    const conns = fx.conns;
    const t0 = Date.now();
    let stop = false;
    const lat: Array<{ min: number; ms: number }> = [];
    const loop = (async () => {
      while (!stop) {
        const c = conns[Math.floor(rand() * conns.length)];
        const s = mix(c);
        if (s.tool.startsWith('ask') || s.tool === 'inject') continue; // stays under the per-connection question limit
        void mcpCall(serve!.mcpPort, c.token, s.method, s.params).then(r => { lat.push({ min: (Date.now() - t0) / 60_000, ms: r.ms }); if (s.tool === 'search') rememberFound(found, c, r.body); });
        await sleep(1000 / RPS);
      }
    })();
    const window = async (label: string, at: number) => {
      while ((Date.now() - t0) / 60_000 < at) await sleep(200);
      process.kill(serve!.pid, 'SIGUSR2');
      await sleep(60_000);
      process.kill(serve!.pid, 'SIGUSR2');
      await sleep(1500);
      return label;
    };
    await window('early', 0.5);
    await window('late', MIN - 1);
    stop = true;
    await loop;
    const files = fs.readdirSync(prof).sort();
    const med = (lo: number, hi: number) => { const xs = lat.filter(l => l.min >= lo && l.min < hi).map(l => l.ms).sort((x, y) => x - y); return xs[Math.floor(xs.length / 2)]; };
    console.log(JSON.stringify({ machine: uptimeLine(), earlyMedianMs: med(0.5, 1.5), lateMedianMs: med(MIN - 1, MIN), profiles: files.map(f => ({ f, ...summarize(path.join(prof, f), 30) })) }, null, 1));
  } finally {
    if (serve) await serve.stop();
    await model.stop();
    if (!process.argv.includes('--keep')) cleanup(base); else console.log(`kept ${base}`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
