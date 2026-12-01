// What a lane costs (docs/BENCHMARKS section 37): the same reads through /mcp, through a lane's own address, and through a
// connection with several lanes (soft lanes, inside a session), on one vault, one call at a time; then many lanes at once.
// Each way of connecting gets the same areas, so the only difference is the lane itself.
//
//   tsx scripts/bench-lanes.ts [--notes 330] [--calls 300] [--out bench-lanes.json]
//
// Listens on the first free port from 4100 to 4199; points the model address at a closed port (nothing reaches a model
// server). Uses a throwaway vault in the system's temporary folder, removed at the
// end. Every reply is also checked for lines of areas its lane may not read (the count must be 0).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUserMany } from '../src/sentinel/state.js';
import { createGrant, type GrantInput } from '../src/connect/grants.js';
import { laneInput, softLanesInput } from '../src/connect/lanes.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import type { Silo } from '../src/context/silo.js';

// No model server: this measures the lane gate, not a model, and must never reach the Ollama shared on this Mac. Meaning
// search finds nothing at this address and answers by keywords, the same for every way of connecting.
process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9';
const arg = (name: string, d: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : d; };
const NOTES = Number(arg('--notes', '330'));
const CALLS = Number(arg('--calls', '300'));
const OUT = arg('--out', '');
const AREAS: Array<[Silo, string]> = [['identity', 'contact'], ['health', 'condition'], ['money', 'savings'], ['beliefs', 'religion'], ['family', 'children'], ['work', 'meetings'], ['shopping', 'wishlist'], ['learning', 'languages'], ['interests', 'hobbies'], ['style', 'answers'], ['other', 'place']];
const SHOPPING_OK = new Set<Silo>(['shopping', 'style', 'interests']);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bench-lanes-'));
process.env.SHRUGBIT_HOME = root;
const tag = (s: Silo) => `Benchmark${s[0].toUpperCase()}${s.slice(1)}`;
for (let i = 0; i < NOTES; i++) {
  const [silo] = AREAS[i % AREAS.length];
  addItem({ kind: 'note', text: `${tag(silo)} note ${i}: a line about ${silo} written for the lanes benchmark, number ${i}.`, share: 'personal' }, root);
}
recordUserMany(root, analyzeVault(root).flatMap(a => a.spans.map(s => {
  const area = AREAS.find(([x]) => s.text.startsWith(tag(x)))!;
  return { fileId: a.file.id, key: s.key, d: { silo: area[0], sub: area[1] } };
})));

async function listen(make: () => http.Server): Promise<{ server: http.Server; port: number }> {
  for (let port = 4100; port <= 4199; port++) {
    const server = make();
    const ok = await new Promise<boolean>(r => { server.once('error', () => r(false)); server.once('listening', () => r(true)); server.listen(port, '127.0.0.1'); });
    if (ok) return { server, port };
  }
  throw new Error('no free port from 4100 to 4199');
}

const { server, port } = await listen(() => createMcpHttpServer({ port: 0, root }));
const base = `http://127.0.0.1:${port}`;
let id = 0;
async function call(at: string, token: string, name: string, args: Record<string, unknown>, headers: Record<string, string> = {}): Promise<{ ms: number; text: string; status: number }> {
  const t0 = performance.now();
  const r = await fetch(`${base}${at}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) });
  const text = await r.text();
  return { ms: performance.now() - t0, text, status: r.status };
}
const crossed = (text: string) => AREAS.filter(([s]) => !SHOPPING_OK.has(s) && text.includes(tag(s))).length;
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };

// The same areas three ways: a connection made from the Shopping template's own fields (no lane), the Shopping lane, and the
// Shopping lane of a connection that also has a Work lane.
const { lane: _l, agent: _a, ...plainInput } = laneInput('shopping', 'Bench') as GrantInput & { lane?: string };
void _l; void _a;
const plain = createGrant({ ...plainInput, vendor: 'Bench (no lane)' }, root).token;
const hard = createGrant(laneInput('shopping', 'Bench'), root).token;
const soft = createGrant(softLanesInput(['shopping', 'work'], 'Bench soft'), root).token;
const init = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${soft}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bench', version: '1' } } }) });
const session = { 'Mcp-Session-Id': init.headers.get('mcp-session-id') ?? '' };

const ways: Array<{ name: string; at: string; token: string; args: Record<string, unknown>; headers?: Record<string, string> }> = [
  { name: '/mcp, no lane', at: '/mcp', token: plain, args: {} },
  { name: 'hard lane /mcp/lane/shopping', at: '/mcp/lane/shopping', token: hard, args: {} },
  { name: 'soft lane, shopping, in a session', at: '/mcp', token: soft, args: { lane: 'shopping' }, headers: session },
];
const results: Array<Record<string, unknown>> = [];
let leaks = 0;
for (const tool of ['get_context', 'search'] as const) {
  resetRateLimits();
  const argsOf = (w: (typeof ways)[number]) => (tool === 'search' ? { ...w.args, query: 'lanes benchmark' } : w.args);
  for (const w of ways) for (let i = 0; i < 20; i++) await call(w.at, w.token, tool, argsOf(w), w.headers);
  const ms = ways.map(() => [] as number[]);
  // Interleaved: call i of every way runs in the same stretch of time, so the machine's other load falls on all of them.
  for (let i = 0; i < CALLS; i++) {
    for (const [k, w] of ways.entries()) {
      const r = await call(w.at, w.token, tool, argsOf(w), w.headers);
      if (r.status !== 200) throw new Error(`${w.name} ${tool}: ${r.status}`);
      leaks += crossed(r.text);
      ms[k].push(r.ms);
    }
  }
  for (const [k, w] of ways.entries()) results.push({ tool, way: w.name, calls: CALLS, median_ms: +q(ms[k], 0.5).toFixed(2), p95_ms: +q(ms[k], 0.95).toFixed(2), max_ms: +Math.max(...ms[k]).toFixed(2) });
}

// Many lanes at once: 5 agents x 4 lanes, every one reading at the same moment, 10 rounds.
resetRateLimits();
const lanes = (['shopping', 'work', 'family', 'travel'] as const);
const conns = ['Muse', 'Grok Bot', 'Claude Duet', 'dots', 'Gemini Agent'].flatMap(agent => lanes.map(l => ({ l, token: createGrant(laneInput(l, agent), root).token })));
const allowed: Record<string, Set<Silo>> = { shopping: SHOPPING_OK, work: new Set(['work', 'style', 'learning']), family: new Set(['family', 'style', 'interests']), travel: new Set(['other', 'interests', 'style']) };
const t0 = performance.now();
let replies = 0;
let wrong = 0;
for (let round = 0; round < 10; round++) {
  await Promise.all(conns.map(async c => {
    const r = await call(`/mcp/lane/${c.l}`, c.token, 'get_context', {});
    replies++;
    if (r.status !== 200) wrong++;
    wrong += AREAS.filter(([s]) => !allowed[c.l].has(s) && r.text.includes(tag(s))).length;
  }));
}
const burst = { connections: conns.length, rounds: 10, replies, seconds: +((performance.now() - t0) / 1000).toFixed(2), crossed: wrong };
server.close();
fs.rmSync(root, { recursive: true, force: true });
const report = { notes: NOTES, node: process.version, platform: `${os.platform()} ${os.arch()}`, cpus: os.cpus().length, results, leaks, burst };
console.log(JSON.stringify(report, null, 1));
if (OUT) fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
process.exit(leaks || wrong ? 1 : 0);
