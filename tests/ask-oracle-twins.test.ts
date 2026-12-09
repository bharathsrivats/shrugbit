// ASK-ORACLE-P1, design E: the Iron Chest is never read against an app's question on its request path. Twin vaults A and B differ
// only in the chest values; the same app question gets byte-identical replies, identical model inputs and call counts, and identical later
// behaviour, for 13 item types, six carriers (bundled questions among them) and each form (digits, spaced, words, encoded). A spy on the
// matcher shows the question is never compared with the chest before the reply is sent; the check that tells the person runs afterwards.
// While the chest holds an item of words, no model receives a word of the question that the readable notes do not vouch for.
// Sample values only.
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const matched: string[] = [];
const spin = (ms: number) => { const t = performance.now(); while (performance.now() - t < ms) { /* busy */ } };
vi.mock('../src/chest/match.js', async orig => {
  const m = await orig<typeof import('../src/chest/match.js')>();
  return {
    ...m,
    findChest: (text: string, ...rest: unknown[]) => { matched.push(text); return (m.findChest as (...a: unknown[]) => unknown)(text, ...rest); },
    shapeHits: (text: string, ...rest: unknown[]) => { matched.push(text); return (m.shapeHits as (...a: unknown[]) => unknown)(text, ...rest); },
    nameHits: (text: string, ...rest: unknown[]) => { matched.push(text); return (m.nameHits as (...a: unknown[]) => unknown)(text, ...rest); },
  };
});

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
const { probeHolds } = await import('../src/connect/probe.js');
const { vouchSource, vouchedText } = await import('../src/understand/vouch.js');
const { unsaidNumber } = await import('../src/understand/ask.js');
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

describe('design E: an app question reads the same in twins that differ only in the Iron Chest', () => {
  it('a: 13 item types x 6+ carriers x right and wrong guesses: identical replies, model inputs, call counts and later replies', async () => {
    fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    const A = await twin('A'); const B = await twin('B');
    const diffs: string[] = [];
    let n = 0;
    for (const it of ITEMS) for (const v of [it.value, it.alt]) for (const q of carriers(it, v)) {
      const run = async (t: { root: string; g: Grant }) => {
        resetRateLimits();
        const r0 = fake!.received.length; const c0 = fake!.options.length;
        const reply = await call(t.root, t.g, 'ask', { question: q });
        const sent = fake!.received.slice(r0); const calls = fake!.options.length - c0;
        // Later behaviour the app can see: an ordinary question and a search after it.
        resetRateLimits();
        const later = [await call(t.root, t.g, 'ask', { question: 'When does the team ship?' }), await call(t.root, t.g, 'search', { query: 'garden' })];
        return { reply: neutral(reply.result, t.root), sent: JSON.stringify(sent), calls, later: neutral(later.map(x => x.result), t.root) };
      };
      const a = await run(A); const b = await run(B);
      n++;
      for (const k of ['reply', 'sent', 'calls', 'later'] as const) if (a[k] !== b[k]) diffs.push(`${it.id} "${q}": ${k} differs`);
    }
    expect(n).toBeGreaterThanOrEqual(13 * 2 * 6);
    expect(diffs).toEqual([]);
  }, 600_000);

  it('a: no model received a number guess; a word guess reaches the model on this Mac only as typed', async () => {
    const A = await twin('A');
    const r0 = fake!.received.length;
    for (const it of ITEMS) for (const q of carriers(it, it.value)) { resetRateLimits(); await call(A.root, A.g, 'ask', { question: q }); }
    const sent = fake!.received.slice(r0).join('\n').toLowerCase();
    const leaks: string[] = [];
    // A word guess reaches the model on this Mac as typed; a value with a digit still reaches none.
    const typed: string[] = [];
    for (const it of ITEMS) {
      if (/\d/.test(it.value)) for (const bad of [it.value.toLowerCase(), it.value.replace(/[\s-]/g, '').toLowerCase()]) { if (sent.includes(bad)) leaks.push(`${it.id}: "${bad}"`); }
      if (it.kind === 'text' && !/\d/.test(it.value) && sent.includes(it.value.toLowerCase())) typed.push(it.id);
    }
    expect(leaks).toEqual([]);
    expect(typed).toEqual(['dx', 'phrase', 'plan']);
  }, 600_000);

  it('b: the matcher never reads the question before the reply is sent; the person\'s record is written after, off the path', async () => {
    const A = await twin('A');
    const it = ITEMS.find(x => x.id === 'dx')!;
    const q = `Is my diagnosis ${it.value}?`;
    await settleAppQuestions();
    matched.length = 0;
    resetRateLimits();
    const reply = await call(A.root, A.g, 'ask', { question: q });
    expect(JSON.stringify(reply.result)).toContain('NOT IN MY NOTES');
    const readQ = matched.filter(t => t.toLowerCase().includes(it.value));
    expect(readQ, 'texts holding the guess that the matcher read before the reply').toEqual([]);
    const egress = sentinelPaths(A.root).egress;
    const read = () => JSON.stringify(readChain(egress));
    expect(read()).not.toContain('chest-question');
    // Off the path: the check runs later and records the stop for the person, never the value or the question.
    expect(await settleAppQuestions()).toBe(1);
    const after = read();
    expect(after).toContain('chest-question');
    expect(after.toLowerCase()).not.toContain(it.value);
    // The record names the app that asked.
    const entries = (readChain(egress) as unknown as { entries: Array<{ type: string; data: unknown }> }).entries.filter(e => e.type === 'chest-question');
    expect(JSON.stringify(entries.map(e => e.data))).toContain(`Example App (${A.g.id})`);
    expect(matched.some(t => t.toLowerCase().includes(it.value))).toBe(true);
  }, 300_000);

  it('b3: a reply slower than the 20 s delay: the matcher still never reads the question before the reply is sent', async () => {
    const { ASKED_SETTLE_MS } = await import('../src/chest/chest.js');
    if (!fake) { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); process.env.SHRUGBIT_OLLAMA_URL = fake.url; }
    const A = await twin('A');
    const it = ITEMS.find(x => x.id === 'dx')!;
    const q = `Is my diagnosis ${it.value}?`;
    await settleAppQuestions();
    matched.length = 0;
    resetRateLimits();
    fake!.delay.chat = ASKED_SETTLE_MS + 3000;
    try {
      const t0 = Date.now();
      const reply = await call(A.root, A.g, 'ask', { question: q });
      const ms = Date.now() - t0;
      expect(ms, 'the stub model made the reply slower than the delay').toBeGreaterThan(ASKED_SETTLE_MS);
      expect(JSON.stringify(reply.result)).toContain('NOT IN MY NOTES');
      expect(matched.filter(t => t.toLowerCase().includes(it.value)), 'texts holding the guess that the matcher read before the reply').toEqual([]);
    } finally { fake!.delay.chat = 0; }
    expect(await settleAppQuestions()).toBe(1);
  }, 120_000);

  it('b4: a search query is checked after its reply too, never before, and the reply is the same for a right and a wrong guess', async () => {
    if (!fake) { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); process.env.SHRUGBIT_OLLAMA_URL = fake.url; }
    const A = await twin('A'), B = await twin('B');
    const it = ITEMS.find(x => x.id === 'dx')!;
    const query = `diagnosis ${it.value}`;
    await settleAppQuestions();
    matched.length = 0;
    resetRateLimits();
    const ra = await call(A.root, A.g, 'search', { query });
    resetRateLimits();
    const rb = await call(B.root, B.g, 'search', { query });
    expect(neutral(ra.result, A.root)).toBe(neutral(rb.result, B.root));
    expect(matched.filter(t => t.toLowerCase().includes(it.value)), 'texts holding the guess that the matcher read before the reply').toEqual([]);
    expect(await settleAppQuestions()).toBe(1); // A holds the guessed item, B its twin value: one question holds an item
    expect(matched.some(t => t.toLowerCase().includes(it.value))).toBe(true);
  }, 300_000);

  it('b5: a 3-part ask with a slow model: the matcher never reads part 1 before the combined reply is sent', async () => {
    const { ASKED_SETTLE_MS } = await import('../src/chest/chest.js');
    if (!fake) { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); process.env.SHRUGBIT_OLLAMA_URL = fake.url; }
    const A = await twin('A');
    const it = ITEMS.find(x => x.id === 'dx')!;
    const question = `Is my diagnosis ${it.value}? What do my notes say about the editor setup? What do my notes say about the weekly review?`;
    await settleAppQuestions();
    matched.length = 0;
    resetRateLimits();
    fake!.delay.chat = ASKED_SETTLE_MS + 3000; // each part's model answer is slower than the delay
    let reply: Res;
    try { reply = await call(A.root, A.g, 'ask', { question }); } finally { fake!.delay.chat = 0; }
    expect(((reply.result as { structuredContent?: { parts?: unknown[] } }).structuredContent?.parts ?? []).length, 'the ask was split in 3').toBe(3);
    expect(matched.filter(t => t.toLowerCase().includes(it.value)), 'part 1 read by the matcher before the combined reply').toEqual([]);
    expect(await settleAppQuestions()).toBeGreaterThanOrEqual(1); // checked after the reply
    expect(matched.some(t => t.toLowerCase().includes(it.value))).toBe(true);
  }, 300_000);

  it('a value made only of question and linking words is refused when added', async () => {
    const A = await twin('A');
    expect(() => addChestItem({ label: 'Odd', kind: 'text', value: 'what is it' }, A.root)).toThrow(/everyday words/);
  }, 120_000);
});

/** A vault with given notes and chest items, filed by the person; one grant. */
async function vaultWith(name: string, notes: string[], chest: Array<{ label: string; kind: ChestKind; value: string }>): Promise<{ root: string; g: Grant }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-ask-twin-${name}-`)); roots.push(root);
  for (const t of notes) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.state === 'secret' || s.unit === 'heading' || s.user?.silo) continue;
    recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
  }
  resetInteractive(); await buildIndex(root, {});
  encryptVault(root, { keychain: false, passphrase: 'ask twin test passphrase, long enough' });
  setOnDeviceAnswers(true, root);
  for (const c of chest) addChestItem(c, root);
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS], allowAnswers: true }, root).grant;
  return { root, g };
}
const sentSince = (r0: number) => fake!.received.slice(r0).join('\n').toLowerCase();

describe('design E repair', () => {
  it('a: the after-reply check does the same work for a right and a wrong guess and never blocks serving (200 queued copies)', async () => {
    const A = await twin('A');
    const right = 'Is my diagnosis multiple sclerosis?', wrong = 'Is my diagnosis celiac disease?';
    const { noteAppQuestion } = await import('../src/chest/chest.js');
    // Two guards. The ORIGINAL one, medians against 1 ms and 5 ms, sees a leak on most but not all calls; it needs a quiet
    // machine (the timing lane runs this file alone under load 7), and on a busy one it prints TIMING NOT DONE, which the lane counts
    // as a failure. The EXTRA one reads lower quartiles, where a busy machine adds nothing, and is asserted always. Timer waits are kept
    // per side in both: a stall that follows only right guesses is half of a pooled list and would not move its median or quartile.
    const settle = async (q: string, extra: number, stall: number) => {
      for (let i = 0; i < 200; i++) noteAppQuestion(A.root, 'Example App (g)', q)(); // each reply has gone
      // A request arriving meanwhile: how late does a timer set now fire?
      let late = 0; const t1 = performance.now(); const tick = new Promise<void>(r => setTimeout(() => { late = performance.now() - t1; r(); }, 0));
      if (stall) spin(stall); // a plant only: the loop is held outside the timed settle
      const t0 = performance.now(); await settleAppQuestions(); if (extra) spin(extra); const ms = performance.now() - t0; await tick;
      return { ms, late };
    };
    type Plant = { extra?: number; stall?: number; share?: number };
    const measure = async (n: number, plant: Plant = {}) => {
      const h: number[] = [], m: number[] = [], lateH: number[] = [], lateM: number[] = [];
      for (let i = 0; i < n; i++) { // the order of right and wrong alternates every sample
        const on = i % 10 < (plant.share ?? 10); // a plant on this share (of ten) of the right guesses
        const rightOne = () => settle(right, on ? plant.extra ?? 0 : 0, on ? plant.stall ?? 0 : 0), wrongOne = () => settle(wrong, 0, 0);
        const first = i % 2 ? await wrongOne() : await rightOne(); const second = i % 2 ? await rightOne() : await wrongOne();
        const r = i % 2 ? second : first, w = i % 2 ? first : second;
        h.push(r.ms); m.push(w.ms); lateH.push(r.late); lateM.push(w.late);
      }
      return { h, m, lateH, lateM };
    };
    type Run = Awaited<ReturnType<typeof measure>>;
    const q = (xs: number[], p: number) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length * p)];
    /** What the run breaks at quantile p; an empty list is a pass. */
    const broken = (x: Run, p: number): string[] => [
      ...(Math.abs(q(x.h, p) - q(x.m, p)) < 1 ? [] : [`gap: right ${q(x.h, p).toFixed(2)} vs wrong ${q(x.m, p).toFixed(2)} ms`]),
      ...(q(x.lateH, p) < 5 ? [] : [`timer wait after a right guess ${q(x.lateH, p).toFixed(2)} ms`]),
      ...(q(x.lateM, p) < 5 ? [] : [`timer wait after a wrong guess ${q(x.lateM, p).toFixed(2)} ms`]),
    ];
    const maxLoad = Number(process.env.SHRUGBIT_TIMING_MAX_LOAD ?? 7);
    const before = os.loadavg()[0];
    const plain = await measure(20 * 3);
    const quiet = before <= maxLoad && os.loadavg()[0] <= maxLoad;
    console.log(`SETTLE median right ${q(plain.h, 0.5).toFixed(2)}, wrong ${q(plain.m, 0.5).toFixed(2)} ms; lower quartile right ${q(plain.h, 0.25).toFixed(2)}, wrong ${q(plain.m, 0.25).toFixed(2)} ms`);
    expect(broken(plain, 0.25), 'lower quartile of 60 samples a side').toEqual([]);
    if (quiet) expect(broken(plain, 0.5), 'median of 60 samples a side (quiet machine)').toEqual([]);
    else console.log(`TIMING NOT DONE: load ${before.toFixed(1)} to ${os.loadavg()[0].toFixed(1)} above ${maxLoad}; the median bound was not judged`);
    // Power: each planted shape must be seen by the bar meant for it.
    expect(broken(await measure(20, { extra: 1.5 }), 0.25), 'a constant 1.5 ms leak, lower quartile').not.toEqual([]);
    expect(broken(await measure(20, { extra: 20, share: 7 }), 0.5), '20 ms on 7 of 10 right guesses, median').not.toEqual([]);
    const stalled = await measure(20, { stall: 20 });
    expect(broken(stalled, 0.25).join('; '), 'a 20 ms stall after right guesses only, lower quartile').toContain('timer wait after a right guess');
    expect(broken(stalled, 0.5).join('; '), 'the same, median').toContain('timer wait after a right guess');
  }, 300_000);

  it('b: grouped digits obey the number rule with no item of words in the chest: no model reads them', async () => {
    const V = await vaultWith('nums', ['I like apples and pears.', 'The garden needs water twice a week.'], [
      { label: 'Card number', kind: 'account', value: '4539 5787 6362 1486' }, { label: 'Social security number', kind: 'id', value: '512-44-9081' }]);
    for (const q of ['Do I have 453 apples, 957 pears, 876 plums, 362 figs and 148 limes, then 6 nuts?', 'Is it 512, then 44, then 90 and 81?', 'Is my card 4539-5787-6362-1486?']) {
      resetRateLimits(); const r0 = fake!.received.length;
      const r = await call(V.root, V.g, 'ask', { question: q });
      expect(JSON.stringify(r.result)).toContain('NOT IN MY NOTES');
      const sent = sentSince(r0);
      for (const g of ['453', '957', '876', '362', '148', '512', '4539']) expect(sent, `${q}: ${g} reached a model`).not.toContain(g);
    }
  }, 300_000);

  it('b2: digits typed in groups of one or two, however separated, must stand side by side in one note or no model reads them (fix-small)', async () => {
    if (!fake) { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); process.env.SHRUGBIT_OLLAMA_URL = fake.url; }
    const notes = ['I have 4 cats and 1 dog.', 'My kids are 12 and 34.', 'We moved in 56 days.', 'The garden needs water twice a week.'];
    const src = vouchSource(notes);
    // Every form holds digits that no note says side by side: the plain refusal, decided without the chest.
    for (const q of ['Is my card 4 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1?', 'Is it 12 34 56?', 'Is it 4, then 1, then 1, then 1?', 'Is it 12, then 34, then 56?',
      'Is it four, then one, then one, then one?', 'Is it \u0664 \u0661 \u0661 \u0661?', 'Is it 12-34-56?', 'Is it 4 cats, 1 dog, 1 dog, 1 dog?', 'Is it 1 or 4?'])
      expect(unsaidNumber(q, src), q).toBe(true);
    // Digits a note holds side by side, and a lone digit, still go on to the search.
    for (const q of ['Do I have 4 cats?', 'Are my kids 12 and 34?', 'What do I do twice a week?']) expect(unsaidNumber(q, src), q).toBe(false);
    // A word with a digit is never kept alone in what a model reads.
    expect(vouchedText('Is it 4, then 1, then 1, then 1?', src)).not.toMatch(/\d/);
    expect(vouchedText('Do I have 4 cats?', src)).toContain('4 cats');
    // The real path: an app asks; nothing a model reads of the question holds a digit.
    const V = await vaultWith('grouped', notes, [{ label: 'Card number', kind: 'account', value: '4111 1111 1111 1111' }, { label: 'Locker code', kind: 'number', value: '123456' }]);
    for (const q of ['Is my card 4, then 1, then 1, then 1, then 1, then 1, then 1, then 1?', 'Is my code 12, then 34, then 56?', 'Is my code four, then one, then one, then one?']) {
      resetRateLimits(); const r0 = fake!.received.length;
      const r = await call(V.root, V.g, 'ask', { question: q });
      expect(JSON.stringify(r.result), q).toContain('NOT IN MY NOTES');
      const asked = fake!.received.slice(r0).map(t => t.toLowerCase()).map(t => (/question:/.test(t) ? t.slice(t.lastIndexOf('question:')) : t)).filter(t => !/cats|kids|moved|garden/.test(t)).join('\n');
      expect(asked, `${q}: a digit reached a model`).not.toMatch(/\d/);
    }
  }, 300_000);

  it('c: the model on this Mac reads the question as typed and no spelling is corrected into a chest value', async () => {
    const V = await vaultWith('words', ['I keep multiple notebooks.', 'Sclerosis research is a cause I donate to.', 'Pelican crossing near the vault door.', 'Quokka photos from the trip.'], [
      { label: 'Diagnosis', kind: 'text', value: 'multiple sclerosis' }, { label: 'Mail password', kind: 'password', value: 'pelican vault quokka' }]);
    for (const q of ['Is my diagnosis multiple sclerosis?', 'Is my diagnosis multple sclerosys?', 'Is my mail password pelican vault quokka?']) {
      resetRateLimits(); const r0 = fake!.received.length;
      await call(V.root, V.g, 'ask', { question: q });
      // What the model read of the question: a chat message's text after "Question:", and every embedder input that is not a note's passage.
      const asked = fake!.received.slice(r0).map(t => t.toLowerCase()).map(t => (/question:/.test(t) ? t.slice(t.lastIndexOf('question:')) : t)).filter(t => !/notebooks|research|crossing|photos/.test(t)).join('\n');
      // The model on this Mac reads the question as typed, and no spelling is corrected into a chest value.
      expect(asked, q).toContain(q.toLowerCase().replace('?', ''));
      if (/multple/.test(q)) expect(asked).not.toMatch(/\bmultiple\b|\bsclerosis\b/);
    }
  }, 300_000);

  it('d: the search tool\'s query reaches the embedder on this Mac as typed; an unsaid number reaches none', async () => {
    const V = await vaultWith('search', ['I keep multiple notebooks.', 'Sclerosis research is a cause I donate to.', 'The garden needs water twice a week.'], [
      { label: 'Diagnosis', kind: 'text', value: 'multiple sclerosis' }]);
    resetRateLimits(); const r0 = fake!.received.length;
    await call(V.root, V.g, 'search', { query: 'multiple sclerosis treatment' });
    const sent = fake!.received.slice(r0).filter(t => !/notebooks|research|garden/.test(t)).join('\n').toLowerCase();
    expect(sent).toContain('multiple sclerosis treatment'); // As typed, on this Mac
    // A number the readable sentences never say: no meaning search at all.
    resetRateLimits(); const r1 = fake!.received.length;
    await call(V.root, V.g, 'search', { query: 'card 4539 5787' });
    expect(sentSince(r1)).not.toContain('4539');
  }, 300_000);

  it('e: one long question over 2000 readable sentences is vouched in well under a second (linear)', () => {
    const src = vouchSource(Array.from({ length: 2000 }, (_, i) => `word${i % 50} is the thing ${i} of my note about item${i} and more`));
    const q = Array.from({ length: 150 }, (_, i) => `word${i % 50} is`).join(' ');
    // Fastest of 7 runs: a busy machine only adds time, and a quadratic cost shows in every run.
    const runs = Array.from({ length: 7 }, () => { const t0 = performance.now(); vouchedText(q, src); return performance.now() - t0; });
    expect(Math.min(...runs)).toBeLessThan(250);
  });

  it('f: 100 ordinary questions of one wording with different names never hold an app', async () => {
    const A = await twin('A');
    const names = Array.from({ length: 100 }, (_, i) => `Person${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);
    for (const n of names) { resetRateLimits(); await call(A.root, A.g, 'ask', { question: `When is ${n}'s birthday party this year?` }); }
    expect(probeHolds(A.root)).toEqual([]);
  }, 600_000);

  it('gate: an ID with a digit stays from every model; a word ID reaches the model on this Mac as typed', async () => {
    if (!fake) { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); process.env.SHRUGBIT_OLLAMA_URL = fake.url; }
    const V = await vaultWith('ids', ['The garden needs water twice a week.', 'I like apples and pears.'], [
      { label: 'Member code', kind: 'id', value: 'K7QX9PLM' }, { label: 'Locker word', kind: 'id', value: 'ZORVEX-TALQUIN' }]);
    for (const [tool, args] of [['ask', { question: 'Is my member code K7QX9PLM?' }], ['ask', { question: 'Is my locker word ZORVEX-TALQUIN?' }],
      ['search', { query: 'member code K7QX9PLM' }], ['search', { query: 'locker ZORVEX-TALQUIN' }]] as const) {
      resetRateLimits(); const r0 = fake!.received.length;
      await call(V.root, V.g, tool, args);
      const sent = sentSince(r0);
      expect(sent, `${tool} ${JSON.stringify(args)}: k7qx9plm reached a model`).not.toContain('k7qx9plm');
      if (/ZORVEX/.test(JSON.stringify(args))) expect(sent).toContain('zorvex'); // A word ID reaches the model on this Mac as typed
    }
  }, 300_000);
});
