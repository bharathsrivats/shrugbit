/**
 * The person's own words as phrase rules: an offline replay of the 24 candidates per line fixed in bench/sets/README-v9-armH2.md,
 * on the development sets v4 to v8 only, from the stored score vectors of both embedders
 * (tests/fixtures/tag-pair-evidence-2026-11-14.json.gz) and the sentence texts of the probe files that fixture was made from.
 * Applies that file's selection rule mechanically, with leave-one-set-out for the choice of candidate. No model runs, no network.
 *
 *   npx tsx scripts/bench-tags-h2.ts [--dir ../tmp/ws12] > bench/results/tags-h2-own-words-2026-11-15-dev.txt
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
import { USER_TAGS_V4 } from './bench-tags-v4.js';
import { buildRules, phraseVote, type TagDef, type TermKinds, type VoteForm, type Rules } from './bench-tags-h2-rules.js';
import { fileURLToPath } from 'node:url';

const TH = TAG_THRESHOLDS.strict;
const SETS = ['v4', 'v5', 'v6', 'v7', 'v8'] as const;
type SetName = typeof SETS[number];
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const DIR = path.resolve(ROOT, argv('--dir', '../tmp/ws12'));

/** The area each of the person's tags was filed under (see scripts/bench-tags-runnerup.ts, where this table is documented). */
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

interface ProbeRow { id: string; kind: string; text: string; truth: string[] }
function probeOf(set: SetName): ProbeRow[] {
  const f = `probe-shipped-${set}.json`;
  const raw = fs.readFileSync(path.join(DIR, f));
  const sha = crypto.createHash('sha256').update(raw).digest('hex');
  if (sha !== evidence.sources[f]) throw new Error(`${f}: SHA-256 differs from the one the fixture records`);
  const rows = (JSON.parse(raw.toString('utf8')) as { rows: ProbeRow[] }).rows;
  const fx = evidence.sets[set].rows;
  if (rows.length !== fx.length || rows.some((r, i) => r.id !== fx[i].id || r.truth.join() !== fx[i].truth.join())) throw new Error(`${set}: probe rows and fixture rows differ`);
  return rows;
}

function defsOf(set: SetName): TagDef[] {
  if (set === 'v4') return USER_TAGS_V4;
  return (JSON.parse(fs.readFileSync(path.join(ROOT, 'bench', 'sets', `tags-${set}.json`), 'utf8')) as { tags: TagDef[] }).tags;
}

interface Info { name: SetName; d: SetData; area: Silo[]; isUser: boolean[]; isLocked: boolean[]; probe: ProbeRow[]; defs: TagDef[]; approvedIdx: Set<number>; approved: Record<string, string[]> }
function info(set: SetName): Info {
  const d = evidence.sets[set];
  const area = d.classes.map(c => { const a = c.startsWith('starter:') ? STARTER_AREA.get(c) : USER_AREA[set][c]; if (!a) throw new Error(`${set}: no area for class ${c}`); return a; });
  if (d.userTags.some(u => !USER_AREA[set][u])) throw new Error(`${set}: the area table and the tags differ`);
  const probe = probeOf(set);
  const defs = defsOf(set);
  if (defs.map(t => t.id).join() !== d.userTags.join()) throw new Error(`${set}: the tag definitions and the evidence list different tags`);
  // The second line's 20 approved sentences: per tag in the set's tag order, the first two rows of a `clear` item carrying exactly that tag.
  const approvedIdx = new Set<number>();
  const approved: Record<string, string[]> = {};
  for (const u of d.userTags) {
    const idx = probe.map((r, i) => ({ r, i })).filter(x => x.r.kind === 'clear' && x.r.truth.length === 1 && x.r.truth[0] === u).slice(0, 2);
    if (idx.length !== 2) throw new Error(`${set}: tag ${u} has fewer than two clear sentences`);
    approved[u] = idx.map(x => x.r.text);
    idx.forEach(x => approvedIdx.add(x.i));
  }
  return { name: set, d, area, isUser: d.classes.map(c => d.userTags.includes(c)), isLocked: area.map(locked), probe, defs, approvedIdx, approved };
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const order = (sc: ArrayLike<number>) => Array.from({ length: sc.length }, (_, i) => i).sort((a, b) => sc[b] - sc[a]);
const sureOf = (sc: number[]): number | null => { const o = order(sc); return isSure(r4(sc[o[0]] - sc[o[1]]), r4(sc[o[1]]), TH) ? o[0] : null; };

type Line = 'L1' | 'L2';
const KINDS: TermKinds[] = ['N', 'NP', 'NPW'];
const FORMS: Array<VoteForm & { key: string }> = [];
for (const h of [1, 2] as const) for (const strict of [false, true]) FORMS.push({ hits: h, strict, key: `h${h}-${strict ? 'strict' : 'loose'}` });
interface Cand { name: string; kinds: TermKinds; vf: VoteForm & { key: string }; veto: boolean }
const CANDS: Cand[] = [];
for (const kinds of KINDS) for (const vf of FORMS) for (const veto of [false, true]) CANDS.push({ name: `${kinds}-${vf.key}-${veto ? 'RV' : 'R'}`, kinds, vf, veto });

/** Phrase votes for every row of a set: votes[line][kinds][formKey][row] = class index or null. */
type Votes = Record<Line, Record<string, Record<string, Array<number | null>>>>;
function votesOf(I: Info): Votes {
  const out = { L1: {}, L2: {} } as Votes;
  for (const line of ['L1', 'L2'] as Line[]) for (const kinds of KINDS) {
    const rules: Rules = buildRules(I.defs, line === 'L2' ? I.approved : {}, kinds);
    out[line][kinds] = {};
    for (const vf of FORMS) out[line][kinds][vf.key] = I.probe.map(r => { const t = phraseVote(rules, r.text, vf); return t === null ? null : I.d.classes.indexOf(t); });
  }
  return out;
}

const touchesLockedOther = (I: Info, sc: number[], v: number): boolean => { const o = order(sc); return [o[0], o[1]].some(k => k !== v && I.isLocked[k]); };

function oneModel(I: Info, r: Row): number | null { return r.judged ? sureOf(r.s) : null; }
function agreement(I: Info, r: Row): number | null { if (!r.judged) return null; const a = sureOf(r.s), b = sureOf(r.s2); return a !== null && a === b ? a : null; }

interface Dec { t: number | null; rescued: boolean; vetoed: boolean; blocked: boolean }
function decide(I: Info, r: Row, vote: number | null, veto: boolean): Dec {
  const base = agreement(I, r);
  if (!r.judged) return { t: null, rescued: false, vetoed: false, blocked: false };
  if (base !== null) {
    if (veto && vote !== null && vote !== base) return { t: null, rescued: false, vetoed: true, blocked: false };
    return { t: base, rescued: false, vetoed: false, blocked: false };
  }
  if (vote === null) return { t: null, rescued: false, vetoed: false, blocked: false };
  const s1 = sureOf(r.s), s2 = sureOf(r.s2);
  const ok = (s1 === vote || s2 === vote) && (s1 === null || s1 === vote) && (s2 === null || s2 === vote);
  if (!ok) return { t: null, rescued: false, vetoed: false, blocked: false };
  if (touchesLockedOther(I, r.s, vote) || touchesLockedOther(I, r.s2, vote)) return { t: null, rescued: false, vetoed: false, blocked: true };
  return { t: vote, rescued: true, vetoed: false, blocked: false };
}

interface Counts { rows: number; tagged: number; wrong: number; untagged: number; noise: number; one: number; hands: number; asked: number; resc: number; rescRight: number; rescWrong: number; rescUntagged: number; rescNew: number; vet: number; vetRight: number; blocked: number; g1: number; g2: number }
const zero = (): Counts => ({ rows: 0, tagged: 0, wrong: 0, untagged: 0, noise: 0, one: 0, hands: 0, asked: 0, resc: 0, rescRight: 0, rescWrong: 0, rescUntagged: 0, rescNew: 0, vet: 0, vetRight: 0, blocked: 0, g1: 0, g2: 0 });
const add = (a: Counts, b: Counts): Counts => Object.fromEntries(Object.keys(a).map(k => [k, a[k as keyof Counts] + b[k as keyof Counts]])) as unknown as Counts;

function score(I: Info, line: Line, decider: (r: Row, i: number) => Dec): Counts {
  const c = zero();
  const { d } = I;
  I.d.rows.forEach((r, i) => {
    if (line === 'L2' && I.approvedIdx.has(i)) return;
    const dec = decider(r, i);
    const deliver = (t: number | null) => (t !== null && I.isUser[t] && r.ok.includes(d.classes[t]) ? d.classes[t] : null);
    const to = deliver(dec.t);
    const one = deliver(oneModel(I, r));
    const top2 = order(r.s).slice(0, 2);
    const truth = new Set(r.truth);
    const held = r.areaHeld || (r.judged && dec.t === null && top2.some(k => I.isUser[k]));
    const wrongTo = to !== null && !(truth.size === 1 && truth.has(to));
    c.rows++;
    if (held) c.asked++;
    if (truth.size) { c.tagged++; if (wrongTo) c.wrong++; } else { c.untagged++; if (to) c.noise++; }
    if (truth.size === 1) { c.one++; if (to !== null && truth.has(to)) c.hands++; }
    if (dec.blocked) c.blocked++;
    if (dec.vetoed) { c.vet++; const b = deliver(agreement(I, r)); if (b !== null && truth.size === 1 && truth.has(b)) c.vetRight++; }
    if (dec.rescued && to !== null) {
      c.resc++;
      if (!truth.size) c.rescUntagged++; else if (wrongTo) c.rescWrong++; else c.rescRight++;
      if (to !== one) { c.rescNew++; if (truth.size && wrongTo) c.g1++; }
      // G2, checked again on the delivered sentence itself: a locked-area class other than its tag in the top two of either embedder.
      if (touchesLockedOther(I, r.s, dec.t!) || touchesLockedOther(I, r.s2, dec.t!)) c.g2++;
    }
  });
  return c;
}

/** The replay of the one-model rule must match the real pipeline's stored deliveries and questions on every sentence. */
function sanity(I: Info): void {
  let bad = 0;
  for (const r of I.d.rows) {
    const t = oneModel(I, r);
    const to = t !== null && I.isUser[t] && r.ok.includes(I.d.classes[t]) ? [I.d.classes[t]] : [];
    const held = r.areaHeld || (r.judged && t === null && order(r.s).slice(0, 2).some(k => I.isUser[k]));
    if (to.join() !== [...r.to].sort().join() || held !== r.held) bad++;
  }
  if (bad) throw new Error(`${I.name}: the replay of the shipped one-model rule differs from the real pipeline on ${bad} sentence(s)`);
  console.log(`replay check ${I.name}: the shipped one-model rule replayed on ${I.d.rows.length} sentences matches the real pipeline on every one (delivered and asked)`);
}

const wilson = (k: number, n: number): [number, number] => {
  if (!n) return [0, 0];
  const z = 1.959964, p = k / n, den = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / den, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
};
const pc = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : 'n/a');
const wr = (c: Counts) => { const [lo, hi] = wilson(c.wrong, c.tagged); return `${c.wrong}/${c.tagged} ${((100 * c.wrong) / c.tagged).toFixed(2)}% (${(100 * lo).toFixed(1)}-${(100 * hi).toFixed(1)})`; };

/** The limits of the selection rule, against agreement on the same rows. */
function limits(c: Counts, agr: Counts): string[] {
  const why: string[] = [];
  if (c.wrong > agr.wrong) why.push(`wrong ${c.wrong} over agreement's ${agr.wrong}`);
  if (c.hands <= agr.hands) why.push(`hands-off ${c.hands} not above agreement's ${agr.hands}`);
  if (c.noise * agr.untagged > agr.noise * c.untagged) why.push(`untagged to an app ${c.noise} over agreement's ${agr.noise}`);
  if (c.g1) why.push(`guard G1 fails on ${c.g1}`);
  if (c.g2) why.push(`guard G2 fails on ${c.g2}`);
  return why;
}
const better = (a: { c: Counts; i: number }, b: { c: Counts; i: number }) => a.c.wrong - b.c.wrong || b.c.hands - a.c.hands || a.c.asked - b.c.asked || a.i - b.i;

function main() {
  console.log(`Evidence: ${path.relative(process.cwd(), FIXTURE)}; texts from the probe files it records (SHA-256 checked, rows matched to the fixture by id and labels)`);
  const I = Object.fromEntries(SETS.map(s => [s, info(s)])) as Record<SetName, Info>;
  for (const s of SETS) sanity(I[s]);
  const V = Object.fromEntries(SETS.map(s => [s, votesOf(I[s])])) as Record<SetName, Votes>;
  const pool = (sets: readonly SetName[], f: (s: SetName) => Counts) => sets.map(f).reduce(add, zero());

  // Self-check: a candidate whose vote never fires is agreement, on every row.
  for (const s of SETS) I[s].d.rows.forEach((r, i) => { if (decide(I[s], r, null, true).t !== agreement(I[s], r)) throw new Error(`${s}:${i}: no vote differs from agreement`); });
  console.log('self-check: with no phrase vote, H2 gives the shipped agreement on every sentence');

  const lineNote: Record<Line, string> = { L1: 'L1: cold line (name, description, six starters), scored on every sentence', L2: 'L2: second line (cold material plus the first two clear sentences per tag, 20 per set, which are scored under no rule), scored on the other sentences' };
  const chosen: string[] = [];
  for (const line of ['L1', 'L2'] as Line[]) {
    console.log(`\n==================== ${lineNote[line]}`);
    const one = Object.fromEntries(SETS.map(s => [s, score(I[s], line, (r) => ({ t: oneModel(I[s], r), rescued: false, vetoed: false, blocked: false }))])) as Record<SetName, Counts>;
    const agr = Object.fromEntries(SETS.map(s => [s, score(I[s], line, (r) => ({ t: agreement(I[s], r), rescued: false, vetoed: false, blocked: false }))])) as Record<SetName, Counts>;
    const onePool = pool(SETS, s => one[s]), agrPool = pool(SETS, s => agr[s]);
    if (line === 'L1' && (agrPool.hands !== 242 || agrPool.one !== 1686 || agrPool.wrong !== 13 || agrPool.tagged !== 2155)) throw new Error(`agreement replay differs from the recorded 242/1686 hands-off and 13/2155 wrong: ${agrPool.hands}/${agrPool.one}, ${agrPool.wrong}/${agrPool.tagged}`);
    const row = (name: string, p: Counts) => `${name.padEnd(22)} hands-off ${String(p.hands).padStart(3)}/${p.one} ${pc(p.hands, p.one).padStart(5)} | wrong ${wr(p)} | asked ${p.asked}/${p.rows} ${pc(p.asked, p.rows)} | untagged to an app ${p.noise}/${p.untagged}`;
    const extra = (p: Counts) => ` | rescued ${p.resc} (right ${p.rescRight}, wrong ${p.rescWrong}, untagged ${p.rescUntagged}; one-model would not deliver ${p.rescNew}) | guard-blocked ${p.blocked} | vetoed ${p.vet} (right deliveries lost ${p.vetRight}) | G1 ${p.g1} G2 ${p.g2}`;

    // Every candidate on every set (the replay itself, in-sample per set).
    const cand = CANDS.map((c, i) => ({ c, i, per: Object.fromEntries(SETS.map(s => [s, score(I[s], line, (r, k) => decide(I[s], r, V[s][line][c.kinds][c.vf.key][k], c.veto))])) as Record<SetName, Counts> }));

    // Leave-one-set-out: the candidate for a held-out set is chosen by the rule on the other four.
    const folds: string[] = [];
    const heldPer = {} as Record<SetName, Counts>;
    for (const h of SETS) {
      const train = SETS.filter(s => s !== h);
      const aT = pool(train, s => agr[s]);
      const ok = cand.map(x => ({ c: pool(train, s => x.per[s]), i: x.i })).filter(x => limits(x.c, aT).length === 0).sort(better);
      if (ok.length) { heldPer[h] = cand[ok[0].i].per[h]; folds.push(`${h}: ${CANDS[ok[0].i].name} (on the other four: wrong ${ok[0].c.wrong} vs agreement ${aT.wrong}, hands-off ${ok[0].c.hands} vs ${aT.hands})`); }
      else { heldPer[h] = agr[h]; folds.push(`${h}: none met the limits on the other four; shipped agreement`); }
    }
    const heldPool = pool(SETS, s => heldPer[s]);

    console.log('\nStrict setting, one app per tag (gate A1 measure). Development sets only. Pooled over v4 to v8.');
    console.log(`  ${row('one-model (shipped)', onePool)}`);
    console.log(`  ${row('agreement (shipped)', agrPool)}`);
    console.log(`  ${row('H2 leave-one-set-out', heldPool)}${extra(heldPool)}`);
    console.log('  Choice of candidate per held-out set (made on the other four sets):');
    for (const f of folds) console.log(`    ${f}`);
    console.log('  Per set: agreement | H2 held out');
    for (const s of SETS) { console.log(`    ${s}  ${row('agreement', agr[s])}`); console.log(`    ${' '.repeat(2)} ${row('H2 held out', heldPer[s])}${extra(heldPer[s])}`); }

    console.log('\nEvery candidate, pooled (IN-SAMPLE: the same five sets the numbers come from; not the rule\'s numbers, which are the held-out ones above), with the limits it fails:');
    const inSample = cand.map(x => ({ ...x, c: pool(SETS, s => x.per[s]) }));
    for (const x of inSample) { const why = limits(x.c, agrPool); console.log(`  ${row(CANDS[x.i].name, x.c)}${extra(x.c)} | ${why.length ? `fails: ${why.join('; ')}` : 'meets every limit'}`); }
    console.log('\nPer set for every candidate (in-sample): wrong / hands-off / asked / rescued (wrong)');
    for (const x of cand) console.log(`  ${CANDS[x.i].name.padEnd(22)} ${SETS.map(s => `${s} ${x.per[s].wrong} / ${pc(x.per[s].hands, x.per[s].one)} / ${pc(x.per[s].asked, x.per[s].rows)} / ${x.per[s].resc}(${x.per[s].rescWrong})`).join(' | ')}`);

    // The phrase vote alone, as a diagnostic.
    console.log('\nThe phrase vote ALONE (diagnostic; it never delivers). Pooled over v4 to v8. exact = the sentence carries exactly the voted tag; among = the voted tag is one of several; other = tagged, not the voted tag; none = untagged.');
    for (const kinds of KINDS) for (const vf of FORMS) {
      let fires = 0, exact = 0, among = 0, other = 0, none = 0, oneRows = 0, notAgr = 0, notAgrExact = 0, pre = 0, preExact = 0, preWrongSet = 0;
      for (const s of SETS) I[s].d.rows.forEach((r, i) => {
        if (line === 'L2' && I[s].approvedIdx.has(i)) return;
        const truth = new Set(r.truth);
        if (truth.size === 1) oneRows++;
        const v = V[s][line][kinds][vf.key][i];
        if (v === null) return;
        const t = I[s].d.classes[v];
        fires++;
        const isExact = truth.size === 1 && truth.has(t);
        if (isExact) exact++; else if (truth.size > 1 && truth.has(t)) among++; else if (truth.size) other++; else none++;
        if (agreement(I[s], r) === null) { notAgr++; if (isExact) notAgrExact++; }
        const s1 = sureOf(r.s), s2 = sureOf(r.s2);
        if (r.judged && agreement(I[s], r) === null && (s1 === v || s2 === v) && (s1 === null || s1 === v) && (s2 === null || s2 === v)) { pre++; if (isExact) preExact++; else if (truth.size) preWrongSet++; }
      });
      console.log(`  ${(kinds + '-' + vf.key).padEnd(14)} fires ${String(fires).padStart(4)} | exact ${exact} (precision ${pc(exact, fires)}) among-several ${among} other ${other} untagged ${none} | covers ${pc(exact, oneRows)} of one-tag sentences | where agreement waits: fires ${notAgr}, exact ${notAgrExact} (${pc(notAgrExact, notAgr)}) | of those one embedder sure of the voted tag and none of another (before the guard): ${pre}, exact ${preExact}, wrong-set ${preWrongSet}, untagged ${pre - preExact - preWrongSet}`);
    }

    // Selection rule on the pooled held-out numbers.
    console.log(`\nSelection rule (bench/sets/README-v9-armH2.md), ${line}, applied to the pooled held-out numbers. Agreement on these rows: wrong ${agrPool.wrong}/${agrPool.tagged}, hands-off ${agrPool.hands}/${agrPool.one}, untagged to an app ${agrPool.noise}/${agrPool.untagged}.`);
    const why = limits(heldPool, agrPool);
    const inOk = inSample.filter(x => limits(x.c, agrPool).length === 0).sort(better);
    if (why.length) {
      console.log(`  held-out pooled H2 fails: ${why.join('; ')}`);
      console.log(`  CHOSEN (${line}): nothing. No candidate beats the shipped agreement under these limits, as measured leave-one-set-out.`);
      chosen.push(`${line}: none chosen`);
      console.log(`  (for the record, in-sample: ${inOk.length ? `${inOk.length} candidate(s) meet every limit on the five sets together, best ${CANDS[inOk[0].i].name}` : 'no candidate meets every limit on the five sets together either'})`);
    } else {
      const pick = inOk[0];
      console.log(`  held-out pooled H2 meets every limit: hands-off ${heldPool.hands}/${heldPool.one} ${pc(heldPool.hands, heldPool.one)} vs agreement ${pc(agrPool.hands, agrPool.one)}; wrong ${wr(heldPool)}; asked ${pc(heldPool.asked, heldPool.rows)}; untagged ${heldPool.noise}.`);
      console.log(`  CHOSEN (${line}): ${pick ? `${CANDS[pick.i].name} (the rule's pick on all five sets pooled, in-sample: hands-off ${pc(pick.c.hands, pick.c.one)}, wrong ${wr(pick.c)}, asked ${pc(pick.c.asked, pick.c.rows)})` : 'no single candidate meets the limits on all five pooled; none chosen'}`);
      chosen.push(`${line}: ${pick ? CANDS[pick.i].name : 'none chosen'}`);
    }
    // Looser reading, labelled as not used by the rule: the best candidate if the wrong limit were 1.0%.
    const loose = inSample.filter(x => x.c.wrong * 100 <= x.c.tagged && x.c.hands > agrPool.hands && x.c.noise * agrPool.untagged <= agrPool.noise * x.c.untagged && x.c.g1 === 0 && x.c.g2 === 0).sort((a, b) => b.c.hands - a.c.hands || a.c.asked - b.c.asked);
    console.log(`  Not the rule (for the product decision only): in-sample, under a wrong limit of 1.0% instead of agreement's, ${loose.length ? `the highest hands-off is ${CANDS[loose[0].i].name}: hands-off ${pc(loose[0].c.hands, loose[0].c.one)}, wrong ${wr(loose[0].c)}, asked ${pc(loose[0].c.asked, loose[0].c.rows)}` : 'no candidate qualifies'}.`);
  }
  console.log(`\nResult: ${chosen.join('; ')}`);
}

main();
