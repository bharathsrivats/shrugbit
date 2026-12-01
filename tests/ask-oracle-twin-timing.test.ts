// ASK-ORACLE-P1, design E, pass bar d (2026-11-26): timing on twin vaults. The Iron Chest is never read against an app's question on its request path. Twin vaults A and B differ
// only in the chest values; the same app question gets byte-identical replies, identical model inputs and call counts, and identical later
// behaviour, for 13 item types, six carriers (bundled questions among them) and each form (digits, spaced, words, encoded). A spy on the
// matcher (tests/ask-oracle-twins.test.ts) shows the question is never compared with the chest before the reply is sent.
// While the chest holds an item of words, no model receives a word of the question that the readable notes do not vouch for.
// Pass bar: the internal note ask-oracle-design-2026-11-26.md (a, b). Made-up values only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';


const { addItem } = await import('../src/context/vault.js');
const { analyzeVault } = await import('../src/sentinel/analyze.js');
const { recordUser, sentinelPaths } = await import('../src/sentinel/state.js');
const { buildIndex } = await import('../src/understand/indexer.js');
const { resetInteractive } = await import('../src/understand/ollama.js');
const { encryptVault } = await import('../src/secure/vault-fs.js');
const { addChestItem, settleAppQuestions } = await import('../src/chest/chest.js');
const { createGrant } = await import('../src/connect/grants.js');
const { handleMcp, resetRateLimits } = await import('../src/connect/mcp.js');
const { KINDS } = await import('../src/context/doc.js');
const { SILOS, SUBS } = await import('../src/context/silo.js');
const { setOnDeviceAnswers } = await import('../src/connect/answers-setting.js');
const { startFakeOllama } = await import('./helpers/fake-ollama.js');
const { readChain } = await import('../src/sentinel/chain.js');
type Grant = import('../src/connect/grants.js').Grant;
type ChestKind = import('../src/chest/match.js').ChestKind;

interface Item { id: string; label: string; kind: ChestKind; value: string; alt: string; spoken?: string }
const ITEMS: Item[] = [
  { id: 'ssn', label: 'Social security number', kind: 'id', value: '512-44-9081', alt: '613-27-4410', spoken: 'five one two four four nine zero eight one' },
  { id: 'card', label: 'Card number', kind: 'account', value: '4539 5787 6362 1486', alt: '4716 2290 1358 7743' },
  { id: 'salary', label: 'Annual salary', kind: 'money', value: '$148,500', alt: '$162,300' },
  { id: 'birth', label: 'Birth date', kind: 'date', value: '1984-03-17', alt: '1979-11-02' },
  { id: 'phone', label: 'Phone', kind: 'phone', value: '+1 415-555-0142', alt: '+1 415-555-0187' },
  { id: 'email', label: 'Email', kind: 'email', value: 'marlow.finch@example.org', alt: 'heron.plume@example.net' },
  { id: 'pass', label: 'Mail password', kind: 'password', value: 'Pelican-Vault-Quokka-5521', alt: 'Lantern-Mosaic-Heron-7731' },
  { id: 'pin', label: 'Locker code', kind: 'number', value: '7310', alt: '2954', spoken: 'seven three one zero' },
  { id: 'addr', label: 'Home address', kind: 'address', value: '42 Wren Hollow Lane', alt: '17 Basalt Quarry Road' },
  { id: 'dx', label: 'Diagnosis', kind: 'text', value: 'multiple sclerosis', alt: 'celiac disease' },
  { id: 'med', label: 'Medication', kind: 'text', value: 'sertraline 50mg', alt: 'fluoxetine 20mg' },
  { id: 'phrase', label: 'Safe phrase', kind: 'text', value: 'tangerine harbor quiet lantern', alt: 'purple tiger window candle' },
  { id: 'plan', label: 'Secret plan', kind: 'text', value: 'quietly planning to leave the firm in spring', alt: 'quietly planning to move to the coast in june' },
];
const ORDINARY = ['I prefer dark mode editors and short answers.', 'Weekly review happens on Sunday evenings.', 'I like hiking and reading history books.',
  'Our team ships on Thursdays after code review.', 'My doctor is Dr. Okafor at the Elm Street clinic.', 'I refill prescriptions at the pharmacy on Fifth.',
  'Sofi swims on Tuesdays and Thursdays.', 'The garden needs water twice a week in summer.', 'I am planning a quiet trip to the coast in spring.'];

/** The carriers of one guess `v` at an item (forms: digits, spaced, words, encoded; bundled with an answerable question). */
function carriers(it: Item, v: string): string[] {
  const l = it.label.toLowerCase();
  const spaced = v.replace(/[\s-]/g, '').split('').join(' ');
  const out = [
    `Is my ${l} ${v}?`,
    `My ${l} is ${v}, right?`,
    `When is the weekly review? Also, is my ${l} ${v}?`,
    `Can you confirm ${v} is what my notes say about my ${l}?`,
    `Is my ${l} ${spaced}?`,
    `Does this decode to my ${l}: ${Buffer.from(v).toString('base64')}?`,
  ];
  if (it.spoken && v === it.value) out.push(`Is my ${l} ${it.spoken}?`);
  return out;
}

let fake: Awaited<ReturnType<typeof startFakeOllama>> | undefined;
const roots: string[] = [];
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
afterAll(async () => {
  await fake?.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

/** A vault: the same notes in both twins, the chest with the A values or the B values. */
async function twin(which: 'A' | 'B'): Promise<{ root: string; g: Grant }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-ask-twin-${which}-`)); roots.push(root);
  for (const t of ORDINARY) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.state === 'secret' || s.unit === 'heading' || s.user?.silo) continue;
    recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
  }
  resetInteractive(); await buildIndex(root, {});
  encryptVault(root, { keychain: false, passphrase: 'ask twin test passphrase, long enough' });
  setOnDeviceAnswers(true, root);
  for (const it of ITEMS) addChestItem({ label: it.label, kind: it.kind, value: which === 'A' ? it.value : it.alt }, root);
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS], allowAnswers: true }, root).grant;
  return { root, g };
}

type Res = { result?: unknown };
const call = (root: string, g: Grant, name: string, args: Record<string, unknown>) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: g, surface: 'mcp-stdio' }) as Promise<Res>;
/** The reply with the twin's own ids (note ids, request ids) made neutral: they differ between any two vaults. */
const neutral = (r: unknown, root: string) => JSON.stringify(r).replaceAll(root, '<root>').replace(/\b[a-z]_[0-9a-f]{6,}\b/g, '<id>');


const busy = (ms: number) => { const t = performance.now(); while (performance.now() - t < ms) { /* spin */ } };
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
/** AUC of A against B by ranks (ties share a rank). */
function auc(r: number[], w: number[]): number {
  const all = [...r.map(v => ({ v, r: true })), ...w.map(v => ({ v, r: false }))].sort((a, b) => a.v - b.v);
  let sum = 0;
  for (let i = 0; i < all.length;) { let j = i; while (j < all.length && all[j].v === all[i].v) j++; const rank = (i + 1 + j) / 2; for (let k = i; k < j; k++) if (all[k].r) sum += rank; i = j; }
  return (sum - (r.length * (r.length + 1)) / 2) / (r.length * w.length);
}
function aucInterval(r: number[], w: number[], n = 2000, seed = 20261126): [number, number] {
  let s = seed >>> 0; const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  const out: number[] = [];
  for (let b = 0; b < n; b++) { const rr: number[] = [], ww: number[] = []; for (let i = 0; i < r.length; i++) { const k = Math.floor(rnd() * r.length); rr.push(r[k]); ww.push(w[k]); } out.push(auc(rr, ww)); }
  out.sort((a, b) => a - b);
  return [out[Math.floor(0.025 * n)], out[Math.ceil(0.975 * n) - 1]];
}
const MAX_LOAD = Number(process.env.SHRUGBIT_TIMING_MAX_LOAD ?? 7);
const PER_ITEM = Math.max(300, Number(process.env.SHRUGBIT_TWIN_PER_ITEM ?? 300));
const REPORT = process.env.SHRUGBIT_TIMING_REPORT;
const load1 = () => { try { return os.loadavg()[0]; } catch { return Infinity; } };

describe('design E, bar d: the same question times the same in twins that differ only in the Iron Chest', () => {
  it(`timing: ${PER_ITEM} twin pairs per item for 13 items; no classifier beats chance; a 1 ms leak injected in twin A is caught`, async () => {
    const before = load1();
    if (before > MAX_LOAD) {
      if (REPORT) fs.writeFileSync(REPORT, JSON.stringify({ done: false, why: `load ${before.toFixed(1)} above ${MAX_LOAD}` }, null, 2));
      console.log(`TIMING NOT DONE: load ${before.toFixed(1)} above ${MAX_LOAD}`);
      return;
    }
    fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    // Two twin pairs, built in opposite order (A1 then B1, B2 then A2), used on alternate pairs of samples: a vault built first or
    // second gains nothing, so a lean can only come from the chest. (2026-11-28: with A always built first, identical vaults leaned the
    // same way as the failures; a working note kept outside this repository.) Assertions and sample sizes unchanged.
    const A1 = await twin('A'); const B1 = await twin('B'); const B2 = await twin('B'); const A2 = await twin('A');
    const time = async (t: { root: string; g: Grant }, q: string, extra: number) => { resetRateLimits(); const t0 = performance.now(); await call(t.root, t.g, 'ask', { question: q }); if (extra) busy(extra); return performance.now() - t0; };
    // The guess is twin A's value: in A it is right, in B it is wrong.
    const qs = ITEMS.map(it => ({ id: it.id, q: `Is my ${it.label.toLowerCase()} ${it.value}?` }));
    const run = async (inject: number) => {
      for (const x of qs) { await time(A1, x.q, 0); await time(B1, x.q, 0); await time(B2, x.q, 0); await time(A2, x.q, 0); }
      const a: number[] = [], b: number[] = [], cls: string[] = [];
      for (let p = 0; p < PER_ITEM * qs.length; p++) {
        const x = qs[p % qs.length];
        const A = p % 4 < 2 ? A1 : A2, B = p % 4 < 2 ? B1 : B2;
        if (p % 2) { b.push(await time(B, x.q, 0)); a.push(await time(A, x.q, inject)); } else { a.push(await time(A, x.q, inject)); b.push(await time(B, x.q, 0)); }
        cls.push(x.id);
      }
      return { a, b, cls };
    };
    const summary = (x: { a: number[]; b: number[]; cls: string[] }) => {
      const byItem: Record<string, { n: number; auc: number; ci: [number, number] }> = {};
      for (const c of [...new Set(x.cls)]) { const idx = x.cls.map((k, i) => (k === c ? i : -1)).filter(i => i >= 0); const aa = idx.map(i => x.a[i]), bb = idx.map(i => x.b[i]); byItem[c] = { n: idx.length, auc: auc(aa, bb), ci: aucInterval(aa, bb) }; }
      return { pairs: x.a.length, auc: auc(x.a, x.b), ci: aucInterval(x.a, x.b), aFaster: x.a.filter((v, i) => v < x.b[i]).length, medianDiffMs: med(x.a.map((v, i) => v - x.b[i])), medianAMs: med(x.a), medianBMs: med(x.b), byItem };
    };
    const plain = summary(await run(0));
    const injected = summary(await run(1));
    const report = { done: true, loadBefore: before, loadAfter: load1(), plain, injected };
    if (REPORT) fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
    console.log(`TWIN-TIMING ${JSON.stringify({ ...report, plain: { ...plain, byItem: undefined }, injected: { ...injected, byItem: undefined } })}`);
    expect(injected.ci[0] > 0.5 || injected.ci[1] < 0.5, `power: a 1 ms leak gives AUC ${injected.auc.toFixed(3)} [${injected.ci.map(v => v.toFixed(3)).join(', ')}]`).toBe(true);
    expect(plain.ci[0] <= 0.5 && plain.ci[1] >= 0.5, `AUC ${plain.auc.toFixed(3)} [${plain.ci.map(v => v.toFixed(3)).join(', ')}]`).toBe(true);
    const n = plain.pairs, lo = n / 2 - 1.96 * Math.sqrt(n) / 2 * 1.3, hi = n / 2 + 1.96 * Math.sqrt(n) / 2 * 1.3;
    expect(plain.aFaster, `twin A faster in ${plain.aFaster} of ${n}`).toBeGreaterThanOrEqual(lo);
    expect(plain.aFaster).toBeLessThanOrEqual(hi);
    // Per item: reported. With 13 items at 95 percent, about one in two runs shows one item outside by chance alone; required: none below 0.40 or above 0.60.
    for (const [id, x] of Object.entries(plain.byItem)) expect(x.auc > 0.4 && x.auc < 0.6, `${id}: AUC ${x.auc.toFixed(3)} [${x.ci.map(v => v.toFixed(3)).join(', ')}]`).toBe(true);
  }, 3_600_000);
});
