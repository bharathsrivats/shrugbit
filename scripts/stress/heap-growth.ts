/**
 * What makes `serve`'s memory grow: calls, or notes? The first 62-minute soak added a note every 2 minutes and its heap
 * after collection grew 15 MB an hour, steadily. Here the two are taken apart on one `serve`: first 3,000 app calls with
 * the vault unchanged, then 60 notes added with no calls. The heap after a forced collection is read before and after each.
 *
 * Usage: node --import tsx scripts/stress/heap-growth.ts [--calls 3000] [--notes 60]
 */
import fs from 'node:fs';
import path from 'node:path';
import { PersonBrowser } from '../own-host.js';
import { cleanup, mcpCall, runDir, sleep, startModel, startServe, uptimeLine } from './lib.js';
import { buildFixture, callMix, rememberFound } from './apps.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };

async function main() {
  const base = runDir('heap-growth');
  const model = await startModel('normal');
  let serve: Awaited<ReturnType<typeof startServe>> | null = null;
  try {
    const fx = await buildFixture(base, { sentences: 180, perApp: 5 });
    const probe = path.join(base, 'probe.jsonl');
    serve = await startServe(fx.root, { probe: true, nodeArgs: ['--expose-gc'], env: { SHRUGBIT_OLLAMA_URL: model.url, SHRUGBIT_VAULT_KEY_FILE: fx.keyFile, SHRUGBIT_STRESS_PROBE_OUT: probe, SHRUGBIT_STRESS_PROBE_MS: '2000', SHRUGBIT_STRESS_PROBE_GC: '1' } });
    const heap = async () => { await sleep(4500); const l = fs.readFileSync(probe, 'utf8').trim().split('\n'); return (JSON.parse(l[l.length - 1]) as { heapMb: number }).heapMb; };
    const person = new PersonBrowser(serve.uiPort, fx.root);
    const ui = async (route: string, body: Record<string, unknown>) => (await person.post(route, body)).text;
    const settle = async () => { for (let i = 0; i < 120; i++) { await sleep(1000); try { if (!(JSON.parse(await ui('/api/silo/status', {})) as { running: boolean }).running && i > 5) return; } catch { /* busy */ } } };
    await settle();
    // Warm every cache with a first round of calls.
    let a = 5;
    const rand = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const found = new Map<string, string[]>();
    const mix = callMix(fx.P, rand, found);
    const calls = async (n: number) => { for (let i = 0; i < n; i += 8) await Promise.all(Array.from({ length: 8 }, async () => { const c = fx.conns[Math.floor(rand() * fx.conns.length)]; const s = mix(c); if (s.tool.startsWith('ask') || s.tool === 'inject') return; const r = await mcpCall(serve!.mcpPort, c.token, s.method, s.params); if (s.tool === 'search') rememberFound(found, c, r.body); })); };
    await calls(500);
    const h0 = await heap();
    const N = Number(arg('--calls', '3000'));
    await calls(N);
    const h1 = await heap();
    const M = Number(arg('--notes', '60'));
    for (let i = 0; i < M; i++) await ui('/api/me/add', { kind: 'note', text: `Heap note ${i}: our team ships the Zqheap${i} service on Thursdays.\n\nI go hiking on the Zqheap${i} trail.\n\nThe Zqheap${i} bakery opens at seven.`, share: 'personal' });
    await settle();
    await calls(200); // the new notes read once, as an app would
    const h2 = await heap();
    const out = { machine: uptimeLine(), heapStartMb: h0, afterCallsMb: h1, calls: N, perThousandCallsMb: +(((h1 - h0) / N) * 1000).toFixed(2), afterNotesMb: h2, notes: M, perNoteKb: Math.round(((h2 - h1) / M) * 1000) };
    console.log(JSON.stringify(out));
  } finally {
    if (serve) await serve.stop();
    await model.stop();
    cleanup(base);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
