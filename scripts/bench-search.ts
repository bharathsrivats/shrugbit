/**
 * How long a search of the vault takes, by size (2026-11-13): the `search` tool an AI app calls (src/connect/mcp.ts), through the same
 * handler the server uses, on a made-up person's vault of N notes built by the people simulator with a fake model server (no model is
 * called, nothing leaves the computer). Per size: the first call (cold: nothing analysed yet in this process) and then many calls with
 * different queries (warm), reported as p50 and p95 in milliseconds. The queries are single words taken from the notes, one empty query
 * (list everything, first page) and three phrases.
 *   npx tsx scripts/bench-search.ts --sizes 200,2000 [--calls 60]
 */
import { startFakeOllama } from '../tests/helpers/fake-ollama.js';
import { buildVault, makePerson, removeBuiltVaults, APPS } from './sim-apps.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import type { Grant } from '../src/connect/grants.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const sizes = arg('--sizes', '200,2000').split(',').map(Number);
const calls = Number(arg('--calls', '60'));
const q = (xs: number[], p: number) => xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];

const fake = await startFakeOllama();
process.env.SHRUGBIT_OLLAMA_URL = fake.url;
try {
  for (const n of sizes) {
    const t0 = performance.now();
    const P = makePerson(n, 11, 'A');
    const V = await buildVault(P, 'A', fake);
    const built = (performance.now() - t0) / 1000;
    const app = APPS.find(a => a.mode === 'read' && a.vendor === 'Everything shareable')!;
    const grant = [...V.grants.values()].find(g => g.vendor === app.vendor) as Grant;
    const words = [...new Set(P.notes.flat().join(' ').toLowerCase().match(/[a-z]{5,}/g) ?? [])];
    const call = async (query: string): Promise<number> => {
      resetRateLimits();
      const t = performance.now();
      await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query } } }, { root: V.root, grant, surface: 'mcp-http' });
      return performance.now() - t;
    };
    const cold = await call('');
    const times: number[] = [];
    for (let i = 0; i < calls; i++) times.push(await call(i % 20 === 0 ? '' : i % 20 === 1 ? 'the weekend plan for the family' : words[(i * 37) % words.length]));
    console.log(`${n} notes (built in ${built.toFixed(1)} s): first call (cold) ${cold.toFixed(0)} ms; ${calls} warm calls p50 ${q(times, 0.5).toFixed(0)} ms, p95 ${q(times, 0.95).toFixed(0)} ms, max ${Math.max(...times).toFixed(0)} ms`);
  }
} finally { await fake.close(); removeBuiltVaults(); }
process.exit(0);
