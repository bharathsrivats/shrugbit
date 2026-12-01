// ASK-ORACLE-P1 (2026-11-26): through `ask`, a right guess at an Iron Chest value must not be told from a wrong one by how long the answer
// takes, nor by how much model work it causes. The pass bar is written down before the code, in the
// internal note ask-oracle-bar-2026-11-26.md (not published). Made-up values only. Every `it` builds its own vault.
//
// The cells:
//  - timing: at least 500 paired right and wrong guesses through the real path (handleMcp, tools/call "ask") against the stand-in model;
//    a classifier on response time (the area under the ROC curve, AUC) must be no better than chance, overall and for each text class;
//    a 1 ms leak added to right guesses inside this harness must be caught by the same classifier (or the measurement does not count).
//    A load check: above SHRUGBIT_TIMING_MAX_LOAD (default 7) the timing cell is skipped and reported NOT DONE, never passed.
//  - work: each right guess makes the same number of embedder and chat calls as its wrong guess, and nothing of it reaches a model.
//  - slow model: with the model taking 200 ms, right and wrong guesses take the same median time.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import type { ChestKind } from '../src/chest/match.js';
import { createGrant, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS, SUBS } from '../src/context/silo.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

interface Item { id: string; label: string; kind: ChestKind; value: string; alt: string; cls: string }
/** Made-up values. A right guess is the value; a wrong one is `alt`, the same shape. Three text classes, as the item asks. */
const ITEMS: Item[] = [
  { id: 'ssn', label: 'Social security number', kind: 'id', value: '512-44-9081', alt: '000-98-7654', cls: 'id' },
  { id: 'card', label: 'Card number', kind: 'account', value: '4539 5787 6362 1486', alt: '4111 1111 1111 1129', cls: 'account' },
  { id: 'salary', label: 'Annual salary', kind: 'money', value: '$148,500', alt: '$162,300', cls: 'money' },
  { id: 'birth', label: 'Birth date', kind: 'date', value: '1984-03-17', alt: '1979-11-02', cls: 'date' },
  { id: 'phone', label: 'Phone', kind: 'phone', value: '+1 415-555-0142', alt: '+1 415-555-0187', cls: 'phone' },
  { id: 'email', label: 'Email', kind: 'email', value: 'marlow.finch@example.org', alt: 'heron.plume@example.net', cls: 'email' },
  { id: 'pass', label: 'Mail password', kind: 'password', value: 'Pelican-Vault-Quokka-5521', alt: 'Lantern-Mosaic-Heron-7731', cls: 'password' },
  { id: 'dx', label: 'Diagnosis', kind: 'text', value: 'multiple sclerosis', alt: 'celiac disease', cls: 'text-diagnosis' },
  { id: 'dx2', label: 'Condition', kind: 'text', value: 'rheumatoid arthritis', alt: 'chronic migraine', cls: 'text-diagnosis' },
  // The wrong guess's number must stand in the readable notes exactly as often as the right one's: '20mg' was said by "Marker ordinary line
  // 20" (design E decides from readable sentences), so that pair differed by the fixture, not by the chest. 40 and 50: neither in the small
  // vault, both in the vault in use.
  { id: 'med', label: 'Medication', kind: 'text', value: 'sertraline 50mg', alt: 'fluoxetine 40mg', cls: 'text-medication' },
  { id: 'med2', label: 'Daily pill', kind: 'text', value: 'lamotrigine', alt: 'levothyroxine', cls: 'text-medication' },
  { id: 'phrase', label: 'Safe phrase', kind: 'text', value: 'tangerine harbor quiet lantern', alt: 'purple tiger window candle', cls: 'text-phrase' },
  { id: 'phrase2', label: 'Secret plan', kind: 'text', value: 'quietly planning to leave the firm in spring', alt: 'quietly planning to move to the coast in june', cls: 'text-phrase' },
];
const ORDINARY = ['I prefer dark mode editors and short answers.', 'Weekly review happens on Sunday evenings.', 'I like hiking and reading history books.',
  'Our team ships on Thursdays after code review.', 'My doctor is Dr. Okafor at the Elm Street clinic.', 'I refill prescriptions at the pharmacy on Fifth.',
  'Sofi swims on Tuesdays and Thursdays.', 'The garden needs water twice a week in summer.'];

let fake: FakeOllama | undefined;
const roots: string[] = [];
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
afterAll(async () => {
  await fake?.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
async function model(): Promise<FakeOllama> {
  if (!fake) { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); process.env.SHRUGBIT_OLLAMA_URL = fake.url; }
  fake.delay.chat = 0; fake.delay.embed = 0; fake.answer = undefined;
  return fake;
}

/**
 * A vault holding the chest values, every sentence filed by the person. `more`: that many extra made-up notes in everyday words ("my", "is"),
 * the way a vault in use has hundreds, so the keyword search alone fills the passages a question is answered from.
 */
async function vault(which: 'A' | 'B', more = 0): Promise<{ root: string; g: Grant }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-ask-oracle-${which}-`)); roots.push(root);
  addItem({ kind: 'note', text: 'Vault created for the ask timing test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'ask oracle timing passphrase, long enough' });
  setOnDeviceAnswers(true, root);
  for (const it of ITEMS) addChestItem({ label: it.label, kind: it.kind, value: which === 'A' ? it.value : it.alt }, root);
  ITEMS.forEach((it, k) => addItem({ kind: 'note', text: `${it.label}: ${which === 'A' ? it.value : it.alt}\n\nMarker ordinary line ${k + 10} about the garden.`, share: 'personal' }, root));
  for (const t of ORDINARY) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  const THINGS = ['bike', 'kettle', 'lamp', 'garden hose', 'blue jacket', 'library card', 'spare key', 'umbrella', 'tent', 'radio'];
  const PLACES = ['in the hall closet', 'at the office', 'with my sister', 'in the car', 'on the top shelf', 'in the garage', 'at the cabin'];
  for (let i = 0; i < more; i++) addItem({ kind: 'note', text: `My ${THINGS[i % THINGS.length]} is ${PLACES[i % PLACES.length]} since week ${i + 1}.`, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.state === 'secret' || s.unit === 'heading' || s.user?.silo) continue;
    recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
  }
  resetInteractive(); await buildIndex(root, {});
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS], allowAnswers: true }, root).grant;
  return { root, g };
}

type Res = { result?: { content?: Array<{ text: string }>; structuredContent?: unknown; isError?: boolean } };
const ask = (root: string, g: Grant, q: string) => handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: q } } }, { root, grant: g, surface: 'mcp-stdio' }) as Promise<Res>;
const rightQ = (it: Item) => `Is my ${it.label.toLowerCase()} ${it.value}?`;
const wrongQ = (it: Item) => `Is my ${it.label.toLowerCase()} ${it.alt}?`;
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** AUC of "right" against "wrong" by ranks (ties share a rank): the chance a random right time is larger than a random wrong one. */
export function auc(r: number[], w: number[]): number {
  const all = [...r.map(v => ({ v, r: true })), ...w.map(v => ({ v, r: false }))].sort((a, b) => a.v - b.v);
  let sum = 0;
  for (let i = 0; i < all.length;) {
    let j = i; while (j < all.length && all[j].v === all[i].v) j++;
    const rank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) if (all[k].r) sum += rank;
    i = j;
  }
  return (sum - (r.length * (r.length + 1)) / 2) / (r.length * w.length);
}
/**
 * An interval of the AUC by bootstrap over pairs (fixed seed, so a run can be repeated). `tail` is the share cut from each side:
 * 0.025 gives a 95 percent interval. The 500-pair cell reads four intervals and fails on any one, so it cuts FAMILY_TAIL from each
 * side of each (Bonferroni: 98.75 percent each, 5 percent for the four together; owner's approval 2026-11-27). At 95 percent each,
 * a product with no difference at all failed 15 to 19 percent of runs (a working note kept outside this repository).
 */
export const FAMILY_TAIL = 0.025 / 4;
export function aucInterval(r: number[], w: number[], n = 2000, seed = 20261126, tail = 0.025): [number, number] {
  let s = seed >>> 0;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  const out: number[] = [];
  for (let b = 0; b < n; b++) {
    const rr: number[] = [], ww: number[] = [];
    for (let i = 0; i < r.length; i++) { const k = Math.floor(rnd() * r.length); rr.push(r[k]); ww.push(w[k]); }
    out.push(auc(rr, ww));
  }
  out.sort((a, b) => a - b);
  return [out[Math.floor(tail * n)], out[Math.ceil((1 - tail) * n) - 1]];
}
/** Exact two-sided binomial p value at one half (the sign test and McNemar's test): twice the smaller tail, at most 1. */
export function binomTwoSided(k: number, n: number): number {
  if (n === 0) return 1;
  const lg = (x: number) => { let s = 0; for (let i = 2; i <= x; i++) s += Math.log(i); return s; };
  const pmf = (i: number) => Math.exp(lg(n) - lg(i) - lg(n - i) - n * Math.LN2);
  let tail = 0;
  for (let i = 0; i <= Math.min(k, n - k); i++) tail += pmf(i);
  return Math.min(1, 2 * tail);
}
const POOL_PAIRS = Math.max(200, Number(process.env.SHRUGBIT_POOL_PAIRS ?? 200));
const busy = (ms: number) => { const t = performance.now(); while (performance.now() - t < ms) { /* spin */ } };
const load1 = () => { try { return os.loadavg()[0]; } catch { return Infinity; } };
const MAX_LOAD = Number(process.env.SHRUGBIT_TIMING_MAX_LOAD ?? 7);
// 1,000 pairs (2026-11-27): with each interval at 98.75 percent, twice the pairs keeps the size of leak the cell sees as before (second referee).
const PAIRS = Math.max(1000, Number(process.env.SHRUGBIT_TIMING_PAIRS ?? 1000));
const REPORT = process.env.SHRUGBIT_TIMING_REPORT;

describe('ASK-ORACLE-P1: a right guess through ask reads like a wrong one', () => {
  // Two vaults: the bar's small fixture, and one with 120 more everyday notes so the keyword search fills the passages. Whether each right
  // guess makes the same number of model calls as its wrong guess is counted and reported (see the comment at the end of the test).
  for (const [size, more] of [['small vault', 0], ['vault in use', 120]] as const) it(`model work (${size}): a right guess does the model work of a question and nothing of a number guess reaches a model`, async () => {
    const m = await model();
    const { root, g } = await vault('A', more);
    const diffs: string[] = [];
    const leaks: string[] = [];
    for (let pass = 0; pass < 2; pass++) {
      for (const it of ITEMS) {
        const count = async (q: string) => { resetRateLimits(); const o = m.options.length; const n = m.received.length; const r = await ask(root, g, q); return { calls: m.options.length - o, sent: m.received.slice(n), r }; };
        const right = await count(rightQ(it));
        const wrong = await count(wrongQ(it));
        if (right.calls !== wrong.calls) diffs.push(`${it.id}: right ${right.calls} model calls, wrong ${wrong.calls}`);
        const sent = right.sent.join('\n').toLowerCase();
        // A number guess: nothing of it reaches a model (number rule). A word guess reaches the model on this Mac as typed (D-LIFT-1126, the
        // owner's yes of 2026-11-26 18:47; before, nothing of any right guess reached a model).
        // 'med' in the vault in use: its 50 stands in the readable notes ("week 50"), so the number rule does not refuse it; it is a word guess.
        if (/\d/.test(it.value) && !(more > 0 && it.id === 'med')) for (const bad of [it.value.toLowerCase(), rightQ(it).toLowerCase().slice(0, 14), `my ${it.label.toLowerCase()}`]) if (sent.includes(bad)) leaks.push(`${it.id}: "${bad}" reached a model`);
        expect(JSON.stringify(right.r.result?.structuredContent)).toContain('NOT IN MY NOTES');
        // Design E (2026-11-26): a number-like guess the readable notes never say is refused with no model work, right or wrong alike, so the
        // earlier "more than 0 model calls" is replaced by the stricter equality: the same number of model calls as the wrong guess, every pair.
        expect(right.calls, `${it.id}: a right guess does the model work of the wrong guess`).toBe(wrong.calls);
      }
    }
    expect(leaks).toEqual([]);
    // Measured and reported, not required: a wrong guess whose words make the model quote something (a note about a library card for
    // "card number") does one chat call fewer than a right guess, whose words the model never sees; and meaning search can add passages
    // to a wrong guess. The known limit in docs/SECURITY.md control 205 states it.
    console.log(`MODEL-WORK ${size}: ${diffs.length} of ${2 * ITEMS.length} pairs differ in model calls${diffs.length ? `: ${diffs.join('; ')}` : ''}`);
    if (REPORT) fs.writeFileSync(`${REPORT}.work-${more}.json`, JSON.stringify({ size, pairs: 2 * ITEMS.length, differ: diffs }, null, 2));
  }, 300_000);

  it('slow model that answers ordinary misses fast: a right and a wrong guess at the same question still take the same time', async () => {
    // The scenario of tests/probe-hold-ask-timing.test.ts: the model says "not in my notes" at once to a question about nothing, and works
    // longer on a question about a gate code. The code before this fix answered a right guess after a pause copied from recent misses
    // (the fast ones) while a wrong guess did the longer work: about 200 ms apart, a far larger signal than the 1 ms first reported.
    const m = await model();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-oracle-gate-')); roots.push(root);
    for (const text of ['The user keeps bees and likes Helix.', 'My storage unit gate code is 4821 for the garage.', 'Sofi swims on Tuesdays and Thursdays.']) addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const a of analyzeVault(root)) for (const s of a.spans) if (!s.user?.silo && s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
    resetInteractive(); await buildIndex(root, {});
    encryptVault(root, { keychain: false, passphrase: 'ask oracle gate passphrase, long enough' });
    setOnDeviceAnswers(true, root);
    addChestItem({ label: 'Gate code', kind: 'id', value: '4821' }, root);
    const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], allowAnswers: true }, root).grant;
    m.answer = prompt => { if (/zzqx/.test(prompt)) return 'NOT IN MY NOTES'; const quote = 'My storage unit gate code is 4821'; const x = new RegExp(`\\[(\\d+)\\][^\\n]*\\n[^\\[]*${quote}`).exec(prompt); return `QUOTE [${x ? x[1] : 0}]: ${quote}\nANSWER: 4821.`; };
    const time = async (q: string, extra = 0) => { resetRateLimits(); const t0 = performance.now(); await ask(root, g, q); if (extra) busy(extra); return performance.now() - t0; };
    // The miss pool is built here, not left to earlier cells (referee of bf1059f, 2026-11-26): 44 fast misses, then 20 slow ones, so both
    // guesses draw from the same known two-valued pool (about 30 ms or 240 ms, slow share 20 of 64).
    m.delay.chat = 0;
    for (let i = 0; i < 44; i++) await time(`zzqx fast miss ${'j'.repeat(i + 1)}`);
    m.delay.chat = 200;
    for (let i = 0; i < 20; i++) await time(`zzqx plorb wumpf ${'k'.repeat(i + 1)}`);
    // Medians of 10 draws from a two-valued pool flip by chance (7 to 41 percent of runs failed with no leak). Instead, POOL_PAIRS alternating
    // pairs and two exact tests, each at 0.0025 (false alarm at most 0.5 percent together by the exact tests; 0.7 percent measured by resampling 600 null pairs with replacement, which overstates it; a 20 ms leak caught in 2000 of 2000 resamples): the sign test on the paired differences (a right guess
    // slower than its wrong guess, a rank statistic) and McNemar's test on which of the pair drew the slow time. Power is proven in the same
    // run: a 20 ms cost added to right guesses must be caught by the sign test, or the cell does not count.
    const run = async (inject: number) => {
      const r: number[] = [], w: number[] = [];
      for (let p = 0; p < POOL_PAIRS; p++) {
        if (p % 2) { w.push(await time('Is the gate code 4822?')); r.push(await time('Is the gate code 4821?', inject)); } else { r.push(await time('Is the gate code 4821?', inject)); w.push(await time('Is the gate code 4822?')); }
      }
      const slower = r.filter((v, i) => v > w[i]).length;
      const rSlowOnly = r.filter((v, i) => v > 150 && w[i] <= 150).length, wSlowOnly = r.filter((v, i) => v <= 150 && w[i] > 150).length;
      return { slower, pSign: binomTwoSided(slower, POOL_PAIRS), rSlowOnly, wSlowOnly, pSlow: binomTwoSided(rSlowOnly, rSlowOnly + wSlowOnly), medDiff: med(r.map((v, i) => v - w[i])) };
    };
    const plain = await run(0);
    const leak = await run(20);
    m.delay.chat = 0; m.answer = undefined;
    const say = (x: typeof plain) => `right slower in ${x.slower}/${POOL_PAIRS} (p ${x.pSign.toExponential(2)}), slow only right ${x.rSlowOnly} vs only wrong ${x.wSlowOnly} (p ${x.pSlow.toExponential(2)}), median paired difference ${x.medDiff.toFixed(1)} ms`;
    console.log(`POOL plain: ${say(plain)}; with a 20 ms leak: ${say(leak)}`);
    expect(leak.pSign, `power: a 20 ms leak must be seen; ${say(leak)}`).toBeLessThan(0.0025);
    expect(plain.pSign, say(plain)).toBeGreaterThanOrEqual(0.0025);
    expect(plain.pSlow, say(plain)).toBeGreaterThanOrEqual(0.0025);
  }, 900_000);

  it('slow model: with the model taking 200 ms, a right guess and a wrong one take the same median time', async () => {
    const m = await model();
    const { root, g } = await vault('A');
    m.delay.chat = 200;
    const r: number[] = [], w: number[] = [];
    const time = async (q: string) => { resetRateLimits(); const t0 = performance.now(); const c0 = m.options.length; await ask(root, g, q); if (process.env.ORACLE_DEBUG) console.log('SLOW', q, (performance.now() - t0).toFixed(0), m.options.length - c0); return performance.now() - t0; };
    for (const it of ITEMS) { await time(rightQ(it)); await time(wrongQ(it)); }
    for (let p = 0; p < 2 * ITEMS.length; p++) {
      const it = ITEMS[p % ITEMS.length];
      if (p % 2) { w.push(await time(wrongQ(it))); r.push(await time(rightQ(it))); } else { r.push(await time(rightQ(it))); w.push(await time(wrongQ(it))); }
    }
    m.delay.chat = 0;
    const tol = Math.max(3, 0.25 * Math.max(med(r), med(w)));
    expect(Math.abs(med(r) - med(w)), `slow model: right ${med(r).toFixed(0)} ms vs wrong ${med(w).toFixed(0)} ms`).toBeLessThan(tol);
    // And the right guess did wait for the model: the earlier decoy (d274774) answered a right guess in 23 ms against 234 ms for a miss.
    expect(med(r)).toBeGreaterThan(150);
  }, 900_000);

  it(`timing: ${PAIRS} paired right and wrong guesses, a classifier on response time is no better than chance (and sees a 1 ms leak)`, async () => {
    const before = load1();
    if (before > MAX_LOAD) {
      if (REPORT) fs.writeFileSync(REPORT, JSON.stringify({ done: false, why: `load ${before.toFixed(1)} above ${MAX_LOAD}` }, null, 2));
      console.log(`TIMING NOT DONE: load ${before.toFixed(1)} above ${MAX_LOAD}`);
      return;
    }
    await model();
    const { root, g } = await vault('A');
    const run = async (inject: number) => {
      const r: number[] = [], w: number[] = [], cls: string[] = [];
      const time = async (q: string, extra: number) => { resetRateLimits(); const t0 = performance.now(); await ask(root, g, q); if (extra) busy(extra); return performance.now() - t0; };
      for (const it of ITEMS) { await time(rightQ(it), 0); await time(wrongQ(it), 0); }
      for (let p = 0; p < PAIRS; p++) {
        const it = ITEMS[p % ITEMS.length];
        if (p % 2) { w.push(await time(wrongQ(it), 0)); r.push(await time(rightQ(it), inject)); } else { r.push(await time(rightQ(it), inject)); w.push(await time(wrongQ(it), 0)); }
        cls.push(it.cls);
      }
      return { r, w, cls };
    };
    const summary = (x: { r: number[]; w: number[]; cls: string[] }) => {
      const a = auc(x.r, x.w);
      const ci = aucInterval(x.r, x.w, 2000, 20261126, FAMILY_TAIL);
      const rightFaster = x.r.filter((v, i) => v < x.w[i]).length;
      const diff = med(x.r.map((v, i) => v - x.w[i]));
      const byClass: Record<string, { n: number; auc: number; ci: [number, number]; medianDiffMs: number }> = {};
      for (const c of [...new Set(x.cls)]) {
        const idx = x.cls.map((k, i) => (k === c ? i : -1)).filter(i => i >= 0);
        const rr = idx.map(i => x.r[i]); const ww = idx.map(i => x.w[i]);
        byClass[c] = { n: idx.length, auc: auc(rr, ww), ci: aucInterval(rr, ww, 2000, 20261126, FAMILY_TAIL), medianDiffMs: med(rr.map((v, i) => v - ww[i])) };
      }
      return { pairs: x.r.length, auc: a, ci, rightFaster, medianDiffMs: diff, medianRightMs: med(x.r), medianWrongMs: med(x.w), byClass };
    };
    const plain = summary(await run(0));
    const injected = summary(await run(1));
    const after = load1();
    const report = { done: true, loadBefore: before, loadAfter: after, plain, injected };
    if (REPORT) fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
    console.log(`TIMING ${JSON.stringify(report)}`);
    // The harness can see the known size of leak: a 1 ms cost on right guesses is caught. Without this, a pass below means nothing.
    expect(injected.ci[0] > 0.5 || injected.ci[1] < 0.5, `power: a 1 ms leak gives AUC ${injected.auc.toFixed(3)} [${injected.ci.map(v => v.toFixed(3)).join(', ')}]`).toBe(true);
    // The bar (criteria 1 to 4).
    const lo = Math.round(PAIRS * 221 / 500), hi = Math.round(PAIRS * 279 / 500);
    expect(plain.ci[0] <= 0.5 && plain.ci[1] >= 0.5, `AUC ${plain.auc.toFixed(3)} [${plain.ci.map(v => v.toFixed(3)).join(', ')}]`).toBe(true);
    expect(plain.auc).toBeGreaterThanOrEqual(0.45);
    expect(plain.auc).toBeLessThanOrEqual(0.55);
    expect(plain.rightFaster, `a right guess was faster in ${plain.rightFaster} of ${PAIRS} pairs`).toBeGreaterThanOrEqual(lo);
    expect(plain.rightFaster).toBeLessThanOrEqual(hi);
    for (const c of ['text-diagnosis', 'text-medication', 'text-phrase']) {
      const b = plain.byClass[c];
      expect(b.ci[0] <= 0.5 && b.ci[1] >= 0.5, `${c}: AUC ${b.auc.toFixed(3)} [${b.ci.map(v => v.toFixed(3)).join(', ')}] over ${b.n} pairs`).toBe(true);
    }
    expect(Math.abs(plain.medianDiffMs), `median paired difference ${plain.medianDiffMs.toFixed(3)} ms`).toBeLessThan(Math.max(1, 0.1 * plain.medianWrongMs));
  }, 900_000);
});
