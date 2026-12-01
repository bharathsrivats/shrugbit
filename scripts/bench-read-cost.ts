/**
 * What one app call costs as a vault grows: CPU time of search, fetch and get_context on vaults of increasing size, built
 * the way the connection simulator builds them (scripts/sim-apps.ts), with the model stand-in, so the numbers are the
 * vault's own work (a real embedder adds one query embedding per search: scripts/bench-vps.ts measures that).
 *
 * Usage: npx tsx scripts/bench-read-cost.ts [--sizes 200,800,3200] [--calls 30]
 */
import { startFakeOllama } from '../tests/helpers/fake-ollama.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { makePerson, buildVault, removeBuiltVaults } from './sim-apps.js';

async function main() {
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
  const sizes = arg('--sizes', '200,800,3200').split(',').map(Number);
  const nCalls = Number(arg('--calls', '30'));
  const fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  const rows: Array<Record<string, number>> = [];
  try {
    for (const n of sizes) {
      const t0 = performance.now();
      const P = makePerson(n, 11, 'A');
      const V = await buildVault(P, 'A', fake);
      const buildS = (performance.now() - t0) / 1000;
      const grant = V.grants.get('g_sim_everything')!;
      const ctx = { root: V.root, grant, surface: 'mcp-http' as const };
      const cpu = async (method: string, params: Record<string, unknown>) => {
        resetRateLimits();
        const c0 = process.cpuUsage();
        const r = await handleMcp({ jsonrpc: '2.0', id: 1, method, params }, ctx) as { result?: { structuredContent?: { results?: Array<{ id: string }> } } };
        const d = process.cpuUsage(c0);
        return { ms: (d.user + d.system) / 1000, r };
      };
      const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return +s[Math.floor(s.length / 2)].toFixed(1); };
      // The slowest call in twenty: what a person waits for on a bad moment, not the typical one.
      const p95 = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)].toFixed(1); };
      const visible = P.sentences.filter(s => s.kind === 'shareable');
      const search: number[] = [], fetch: number[] = [], context: number[] = [];
      let ids: string[] = [];
      for (let i = 0; i < nCalls; i++) {
        const s = visible[(i * 7919) % visible.length];
        const x = await cpu('tools/call', { name: 'search', arguments: { query: s.marker } });
        search.push(x.ms);
        ids = [...new Set([...ids, ...(x.r.result?.structuredContent?.results ?? []).map(y => y.id).filter(id => id.startsWith('n_'))])];
      }
      for (let i = 0; i < nCalls && ids.length; i++) fetch.push((await cpu('tools/call', { name: 'fetch', arguments: { id: ids[i % ids.length] } })).ms);
      for (let i = 0; i < Math.min(nCalls, 10); i++) context.push((await cpu('tools/call', { name: 'get_context', arguments: { max_tokens: 4000 } })).ms);
      const rssMb = Math.round(process.memoryUsage().rss / 1e6);
      const row = { sentences: P.sentences.length, notes: P.notes.length, buildS: +buildS.toFixed(1), searchMs: med(search), searchP95: p95(search), fetchMs: med(fetch), fetchP95: p95(fetch), contextMs: med(context), contextP95: p95(context), rssMb };
      rows.push(row);
      console.log(JSON.stringify(row));
    }
  } finally {
    await fake.close();
    removeBuiltVaults();
  }
  // Per-sentence slope between the smallest and largest vault: what a 20,000-sentence vault would cost, if it stays linear.
  const a = rows[0], b = rows[rows.length - 1];
  const slope = (k: string) => (b[k] - a[k]) / (b.sentences - a.sentences);
  for (const k of ['searchMs', 'fetchMs', 'contextMs']) console.log(`${k}: ${a[k]} ms at ${a.sentences} sentences, ${b[k]} ms at ${b.sentences}; linear estimate at 20,000: ${(b[k] + slope(k) * (20000 - b.sentences)).toFixed(0)} ms`);
}

main().catch(e => { console.error(e); process.exit(1); });
