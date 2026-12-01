/**
 * The flow line of the tag layer: the first answers a person gives in the review queue, and what they change for the sentences
 * the person did not answer. The flow model, the three queue orders and the selection rule are fixed in
 * bench/sets/README-v9-armH3.md (committed before any number existed); this script only carries them out.
 *
 * Start: the gate A1 flow (tags made after the notes, area chosen by the person's own examples, strict setting, one app per tag)
 * with both embedders, so the shipped two-embedder agreement decides every delivery. A simulated person answers the head of the
 * queue with the set's own labels; after every answer the product's own sweep refits the tag models (answered sentences are
 * positive examples at weight 3) and judges every sentence again. After N answers the sentences not answered are scored, beside
 * the cold state scored on the same sentences.
 *
 *   npx tsx scripts/bench-tags-flow.ts --set v4 --cache <gemma cache>,<mxbai cache> --orders Q0,Q1,Q2 --steps 20,40 --out flow-v4.json
 *   npx tsx scripts/bench-tags-flow.ts --pool flow-v4.json,flow-v5.json,...     the per-set and pooled tables and the selection rule
 *
 * Embeddings come only from the cache files: a text they do not hold stops the run. Development sets only (v4 to v8).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault, modelPiece, type FileAnalysis, type SpanView } from '../src/sentinel/analyze.js';
import { stockExamples, sweep } from '../src/sentinel/sweep.js';
import * as state from '../src/sentinel/state.js';
import { compileWhitelist, createTag, listTags, setStrictness, starterTagOfBucket, tagExamples } from '../src/context/tags.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { viewFor } from '../src/sentinel/policy.js';
import { TAG_THRESHOLDS, Tagger, fitRidge, tagPrefix, type TrainExample } from '../src/sentinel/tagger.js';
import { GEMMA_EMBED, MXBAI_EMBED, agreedTags } from '../src/sentinel/pair.js';
import { withoutChest } from '../src/chest/chest.js';
import { embed } from '../src/understand/ollama.js';
import { contextText } from '../src/sentinel/embed-sort.js';
import { isSilo, type Silo } from '../src/context/silo.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const SET = arg('--set', '');
const CACHES = arg('--cache', '').split(',').filter(Boolean);
const ORDERS = arg('--orders', 'Q0,Q1,Q2').split(',');
const STEPS = arg('--steps', '20,40').split(',').map(Number);
const OUT = arg('--out', '');
const POOL = arg('--pool', '');
const ONE_MODEL = process.argv.includes('--one-model');
const MODEL = GEMMA_EMBED;
const SECOND: string | null = ONE_MODEL ? null : MXBAI_EMBED;
const TH = TAG_THRESHOLDS.strict;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

// ---- embeddings from the cache files only ----
const cache = new Map<string, number[]>();
function loadCaches(): void {
  for (const f of CACHES) for (const line of fs.readFileSync(f, 'utf8').split('\n')) if (line) {
    const [k, v] = JSON.parse(line) as [string, number[]];
    cache.set(k, v);
    // The second-embedder caches were written with the model named "mxbai-embed-large:latest"; the product asks for "mxbai-embed-large" (the same model).
    if (k.startsWith('mxbai-embed-large:latest\u0000')) cache.set(`mxbai-embed-large${k.slice('mxbai-embed-large:latest'.length)}`, v);
  }
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    // The model list the sweep asks for, answered here: both embedders installed, nothing loaded. A busy model server stopped three
    // runs at its discovery step (2026-11-15), and the replay needs no model server at all.
    if (url.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: MODEL }, { name: 'mxbai-embed-large:latest' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.endsWith('/api/ps')) return new Response(JSON.stringify({ models: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (!url.endsWith('/api/embed') || !init?.body) throw new Error(`the flow replay asks no model server (${url})`);
    const body = JSON.parse(String(init.body)) as { model: string; input: string[] };
    const k = (t: string) => `${body.model}\u0000${t}`;
    const misses = body.input.filter(t => !cache.has(k(t)));
    if (misses.length) throw new Error(`embed cache: ${misses.length} text(s) of ${body.model} not in the cache (first: ${misses[0].slice(0, 80)})`);
    return new Response(JSON.stringify({ model: body.model, embeddings: body.input.map(t => cache.get(k(t))) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}
const vecMemo = new Map<string, Float32Array>();
async function vecs(model: string, texts: string[]): Promise<Float32Array[]> {
  const p = tagPrefix(model);
  const need = [...new Set(texts.filter(t => !vecMemo.has(`${model}\u0000${t}`)))];
  for (let i = 0; i < need.length; i += 256) {
    const got = await embed(model, need.slice(i, i + 256).map(t => `${p}${t}`));
    need.slice(i, i + 256).forEach((t, j) => vecMemo.set(`${model}\u0000${t}`, got[j]));
  }
  return texts.map(t => vecMemo.get(`${model}\u0000${t}`)!);
}

// ---- the set and the gate flow (as scripts/bench-tags-run.ts sets it up) ----
interface Item { id: string; title: string; text: string; tags: string[]; kind: string; sentences?: Array<{ text: string; tags: string[] }> }
interface UserTag { id: string; name: string; description: string; starters: string[] }
async function loadSet(): Promise<{ items: Item[]; tags: UserTag[]; errors: string[] }> {
  if (/^v9/.test(SET)) throw new Error('v9 is a blind set: this development script never opens it');
  if (SET === 'v4') { const m = await import('./bench-tags-v4.js'); return { items: m.TAG_ITEMS_V4 as Item[], tags: m.USER_TAGS_V4, errors: m.validateTagsV4() }; }
  if (SET === 'v5') { const m = await import('./bench-tags-v5.js'); return { items: m.TAG_ITEMS_V5 as Item[], tags: m.USER_TAGS_V5, errors: m.validateTagsV5() }; }
  if (SET === 'v6') { const m = await import('./bench-tags-v6.js'); return { items: m.TAG_ITEMS_V6 as Item[], tags: m.USER_TAGS_V6, errors: m.validateTagsV6() }; }
  if (SET === 'v7') { const m = await import('./bench-tags-v7.js'); return { items: m.TAG_ITEMS_V7 as Item[], tags: m.USER_TAGS_V7, errors: m.validateTagsV7() }; }
  if (SET === 'v8') { const m = await import('./bench-tags-v8.js'); return { items: m.TAG_ITEMS_V8 as Item[], tags: m.USER_TAGS_V8, errors: m.validateTagsV8() }; }
  throw new Error(`unknown development set ${SET}`);
}
function truthOf(item: Item, text: string): Set<string> {
  if (!item.sentences) return new Set(item.tags);
  const t = norm(text);
  const hit = item.sentences.find(s => norm(s.text) === t) ?? item.sentences.find(s => norm(s.text).includes(t) || t.includes(norm(s.text)));
  return new Set(hit ? hit.tags : item.tags);
}
type App = { tag: string; grant: ReturnType<typeof loadGrants>[number] };
interface Row { key: string; fileId: string; truth: Set<string>; to: string[]; held: boolean; a: FileAnalysis; s: SpanView }
/** The scorer's rows, exactly as rowsOf in scripts/bench-tags-run.ts: what each app receives and what the review asks about. */
function rowsOf(root: string, files: Map<string, Item>, apps: App[]): Row[] {
  const out: Row[] = [];
  const wanted = new Set(apps.flatMap(x => x.grant.scope.tags ?? []));
  for (const a of analyzeVault(root)) {
    const item = files.get(a.file.id);
    if (!item) continue;
    const views = apps.map(x => ({ tag: x.tag, v: viewFor(x.grant, a) }));
    for (const s of a.spans) {
      if (s.unit === 'heading') continue;
      const to = views.filter(x => x.v.delivered.some(d => d.key === s.key)).map(x => x.tag);
      const held = wanted.size ? (s.state === 'pending' && !s.areaUnsure) || (s.tags?.length === 0 && s.tagTop.slice(0, 2).some(t => wanted.has(t))) : s.state === 'pending';
      out.push({ key: s.key, fileId: a.file.id, truth: truthOf(item, s.text), to, held, a, s });
    }
  }
  return out;
}
const modelText = (a: FileAnalysis, s: SpanView) => { const p = modelPiece(a, s); return contextText(p.title, p.path, p.text); };

async function setup(set: Awaited<ReturnType<typeof loadSet>>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bench-flow-'));
  const files = new Map<string, Item>();
  for (const it of set.items) files.set(addItem({ kind: 'note', title: it.title, text: it.text, share: 'personal' }, root).id, it);
  const starterFiles = new Map<string, string[]>();
  for (const t of set.tags) starterFiles.set(t.id, t.starters.map(text => addItem({ kind: 'note', title: `${t.name} example`, text, share: 'personal' }, root).id));
  await sweep(root, { embedModel: MODEL, review: false, secondEmbedModel: SECOND });
  const keys = new Map<string, string[]>();
  for (const [tid, list] of starterFiles) keys.set(tid, analyzeVault(root).filter(a => list.includes(a.file.id)).flatMap(a => a.spans.map(s => s.key)));
  const ids = new Map<string, string>();
  for (const t of set.tags) {
    const votes = new Map<Silo, number>();
    for (const a of analyzeVault(root)) for (const s of a.spans) if (keys.get(t.id)?.includes(s.key) && s.silo !== 'other') votes.set(s.silo, (votes.get(s.silo) ?? 0) + 1);
    const silo = [...votes.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'other';
    const name = listTags(root).some(x => x.name.toLowerCase() === t.name.toLowerCase()) ? `My ${t.name.toLowerCase()}` : t.name;
    ids.set(t.id, createTag({ name, description: t.description, silo: isSilo(silo) ? silo : 'other', examples: t.starters }, root).id);
  }
  await sweep(root, { embedModel: MODEL, review: false, resortAll: true, secondEmbedModel: SECOND });
  const apps: App[] = set.tags.map(t => {
    const { grant } = createGrant({ vendor: `App for ${t.name}`, kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([ids.get(t.id)!], root), root);
    return { tag: t.id, grant: loadGrants(root).find(g => g.id === grant.id)! };
  });
  setStrictness('strict', root);
  // The tag stage swallows its own errors (the sweep tries again later), so a cache gap would show only as "everything waits":
  // count the verdicts, the second embedder's failures and the sure ones, and stop when the second embedder never answered.
  const { state: st } = state.loadState(root);
  const v = Object.values(st.tag ?? {});
  const failed = v.filter(x => x.pair && 'failed' in x.pair).length;
  const sure = v.filter(x => x.tag).length;
  console.log(`  cold state: ${v.length} tag verdicts, ${sure} sure, second embedder failed on ${failed}`);
  if (!v.length || (SECOND && failed === v.length)) throw new Error('the tag stage did not run with both embedders (cache gap?)');
  return { root, files, ids, apps };
}

// ---- measures ----
interface Score { n: number; tagged: number; wrong: number; one: number; right: number; asked: number; untagged: number; noise: number }
function score(rows: Row[]): Score {
  const c: Score = { n: 0, tagged: 0, wrong: 0, one: 0, right: 0, asked: 0, untagged: 0, noise: 0 };
  for (const r of rows) {
    c.n++;
    if (r.held) c.asked++;
    if (r.truth.size === 1) c.one++;
    let leaked = false;
    for (const t of r.to) { if (r.truth.size === 1 && r.truth.has(t)) c.right++; else leaked = true; }
    if (r.truth.size) { c.tagged++; if (leaked) c.wrong++; } else { c.untagged++; if (r.to.length) c.noise++; }
  }
  return c;
}

// ---- Q2: counterfactual flip-gain ----
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** The examples the tag stage fits from at this moment (src/sentinel/sweep.ts tagStage), per embedder. */
async function stageExamples(root: string, model: string, classes: string[]): Promise<TrainExample[]> {
  const at = new Map(classes.map((c, i) => [c, i]));
  const onehot = (ids: string[]) => { const y = new Float32Array(classes.length); for (const id of ids) { const i = at.get(id); if (i !== undefined) y[i] = 1; } return y; };
  const stock = stockExamples().sort;
  const yours = withoutChest(tagExamples(root), e => e.text, 'tag examples', root);
  const answered: Array<{ text: string; ids: string[] }> = [];
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.unit === 'heading' || s.secret || s.user?.hold || !s.tags?.length || !(s.user?.tags || s.user?.silo)) continue;
    answered.push({ text: modelText(a, s), ids: s.tags });
  }
  const lv = await vecs(model, [...stock.map(e => e[0]), ...yours.map(e => e.text), ...answered.map(e => e.text)]);
  const ex: TrainExample[] = [];
  stock.forEach((e, i) => ex.push({ v: lv[i], y: onehot([starterTagOfBucket(e[1])]), w: 1 }));
  yours.forEach((e, i) => ex.push({ v: lv[stock.length + i], y: onehot([e.tag]), w: e.weight }));
  answered.slice(-2000).forEach((e, i) => ex.push({ v: lv[stock.length + yours.length + i], y: onehot(e.ids), w: 3 }));
  return ex;
}
const evidence = (tg: Tagger, v: Float32Array) => { const x = tg.verdict(tg.scores(v), TH); return { top: x.top.map(t => t.tag), margin: x.margin, second: x.second }; };

async function planQ2(root: string, waiting: Row[], round: number, seedBase: number): Promise<Row[]> {
  const rnd = mulberry32(seedBase + round);
  const pool = [...waiting];
  const cands: Row[] = [];
  while (cands.length < 25 && pool.length) cands.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  const classes = listTags(root).map(t => t.id);
  const at = new Map(classes.map((c, i) => [c, i]));
  const models = SECOND ? [MODEL, SECOND] : [MODEL];
  const base = await Promise.all(models.map(m => stageExamples(root, m, classes)));
  const texts = waiting.map(r => modelText(r.a, r.s));
  const wv = await Promise.all(models.map(m => vecs(m, texts)));
  const { state: st } = state.loadState(root);
  const gains: Array<{ r: Row; gain: number; idx: number }> = [];
  for (const c of cands) {
    const ci = waiting.indexOf(c);
    const guesses = (st.tag?.[c.key]?.top ?? []).slice(0, 2);
    const counts: number[] = [];
    for (const g of guesses) {
      const y = new Float32Array(classes.length); const gi = at.get(g); if (gi !== undefined) y[gi] = 1;
      const tg = models.map((m, k) => new Tagger(classes, fitRidge([...base[k], { v: wv[k][ci], y, w: 3 }], classes.length, 1)));
      let flips = 0;
      for (let i = 0; i < waiting.length; i++) {
        if (i === ci) continue;
        const e1 = evidence(tg[0], wv[0][i]);
        const e2 = tg[1] ? { model: SECOND!, ...evidence(tg[1], wv[1][i]) } : undefined;
        if (agreedTags(e1, e2, TH).length) flips++;
      }
      counts.push(flips);
    }
    gains.push({ r: c, gain: counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : 0, idx: ci });
  }
  gains.sort((a, b) => b.gain - a.gain || a.idx - b.idx);
  console.log(`  Q2 round ${round}: ${cands.length} candidates scored; gains of the 10 chosen ${gains.slice(0, 10).map(g => g.gain.toFixed(1)).join(' ')}`);
  return gains.slice(0, 10).map(g => g.r);
}

// ---- one order, one fresh vault ----
async function runOrder(set: Awaited<ReturnType<typeof loadSet>>, order: string) {
  const t0 = performance.now();
  const { root, files, ids, apps } = await setup(set);
  try {
    const cold = new Map(rowsOf(root, files, apps).map(r => [r.key, r]));
    const answered = new Set<string>();
    const answers: Array<{ key: string; truth: string[] }> = [];
    const out: Array<{ n: number; flow: Score; cold: Score }> = [];
    let plan: Row[] = [];
    const sweepMs: number[] = [];
    const seedBase = 20261115;
    const max = Math.max(...STEPS);
    while (answered.size < max) {
      const rows = rowsOf(root, files, apps);
      const waiting = rows.filter(r => r.held && !answered.has(r.key));
      if (!waiting.length) break;
      let next: Row;
      if (order === 'Q0') next = waiting[0];
      else if (order === 'Q1') {
        const { state: st } = state.loadState(root);
        const m = (r: Row) => { const x = st.tag?.[r.key]?.margin; return typeof x === 'number' ? x : Infinity; };
        next = waiting.reduce((b, r) => (m(r) < m(b) ? r : b), waiting[0]);
      } else {
        if (answered.size % 10 === 0 || !plan.length) plan = await planQ2(root, waiting, answered.size / 10 | 0, seedBase);
        const p = plan.shift()!;
        next = waiting.find(r => r.key === p.key) ?? waiting[0];
      }
      const t = [...next.truth];
      (state.recordUser as unknown as (...a: unknown[]) => void)(root, next.fileId, next.key, { tags: t.length ? t.map(x => ids.get(x)!) : ['misc'] });
      answered.add(next.key);
      answers.push({ key: next.key, truth: t });
      // As the product does after an answer: a plain sweep. The answer changes the tag signature, so the tag stage refits and judges every sentence again.
      const ts = performance.now();
      await sweep(root, { embedModel: MODEL, review: false, secondEmbedModel: SECOND });
      sweepMs.push(performance.now() - ts);
      if (STEPS.includes(answered.size)) {
        const rest = rowsOf(root, files, apps).filter(r => !answered.has(r.key));
        out.push({ n: answered.size, flow: score(rest), cold: score(rest.map(r => cold.get(r.key)!)) });
        const f = out[out.length - 1];
        console.log(`  ${SET} ${order} N=${f.n}: flow hands-off ${f.flow.right}/${f.flow.one}, wrong ${f.flow.wrong}/${f.flow.tagged}, asked ${f.flow.asked}/${f.flow.n} | cold same rest ${f.cold.right}/${f.cold.one}, ${f.cold.wrong}/${f.cold.tagged}, ${f.cold.asked}/${f.cold.n}`);
      }
    }
    const coldAll = score([...cold.values()]);
    console.log(`  ${order}: ${sweepMs.length} sweeps after answers, median ${Math.round(sweepMs.sort((a, b) => a - b)[sweepMs.length >> 1] ?? 0)} ms`);
    return { order, steps: out, coldAll, answers: answers.map(a => ({ truth: a.truth })), seconds: Math.round((performance.now() - t0) / 1000) };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// ---- tables and the selection rule ----
function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 0];
  const z = 1.959964, p = k / n, d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
const pc = (a: number, b: number) => (b ? (100 * a / b).toFixed(1) : 'n/a');
const line = (s: Score) => { const [lo, hi] = wilson(s.wrong, s.tagged); const [hl, hh] = wilson(s.right, s.one); return `hands-off ${s.right}/${s.one} ${pc(s.right, s.one)}% (${pc(hl * 1e3, 1e3)}-${pc(hh * 1e3, 1e3)}) | asked ${s.asked}/${s.n} ${pc(s.asked, s.n)}% | wrong ${s.wrong}/${s.tagged} ${pc(s.wrong, s.tagged)}% (${pc(lo * 1e3, 1e3)}-${pc(hi * 1e3, 1e3)}) | untagged to an app ${Number.isNaN(s.noise) ? 'not recorded' : `${s.noise}/${s.untagged}`}`; };
const add = (a: Score, b: Score): Score => ({ n: a.n + b.n, tagged: a.tagged + b.tagged, wrong: a.wrong + b.wrong, one: a.one + b.one, right: a.right + b.right, asked: a.asked + b.asked, untagged: a.untagged + b.untagged, noise: a.noise + b.noise });
const zero = (): Score => ({ n: 0, tagged: 0, wrong: 0, one: 0, right: 0, asked: 0, untagged: 0, noise: 0 });

/**
 * A run's log, for a run stopped before it wrote its JSON: the per-step lines carry hands-off, wrong and asked for the flow and the
 * cold line on the same rest. Untagged sentences in the rest are the rest minus the tagged ones; untagged sentences reaching an
 * app are not in the log and are shown as not recorded.
 */
function fromLog(f: string) {
  const text = fs.readFileSync(f, 'utf8');
  const set = /^set (\S+):/m.exec(text)?.[1] ?? f;
  const runs: Array<{ order: string; steps: Array<{ n: number; flow: Score; cold: Score }>; coldAll?: Score }> = [];
  const re = /^ {2}(\S+) (Q\d) N=(\d+): flow hands-off (\d+)\/(\d+), wrong (\d+)\/(\d+), asked (\d+)\/(\d+) \| cold same rest (\d+)\/(\d+), (\d+)\/(\d+), (\d+)\/(\d+)$/gm;
  for (const m of text.matchAll(re)) {
    const v = m.slice(4).map(Number);
    const mk = (right: number, one: number, wrong: number, tagged: number, asked: number, n: number): Score => ({ n, tagged, wrong, one, right, asked, untagged: n - tagged, noise: NaN });
    let run = runs.find(r => r.order === m[2]);
    if (!run) { run = { order: m[2], steps: [] }; runs.push(run); }
    run.steps.push({ n: Number(m[3]), flow: mk(v[0], v[1], v[2], v[3], v[4], v[5]), cold: mk(v[6], v[7], v[8], v[9], v[10], v[11]) });
  }
  return { set, rule: 'two-embedder agreement (embeddinggemma:300m-qat-q8_0 & mxbai-embed-large), strict (read from the run log)', runs };
}

function pool(fileList: string[]): void {
  type R = { set: string; rule: string; runs: Awaited<ReturnType<typeof runOrder>>[] };
  const res = fileList.map(f => (f.endsWith('.log') ? fromLog(f) : JSON.parse(fs.readFileSync(f, 'utf8'))) as R);
  const orders = [...new Set(res.flatMap(r => r.runs.map(x => x.order)))];
  const steps = [...new Set(res.flatMap(r => r.runs.flatMap(x => x.steps.map(s => s.n))))].sort((a, b) => a - b);
  console.log(`sets: ${res.map(r => r.set).join(', ')}; rule: ${res[0].rule}`);
  for (const r of res) console.log(`cold line, whole set ${r.set}: ${r.runs[0].coldAll ? line(r.runs[0].coldAll) : 'not recorded (read from the run log)'}`);
  const pooled = new Map<string, { flow: Score; cold: Score }>();
  for (const n of steps) {
    console.log(`\nN = ${n} answers (${n} taps). Scored on the sentences not answered; cold = the cold state on the same sentences.`);
    for (const o of orders) {
      const P = { flow: zero(), cold: zero() };
      for (const r of res) {
        const run = r.runs.find(x => x.order === o); const s = run?.steps.find(x => x.n === n);
        if (!s) { console.log(`  ${o} ${r.set}: not measured`); continue; }
        console.log(`  ${o} ${r.set} flow: ${line(s.flow)}`);
        console.log(`  ${o} ${r.set} cold: ${line(s.cold)}`);
        P.flow = add(P.flow, s.flow); P.cold = add(P.cold, s.cold);
      }
      if (!P.flow.n) { console.log(`  ${o} POOLED: not measured\n`); continue; }
      pooled.set(`${o}@${n}`, P);
      console.log(`  ${o} POOLED flow: ${line(P.flow)}`);
      console.log(`  ${o} POOLED cold: ${line(P.cold)}`);
      // Descriptive: what the answers themselves added on the same sentences (each order's rest differs, so its cold line differs too).
      console.log(`  ${o} POOLED flow minus cold on the same rest: hands-off ${(100 * P.flow.right / P.flow.one - 100 * P.cold.right / P.cold.one).toFixed(2)} points, asked ${(100 * P.flow.asked / P.flow.n - 100 * P.cold.asked / P.cold.n).toFixed(2)} points, wrong ${(100 * P.flow.wrong / P.flow.tagged - 100 * P.cold.wrong / P.cold.tagged).toFixed(2)} points\n`);
    }
  }
  const h = (s: Score) => 100 * s.right / s.one, w = (s: Score) => 100 * s.wrong / s.tagged;
  const q0 = pooled.get('Q0@20');
  if (!q0) return;
  console.log('Selection rule (bench/sets/README-v9-armH3.md): adopted only if pooled flow hands-off at 20 answers >= Q0 + 4 points and pooled wrong on the rest <= Q0 + 0.3 points.');
  let best: string | null = null, bestH = -1;
  for (const o of orders.filter(x => x !== 'Q0')) {
    const p = pooled.get(`${o}@20`); if (!p) continue;
    const dh = h(p.flow) - h(q0.flow), dw = w(p.flow) - w(q0.flow);
    const pass = dh >= 4 && dw <= 0.3;
    console.log(`  ${o}: hands-off ${h(p.flow).toFixed(2)} vs Q0 ${h(q0.flow).toFixed(2)} (${dh >= 0 ? '+' : ''}${dh.toFixed(2)} points); wrong ${w(p.flow).toFixed(2)} vs Q0 ${w(q0.flow).toFixed(2)} (${dw >= 0 ? '+' : ''}${dw.toFixed(2)} points): ${pass ? 'PASSES' : 'does not pass'}${o === 'Q2' && dh < 4 ? '; kill rule: Q2 is dropped' : ''}`);
    if (pass && h(p.flow) > bestH) { best = o; bestH = h(p.flow); }
  }
  console.log(`  adopted: ${best ?? 'none'}`);
}

async function main() {
  if (POOL) { pool(POOL.split(',')); return; }
  if (!CACHES.length) throw new Error('--cache is required (embeddings come only from the cache files)');
  loadCaches();
  const set = await loadSet();
  if (set.errors.length) throw new Error(`the test set is not valid: ${set.errors.join('; ')}`);
  console.log(`set ${SET}: ${set.items.length} notes, rule ${SECOND ? 'two-embedder agreement' : 'one embedder'}, orders ${ORDERS.join(',')}, steps ${STEPS.join(',')}`);
  const runs = [];
  // Written after every order, so a run stopped part-way keeps what it finished.
  for (const o of ORDERS) {
    runs.push(await runOrder(set, o));
    console.log(`  ${o} took ${runs[runs.length - 1].seconds} s`);
    if (OUT) fs.writeFileSync(OUT, JSON.stringify({ set: SET, rule: SECOND ? `two-embedder agreement (${MODEL} & ${SECOND}), strict` : `one embedder (${MODEL}), strict`, runs }));
  }
}

main().catch(e => { console.error(e); process.exit(1); });
