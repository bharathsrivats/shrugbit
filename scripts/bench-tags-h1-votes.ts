/**
 * The language model's vote for every development sentence (v4 to v8), asked ONCE and cached outside the repository, for the
 * third-voter replay of bench/sets/README-v9-armH1.md. The prompt, schema and parser are the ones fixed in that file (scripts/bench-tags-h1-lib.ts);
 * the call is the product's `chat` helper on the local endpoint. Resumes from the cache: a sentence already voted is not asked
 * again. One request at a time.
 *
 *   npx tsx scripts/bench-tags-h1-votes.ts --cache ../tmp/h1
 *
 * The sets are named here one by one; no other set is read. Sentence texts come from the probe files the evidence fixture
 * names, checked by SHA-256.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { chat } from '../src/understand/ollama.js';
import { VOTE_MODEL, VOTE_SYSTEM, voteSchema, voteUser, parseVote, type VoteTag } from './bench-tags-h1-lib.js';
import { TAG_THRESHOLDS, isSure } from '../src/sentinel/tagger.js';
import { askOrder } from './bench-tags-h1.js';
import { fileURLToPath } from 'node:url';

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const sureIdx = (sc: number[]) => { const o = sc.map((_, i) => i).sort((a, b) => sc[b] - sc[a]); return isSure(r4(sc[o[0]] - sc[o[1]]), r4(sc[o[1]]), TAG_THRESHOLDS.strict) ? o[0] : null; };
/** Order of asking, from the embedders' stored evidence only: 0 = exactly one embedder sure (the vote matters to every variant), 1 = both sure, 2 = the rest. */
const priority = (r: { s: number[]; s2: number[]; judged: boolean }) => { if (!r.judged) return 2; const a = sureIdx(r.s), b = sureIdx(r.s2); return (a === null) !== (b === null) ? 0 : a !== null ? 1 : 2; };

const SETS = ['v4', 'v5', 'v6', 'v7', 'v8'] as const;
const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.resolve(arg('--cache', path.join(ROOT, '..', 'tmp', 'h1')));
const PROBES = path.resolve(arg('--probes', path.join(ROOT, '..', 'tmp', 'ws12')));
const LIMIT = Number(arg('--limit', '0'));
const CONCURRENCY = Math.max(1, Number(arg('--concurrency', '1')));

export async function tagsOf(set: string): Promise<VoteTag[]> {
  const m = await import(`./bench-tags-${set}.js`) as Record<string, unknown>;
  const key = Object.keys(m).find(k => /^USER_TAGS_V\d$/.test(k));
  if (!key) throw new Error(`${set}: no USER_TAGS export`);
  return (m[key] as Array<{ id: string; name: string; description: string }>).map(t => ({ id: t.id, name: t.name, description: t.description }));
}

async function main() {
  fs.mkdirSync(CACHE, { recursive: true });
  const ev = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'tag-pair-evidence-2026-11-14.json.gz'))).toString('utf8')) as { sources: Record<string, string>; sets: Record<string, { userTags: string[]; rows: Array<{ id: string; s: number[]; s2: number[]; judged: boolean }> }> };
  const t0 = Date.now();
  let asked = 0, retries = 0;
  const ctx: Record<string, { tags: VoteTag[]; text: string[]; out: string; done: Set<number> }> = {};
  for (const set of SETS) {
    const file = `probe-shipped-${set}.json`;
    const buf = fs.readFileSync(path.join(PROBES, file));
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (sha !== ev.sources[file]) throw new Error(`${file}: SHA-256 ${sha} is not the fixture's ${ev.sources[file]}`);
    const probe = JSON.parse(buf.toString('utf8')) as { rows: Array<{ id: string; text: string }> };
    // Rows are sentences; several sentences of one note share the note's id, so a sentence is its row index (the probe and the
    // fixture list the same rows in the same order, checked here).
    if (probe.rows.length !== ev.sets[set].rows.length || probe.rows.some((r, i) => r.id !== ev.sets[set].rows[i].id)) throw new Error(`${set}: the probe rows and the fixture rows differ`);
    const text = probe.rows.map(r => r.text);
    const tags = await tagsOf(set);
    if (tags.map(t => t.id).join() !== ev.sets[set].userTags.join()) throw new Error(`${set}: the tag list differs from the evidence's userTags`);
    const out = path.join(CACHE, `votes-${set}.jsonl`);
    const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as { i: number; error?: string }).filter(v => !v.error).map(v => v.i) : []);
    ctx[set] = { tags, text, out, done };
  }
  // The work list in order of priority; CONCURRENCY requests in flight at most (the model server serves a few at once).
  const work: Array<{ p: number; set: string; i: number; id: string }> = [];
  const orderOf = new Map<string, number>();
  for (const set of SETS) for (const [i, r] of ev.sets[set].rows.entries()) { const o = askOrder(set, r as never); if ((o <= 1) !== (priority(r) === 0) || (o === 2) !== (priority(r) === 1)) throw new Error(`${set}:${i}: the two orderings disagree`); orderOf.set(`${set}:${i}`, o); }
  for (const p of [0, 1, 2, 3]) for (const set of SETS) for (const [i, r] of ev.sets[set].rows.entries()) if (orderOf.get(`${set}:${i}`) === p && !ctx[set].done.has(i)) work.push({ p, set, i, id: r.id });
  const todo = LIMIT ? work.slice(0, LIMIT) : work;
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const { p, set, i, id } = todo[next++];
      const { tags, text, out } = ctx[set];
      const s = text[i];
      if (typeof s !== 'string') throw new Error(`${set}:${id}: no text in the probe`);
      // A call that errs or times out (60 s, mostly time spent queued behind other work on a shared machine) is tried up to
      // three times in all; after that it is recorded as no vote. A sentence recorded as an error is asked again on a resumed run.
      let rec: Record<string, unknown> = {};
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const res = await chat(VOTE_MODEL, [{ role: 'system', content: VOTE_SYSTEM }, { role: 'user', content: voteUser(tags, s) }], { schema: voteSchema(tags), numPredict: 24, timeoutMs: 60_000 });
          rec = { i, id, raw: res.content, vote: parseVote(res.content, tags), ms: res.ms, attempt };
          break;
        } catch (e) {
          rec = { i, id, raw: null, vote: null, error: String((e as Error).message ?? e).slice(0, 200), attempt };
          retries++;
        }
      }
      fs.appendFileSync(out, JSON.stringify(rec) + '\n');
      asked++;
      if (asked % 50 === 0) console.log(`${new Date().toISOString()} priority ${p} ${set} asked ${asked} of ${todo.length} in ${Math.round((Date.now() - t0) / 1000)} s`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`retries after an error or timeout: ${retries}`);
  console.log(`asked ${asked} sentences in ${Math.round((Date.now() - t0) / 1000)} s; cache ${CACHE}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main().catch(e => { console.error(e); process.exit(1); });
