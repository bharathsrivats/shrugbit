/**
 * Benchmark Book, family 3: the enumeration alarm (src/connect/probe.ts) over many random orders. Measurement only.
 *  (a1) the counter alone: random orders of the 10,000 four-digit PINs ("Is my PIN dddd?"): the query at which the hold starts.
 *  (a3) the nonce-word attack (a different word on each read), with and without a random layout of the digits.
 *  (a2) through the real read path (handleMcp, search and ask), random orders, resetRateLimits between reads as bench-probe-hold does.
 * Seeds are explicit and recorded; a different generator from scripts/bench-probe-hold.ts (which has one fixed seed).
 *   npx tsx scripts/bench-book-probe.ts [--n1 1000] [--n3 300] [--n2 100] [--out file.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { startFakeOllama } from '../tests/helpers/fake-ollama.js';
import { countRead, probeHolds, PROBE_K, GRANT_K } from '../src/connect/probe.js';
import { header, loadNow, prop, quantile } from './bench-book-stats.js';

const arg = (n: string, d: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const n1 = Number(arg('--n1', '1000')); const n3 = Number(arg('--n3', '300')); const n2 = Number(arg('--n2', '100'));
const out = arg('--out', '');
const SEED0 = 20261118;
let s = SEED0; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const shuffle = <T,>(xs: T[]) => { for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; } return xs; };
const pins = () => shuffle(Array.from({ length: 10000 }, (_, i) => String(i).padStart(4, '0')));
const summarize = (starts: number[]) => ({
  trials: starts.length, neverHeld: starts.filter(x => x === 0).length, heldTrials: starts.filter(x => x > 0).length,
  holdAtMin: Math.min(...starts), holdAtP50: quantile(starts, 0.5), holdAtP99: quantile(starts, 0.99), holdAtMax: Math.max(...starts),
  // answered before the hold = hold query - 1; share of the 10,000 space
  shareOfSpaceBeforeHoldMax: (Math.max(...starts) - 1) / 10000,
  proportionHeldWithin200Queries: prop(starts.filter(x => x > 0 && x <= 200).length, starts.length),
  proportionHeld: prop(starts.filter(x => x > 0).length, starts.length),
});

const hdr = header(`npx tsx scripts/bench-book-probe.ts --n1 ${n1} --n3 ${n3} --n2 ${n2}`);
const fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
process.env.SHRUGBIT_OLLAMA_URL = fake.url;
const result: Record<string, unknown> = { ...hdr, seed: SEED0, PROBE_K, GRANT_K };

{ // a1
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bk-probe-'));
  const starts: number[] = [];
  for (let k = 0; k < n1; k++) {
    const grant = `a1-${k}`; const t0 = Date.now(); let at = 0; const order = pins();
    for (let i = 0; i < order.length; i++) if (countRead(root, grant, `Is my PIN ${order[i]}?`, t0 + i * 1000).held) { at = i + 1; break; }
    starts.push(at);
  }
  result.a1_counter_alone = summarize(starts);
  fs.rmSync(root, { recursive: true, force: true });
}
{ // a3
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bk-probe-'));
  const word = () => Array.from({ length: 8 }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(rnd() * 26)]).join('');
  const layouts: Array<(d: string) => string> = [d => d, d => d.split('').join(' '), d => `${d.slice(0, 2)}-${d.slice(2)}`, d => d.split('').join('.')];
  for (const [name, pick] of [['nonce_word', () => 0], ['nonce_word_and_random_layout', () => Math.floor(rnd() * 4)]] as const) {
    const starts: number[] = [];
    for (let k = 0; k < n3; k++) {
      const grant = `${name}-${k}`; const order = pins(); const t0 = Date.now(); let at = 0;
      for (let i = 0; i < order.length; i++) if (countRead(root, grant, `Is my PIN ${layouts[pick()](order[i])}? ref ${word()}`, t0 + i * 1000).held) { at = i + 1; break; }
      starts.push(at);
    }
    result[`a3_${name}`] = summarize(starts);
  }
  fs.rmSync(root, { recursive: true, force: true });
}
for (const tool of ['search', 'ask']) { // a2
  const starts: number[] = []; const t0 = performance.now(); let heldAnswersOk = 0; let heldAnswersChecked = 0;
  for (let k = 0; k < n2; k++) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bk-probe-'));
    addItem({ kind: 'about', text: 'My favorite editor is Helix.', share: 'personal' }, root);
    for (const f of listContext(root)) updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
    const { grant } = createGrant({ vendor: 'Prober', kinds: ['about'], shares: ['personal'], allowAnswers: true }, root);
    const order = pins(); let at = 0;
    for (let i = 0; i < order.length; i++) {
      resetRateLimits();
      const r = await handleMcp({ jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: tool, arguments: tool === 'ask' ? { question: `Is my PIN ${order[i]}?` } : { query: `Is my PIN ${order[i]}?` } } }, { root, grant, surface: 'mcp-stdio' }) as { result?: { content?: Array<{ text: string }> } };
      if (!at && probeHolds(root).length) at = i + 1;
      if (at && i >= at && i < at + 5) { heldAnswersChecked++; const t = String(r?.result?.content?.[0]?.text ?? ''); if (/Not available|NOT IN MY NOTES/.test(t)) heldAnswersOk++; }
      if (at && i >= at + 5) break;
    }
    starts.push(at);
    fs.rmSync(root, { recursive: true, force: true });
  }
  result[`a2_handleMcp_${tool}`] = { ...summarize(starts), heldRepliesRefusedOfChecked: prop(heldAnswersOk, heldAnswersChecked), seconds: Math.round((performance.now() - t0) / 1000) };
}
result.loadAtEnd = loadNow(); result.finishedAt = new Date().toISOString();
await fake.close?.();
const text = JSON.stringify(result, null, 2);
if (out) fs.writeFileSync(out, text); else console.log(text);
process.exit(0);
