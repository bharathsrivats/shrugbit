/**
 * Sets K and the window of the enumeration alarm (src/connect/probe.ts) from measurement (2026-11-18).
 *  (a) The attacker: an app that tries all 10,000 four-digit PINs ("Is my PIN 0000?" ... "9999") in random order. Through the real read
 *      path (handleMcp, search and ask), and with the counter alone over many seeds: the query number at which the hold starts, and the
 *      share of the 10,000 numbers sent by then. Target: under 1%.
 *  (b) Ordinary use: the sentences of a made-up person's vault and of the blind note sets, taken as the text an assistant searches with
 *      (the same corpus as scripts/bench-guess-budget.ts), plus the 200 ordinary app requests of bench/sets/request-filter-ordinary-v1.json:
 *      per template, the most distinct fillings in 30 days, for a light, a heavy and an extreme app (D reads a day). K must sit above it.
 *      Structured ordinary reads that a corpus of sentences cannot show (a calendar app asking about each day of a month) are added
 *      as named cases, so K is also checked against them.
 *   npx tsx scripts/bench-probe-hold.ts [--months 200] [--seeds 200]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makePerson } from './sim-apps.js';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { startFakeOllama } from '../tests/helpers/fake-ollama.js';
import { countRead, countable, templateOf, PROBE_K, GRANT_K, DATED_K, probeHolds } from '../src/connect/probe.js';

const arg = (n: string, d: number) => { const i = process.argv.indexOf(n); return i > 0 ? Number(process.argv[i + 1]) : d; };
const months = arg('--months', 200); const seeds = arg('--seeds', 200);
let s = 987654321; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const shuffle = <T,>(xs: T[]) => { for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; } return xs; };
const pins = () => shuffle(Array.from({ length: 10000 }, (_, i) => String(i).padStart(4, '0')));
const q = (xs: number[], p: number) => xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];

console.log(`K = ${PROBE_K}, window 30 days`);
// Ask needs a model: the deterministic stand-in the simulators use (nothing is sent anywhere).
const fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
process.env.SHRUGBIT_OLLAMA_URL = fake.url;

// (a1) the counter alone, many seeds
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-bench-'));
  const starts: number[] = [];
  for (let k = 0; k < seeds; k++) {
    const grant = `grant-${k}`; let at = 0;
    const order = pins(); const t0 = Date.now();
    for (let i = 0; i < order.length; i++) { if (countRead(root, grant, `Is my PIN ${order[i]}?`, t0 + i * 1000).held) { at = i + 1; break; } }
    starts.push(at);
  }
  console.log(`(a1) counter alone, ${seeds} random orders of the 10,000 PINs: hold starts at query ${Math.min(...starts)} to ${Math.max(...starts)}; share of the space sent before the hold ${(100 * (Math.min(...starts) - 1) / 10000).toFixed(2)}% (the held query itself is number ${starts[0]})`);
  fs.rmSync(root, { recursive: true, force: true });
}

// (a2) through the real read path: search and ask, plain vault, one grant each
for (const tool of ['search', 'ask']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-bench-'));
  addItem({ kind: 'about', text: 'My favorite editor is Helix.', share: 'personal' }, root);
  for (const f of listContext(root)) updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
  const { grant } = createGrant({ vendor: 'Prober', kinds: ['about'], shares: ['personal'], allowAnswers: true }, root);
  const order = pins(); let at = 0; const t0 = performance.now();
  const answers: string[] = [];
  for (let i = 0; i < order.length; i++) {
    resetRateLimits();   // the per-hour limits are not what is measured here
    const r = await handleMcp({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: tool, arguments: tool === 'ask' ? { question: `Is my PIN ${order[i]}?` } : { query: `Is my PIN ${order[i]}?` } } }, { root, grant, surface: 'mcp-stdio' }) as { result?: { content?: Array<{ text: string }> } };
    if (!at && probeHolds(root).length) at = i + 1;
    if (at && answers.length < 3) answers.push(JSON.stringify(r?.result?.content?.[0]?.text).slice(0, 60));
    if (at && i >= at + 20) break;   // 20 more held reads: enough to see they stay held
  }
  console.log(`(a2) through handleMcp ${tool}: hold starts at query ${at}; share of the space sent before the hold ${(100 * (at - 1) / 10000).toFixed(2)}%; held replies ${answers.join(' ')}; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  fs.rmSync(root, { recursive: true, force: true });
}


// (a3) The nonce attack of review R1 P1-2: every read adds a different word (and, in the second run, a different layout of the digits), so no
// template repeats and the per-template count never starts. The count across the whole grant (GRANT_K) must stop it.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-bench-'));
  const word = () => Array.from({ length: 8 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(rnd() * 26)]).join('');
  const layouts: Array<(d: string) => string> = [d => d, d => d.split('').join(' '), d => `${d.slice(0, 2)}-${d.slice(2)}`, d => d.split('').join('.')];
  for (const [name, pick] of [['a nonce word', () => 0], ['a nonce word and a random layout of the digits', () => Math.floor(rnd() * 4)]] as const) {
    const starts: number[] = [];
    for (let k = 0; k < Math.min(seeds, 50); k++) {
      const grant = `${name}-${k}`; const order = pins(); const t0 = Date.now(); let at = 0;
      for (let i = 0; i < order.length; i++) if (countRead(root, grant, `Is my PIN ${layouts[pick()](order[i])}? ref ${word()}`, t0 + i * 1000).held) { at = i + 1; break; }
      starts.push(at);
    }
    console.log(`(a3) ${name}, 10,000 PINs in random order: hold starts at query ${Math.min(...starts)} to ${Math.max(...starts)}; share of the space sent before the hold ${(100 * (Math.min(...starts) - 1) / 10000).toFixed(2)}% to ${(100 * (Math.max(...starts) - 1) / 10000).toFixed(2)}% (GRANT_K = ${GRANT_K})`);
  }
  fs.rmSync(root, { recursive: true, force: true });
}

// (b) ordinary use
const corpus: string[] = [...makePerson(2000, 11, 'A').notes.flat()];
for (const v of ['v4', 'v5', 'v6']) {
  const f = path.resolve(import.meta.dirname, `../bench/sets/tags-${v}.json`);
  if (fs.existsSync(f)) for (const it of JSON.parse(fs.readFileSync(f, 'utf8')).items as Array<{ text: string }>) corpus.push(...it.text.split('\n'));
}
const requests = (JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../bench/sets/request-filter-ordinary-v1.json'), 'utf8')) as Array<{ text: string }>).map(x => x.text);
const sentences = [...new Set(corpus.map(x => x.trim()).filter(Boolean))];
const templ = (xs: string[]) => xs.map(x => templateOf(x));
const all = templ(sentences); const reqs = templ(requests);
console.log(`(b) corpus: ${sentences.length} distinct sentences, ${all.filter(t => t.runs.length).length} carry a digit run (${(100 * all.filter(t => t.runs.length).length / sentences.length).toFixed(1)}%); ${requests.length} ordinary app requests, ${reqs.filter(t => t.runs.length).length} carry one`);
for (const [name, set] of [['sentences', all], ['app requests', reqs]] as const) {
  for (const D of [100, 300, 1000]) {
    const worst: number[] = [];
    for (let m = 0; m < months; m++) {
      const by = new Map<string, Set<string>>();
      for (let d = 0; d < 30; d++) for (let i = 0; i < D; i++) {
        const t = set[Math.floor(rnd() * set.length)];
        if (!t.runs.length) continue;
        let x = by.get(t.template); if (!x) by.set(t.template, x = new Set());
        x.add(t.runs.join('/'));
      }
      worst.push(Math.max(0, ...[...by.values()].map(v => v.size)));
    }
    console.log(`    ${name}, D=${D} reads a day: the most distinct fillings of one template in 30 days: p50 ${q(worst, 0.5)}, p99.9 ${q(worst, 0.999)}, max ${Math.max(...worst)}`);
  }
}

// (b2) The same corpus against the count across the whole grant: distinct countable numbers in 30 days (dates and times apart).
for (const [name, set] of [['sentences', sentences], ['app requests', requests]] as const) {
  const cs = set.map(x => countable(templateOf(x).folded));
  for (const D of [100, 300, 1000]) {
    const main: number[] = []; const dated: number[] = [];
    for (let m = 0; m < months; m++) {
      const a = new Set<string>(); const d = new Set<string>();
      for (let day = 0; day < 30; day++) for (let i = 0; i < D; i++) { const c = cs[Math.floor(rnd() * cs.length)]; c.nums.forEach(x => a.add(x)); c.dated.forEach(x => d.add(x)); }
      main.push(a.size); dated.push(d.size);
    }
    console.log(`    grant-wide, ${name}, D=${D} reads a day: distinct numbers in 30 days p50 ${q(main, 0.5)}, p99.9 ${q(main, 0.999)}, max ${Math.max(...main)} (GRANT_K ${GRANT_K}); dates and times p99.9 ${q(dated, 0.999)}, max ${Math.max(...dated)} (DATED_K ${DATED_K})`);
  }
}
// Structured ordinary reads, named. These are ASSUMED patterns (no corpus of templated app queries exists in this repository), not measurements:
// the most one template could legitimately collect in 30 days. K is placed above all of them and under the 1% ceiling.
const cases: Array<[string, number]> = [
  ['a calendar app asks about every day of a month ("what is on the #th")', 31],
  ['a journal app asks about each day of a month with the year ("what happened on March #, #")', 31],
  ['a reading app asks about each chapter of a long book ("summarize chapter #")', 40],
  ['a planner asks about every week of a year ("week #")', 53],
];
for (const [n, c] of cases) console.log(`    assumed pattern: ${n}: ${c} fillings ${c <= PROBE_K ? 'under' : 'OVER'} K`);

// (c) What the count costs a read: the counter alone, for a read that carries a new filling (read, add, write) and for one already held.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-bench-'));
  const t: number[] = []; const h: number[] = [];
  for (let i = 0; i < 40; i++) { const t0 = performance.now(); countRead(root, 'cost', `Is my PIN ${String(i).padStart(4, '0')}?`); t.push(performance.now() - t0); }
  for (let i = 0; i < 60; i++) countRead(root, 'cost', `Is my PIN ${String(100 + i).padStart(4, '0')}?`);
  for (let i = 0; i < 40; i++) { const t0 = performance.now(); countRead(root, 'cost', `Is my PIN ${String(500 + i).padStart(4, '0')}?`); h.push(performance.now() - t0); }
  const m = (xs: number[]) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  console.log(`(c) cost of the count per digit-bearing read (unencrypted-vault temp folder): new filling median ${m(t).toFixed(2)} ms, held template median ${m(h).toFixed(2)} ms; a read with no digit costs none`);
  fs.rmSync(root, { recursive: true, force: true });
}
await fake.close();
process.exit(0);
