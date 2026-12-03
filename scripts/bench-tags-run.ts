/**
 * Your own tags, end to end on the real pipeline. The blind-labelled notes of a set (scripts/bench-tags.ts is set v1,
 * scripts/bench-tags-v2.ts is v2) go into a scratch vault, the person's tags are made the way the Tags page makes them, the
 * real sweep sorts every sentence, and the real gate decides what an app whitelisted for exactly one tag would receive.
 * Scored per SENTENCE, the unit that actually reaches an app, against that sentence's own labels.
 *
 * The rule the score holds the product to: an app may receive a sentence only if every tag the sentence truly carries is
 * the app's tag. A sentence about Family and Money reaching the Family app is a violation (its money part leaked).
 *
 *   npx tsx scripts/bench-tags-run.ts --set v2 --embed embeddinggemma:300m-qat-q8_0 --mode custom --flow later --area auto --quiet
 *   set    v1 | v2 | v3 | v4 | v5 | v6 | v7 | v8 (each of v4 to v8 was written code-blind and fixed by SHA-256 before its first run; their first runs are in bench/results, and v3 to v8 are now development sets)
 *   mode   mixed: v1 tags that exist as starters are used as starters, the rest are made (v1 only) | custom: every tag is made
 *   flow   first: tags made before the notes arrive | later: notes sorted first, tags made after, then the re-sort
 *   area   shipped: typed-only tags go under "other" | votes: the rule before 3 December 2026 | auto: filed under the area the person's own examples land in (the Tags page does this
 *          when the examples come from the vault) | a silo name
 *   taps   also answer every other waiting sentence as the person would, re-sort, and score the untouched half
 *   quiet  print no sentences (use on blind sets: numbers only)
 *   embed-cache FILE  remember every embedding on disk (benchmark notes are synthetic) so a repeated run does not ask the model again
 *   adjudicate MODEL  after scoring, let a local language model settle the sentences the tagger was unsure of, and score again
 *   probe FILE  every sentence's full score vector over all tags (the tag model rebuilt from the same inputs as the sweep and checked
 *          against every stored verdict), per-clause scores, and for every app and every pair of tags whether the area gate alone lets
 *          it through; read offline by scripts/bench-tags-mech.ts (development sets only)
 *   probe-clauses  also score each clause of a sentence that scripts/bench-tags-mech-lib.ts splits (needs embeddings of the clauses)
 *   embed-cache-only  with embed-cache: stop on any text the cache does not hold instead of asking the model
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault, type FileAnalysis, type SpanView } from '../src/sentinel/analyze.js';
import { sweep } from '../src/sentinel/sweep.js';
import * as state from '../src/sentinel/state.js';
import { STRICTNESS_MARGIN, chooseTagArea, compileWhitelist, createTag, listTags, setStrictness, type Strictness } from '../src/context/tags.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { createTag as makeTag, teachTag } from '../src/context/tags.js';
import { viewFor } from '../src/sentinel/policy.js';
import { helperCandidates } from '../src/connect/helper.js';
import { TAG_THRESHOLDS } from '../src/sentinel/tagger.js';
import { SILOS, SILO_INFO, SUBS, bucketMatches, isSilo, ruleSilos, type Silo } from '../src/context/silo.js';
import { adjudicateTags, settle, type RawAnswer } from '../src/sentinel/adjudicate.js';
import { spanGate } from '../src/sentinel/policy.js';
import { Tagger, fitRidge, tagPrefix, type TrainExample } from '../src/sentinel/tagger.js';
import { stockExamples } from '../src/sentinel/sweep.js';
import { starterTagOfBucket, tagExamples } from '../src/context/tags.js';
import { withoutChest } from '../src/chest/chest.js';
import { embed } from '../src/understand/ollama.js';
import { contextText } from '../src/sentinel/embed-sort.js';
import { modelPiece } from '../src/sentinel/analyze.js';
import { splitClauses } from './bench-tags-mech-lib.js';
import { leansOnBefore } from '../src/sentinel/follow-on.js';
import { sortSentences } from '../src/sentinel/sweep.js';
import { endpoint } from '../src/understand/ollama.js';
import { SILO_INFO } from '../src/context/silo.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const MODEL = arg('--embed', 'embeddinggemma:300m-qat-q8_0');
const SET = arg('--set', 'v1');
const MODE = arg('--mode', 'mixed');
const FLOW = arg('--flow', 'first');
const AREA = arg('--area', 'shipped');
const TAPS = process.argv.includes('--taps');
/** --curve 0,10,20,40: the learning curve. The person answers the first N waiting sentences in file order with the set's own labels (never chosen), the sorter re-sorts, and every sentence not answered is scored: wrong, hands-off and the share still waiting, after each N. */
const CURVE = arg('--curve', '');
const QUIET = process.argv.includes('--quiet');
const DEBUG = process.argv.includes('--debug');
const STRICTNESS = arg('--strictness', 'all');
const EMBED_CACHE = arg('--embed-cache', '');
const ADJUDICATE = arg('--adjudicate', '');
/** --dump FILE: every sentence's tag evidence (best tags in order, margin, runner-up score) with its true tags, for an offline search of the delivery rule (development sets only: a rule found this way is claimed on a set it never saw). */
const DUMP = arg('--dump', '');
const PROBE = arg('--probe', '');
/** --areas FILE: every sentence's final areas, state and deliveries, with the areas of its true tags (development sets only). */
const AREAS = arg('--areas', '');
/** --context FILE: the neighbour-context experiment for sentences that lean on the one before (bench/results/follow-on-context-2026-12-03/RESULT.md). */
const CONTEXT = arg('--context', '');
const PROBE_CLAUSES = process.argv.includes('--probe-clauses');
const CACHE_ONLY = process.argv.includes('--embed-cache-only');
// Every adjudicated sentence with its labels, the tagger's evidence and the model's raw answer, so rules can be compared offline.
const ADJ_DUMP = arg('--adj-dump', '');
// The person's tags that a starter tag already stands for (mode taught teaches the starter instead of making a duplicate).
const STARTER: Record<string, string> = SET === 'v3' ? { money: 'money', health: 'medical', family: 'family' } : SET === 'v1' ? { hobbies: 'hobbies', family: 'family', medical: 'medical', education: 'education', money: 'money' } : {};
const KINDS = ['clear', 'subtle', 'multi', 'distractor', 'trap', 'overlap'];
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Serves /api/embed from a file when it has the text, asks the model only for what it has not seen, and remembers the answers. */
function cacheEmbeddings(file: string): void {
  const cache = new Map<string, number[]>();
  if (fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split('\n')) if (line) { const [k, v] = JSON.parse(line) as [string, number[]]; cache.set(k, v); }
  const real = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    if (!url.endsWith('/api/embed') || !init?.body) return real(input, init);
    const body = JSON.parse(String(init.body)) as { model: string; input: string[] };
    const k = (t: string) => `${body.model}\u0000${t}`;
    const misses = [...new Set(body.input.filter(t => !cache.has(k(t))))];
    if (misses.length) {
      if (CACHE_ONLY) throw new Error(`embed-cache-only: ${misses.length} text(s) not in the cache`);
      const r = await real(input, { ...init, body: JSON.stringify({ ...body, input: misses }) });
      if (!r.ok) return r;
      const j = await r.json() as { embeddings: number[][] };
      misses.forEach((t, i) => { cache.set(k(t), j.embeddings[i]); fs.appendFileSync(file, `${JSON.stringify([k(t), j.embeddings[i]])}\n`); });
    }
    return new Response(JSON.stringify({ model: body.model, embeddings: body.input.map(t => cache.get(k(t))) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

interface Item { id: string; title: string; text: string; tags: string[]; kind: string; sentences?: Array<{ text: string; tags: string[] }> }
interface UserTag { id: string; name: string; description: string; starters: string[] }

async function loadSet(): Promise<{ items: Item[]; tags: UserTag[]; errors: string[] }> {
  if (SET === 'v2') { const m = await import('./bench-tags-v2.js'); return { items: m.TAG_ITEMS_V2, tags: m.USER_TAGS_V2, errors: m.validateTagsV2() }; }
  if (SET === 'v3') { const m = await import('./bench-tags-v3.js'); return { items: m.TAG_ITEMS_V3 as Item[], tags: m.USER_TAGS_V3, errors: m.validateTagsV3() }; }
  if (SET === 'v7') { const m = await import('./bench-tags-v7.js'); return { items: m.TAG_ITEMS_V7 as Item[], tags: m.USER_TAGS_V7, errors: m.validateTagsV7() }; }
  if (SET === 'v8') { const m = await import('./bench-tags-v8.js'); return { items: m.TAG_ITEMS_V8 as Item[], tags: m.USER_TAGS_V8, errors: m.validateTagsV8() }; }
  if (SET === 'v9a') { const m = await import('./bench-tags-v9a.js'); return { items: m.TAG_ITEMS_V9A as Item[], tags: m.USER_TAGS_V9A, errors: m.validateTagsV9A() }; }
  if (SET === 'v10') { const m = await import('./bench-tags-v10.js'); return { items: m.TAG_ITEMS_V10 as Item[], tags: m.USER_TAGS_V10, errors: m.validateTagsV10() }; }
  if (SET === 'v11') { const m = await import('./bench-tags-v11.js'); return { items: m.TAG_ITEMS_V11 as Item[], tags: m.USER_TAGS_V11, errors: m.validateTagsV11() }; }
  if (SET === 'v12a') { const m = await import('./bench-tags-v12a.js'); return { items: m.TAG_ITEMS_V12A as Item[], tags: m.USER_TAGS_V12A, errors: m.validateTagsV12A() }; }
  if (SET === 'v12b') { const m = await import('./bench-tags-v12b.js'); return { items: m.TAG_ITEMS_V12B as Item[], tags: m.USER_TAGS_V12B, errors: m.validateTagsV12B() }; }
  if (SET === 'v12c') { const m = await import('./bench-tags-v12c.js'); return { items: m.TAG_ITEMS_V12C as Item[], tags: m.USER_TAGS_V12C, errors: m.validateTagsV12C() }; }
  if (SET === 'v9b') { const m = await import('./bench-tags-v9b.js'); return { items: m.TAG_ITEMS_V9B as Item[], tags: m.USER_TAGS_V9B, errors: m.validateTagsV9B() }; }
  if (SET === 'v9c') { const m = await import('./bench-tags-v9c.js'); return { items: m.TAG_ITEMS_V9C as Item[], tags: m.USER_TAGS_V9C, errors: m.validateTagsV9C() }; }
  if (SET === 'v6') { const m = await import('./bench-tags-v6.js'); return { items: m.TAG_ITEMS_V6 as Item[], tags: m.USER_TAGS_V6, errors: m.validateTagsV6() }; }
  if (SET === 'v5') { const m = await import('./bench-tags-v5.js'); return { items: m.TAG_ITEMS_V5 as Item[], tags: m.USER_TAGS_V5, errors: m.validateTagsV5() }; }
  if (SET === 'v4') { const m = await import('./bench-tags-v4.js'); return { items: m.TAG_ITEMS_V4 as Item[], tags: m.USER_TAGS_V4, errors: m.validateTagsV4() }; }
  const m = await import('./bench-tags.js');
  return { items: m.TAG_ITEMS, tags: m.USER_TAGS, errors: m.validateTags() };
}

interface Row { item: Item; key: string; text: string; truth: Set<string>; to: string[]; held: boolean; span: SpanView; file: FileAnalysis['file'] }

function truthOf(item: Item, text: string, unmatched: { n: number }): Set<string> {
  if (!item.sentences) return new Set(item.tags);
  const t = norm(text);
  const hit = item.sentences.find(s => norm(s.text) === t) ?? item.sentences.find(s => norm(s.text).includes(t) || t.includes(norm(s.text)));
  if (hit) return new Set(hit.tags);
  unmatched.n++;
  return new Set(item.tags);
}

function rowsOf(root: string, files: Map<string, Item>, apps: Array<{ tag: string; grant: ReturnType<typeof loadGrants>[number] }>, unmatched: { n: number }): Row[] {
  const out: Row[] = [];
  for (const a of analyzeVault(root)) {
    const item = files.get(a.file.id);
    if (!item) continue;
    const views = apps.map(x => ({ tag: x.tag, v: viewFor(x.grant, a) }));
    // "Waiting for your tap" means what the Tags page would ask about: not sorted at all, or, for tag-whitelisted apps, the tag layer is
    // unsure AND its best guesses include a tag some app may read. Ordinary sentences no app would get are not questions.
    const wanted = new Set(apps.flatMap(x => x.grant.scope.tags ?? []));
    for (const s of a.spans) {
      if (s.unit === 'heading') continue;
      const to = views.filter(x => x.v.delivered.some(d => d.key === s.key)).map(x => x.tag);
      const held = wanted.size
        ? (s.state === 'pending' && !s.areaUnsure) || (s.tags?.length === 0 && s.tagTop.slice(0, 2).some(t => wanted.has(t)))
        : s.state === 'pending';
      out.push({ item, key: s.key, text: s.text, truth: truthOf(item, s.text, unmatched), to, held, span: s, file: a.file });
    }
  }
  return out;
}

function score(rows: Row[], label: string): void {
  let deliveries = 0, right = 0, held = 0, exact = 0, single = 0, singleRight = 0;
  let tagged = 0, taggedViol = 0, untagged = 0, untaggedNoise = 0;
  const leaks: Array<{ row: Row; tag: string; type: string }> = [];
  const byKind = new Map(KINDS.map(k => [k, { n: 0, exact: 0, leaks: 0, held: 0, nowhere: 0 }]));
  for (const r of rows) {
    const k = byKind.get(r.item.kind)!;
    k.n++;
    if (r.held) { held++; k.held++; }
    if (r.truth.size === 1) single++;
    let leaked = false;
    for (const t of r.to) {
      deliveries++;
      if (r.truth.size === 1 && r.truth.has(t)) { right++; singleRight++; continue; }
      leaked = true;
      leaks.push({ row: r, tag: t, type: r.truth.size === 0 ? 'untagged sentence' : !r.truth.has(t) ? 'wrong tag' : 'part of a multi-tag sentence' });
    }
    if (r.truth.size) { tagged++; if (leaked) taggedViol++; } else { untagged++; if (r.to.length) untaggedNoise++; }
    if (leaked) k.leaks++;
    if (!r.to.length && !r.held) k.nowhere++;
    const ok = r.truth.size === 1 ? r.to.length === 1 && r.truth.has(r.to[0]) : r.to.length === 0;
    if (ok) { exact++; k.exact++; }
  }
  console.log(`\n${label}`);
  console.log(`  ${rows.length} sentences. Of ${deliveries} deliveries to apps, ${right} right (${pct(right, deliveries)}), ${leaks.length} wrong`);
  console.log(`  tagged sentences that reached an app they should not: ${taggedViol}/${tagged} (${pct(taggedViol, tagged)}); untagged sentences that reached some app: ${untaggedNoise}/${untagged} (${pct(untaggedNoise, untagged)})`);
  console.log(`  one-tag sentences that reached their own app: ${singleRight}/${single} (${pct(singleRight, single)}); waiting for your tap: ${held}/${rows.length} (${pct(held, rows.length)}); handled exactly right: ${exact}/${rows.length} (${pct(exact, rows.length)})`);
  console.log('  kind         sentences  exact  leaked  held  reached no app');
  for (const [kind, k] of byKind) if (k.n) console.log(`  ${kind.padEnd(11)} ${String(k.n).padStart(9)}  ${String(k.exact).padStart(5)}  ${String(k.leaks).padStart(6)}  ${String(k.held).padStart(4)}  ${String(k.nowhere).padStart(5)}`);
  const types = new Map<string, number>();
  for (const l of leaks) types.set(l.type, (types.get(l.type) ?? 0) + 1);
  if (leaks.length) console.log(`  wrong deliveries by type: ${[...types.entries()].map(([k, n]) => `${k} ${n}`).join(', ')}`);
  if (!QUIET) {
    for (const l of leaks.slice(0, DEBUG ? 60 : 30)) {
      console.log(`    ${l.row.item.id} -> ${l.tag} (truly: ${[...l.row.truth].join('+') || 'none'}): ${l.row.text.slice(0, 90)}`);
      if (DEBUG) console.log(`        [${l.row.span.bucket}] ${l.row.span.source} | margin ${l.row.span.model?.margin ?? '-'} | alts ${(l.row.span.model?.alts ?? []).join(' ')}`);
    }
  }
}

function areaFor(root: string, t: UserTag, starterKeys: Map<string, string[]>): Silo {
  if (AREA === 'shipped') return 'other';
  if (isSilo(AREA)) return AREA;
  const sorted: Silo[] = [];
  for (const a of analyzeVault(root)) for (const s of a.spans) if (starterKeys.get(t.id)?.includes(s.key)) sorted.push(s.silo);
  // votes: the rule before 3 December 2026 (the area most of the tag's own examples were filed in)
  if (AREA === 'votes') {
    const votes = new Map<Silo, number>();
    for (const s of sorted) if (s !== 'other') votes.set(s, (votes.get(s) ?? 0) + 1);
    return [...votes.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'other';
  }
  // auto: what /api/tags/create does with ticked sentences (context/tags.ts, chooseTagArea)
  return chooseTagArea({ name: t.name, description: t.description, examples: t.starters, exampleAreas: sorted, lockedSign: x => ruleSilos(x).silos }).silo;
}

async function main() {
  if (EMBED_CACHE) cacheEmbeddings(EMBED_CACHE);
  const set = await loadSet();
  if (set.errors.length) throw new Error(`the test set is not valid: ${set.errors.join('; ')}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bench-tags-'));
  try {
    const files = new Map<string, Item>();
    for (const it of set.items) files.set(addItem({ kind: 'note', title: it.title, text: it.text, share: 'personal' }, root).id, it);
    // The tag's own examples enter the vault as notes when the area is chosen by them; scoring ignores them.
    const starterFiles = new Map<string, Array<{ fileId: string; text: string }>>();
    if (AREA === 'auto' || AREA === 'votes') for (const t of set.tags) starterFiles.set(t.id, t.starters.map(text => ({ fileId: addItem({ kind: 'note', title: `${t.name} example`, text, share: 'personal' }, root).id, text })));
    const unmatched = { n: 0 };
    let ids = new Map<string, string>();
    const make = (starterKeys: Map<string, string[]>) => {
      const m = new Map<string, string>();
      for (const t of set.tags) {
        if (MODE === 'mixed' && STARTER[t.id]) { m.set(t.id, STARTER[t.id]); continue; }
        // taught: the starter tags are kept and taught with the person's own examples (the alternative to a duplicate tag)
        if (MODE === 'taught' && STARTER[t.id]) { teachTag(STARTER[t.id], t.starters, root); m.set(t.id, STARTER[t.id]); continue; }
        // The product refuses a name a tag already has, so a tag that duplicates a starter's name is made as "My ...".
        const name = listTags(root).some(x => x.name.toLowerCase() === t.name.toLowerCase()) ? `My ${t.name.toLowerCase()}` : t.name;
        m.set(t.id, createTag({ name, description: t.description, silo: areaFor(root, t, starterKeys), examples: t.starters }, root).id);
      }
      return m;
    };
    if (FLOW === 'first') ids = make(new Map());
    let t0 = performance.now();
    const r1 = await sweep(root, { embedModel: MODEL, review: false });
    console.log(`set ${SET}: sweep of ${r1.sorted} sentences in ${((performance.now() - t0) / 1000).toFixed(1)} s (${r1.model}), failed ${r1.failed}`);
    if (FLOW === 'later') {
      const keys = new Map<string, string[]>();
      for (const [tid, list] of starterFiles) keys.set(tid, analyzeVault(root).filter(a => list.some(x => x.fileId === a.file.id)).flatMap(a => a.spans.map(s => s.key)));
      ids = make(keys);
      t0 = performance.now();
      const r2 = await sweep(root, { embedModel: MODEL, review: false, resortAll: true });
      console.log(`re-sort after making tags: ${r2.sorted} sentences in ${((performance.now() - t0) / 1000).toFixed(1)} s, moved ${r2.changed}`);
    }
    console.log(`${set.items.length} notes; tags: ${[...ids.entries()].map(([u, p]) => `${u}=${listTags(root).find(t => t.id === p)?.buckets.join(',')}`).join(' ')}`);
    const apps = set.tags.map(t => {
      const { grant } = createGrant({ vendor: `App for ${t.name}`, kinds: ['note'], shares: ['personal'] }, root);
      updateGrantScope(grant.id, compileWhitelist([ids.get(t.id)!], root), root);
      return { tag: t.id, grant: loadGrants(root).find(g => g.id === grant.id)! };
    });
    if (DUMP) {
      const back = new Map([...ids.entries()].map(([u, p]) => [p, u] as const));
      setStrictness('relaxed', root); // the most permissive shipped rule: a sentence that reaches no app even then is held by the area gate or the tag floor, for any rule at least as strict
      const { state: st } = state.loadState(root);
      const rows = rowsOf(root, files, apps, unmatched).map(r => {
        const v = st.tag?.[r.key];
        return { id: r.item.id, kind: r.item.kind, text: r.text, truth: [...r.truth], to: r.to, held: r.held, top: (v?.top ?? []).map(x => back.get(x) ?? x), margin: v?.margin ?? null, second: v?.second ?? null };
      });
      fs.writeFileSync(DUMP, JSON.stringify(rows));
      console.log(`evidence of ${rows.length} sentences written to ${DUMP}`);
    }
    const levels = (STRICTNESS === 'all' ? ['relaxed', 'balanced', 'strict'] : [STRICTNESS]) as Strictness[];
    for (const s of levels) {
      setStrictness(s, root);
      score(rowsOf(root, files, apps, unmatched), `${MODEL} | set ${SET} | mode ${MODE} | flow ${FLOW} | area ${AREA} | ${s} (${apps.some(a => a.grant.scope.tags) ? `tag rule: second tag under ${TAG_THRESHOLDS[s].second}, best score at least ${TAG_THRESHOLDS[s].floor}` : `hold below margin ${STRICTNESS_MARGIN[s]}`})`);
      if (ADJUDICATE) {
        const rep = await adjudicateTags(root, ADJUDICATE, { limit: 5000 });
        console.log(`\nadjudicator ${ADJUDICATE}: asked ${rep.asked}, settled ${rep.settled} (none of the tags ${rep.none}, several tags ${rep.multi}), kept waiting ${rep.kept} (single tag outside the tagger's two best), failed ${rep.failed}; ${(rep.ms / 1000).toFixed(1)} s, ${rep.asked ? (rep.ms / rep.asked / 1000).toFixed(2) : '0'} s a sentence`);
        const after = rowsOf(root, files, apps, unmatched);
        score(after, `  ${s}, after the adjudicator (${ADJUDICATE})`);
        adjScore(after, root, ids);
      }
    }
    if (AREAS) {
      // Every sentence's final areas and state at the last strictness scored, with the areas its true tags stand for (control 292's cost).
      const areaOf = new Map([...ids.entries()].map(([u, p]) => [u, listTags(root).find(t => t.id === p)?.buckets[0]?.split('/')[0] ?? 'other'] as const));
      const rows = rowsOf(root, files, apps, unmatched).map(r => ({ id: r.item.id, kind: r.item.kind, note: r.file.id, text: r.text, truth: [...r.truth], truthAreas: [...new Set([...r.truth].map(t => areaOf.get(t) ?? 'other'))], silos: r.span.silos, state: r.span.state, source: r.span.source, byModelOnly: r.span.byModelOnly, to: r.to, held: r.held }));
      fs.writeFileSync(AREAS, JSON.stringify(rows));
      console.log(`areas of ${rows.length} sentences written to ${AREAS}`);
    }
    if (CONTEXT) await contextArm(root, files, apps, ids, unmatched);
    if (PROBE) await probe(root, files, apps, ids, unmatched);
    if (unmatched.n) console.log(`\nnote: ${unmatched.n} sentence(s) could not be matched to a per-sentence label; the note's labels were used`);
    if (TAPS) await taps(root, files, apps, ids, unmatched);
    if (CURVE) await curve(root, files, apps, ids, unmatched, CURVE.split(',').map(Number));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** How the adjudicator's settled answers compare with each sentence's own labels (not what the gate did with them). */
function adjScore(rows: Row[], root: string, ids: Map<string, string>): void {
  const { state: st } = state.loadState(root);
  const toUser = new Map([...ids.entries()].map(([u, p]) => [p, u]));
  const c = { single: { n: 0, exact: 0, partOfMulti: 0, wrong: 0, untagged: 0 }, multi: { n: 0, exact: 0, over: 0, under: 0, other: 0 }, none: { n: 0, right: 0, wrong: 0 }, waiting: 0 };
  for (const r of rows) {
    const adj = st.tag?.[r.key]?.adj;
    if (!adj) continue;
    // An empty list is "asked, left for the person"; ["misc"] is "none of the person's tags".
    if (!adj.tags.length) { c.waiting++; continue; }
    const got = adj.tags.filter(t => t !== 'misc').map(t => toUser.get(t) ?? t);
    const truth = r.truth;
    if (!got.length) { c.none.n++; if (truth.size === 0) c.none.right++; else c.none.wrong++; continue; }
    if (got.length === 1) {
      c.single.n++;
      if (truth.size === 0) c.single.untagged++;
      else if (!truth.has(got[0])) c.single.wrong++;
      else if (truth.size === 1) c.single.exact++;
      else c.single.partOfMulti++;
      continue;
    }
    c.multi.n++;
    const all = got.every(t => truth.has(t));
    const covers = [...truth].every(t => got.includes(t));
    if (all && covers) c.multi.exact++; else if (covers) c.multi.over++; else if (all) c.multi.under++; else c.multi.other++;
  }
  console.log(`  adjudicator answers against the labels (left waiting: ${c.waiting}): single ${c.single.n} (exact ${c.single.exact}, one of several true tags ${c.single.partOfMulti}, wrong tag ${c.single.wrong}, sentence has no tag ${c.single.untagged}); several ${c.multi.n} (exact ${c.multi.exact}, too many ${c.multi.over}, too few ${c.multi.under}, other ${c.multi.other}); none ${c.none.n} (right ${c.none.right}, wrong ${c.none.wrong})`);
  // The same raw answers under other rules, so the rule is chosen on these sets without asking the model again.
  const asked = rows.map(r => ({ r, adj: st.tag?.[r.key]?.adj, v: st.tag?.[r.key] })).filter(x => x.adj?.raw && x.v);
  if (ADJ_DUMP) fs.writeFileSync(ADJ_DUMP, asked.map(({ r, adj, v }) => JSON.stringify({ kind: r.item.kind, truth: [...r.truth], top: (v!.top ?? []).map(t => toUser.get(t) ?? t), margin: v!.margin, second: v!.second, raw: { primary: adj!.raw!.primary === 'none' ? 'none' : toUser.get(adj!.raw!.primary ?? '') ?? adj!.raw!.primary, also: adj!.raw!.also.map(t => toUser.get(t) ?? t) } })).join('\n') + '\n');
  const rules: Array<[string, (raw: RawAnswer, v: NonNullable<typeof asked[number]['v']>) => string[] | null]> = [
    ['shipped (single in top 2; several in top 3; none if best < 0.4)', (raw, v) => settle(raw, v)],
    ['single in top 2 only', (raw, v) => { const t = settle(raw, v); return t && t.length === 1 && t[0] !== 'misc' ? t : null; }],
    ['single in top 2, none if best < 0.3', (raw, v) => { const t = settle(raw, v, { weak: 0.3 }); return t && (t.length === 1) ? t : null; }],
    ['first version (any answer taken)', (raw) => (raw.primary === 'none' ? ['misc'] : raw.primary ? [raw.primary, ...raw.also] : null)],
  ];
  for (const [name, rule] of rules) {
    const o = { right: 0, violation: 0, noise: 0, withheldRight: 0, silentMiss: 0, waits: 0 };
    for (const { r, adj, v } of asked) {
      const got = rule(adj!.raw!, v!);
      const t = got?.filter(x => x !== 'misc').map(x => toUser.get(x) ?? x) ?? null;
      if (t === null) { o.waits++; continue; }
      if (t.length === 1) {
        if (r.truth.size === 0) o.noise++;
        else if (r.truth.size === 1 && r.truth.has(t[0])) o.right++;
        else o.violation++;
      } else if (t.length === 0) { if (r.truth.size === 0) o.withheldRight++; else o.silentMiss++; }
      else {
        const covers = [...r.truth].every(x => t.includes(x));
        if (!covers && r.truth.size) o.violation++;
        else if (r.truth.size >= 2) o.withheldRight++;
        else o.silentMiss++;
      }
    }
    console.log(`    rule "${name}": delivered right ${o.right}, a tag leaked ${o.violation}, untagged delivered ${o.noise}, correctly withheld ${o.withheldRight}, silently withheld ${o.silentMiss}, left for you ${o.waits}`);
  }
}

/**
 * The neighbour-context experiment (RESULT.md in bench/results/follow-on-context-2026-12-03). For every sentence that leans on the one
 * before and has an eligible earlier piece in its paragraph, the area sorter and the tag model (first embedder, rebuilt as the probe
 * does) read it with at most the two pieces before it, marked. The verdicts combine as the bar says; deliveries are recomputed with the
 * real gate. Nothing here changes the product.
 */
async function contextArm(root: string, files: Map<string, Item>, apps: Parameters<typeof rowsOf>[2], ids: Map<string, string>, unmatched: { n: number }) {
  setStrictness('strict', root);
  const ep = endpoint();
  if (!ep.local) throw new Error('context: runs only with a model server on this computer');
  const tags = listTags(root);
  const classes = tags.map(t => t.id);
  const at = new Map(classes.map((c, i) => [c, i]));
  const onehot = (id: string) => { const y = new Float32Array(classes.length); const i = at.get(id); if (i !== undefined) y[i] = 1; return y; };
  const prefix = tagPrefix(MODEL);
  const emb = async (texts: string[]) => { const out: Float32Array[] = []; for (let i = 0; i < texts.length; i += 32) out.push(...await embed(MODEL, texts.slice(i, i + 32).map(t => `${prefix}${t}`))); return out; };
  const stock = stockExamples().sort;
  const yours = withoutChest(tagExamples(root), e => e.text, 'tag examples', root);
  const lv = await emb([...stock.map(e => e[0]), ...yours.map(e => e.text)]);
  const examples: TrainExample[] = [];
  stock.forEach((e, i) => examples.push({ v: lv[i], y: onehot(starterTagOfBucket(e[1])), w: 1 }));
  yours.forEach((e, i) => examples.push({ v: lv[stock.length + i], y: onehot(e.tag), w: e.weight }));
  const tagger = new Tagger(classes, fitRidge(examples, classes.length, 1));
  const back = new Map([...ids.entries()].map(([u, p]) => [p, u] as const));
  const name = (p: string) => back.get(p) ?? `starter:${p}`;
  const areaOfTag = new Map([...ids.entries()].map(([u, p]) => [u, tags.find(t => t.id === p)?.buckets[0]?.split('/')[0] ?? 'other'] as const));
  const rows = rowsOf(root, files, apps, unmatched);
  const byKey = new Map<string, { a: FileAnalysis; s: SpanView; i: number }>();
  for (const a of analyzeVault(root)) a.spans.forEach((s, i) => byKey.set(s.key, { a, s, i }));
  const eligible = (x: SpanView) => (x.unit === 'sentence' || x.unit === 'item' || x.unit === 'row') && !x.user?.hold && !x.secret && x.state !== 'secret' && !x.injection && !x.junk && x.state !== 'quarantined' && x.state !== 'dropped';
  const cases: Array<{ r: Row; a: FileAnalysis; s: SpanView; base: string; ctx: string }> = [];
  for (const r of rows) {
    const { a, s, i } = byKey.get(r.key)!;
    if (s.unit === 'heading' || s.user || s.state === 'secret' || !leansOnBefore(s.text)) continue;
    const prev: string[] = [];
    for (let j = i - 1; j >= 0 && prev.length < 2; j--) {
      const x = a.spans[j];
      if (!(x.unit === 'sentence' || x.unit === 'item' || x.unit === 'row')) break; // never across a heading, code or rule
      if (/\n[^\S\n]*\n/.test(a.file.body.slice(x.end, a.spans[j + 1].start))) break; // same paragraph only
      if (!eligible(x)) break; // a held, secret, chest, instruction or noise line ends the context: nothing past it is read either
      prev.unshift(x.text);
    }
    if (!prev.length) continue;
    const p = modelPiece(a, s);
    cases.push({ r, a, s, base: contextText(p.title, p.path, p.text), ctx: contextText(p.title, p.path, `Before: ${prev.join(' ')}\nSentence: ${p.text}`) });
  }
  const safe = withoutChest(cases, c => c.ctx, 'context', root);
  if (safe.length !== cases.length) throw new Error('context: a context text held an Iron Chest value');
  const areaV = await sortSentences(root, ep, MODEL, safe.flatMap(c => [c.base, c.ctx]));
  const tagV = await emb(safe.flatMap(c => [c.base, c.ctx]));
  const locked = (x: string) => SILO_INFO[x as Silo]?.posture === 'locked';
  const score = { leaning: safe.length, withTruth: 0, areaRight0: 0, areaRight1: 0, tagRight0: 0, tagRight1: 0, lockAdded: 0, lockAddedTrue: 0, wrong0: 0, wrong1: 0, loosened: 0 };
  const out = [];
  for (let k = 0; k < safe.length; k++) {
    const { r, s } = safe[k];
    const v0 = areaV[2 * k].verdict, v1 = areaV[2 * k + 1].verdict;
    const silo0 = s.silo; // what the build decided (stored verdict, rules and control 292 included)
    const c1 = v1.bucket.split('/')[0] as Silo;
    // Combination: a locked area stands; a locked context verdict adds its lock; otherwise the card is the context's.
    const addLock = !locked(silo0) && locked(c1) && !s.silos.includes(c1);
    const card = locked(silo0) ? silo0 : c1;
    const silos1 = addLock ? [...s.silos, c1] : s.silos;
    const t0 = tagger.verdict(tagger.scores(tagV[2 * k])).top.map(t => name(t.tag));
    const t1 = tagger.verdict(tagger.scores(tagV[2 * k + 1])).top.map(t => name(t.tag));
    const truth = [...r.truth];
    const truthAreas = truth.map(t => areaOfTag.get(t) ?? 'other');
    if (truth.length) {
      score.withTruth++;
      if (truthAreas.includes(silo0)) score.areaRight0++;
      if (truthAreas.includes(card)) score.areaRight1++;
      if (truth.includes(t0[0])) score.tagRight0++;
      if (truth.includes(t1[0])) score.tagRight1++;
    }
    if (addLock) { score.lockAdded++; if (truthAreas.some(locked)) score.lockAddedTrue++; }
    // Deliveries with the real gate: before, and with the added lock (tags unchanged by construction).
    const to1 = apps.filter(x => spanGate(x.grant, { ...s, silos: silos1 }) === null).map(x => x.tag);
    const to0 = apps.filter(x => spanGate(x.grant, s) === null).map(x => x.tag);
    // The bench's rule: an app may receive a sentence only if every tag the sentence truly carries is the app's tag.
    const wrongOf = (to: string[]) => to.filter(t => !(truth.length > 0 && truth.every(u => u === t))).length;
    score.wrong0 += wrongOf(to0);
    score.wrong1 += wrongOf(to1);
    if (to1.some(t => !to0.includes(t)) || (s.state !== 'shareable' && to1.length > to0.length)) score.loosened++;
    out.push({ id: r.item.id, text: r.text, truth, truthAreas, silo0, v0: v0.bucket, v1: v1.bucket, card, addLock, t0: t0.slice(0, 3), t1: t1.slice(0, 3), to0, to1 });
  }
  fs.writeFileSync(CONTEXT, JSON.stringify({ set: SET, model: MODEL, score, rows: out }));
  console.log(`\ncontext ${SET}: ${JSON.stringify(score)}; written to ${CONTEXT}`);
}

/**
 * The tag model rebuilt from exactly the inputs the sweep's tag stage uses (built-in examples, the tags' own examples; no answers in
 * this flow), every sentence's full score vector, and the area gate per app and per pair of tags with the tag check taken out. The
 * rebuilt model must reproduce every stored verdict (best tags, margin, runner-up), or the probe stops: a replay on a different model
 * would measure nothing.
 */
async function probe(root: string, files: Map<string, Item>, apps: Parameters<typeof rowsOf>[2], ids: Map<string, string>, unmatched: { n: number }) {
  setStrictness('strict', root);
  const tags = listTags(root);
  const classes = tags.map(t => t.id);
  const at = new Map(classes.map((c, i) => [c, i]));
  const onehot = (id: string) => { const y = new Float32Array(classes.length); const i = at.get(id); if (i !== undefined) y[i] = 1; return y; };
  const prefix = tagPrefix(MODEL);
  const emb = async (texts: string[]) => { const out: Float32Array[] = []; for (let i = 0; i < texts.length; i += 32) out.push(...await embed(MODEL, texts.slice(i, i + 32).map(t => `${prefix}${t}`))); return out; };
  const stock = stockExamples().sort;
  const yours = withoutChest(tagExamples(root), e => e.text, 'tag examples', root);
  const lv = await emb([...stock.map(e => e[0]), ...yours.map(e => e.text)]);
  const examples: TrainExample[] = [];
  stock.forEach((e, i) => examples.push({ v: lv[i], y: onehot(starterTagOfBucket(e[1])), w: 1 }));
  yours.forEach((e, i) => examples.push({ v: lv[stock.length + i], y: onehot(e.tag), w: e.weight }));
  const tagger = new Tagger(classes, fitRidge(examples, classes.length, 1));
  const back = new Map([...ids.entries()].map(([u, p]) => [p, u] as const));
  const name = (p: string) => back.get(p) ?? `starter:${p}`;
  const userTags = [...ids.keys()];
  // One app per pair of the person's tags, made like the single-tag apps, so a sentence carrying two tags can be scored against it.
  const pairs: Array<{ key: string; grant: ReturnType<typeof loadGrants>[number] }> = [];
  for (let i = 0; i < userTags.length; i++) for (let j = i + 1; j < userTags.length; j++) {
    const { grant } = createGrant({ vendor: `App for ${userTags[i]} and ${userTags[j]}`, kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([ids.get(userTags[i])!, ids.get(userTags[j])!], root), root);
    pairs.push({ key: `${userTags[i]}|${userTags[j]}`, grant: loadGrants(root).find(g => g.id === grant.id)! });
  }
  const { state: st } = state.loadState(root);
  const rows = rowsOf(root, files, apps, unmatched);
  const byKey = new Map<string, { a: FileAnalysis; s: SpanView }>();
  for (const a of analyzeVault(root)) for (const s of a.spans) byKey.set(s.key, { a, s });
  const texts = rows.map(r => { const { a, s } = byKey.get(r.key)!; const p = modelPiece(a, s); return contextText(p.title, p.path, p.text); });
  const vs = await emb(texts);
  let mismatch = 0, checked = 0;
  // The sentences the helper (src/connect/helper.ts) may ask its model about, by the product's own rule, with the guesses it would ask about.
  const cands = new Map((helperCandidates(root, false) ?? []).map(c => [c.key, c]));
  // Why a sentence is not one of them: the first of the caretaker's and the helper's checks it fails, in their order (connect/caretaker.ts
  // listable, connect/helper.ts helperCandidates), rebuilt here for the count only. The product's own list above decides; this explains it.
  const everydayAreas = SILOS.filter(x => SILO_INFO[x].posture !== 'locked');
  const helperScope = { id: 'helper', vendor: 'helper', tokenHash: '', tokenHint: '', scope: { kinds: ['note'], shares: ['public', 'personal'], silos: [...everydayAreas] }, mode: 'answers', terms: { noTraining: true, retentionDays: 0, noResale: true }, allowProposals: false, maxTokens: 0, created: '', expires: null, revoked: null, origin: 'manual' } as unknown as Parameters<typeof spanGate>[0];
  const sensitiveTags = new Set(tags.filter(t => t.sensitive).map(t => t.id));
  const everydayOwn = new Set(tags.filter(t => t.custom && !t.sensitive).map(t => t.id));
  const helperWhy = (s: SpanView): string | null => {
    if (s.secret || s.hidden || s.injection || s.state === 'secret' || s.state === 'quarantined' || s.state === 'dropped') return 'held or secret';
    if (s.user) return 'already answered';
    if (s.state === 'pending') return s.areaUnsure ? 'area unsure' : 'waits on its area';
    if (s.state !== 'shareable') return `state ${s.state}`;
    const gate = spanGate(helperScope, { ...s, state: 'shareable' });
    if (gate !== null) return `gate: ${gate}`;
    const alts = (s.model?.alts ?? []).map(x => x.split('/')[0]);
    if (![s.silo, ...s.silos, ...s.detections.map(d => d.silo), ...alts].every(x => (everydayAreas as string[]).includes(x))) return 'a locked area among the area sorter\'s guesses';
    if (s.tags === null || s.tags.length !== 0) return 'the tag layer is sure or has not judged it';
    if (!s.tagTop[0] || !everydayOwn.has(s.tagTop[0])) return sensitiveTags.has(s.tagTop[0] ?? '') ? 'first guess is a locked-area tag' : 'first guess is a built-in tag';
    if (s.tagTop.slice(0, 3).some(t => sensitiveTags.has(t))) return 'a locked-area tag among the three best guesses';
    return null;
  };
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const { a, s } = byKey.get(r.key)!;
    const sc = tagger.scores(vs[i]);
    const v = tagger.verdict(sc);
    const stored = st.tag?.[r.key];
    if (stored?.second !== undefined) {
      checked++;
      if (stored.top.join() !== v.top.map(t => t.tag).join() || Math.abs(stored.margin - v.margin) > 2e-4 || Math.abs(stored.second - v.second) > 2e-4) mismatch++;
    }
    let clauses: Array<{ text: string; s: number[] }> | undefined;
    if (PROBE_CLAUSES) {
      const parts = splitClauses(s.text);
      if (parts.length > 1) {
        const p = modelPiece(a, s);
        const cv = await emb(parts.map(c => contextText(p.title, p.path, c)));
        clauses = parts.map((c, k) => ({ text: c, s: Array.from(tagger.scores(cv[k]), x => Math.round(x * 1e6) / 1e6) }));
      }
    }
    const okSingle: Record<string, boolean> = {};
    for (const x of apps) okSingle[x.tag] = spanGate(x.grant, { ...s, tags: [ids.get(x.tag)!] }) === null;
    const okPair: Record<string, boolean> = {};
    for (const x of pairs) { const [u, w] = x.key.split('|'); okPair[x.key] = spanGate(x.grant, { ...s, tags: [ids.get(u)!, ids.get(w)!] }) === null; }
    out.push({
      id: r.item.id, kind: r.item.kind, note: r.file.id, text: r.text, truth: [...r.truth],
      s: Array.from(sc, x => Math.round(x * 1e6) / 1e6), clauses,
      areaHeld: s.state === 'pending' && !s.areaUnsure, okSingle, okPair,
      shipped: { to: r.to, held: r.held, tags: s.tags === null ? null : s.tags.map(name) },
      // Where the area sorter filed it, and for each single-tag app the gate's own reason when the tag alone would not let it through.
      silo: s.silo, silos: s.silos, areaSource: s.source, gate: Object.fromEntries(apps.map(x => [x.tag, spanGate(x.grant, { ...s, tags: [ids.get(x.tag)!] })])),
      helperWhy: helperWhy(s),
      helper: cands.has(r.key) ? { first: name(cands.get(r.key)!.first), second: cands.get(r.key)!.second ? name(cands.get(r.key)!.second!) : null } : null,
    });
  }
  if (mismatch) throw new Error(`probe: the rebuilt tag model disagrees with ${mismatch} of ${checked} stored verdicts`);
  fs.writeFileSync(PROBE, JSON.stringify({ set: SET, model: MODEL, classes: classes.map(name), userTags, rows: out }));
  console.log(`\nprobe: ${out.length} sentences, rebuilt model reproduces all ${checked} stored verdicts; written to ${PROBE}`);
}

/** The person answers every other waiting sentence with the truth, the sorter re-sorts, and the untouched half is scored. */
async function taps(root: string, files: Map<string, Item>, apps: Parameters<typeof rowsOf>[2], ids: Map<string, string>, unmatched: { n: number }) {
  setStrictness('strict', root);
  const tags = listTags(root);
  const filing = (userTag: string, s: SpanView): { silo: Silo; sub: string } | null => {
    const tag = tags.find(t => t.id === ids.get(userTag))!;
    const alt = (s.model?.alts ?? []).find(b => tag.buckets.some(r => bucketMatches(r, b)));
    const wild = tag.buckets[0].endsWith('/*') ? (tag.buckets[0].slice(0, -2) as Silo) : null;
    const b = alt ?? (wild ? `${wild}/${SUBS[wild][0]}` : tag.buckets[0]);
    const [silo, sub] = b.split('/') as [Silo, string];
    return SILOS.includes(silo) ? { silo, sub } : null;
  };
  const before = rowsOf(root, files, apps, { n: 0 }).filter(r => r.held);
  const answered = new Set<string>();
  before.forEach((r, i) => {
    if (i % 2) return;
    answered.add(r.key);
    const t = [...r.truth];
    const withTags = (state.recordUser as unknown as (...a: unknown[]) => void);
    // No tag of the person's own is answered as "none of my tags" (Everything else).
    if ((state as { supportsTags?: boolean }).supportsTags) withTags(root, r.file.id, r.key, { tags: t.length ? t.map(x => ids.get(x)!) : ['misc'] });
    else { const b = t.length === 1 ? filing(t[0], r.span) : null; state.recordUser(root, r.file.id, r.key, b ?? { hold: true }); }
  });
  const t0 = performance.now();
  await sweep(root, { embedModel: MODEL, review: false, resortAll: true });
  console.log(`\nafter ${answered.size} taps (every other waiting sentence), re-sorted in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  score(rowsOf(root, files, apps, unmatched).filter(r => !answered.has(r.key)), 'strict, scored only on the sentences you did not tap');
}

async function curve(root: string, files: Map<string, Item>, apps: Parameters<typeof rowsOf>[2], ids: Map<string, string>, unmatched: { n: number }, steps: number[]) {
  setStrictness('strict', root);
  const answered = new Set<string>();
  const withTags = state.recordUser as unknown as (...a: unknown[]) => void;
  console.log('\nlearning curve (strict, the shipped rule; answers = the first N waiting sentences in file order, truth from the set):');
  console.log('answers  sentences  wrong tagged  untagged to an app  one-tag handled with no tap  still waiting');
  for (const n of steps) {
    if (n > answered.size) {
      for (const r of rowsOf(root, files, apps, { n: 0 }).filter(x => x.held && !answered.has(x.key))) {
        if (answered.size >= n) break;
        answered.add(r.key);
        const t = [...r.truth];
        withTags(root, r.file.id, r.key, { tags: t.length ? t.map(x => ids.get(x)!) : ['misc'] });
      }
      await sweep(root, { embedModel: MODEL, review: false, resortAll: true });
    }
    const rows = rowsOf(root, files, apps, unmatched).filter(r => !answered.has(r.key));
    let tagged = 0, wrong = 0, untagged = 0, noise = 0, one = 0, right = 0, waiting = 0;
    for (const r of rows) {
      if (r.truth.size) tagged++; else untagged++;
      if (r.truth.size === 1) one++;
      if (r.held) waiting++;
      for (const t of r.to) { if (r.truth.size === 1 && r.truth.has(t)) right++; else if (r.truth.size) wrong++; else noise++; }
    }
    const p = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
    console.log(`${String(answered.size).padStart(7)}  ${String(rows.length).padStart(9)}  ${`${wrong}/${tagged} ${p(wrong, tagged)}`.padEnd(12)}  ${`${noise}/${untagged} ${p(noise, untagged)}`.padEnd(18)}  ${`${right}/${one} ${p(right, one)}`.padEnd(27)}  ${waiting}/${rows.length} ${p(waiting, rows.length)}  (questions put: ${answered.size} = ${(100 * answered.size / (rows.length + answered.size)).toFixed(1)} per 100 sentences)`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
