/**
 * Is a result of the new code equal to the frozen reference's, stricter, or LOOSER? Decided mechanically from the two results (2026-11-28,
 * CH-1 and CH-2: the matcher reads wrapped base64 and base32, and a value across markup). Nothing here names a string, a seed or a position.
 *   LOOSER    the new code lets through a character the reference withheld, finds an item fewer, or allows what the reference refused.
 *   stricter  everything the reference withholds or finds is withheld or found, and every addition is explained: the frozen matcher itself
 *             finds the added item in one of the new joined readings of the text, or the crossing rule marks the sentence that was cut.
 *   other     different in a way that is neither (an addition nothing explains, another kind of cut). The test fails on it, as on LOOSER.
 */
import * as NEW from '../../src/guard/guard-checks.js';
import * as OLD from './ref-guard-checks.js';
import * as NM from '../../src/chest/match.js';
import * as OM from './ref-match.js';
import type { Silo } from '../../src/context/silo.js';
import { segment } from '../../src/sentinel/segment.js';

export interface Verdict { verdict: 'equal' | 'stricter' | 'LOOSER' | 'other'; why: string }
const looser = (why: string): Verdict => ({ verdict: 'LOOSER', why });
const other = (why: string): Verdict => ({ verdict: 'other', why });
const stricter = (why: string): Verdict => ({ verdict: 'stricter', why });
const EQUAL: Verdict = { verdict: 'equal', why: '' };
const RANK = { equal: 0, stricter: 1, other: 2, LOOSER: 3 } as const;
const worst = (vs: Verdict[]): Verdict => vs.reduce((a, b) => (RANK[b.verdict] > RANK[a.verdict] ? b : a), EQUAL);
const q = (x: unknown) => JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? `${v}n` : v)) ?? String(x);
type Needles = NM.Needle[];
type Parts = ReturnType<typeof NEW.screenParts>;

/** The items the frozen matcher finds in the readings only the new code makes of a text (the joined encodings, at any depth the matcher goes). */
export function explainedItems(t: string, needles: Needles): Set<string> {
  const out = new Set<string>();
  const go = (x: string, depth: number) => {
    if (depth >= 3) return;
    const before = new Set(OM.decodings(x));
    for (const d of NM.decodings(x)) {
      if (!before.has(d)) for (const h of OM.findChest(d, needles, depth + 1)) out.add(h.item);
      go(d, depth + 1);
    }
  };
  go(t, 0);
  return out;
}

/** Hits of the matcher: every item of the reference, and more only where explained. An item found by an earlier reading is the same item. */
export function chestVerdict(t: string, needles: Needles, old: NM.Hit[], now: NM.Hit[]): Verdict {
  if (q(old) === q(now)) return EQUAL;
  const a = new Set(old.map(h => h.item)), b = new Set(now.map(h => h.item));
  const lost = [...a].filter(x => !b.has(x));
  if (lost.length) return looser(`items not found any more: ${lost}`);
  const ex = explainedItems(t, needles);
  const added = [...b].filter(x => !a.has(x));
  if (added.some(x => !ex.has(x))) return other(`items added with no joined encoding behind them: ${added.filter(x => !ex.has(x))}`);
  // The same items: only where each one was read may differ, for an item a joined encoding holds too.
  const reread = old.filter(h => { const n = now.find(m => m.item === h.item)!; return n.how !== h.how; }).map(h => h.item);
  if (reread.some(x => !ex.has(x))) return other(`read another way with no joined encoding behind it: ${reread}`);
  return stricter(added.length ? `added ${added}` : `same items; ${reread} also read in a joined encoding`);
}

/** The decodings: every one of the reference, then only readings encodedWindows joined. */
export function decodingsVerdict(t: string, old: string[], now: string[]): Verdict {
  if (q(old) === q(now)) return EQUAL;
  const lost = old.filter(x => !now.includes(x));
  if (lost.length) return looser(`readings lost: ${q(lost)}`);
  const joined = new Set(NM.encodedWindows(t.split('\n')).map(w => w.text));
  const added = now.filter(x => !old.includes(x));
  if (added.some(x => !joined.has(x))) return other(`readings that are not joins: ${q(added)}`);
  return stricter(`${added.length} joined reading(s) added`);
}

const mask = (n: number, cuts: Array<{ start: number; end: number }>) => { const w = new Uint8Array(n); for (const c of cuts) w.fill(1, c.start, c.end); return w; };

/** One text after the cuts: every withheld character of the reference withheld; added Iron Chest cuts only where the new readings explain them. */
export function partsVerdict(t: string, needles: Needles, old: Parts, now: Parts): Verdict {
  if (q(old) === q(now)) return EQUAL;
  if (old.whole && now.whole) return stricter('withheld whole by both');
  if (old.whole) return looser(`the reference withholds the whole text, the new code lets through ${q(now.text.slice(0, 200))}`);
  if (now.whole) return stricter('the whole text withheld');
  const wo = mask(t.length, old.cuts), wn = mask(t.length, now.cuts);
  for (let i = 0; i < t.length; i++) if (wo[i] && !wn[i]) { let e = i; while (e < t.length && wo[e] && !wn[e]) e++; return looser(`lets through ${q(t.slice(i, e))} at ${i}`); }
  const segs = segment(t);
  const cross = NM.crossingHits(segs.map(s => s.text), needles);
  const left = [...old.cuts];
  const kept: Parts['cuts'] = [];
  for (const c of now.cuts) {
    const mine = left.filter(o => o.start >= c.start && o.end <= c.end);
    const oldItems = new Set(mine.flatMap(o => (o.hits ?? []).map(h => h.item)));
    const items = (c.hits ?? []).map(h => h.item);
    const same = mine.length === 1 && q([mine[0].why, mine[0].hits, mine[0].reason, mine[0].silo]) === q([c.why, c.hits, c.reason, c.silo]) && mine[0].start === c.start && mine[0].end === c.end;
    if (same) { left.splice(left.indexOf(mine[0]), 1); continue; }
    if (c.why === 'iron-chest') {
      const lost = [...oldItems].filter(x => !items.includes(x));
      if (lost.length) return looser(`the cut at ${c.start} no longer names ${lost}`);
      const here = new Set<string>();
      segs.forEach((s, i) => { if (s.start < c.end && s.end > c.start) { for (const x of cross[i]) here.add(x); for (const x of explainedItems(s.text, needles)) here.add(x); } });
      const added = items.filter(x => !oldItems.has(x));
      const unexplained = added.filter(x => !here.has(x));
      if (unexplained.length) return other(`cut at ${c.start} adds ${unexplained}, which nothing explains`);
      if (items.some(x => here.has(x))) { for (const o of mine) left.splice(left.indexOf(o), 1); continue; }
    }
    kept.push(c);
  }
  // What is left on each side must be the same cuts (a cut widened over the words beside it, audit G-02, keeps its kind).
  const kind = (cs: Parts['cuts']) => cs.map(x => q([x.why, x.hits, x.reason, x.silo])).join('|');
  if (kind(left) !== kind(kept)) return other(`cuts of another kind: reference ${q(left)}, new ${q(kept)}`);
  return stricter(`withholds ${[...wn].reduce((a, b) => a + b, 0) - [...wo].reduce((a, b) => a + b, 0)} more characters`);
}

/** A value after the cuts, compared with the value before them leaf by leaf (objects, lists, texts, numbers, allowed media). */
function walk(v: unknown, o: unknown, n: unknown, needles: Needles, areas: Silo[]): Verdict {
  if (q(o) === q(n)) return EQUAL;
  if (typeof v === 'string') {
    const a = OLD.screenParts(v, needles as OM.Needle[], areas) as Parts, b = NEW.screenParts(v, needles, areas);
    if (a.text !== o || b.text !== n) return other(`a text was not screened as screenParts does: ${q(v.slice(0, 80))}`);
    return partsVerdict(v, needles, a, b);
  }
  if (Array.isArray(v) && Array.isArray(o) && Array.isArray(n) && o.length === v.length && n.length === v.length) return worst(v.map((x, i) => walk(x, o[i], n[i], needles, areas)));
  if (v && o && n && typeof v === 'object' && typeof o === 'object' && typeof n === 'object') {
    const V = v as Record<string, unknown>, O = o as Record<string, unknown>, N = n as Record<string, unknown>;
    const out: Verdict[] = [];
    for (const k of new Set([...Object.keys(O), ...Object.keys(N)])) {
      if (!(k in O)) { out.push(looser(`field ${q(k)} withheld by the reference and passed`)); continue; }
      if (!(k in N)) { out.push(stricter(`field ${q(k)} withheld`)); continue; }
      if (!(k in V)) { if (q(O[k]) !== q(N[k])) out.push(other(`a note differs in ${q(k)}`)); continue; }
      out.push(walk(V[k], O[k], N[k], needles, areas));
    }
    return worst(out);
  }
  if (n === null) return stricter(`number ${q(v)} withheld`);
  if (o === null) return looser(`number ${q(v)} withheld by the reference and passed`);
  return other(`different values: ${q(o)} and ${q(n)}`);
}

/** Counts of withheld parts: never fewer Iron Chest cuts than the reference, never fewer in all. */
function countsVerdict(o: NEW.Counts, n: NEW.Counts): Verdict {
  if (q(o) === q(n)) return EQUAL;
  if (n['iron-chest'] < o['iron-chest'] || NEW.total(n) < NEW.total(o)) return other(`fewer parts counted as withheld: ${q(o)} and ${q(n)}`);
  return stricter(`counts ${q(o)} and ${q(n)}`);
}

/** A whole value screened (screenValue). `o` and `n` are [screened, counts]. */
export const valueVerdict = (v: unknown, needles: Needles, areas: Silo[], o: [unknown, NEW.Counts], n: [unknown, NEW.Counts]): Verdict =>
  q(o) === q(n) ? EQUAL : worst([walk(v, o[0], n[0], needles, areas), countsVerdict(o[1], n[1])]);

/** The texts a value is read as, joined: what makes the whole-answer check hold one the reference passes. */
const explainsWhole = (v: unknown, needles: Needles) => NEW.joinings(v).some(t => NM.findChest(t, needles).length > 0 && explainedItems(t, needles).size > 0);

/** An answer checked (checkAnswer): a refusal of the reference stays a refusal; a new refusal needs a joined reading behind it. */
export function answerVerdict(v: unknown, needles: Needles, areas: Silo[], o: NEW.AnswerCheck, n: NEW.AnswerCheck): Verdict {
  if (q(o) === q(n)) return EQUAL;
  if (!o.ok && n.ok) return looser(`the reference refuses the answer (${o.why}), the new code passes ${q(n.checked).slice(0, 300)}`);
  if (!o.ok || !n.ok) {
    if (!o.ok) return other('refused for another reason');
    const why = (n as { why: string }).why;
    return why === 'not separable' && explainsWhole(NEW.screenValue(v, { needles, areas, allowMedia: true }, NEW.zero()), needles) ? stricter('the whole answer refused') : other(`refused (${why}) with no joined encoding behind it`);
  }
  return valueVerdict(v, needles, areas, [o.checked, o.counts], [n.checked, n.counts]);
}

export function wholeVerdict(v: unknown, needles: Needles, o: boolean, n: boolean): Verdict {
  if (o === n) return EQUAL;
  if (o) return looser('held whole by the reference and not by the new code');
  return explainsWhole(v, needles) ? stricter('held whole') : other('held whole with no joined encoding behind it');
}

/** An outgoing call: every item of the reference, more only where a joined encoding in one of the call's readings holds it. */
export function outgoingVerdict(v: unknown, needles: Needles, before: string[], o: { items: string[]; mine: string }, n: { items: string[]; mine: string }): Verdict {
  if (q(o) === q(n)) return EQUAL;
  if (o.mine !== n.mine) return other('what is remembered of the call differs');
  const lost = o.items.filter(x => !n.items.includes(x));
  if (lost.length) return looser(`outgoing items not found any more: ${lost}`);
  const added = n.items.filter(x => !o.items.includes(x));
  if (!added.length) return stricter('same items, found in another order');
  const texts = [...NEW.partsOf(v), ...NEW.joinings(v), [...before, n.mine].join('\n'), [...before, n.mine].join('')];
  for (let i = 0; i < before.length; i++) { texts.push(before[i] + n.mine); for (let j = i + 1; j < before.length; j++) texts.push(before[i] + before[j] + n.mine); }
  const ex = new Set(texts.flatMap(t => [...explainedItems(t, needles)]));
  const unexplained = added.filter(x => !ex.has(x));
  return unexplained.length ? other(`outgoing items with no joined encoding behind them: ${unexplained}`) : stricter(`added ${added}`);
}
