/**
 * How big the Guard playground page is, and how long one check takes with the page's own script (site/guard/index.html,
 * run in Node in a fresh realm, the way its tests run it). First check in a fresh realm (the rules compile on first use),
 * then the median of 50 checks of each example, and a 50 KB inbox.
 *   npx tsx scripts/bench-guard-playground.ts
 */
import fs from 'node:fs';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';
import { GUARD_PAGE_OUT } from './build-guard-playground.js';
import type * as Logic from '../src/guard-playground/logic.js';
import type * as Examples from '../src/guard-playground/examples.js';

type Api = typeof Logic & typeof Examples;
const html = fs.readFileSync(GUARD_PAGE_OUT, 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
const style = /<style>([\s\S]*?)<\/style>/.exec(html)![1];
const load = (): Api => {
  const sandbox: Record<string, unknown> = { TextEncoder, TextDecoder, console, performance: { now: () => performance.now() } };
  vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(script, sandbox);
  return sandbox.ShrugbitGuardPlayground as Api;
};
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const ms = (n: number) => `${n.toFixed(1)} ms`;

console.log(`Page ${kb(Buffer.byteLength(html))} (${kb(gzipSync(html).length)} gzipped): script ${kb(Buffer.byteLength(script))}, style ${kb(Buffer.byteLength(style))}`);

const cold: number[] = [];
for (let i = 0; i < 5; i++) {
  const P = load();
  const t = performance.now();
  P.check(P.DEMO_EMAIL, P.readList(P.DEFAULT_ITEMS).needles);
  cold.push(performance.now() - t);
}
console.log(`First check in a fresh page (the demo email), 5 runs: ${cold.map(ms).join(', ')}`);

const P = load();
const needles = P.readList(P.DEFAULT_ITEMS).needles;
const inputs: Array<[string, string]> = [['The first email', P.DEMO_EMAIL], ...P.EXAMPLES.map(e => [e.label, e.text] as [string, string])];
inputs.push(['A 50 KB inbox', Array.from({ length: 700 }, (_, i) => `Email ${i}: the order ${i} ships on Monday to the usual address.`).join('\n')]);
for (const [label, text] of inputs) {
  P.check(text, needles);
  const times: number[] = [];
  for (let i = 0; i < (text.length > 10_000 ? 10 : 50); i++) { const t = performance.now(); P.check(text, needles); times.push(performance.now() - t); }
  console.log(`${label.padEnd(26)} ${String(text.length).padStart(6)} chars  median ${ms(median(times))}  slowest ${ms(Math.max(...times))}`);
}
const sends = P.SEND_EXAMPLES.map(e => { const times: number[] = []; for (let i = 0; i < 50; i++) { const t = performance.now(); P.decideSend(e.call, needles, P.emptyApproved()); times.push(performance.now() - t); } return `${e.label} ${ms(median(times))}`; });
console.log(`Sending decisions, median of 50: ${sends.join(', ')}`);
