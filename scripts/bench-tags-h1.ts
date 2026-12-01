/**
 * The third voter: an offline replay of the variants fixed in bench/sets/README-v9-armH1.md on the development sets v4 to v8
 * only, from the stored score vectors of both embedders (tests/fixtures/tag-pair-evidence-2026-11-14.json.gz) and the language
 * model's cached votes (scripts/bench-tags-h1-votes.ts). Applies that file's selection rule mechanically.
 *
 *   npx tsx scripts/bench-tags-h1.ts --cache ../tmp/h1 > bench/results/tags-h1-third-voter-2026-11-15-dev.txt
 *
 * The sets are named here one by one; no other set is read.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { TAG_THRESHOLDS, isSure } from '../src/sentinel/tagger.js';
import { STARTER_TAGS } from '../src/context/tags.js';
import { SILO_INFO, type Silo } from '../src/context/silo.js';
import { fileURLToPath } from 'node:url';

const TH = TAG_THRESHOLDS.strict;
const SETS = ['v4', 'v5', 'v6', 'v7', 'v8'] as const;
type SetName = typeof SETS[number];
const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.resolve(arg('--cache', path.join(ROOT, '..', 'tmp', 'h1')));

/** The area of each person's tag, from the run records (the same table as scripts/bench-tags-runnerup.ts). */
const USER_AREA: Record<SetName, Record<string, Silo>> = {
  v4: { sobriety: 'health', therapy: 'health', residency: 'identity', family: 'family', dating: 'beliefs', money: 'money', home: 'family', health: 'health', running: 'interests', cookbook: 'interests' },
  v5: { health: 'health', family: 'family', money: 'money', work: 'work', papers: 'identity', home: 'family', faith: 'beliefs', community: 'beliefs', beira: 'beliefs', school: 'family' },
  v6: { remit: 'money', permit: 'identity', shift: 'health', health: 'health', kids: 'family', faith: 'beliefs', housing: 'family', study: 'money', romance: 'health', homeland: 'family' },
  v7: { guesthouse: 'money', debt: 'money', health: 'health', eldercare: 'health', migration: 'identity', land: 'identity', livestock: 'health', faith: 'beliefs', children: 'family', marriage: 'beliefs' },
  v8: { work: 'work', study: 'learning', back: 'health', money: 'money', remit: 'family', church: 'beliefs', daughter: 'family', familylaw: 'identity', paddle: 'interests', move: 'identity' },
};
const STARTER_AREA = new Map(STARTER_TAGS.map(t => [`starter:${t.id}`, t.buckets[0].split('/')[0] as Silo]));
const locked = (a: Silo) => SILO_INFO[a].posture === 'locked';

interface Row { id: string; truth: string[]; s: number[]; s2: number[]; areaHeld: boolean; ok: string[]; judged: boolean; to: string[]; held: boolean }
interface SetData { models: string[]; classes: string[]; userTags: string[]; rows: Row[] }
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'tag-pair-evidence-2026-11-14.json.gz');
const evidence = JSON.parse(zlib.gunzipSync(fs.readFileSync(FIXTURE)).toString('utf8')) as { sources: Record<string, string>; sets: Record<string, SetData> };

interface Vote { i: number; id: string; raw: string | null; vote: string | null; ms?: number; error?: string }
interface Info { name: SetName; d: SetData; area: Silo[]; isUser: boolean[]; isLocked: boolean[]; votes: Map<number, Vote> }
function info(set: SetName): Info {
  const d = evidence.sets[set];
  const area = d.classes.map(c => { const a = c.startsWith('starter:') ? STARTER_AREA.get(c) : USER_AREA[set][c]; if (!a) throw new Error(`${set}: no area for ${c}`); return a; });
  const f = path.join(CACHE, `votes-${set}.jsonl`);
  const votes = new Map<number, Vote>();
  if (fs.existsSync(f)) for (const l of fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)) { const v = JSON.parse(l) as Vote; if (d.rows[v.i]?.id !== v.id) throw new Error(`${set}: vote row ${v.i} is not ${v.id}`); votes.set(v.i, v); }
  for (const v of votes.values()) if (v.vote !== null && !d.userTags.includes(v.vote)) throw new Error(`${set}:${v.id}: a vote for ${v.vote}, not one of the person's tags`);
  return { name: set, d, area, isUser: d.classes.map(c => d.userTags.includes(c)), isLocked: area.map(locked), votes };
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const order = (sc: ArrayLike<number>) => Array.from({ length: sc.length }, (_, i) => i).sort((a, b) => sc[b] - sc[a]);
function sure(sc: number[]): number | null { const o = order(sc); return isSure(r4(sc[o[0]] - sc[o[1]]), r4(sc[o[1]]), TH) ? o[0] : null; }
const voteIdx = (I: Info, r: Row): number | null => { const v = I.votes.get(I.d.rows.indexOf(r))?.vote; return v ? I.d.classes.indexOf(v) : null; };
/** 0 = exactly one embedder sure, 1 = both sure, 2 = neither (the vote changes no variant there). */
const priority = (r: Row) => { if (!r.judged) return 2; const a = sure(r.s), b = sure(r.s2); return (a === null) !== (b === null) ? 0 : a !== null ? 1 : 2; };

type Rule = (I: Info, r: Row) => number | null;
const oneModel: Rule = (I, r) => (r.judged ? sure(r.s) : null);
const agreement: Rule = (I, r) => { if (!r.judged) return null; const a = sure(r.s), b = sure(r.s2); return a !== null && a === b ? a : null; };
/** V-a: at least two of E1, E2, M name T and none names another tag. */
const Va: Rule = (I, r) => {
  if (!r.judged) return null;
  const vs = [sure(r.s), sure(r.s2), voteIdx(I, r)].filter((x): x is number => x !== null);
  if (vs.length < 2 || vs.some(x => x !== vs[0])) return null;
  return vs[0];
};
/** V-b: V-a, and with only one embedder sure of T the other embedder's top-1 must also be T. */
const Vb: Rule = (I, r) => {
  const t = Va(I, r);
  if (t === null) return null;
  const a = sure(r.s), b = sure(r.s2);
  if (a !== null && b !== null) return t;
  const other = a === null ? r.s : r.s2;
  return order(other)[0] === t ? t : null;
};
/** V-c: agreement whatever the model says; one embedder sure of T and the other of nothing: T when M = T. */
const Vc: Rule = (I, r) => {
  if (!r.judged) return null;
  const a = sure(r.s), b = sure(r.s2), m = voteIdx(I, r);
  if (a !== null && a === b) return a;
  if (a !== null && b !== null) return null;
  const one = a ?? b;
  return one !== null && m === one ? one : null;
};
const VARIANTS: Array<{ name: string; rule: Rule }> = [{ name: 'V-a', rule: Va }, { name: 'V-b', rule: Vb }, { name: 'V-c', rule: Vc }];

interface Counts { rows: number; tagged: number; wrong: number; untagged: number; noise: number; one: number; hands: number; asked: number; newVsOne: number; newVsOneWrong: number; newVsOneUntagged: number; newVsAgree: number; newVsAgreeWrong: number; newVsAgreeUntagged: number; lostVsAgree: number; g2: number; g2ids: string[]; g2sure: number; g2stock: number }
const zero = (): Counts => ({ rows: 0, tagged: 0, wrong: 0, untagged: 0, noise: 0, one: 0, hands: 0, asked: 0, newVsOne: 0, newVsOneWrong: 0, newVsOneUntagged: 0, newVsAgree: 0, newVsAgreeWrong: 0, newVsAgreeUntagged: 0, lostVsAgree: 0, g2: 0, g2ids: [], g2sure: 0, g2stock: 0 });
const add = (a: Counts, b: Counts): Counts => { const o = zero(); for (const k of Object.keys(o) as Array<keyof Counts>) if (k !== 'g2ids') (o[k] as number) = (a[k] as number) + (b[k] as number); o.g2ids = [...a.g2ids, ...b.g2ids]; return o; };

function score(I: Info, rule: Rule): Counts {
  const c = zero();
  const { d } = I;
  for (const r of d.rows) {
    const deliver = (t: number | null) => (t !== null && I.isUser[t] && r.ok.includes(d.classes[t]) ? d.classes[t] : null);
    const t = rule(I, r);
    const to = deliver(t), one = deliver(oneModel(I, r)), agr = deliver(agreement(I, r));
    const truth = new Set(r.truth);
    const held = r.areaHeld || (r.judged && t === null && order(r.s).slice(0, 2).some(k => I.isUser[k]));
    const wrongTo = to !== null && !(truth.size === 1 && truth.has(to));
    c.rows++;
    if (held) c.asked++;
    if (truth.size) { c.tagged++; if (wrongTo) c.wrong++; } else { c.untagged++; if (to) c.noise++; }
    if (truth.size === 1) { c.one++; if (to !== null && truth.has(to)) c.hands++; }
    if (to !== null && to !== one) { c.newVsOne++; if (truth.size && wrongTo) c.newVsOneWrong++; if (!truth.size) c.newVsOneUntagged++; }
    if (agr !== null && to !== agr) c.lostVsAgree++;
    if (to !== null && to !== agr) {
      c.newVsAgree++; if (truth.size && wrongTo) c.newVsAgreeWrong++; if (!truth.size) c.newVsAgreeUntagged++;
      // Guard 2: every locked-area class in either embedder's top two must be the tag of the app it reaches.
      const bad = [...order(r.s).slice(0, 2), ...order(r.s2).slice(0, 2)].filter(k => I.isLocked[k] && d.classes[k] !== to);
      // Two looser readings, reported and NOT used by the rule: only the sure embedder's top two; and a locked starter in the
      // delivered tag's own area (its stock counterpart, e.g. starter:medical beside a health tag) not counted.
      const ti = d.classes.indexOf(to);
      const sureSc = sure(r.s) === ti ? r.s : r.s2;
      if (order(sureSc).slice(0, 2).some(k => I.isLocked[k] && d.classes[k] !== to)) c.g2sure++;
      if (bad.some(k => !(d.classes[k].startsWith('starter:') && I.area[k] === I.area[ti]))) c.g2stock++;
      if (bad.length) { c.g2++; c.g2ids.push(`${I.name}:${r.id} (row ${d.rows.indexOf(r)}) to the ${to} app (locked in the top two: ${[...new Set(bad.map(k => d.classes[k]))].join(', ')}; truly ${[...truth].join('+') || 'untagged'})`); }
    }
  }
  return c;
}

function sanity(I: Info): void {
  let bad = 0;
  for (const r of I.d.rows) {
    const t = oneModel(I, r);
    const to = t !== null && I.isUser[t] && r.ok.includes(I.d.classes[t]) ? [I.d.classes[t]] : [];
    const held = r.areaHeld || (r.judged && t === null && order(r.s).slice(0, 2).some(k => I.isUser[k]));
    if (to.join() !== [...r.to].sort().join() || held !== r.held) bad++;
  }
  if (bad) throw new Error(`${I.name}: the replay of the shipped rule differs from the real pipeline on ${bad} sentence(s)`);
}

const wilson = (k: number, n: number): [number, number] => {
  if (!n) return [0, 0];
  const z = 1.959964, p = k / n, den = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / den, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
};
const pc = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const pc2 = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(2)}%` : 'n/a');
const wr = (c: Counts) => { const [lo, hi] = wilson(c.wrong, c.tagged); return `${c.wrong}/${c.tagged} ${pc2(c.wrong, c.tagged)} (95% ${(100 * lo).toFixed(1)}-${(100 * hi).toFixed(1)})`; };

function main() {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(FIXTURE)).digest('hex');
  console.log(`Evidence: tests/fixtures/tag-pair-evidence-2026-11-14.json.gz (SHA-256 ${sha.slice(0, 16)}); votes: ${path.relative(ROOT, CACHE)}/votes-<set>.jsonl`);
  const meta = path.join(CACHE, 'run-meta.txt');
  if (fs.existsSync(meta)) console.log(`Vote run: ${fs.readFileSync(meta, 'utf8').trim().replace(/\s+/g, ' ')}`);
  const I = Object.fromEntries(SETS.map(s => [s, info(s)])) as Record<SetName, Info>;
  for (const s of SETS) sanity(I[s]);
  console.log('replay check: the shipped one-model rule replayed on 3,484 sentences matches the real pipeline on every one (delivered and asked)');

  // Self-check of the replay: with no vote at all, every variant is the shipped agreement on every sentence.
  for (const s of SETS) {
    const blind: Info = { ...I[s], votes: new Map() };
    for (const r of I[s].d.rows) for (const v of VARIANTS) if (v.rule(blind, r) !== agreement(blind, r)) throw new Error(`${s}:${r.id}: ${v.name} with no vote differs from agreement`);
  }
  console.log('self-check: with no vote, V-a, V-b and V-c each give the shipped agreement on every sentence');

  // Coverage of the votes: every sentence whose vote can change a variant (priority 0 and 1) must have one, or the run stops.
  let need = 0, have = 0, rest = 0, restHave = 0;
  const vc = { tag: 0, unsure: 0, invalid: 0, error: 0 };
  let ms = 0, msN = 0;
  for (const s of SETS) for (const r of I[s].d.rows) {
    const v = I[s].votes.get(I[s].d.rows.indexOf(r));
    if (priority(r) < 2) { need++; if (v) have++; } else { rest++; if (v) restHave++; }
    if (!v) continue;
    if (v.error) vc.error++; else if (v.vote) vc.tag++; else if (/^\s*\{\s*"tag"\s*:\s*"UNSURE"\s*\}\s*$/.test(v.raw ?? '')) vc.unsure++; else vc.invalid++;
    if (typeof v.ms === 'number') { ms += v.ms; msN++; }
  }
  console.log(`votes: ${have} of ${need} sentences where the vote can change a variant (one or both embedders sure); ${restHave} of ${rest} others (the vote changes no variant there). Answers: tag ${vc.tag}, UNSURE ${vc.unsure}, invalid ${vc.invalid}, error or timeout ${vc.error}; mean call ${msN ? Math.round(ms / msN) : 0} ms on a shared machine.`);
  // With votes missing, the run reports PARTIAL numbers, a missing vote read as no vote. A guard 2 count can only grow as votes
  // arrive (a new delivery needs a vote naming the sure embedder's tag), so a guard 2 failure on the votes in hand is final; no
  // other number is.
  const partial = have < need;
  if (partial) console.log(`PARTIAL: ${need - have} of ${need} deciding sentences have no vote yet (read as no vote below). Only a guard 2 failure is final on partial votes; every other number is provisional.`);

  // Diagnostics: how the model votes on the first-only and second-only sentences.
  let p0 = 0, p0vote = 0, p0match = 0, p0matchRight = 0, p0matchOneTag = 0;
  for (const s of SETS) for (const r of I[s].d.rows) {
    if (priority(r) !== 0) continue;
    p0++;
    const m = voteIdx(I[s], r), one = sure(r.s) ?? sure(r.s2);
    if (m !== null) p0vote++;
    if (m !== null && m === one) { p0match++; if (r.truth.length === 1) { p0matchOneTag++; if (r.truth[0] === I[s].d.classes[m]) p0matchRight++; } }
  }
  console.log(`first-only or second-only sentences: ${p0}; the model voted a tag on ${p0vote}, the sure embedder's tag on ${p0match} (of those one-tag sentences ${p0matchOneTag}, right ${p0matchRight}).`);

  const pool = (f: (s: SetName) => Counts) => SETS.map(f).reduce(add, zero());
  const oneBy = Object.fromEntries(SETS.map(s => [s, score(I[s], oneModel)])) as Record<SetName, Counts>;
  const agrBy = Object.fromEntries(SETS.map(s => [s, score(I[s], agreement)])) as Record<SetName, Counts>;
  const onePool = pool(s => oneBy[s]), agrPool = pool(s => agrBy[s]);
  if (agrPool.wrong !== 13 || agrPool.tagged !== 2155 || agrPool.hands !== 242 || agrPool.one !== 1686) throw new Error(`the replay of agreement gives ${agrPool.wrong}/${agrPool.tagged} wrong and ${agrPool.hands}/${agrPool.one} hands-off, not 13/2155 and 242/1686`);
  console.log('replay check: agreement gives 13 of 2,155 wrong and 242 of 1,686 hands-off, as section 56 measured');
  const res = VARIANTS.map(v => { const per = Object.fromEntries(SETS.map(s => [s, score(I[s], v.rule)])) as Record<SetName, Counts>; return { v, per, pooled: pool(s => per[s]) }; });

  const row = (name: string, p: Counts) => `${name.padEnd(10)} wrong ${wr(p)} | hands-off ${p.hands}/${p.one} ${pc(p.hands, p.one)} | asked ${p.asked}/${p.rows} ${pc(p.asked, p.rows)} | untagged to an app ${p.noise}/${p.untagged} ${pc(p.noise, p.untagged)}`;
  const newer = (p: Counts) => ` | new vs agreement ${p.newVsAgree} (wrong ${p.newVsAgreeWrong}, untagged ${p.newVsAgreeUntagged}), lost vs agreement ${p.lostVsAgree} | new vs one-model ${p.newVsOne} (wrong ${p.newVsOneWrong}, untagged ${p.newVsOneUntagged}) | guard 2 ${p.g2} (looser readings, not used: sure embedder's top two ${p.g2sure}; stock counterpart not counted ${p.g2stock})`;
  console.log('\nStrict setting, one app per tag (gate A1 measure). Development sets only. Nothing is tuned, so each set\'s numbers are its own.');
  for (const s of [...SETS, 'pooled'] as const) {
    console.log(`\n${s}`);
    const one = s === 'pooled' ? onePool : oneBy[s], agr = s === 'pooled' ? agrPool : agrBy[s];
    console.log(`  ${row('one-model', one)}  (shipped one-model rule)`);
    console.log(`  ${row('agreement', agr)}  (shipped two-embedder rule)`);
    for (const x of res) { const p = s === 'pooled' ? x.pooled : x.per[s]; console.log(`  ${row(x.v.name, p)}${newer(p)}`); }
  }

  console.log(`\nSelection rule (bench/sets/README-v9-armH1.md), on the pooled numbers. Limits: wrong at most agreement's ${agrPool.wrong}/${agrPool.tagged}; guard 2 = 0; untagged to an app at most agreement's ${agrPool.noise}/${agrPool.untagged}; then hands-off above agreement's ${agrPool.hands}/${agrPool.one}.`);
  const pass: typeof res = [];
  for (const x of res) {
    const p = x.pooled;
    const why = [p.wrong * agrPool.tagged > agrPool.wrong * p.tagged ? `wrong ${pc2(p.wrong, p.tagged)} over agreement's ${pc2(agrPool.wrong, agrPool.tagged)} (guard 1 too: its ${p.newVsOne} new deliveries vs one-model do not pass the limit)` : '', p.g2 ? `guard 2 fails on ${p.g2} sentence(s)` : '', p.noise * agrPool.untagged > agrPool.noise * p.untagged ? `untagged ${p.noise}/${p.untagged} over agreement's` : '', p.hands <= agrPool.hands ? `hands-off ${p.hands} not above agreement's ${agrPool.hands}` : ''].filter(Boolean);
    console.log(`  ${x.v.name.padEnd(5)} ${why.length ? `excluded: ${why.join('; ')}` : 'meets every limit'}`);
    for (const g of p.g2ids) console.log(`        guard 2: ${g}`);
    if (!why.length) pass.push(x);
  }
  pass.sort((a, b) => b.pooled.hands - a.pooled.hands || a.pooled.asked - b.pooled.asked || a.pooled.wrong - b.pooled.wrong);
  if (partial) {
    const final = res.filter(x => x.pooled.g2 > 0).map(x => x.v.name);
    if (final.length === res.length) console.log(`  CHOSEN: nothing. Every variant fails guard 2 on the votes in hand (${res.map(x => `${x.v.name} ${x.pooled.g2}`).join(', ')}), and no further vote can lower a guard 2 count, so the outcome is final although ${need - have} deciding votes are missing.`);
    else console.log(`  UNDETERMINED: excluded for good by guard 2: ${final.join(', ') || 'none'}; the others need the missing ${need - have} votes.`);
  } else if (!pass.length) console.log('  CHOSEN: nothing. No variant beats the shipped two-embedder agreement under these limits.');
  else if (pass.length) console.log(`  CHOSEN: ${pass[0].v.name} (hands-off ${pass[0].pooled.hands}/${pass[0].pooled.one} ${pc(pass[0].pooled.hands, pass[0].pooled.one)} vs agreement ${pc(agrPool.hands, agrPool.one)}; wrong ${wr(pass[0].pooled)}; asked ${pc(pass[0].pooled.asked, pass[0].pooled.rows)})`);
}

/**
 * Order of asking for the vote run (evidence only, never a vote): 0 = a sentence V-b could newly deliver (one embedder sure of a
 * person's tag T, the other sure of nothing but leaning to T) that guard 2 would count if delivered; 1 = any other sentence where
 * exactly one embedder is sure; 2 = both sure; 3 = the rest (the vote changes no variant there).
 */
const infoMemo = new Map<SetName, Info>();
export function askOrder(set: SetName, r: Row): number {
  const p = priority(r);
  if (p === 1) return 2;
  if (p === 2) return 3;
  const I = infoMemo.get(set) ?? infoMemo.set(set, info(set)).get(set)!;
  const a = sure(r.s), b = sure(r.s2), t = (a ?? b)!, T = I.d.classes[t];
  if (!I.isUser[t] || !r.ok.includes(T) || order(a === null ? r.s : r.s2)[0] !== t) return 1;
  return [...order(r.s).slice(0, 2), ...order(r.s2).slice(0, 2)].some(k => I.isLocked[k] && I.d.classes[k] !== T) ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main();
