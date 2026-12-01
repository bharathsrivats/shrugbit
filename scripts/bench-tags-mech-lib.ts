/**
 * Candidate tag-layer mechanisms, as pure functions over full score vectors, for an offline comparison on development sets
 * (scripts/bench-tags-mech.ts). Each one is withhold-only for a sentence the shipped rule delivers: such a sentence keeps its
 * tag and can only gain tags, and an app must hold every tag a sentence carries, so the apps that receive it can only shrink.
 *
 * null means the sentence waits for a tap (the product stores that as an empty tag list).
 */
import { isSure, type TagThresholds } from '../src/sentinel/tagger.js';

/** Words with at least one letter; digits and punctuation do not count. */
const words = (s: string): number => (s.match(/\p{L}[\p{L}\p{M}'’-]*/gu) ?? []).length;

/**
 * M2's clause split. A sentence is cut at a semicolon, at a dash with a space on each side, at ", but ", and at " and ". A cut is
 * kept only when both sides are long enough: three words for a semicolon, a dash or ", but", four words for " and " (so "salt and
 * pepper", "Johnson and Johnson", "between 2 and 3 pm" and "2019 - 2021" stay whole). Too-short pieces are joined back to their
 * neighbour, first cut first, until every cut is kept; at most six clauses. Deterministic: the same text always gives the same clauses.
 */
export function splitClauses(text: string): string[] {
  const parts = text.split(/(\s*;\s*|\s+[-–—]\s+|,\s+but\s+|\s+and\s+)/i);
  const P: string[] = [];
  const S: string[] = [];
  parts.forEach((x, i) => (i % 2 === 0 ? P.push(x) : S.push(x)));
  const need = (sep: string) => (/^\s+and\s+$/i.test(sep) ? 4 : 3);
  for (;;) {
    const i = S.findIndex((sep, k) => words(P[k]) < need(sep) || words(P[k + 1]) < need(sep));
    if (i < 0) break;
    P.splice(i, 2, P[i] + S[i] + P[i + 1]);
    S.splice(i, 1);
  }
  while (P.length > 6) { P.splice(4, 2, P[4] + S[4] + P[5]); S.splice(4, 1); }
  const out = P.map(p => p.trim().replace(/^[,;:\s]+|[,;:\s]+$/g, '')).filter(p => words(p) > 0);
  return out.length > 1 ? out : [text];
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** Classes in score order, best first. */
function order(sc: ArrayLike<number>): number[] {
  return Array.from({ length: sc.length }, (_, i) => i).sort((a, b) => sc[b] - sc[a]);
}

/** The shipped rule on a full score vector, exactly as the product decides it from its stored, rounded evidence. */
export function sureTag(sc: ArrayLike<number>, classes: string[], th: TagThresholds): string | null {
  const o = order(sc);
  if (o.length === 1) return classes[o[0]];
  const s1 = sc[o[0]], s2 = sc[o[1]];
  return isSure(r4(s1 - s2), r4(s2), th) ? classes[o[0]] : null;
}

export interface MultiParams {
  /** The runner-up's own score must be at least this. */
  floor2: number;
  /** The runner-up's score must be at least this share of the best tag's score. */
  share: number;
}

/**
 * M1: a sentence that waits because its runner-up is strong carries BOTH tags when the best tag clears the shipped floor, the
 * runner-up clears floor2 and the share, and no third tag is strong (third under the shipped `second` threshold and at least the
 * shipped margin under the runner-up). Otherwise it still waits.
 */
export function multiPair(sc: ArrayLike<number>, classes: string[], th: TagThresholds, p: MultiParams): string[] | null {
  const o = order(sc);
  if (o.length < 2) return null;
  const s1 = sc[o[0]], s2 = sc[o[1]], s3 = o.length > 2 ? sc[o[2]] : -Infinity;
  if (s1 < (th.floor ?? -Infinity) || s2 < p.floor2 || s2 < p.share * s1) return null;
  if (!(s3 < th.second) || s2 - s3 < th.margin) return null;
  return [classes[o[0]], classes[o[1]]];
}

export interface NoteParams {
  /** Weight of the note's mean score vector in the blend. */
  lambda: number;
  /** Share of the note's sentences whose own best tag is the note's best tag, for the note to count as about one tag. */
  q: number;
}

export interface Mechanisms {
  m1?: MultiParams;
  m2?: boolean;
  m3?: NoteParams;
  m4?: boolean;
}

export interface SentenceEvidence {
  /** Scores from the shipped embedder. */
  s: ArrayLike<number>;
  /** Scores of each clause, when M2 splits the sentence. */
  clauses?: Array<ArrayLike<number>>;
  /** The note's mean score vector and the share of its sentences whose best tag is the mean's best tag (M3). */
  note?: { mean: ArrayLike<number>; agree: number; n: number };
  /** Scores from the second embedder (M4); missing means M4 cannot agree, so the sentence waits. */
  s2?: ArrayLike<number>;
}

/**
 * The tags a sentence carries under a combination. Order: the base verdict (shipped, or M4's agreement), M1 for a sentence
 * that still waits, then M2 and M3 add tags (a union, never a removal). A sentence the base delivers under tag T always
 * carries T afterwards (or waits, under M4), so no app receives it that did not before.
 */
export function tagsUnder(e: SentenceEvidence, classes: string[], th: TagThresholds, m: Mechanisms): string[] | null {
  const g = sureTag(e.s, classes, th);
  let tags: string[] | null;
  if (m.m4) {
    const x = e.s2 ? sureTag(e.s2, classes, th) : null;
    if (g && x && g === x) tags = [g];
    else if (g && x && m.m1) tags = [g, x];
    else tags = null;
  } else tags = g ? [g] : null;
  // A sentence the shipped rule is sure of but M4 makes wait keeps waiting: nothing below may give it a tag set without its own tag.
  const held = m.m4 === true && g !== null && tags === null;
  if (!tags && !held && m.m1) tags = multiPair(e.s, classes, th, m.m1);
  if (m.m2 && e.clauses && e.clauses.length > 1) {
    const ct = e.clauses.map(c => sureTag(c, classes, th));
    if (tags) tags = [...new Set([...tags, ...ct.filter((t): t is string => t !== null)])];
    else if (!held && ct.every(t => t !== null)) tags = [...new Set(ct as string[])];
  }
  if (m.m3 && e.note && e.note.n >= 2 && e.note.agree >= m.m3.q) {
    const top = order(e.note.mean)[0];
    const b = Array.from(e.s, (x, i) => (1 - m.m3!.lambda) * x + m.m3!.lambda * e.note!.mean[i]);
    const bt = sureTag(b, classes, th);
    if (bt !== null && bt === classes[top]) { if (tags) tags = [...new Set([...tags, bt])]; else if (!held) tags = [bt]; }
  }
  // Belt and braces: whatever the base was sure of stays among the tags.
  if (g && tags && !tags.includes(g)) tags = [g, ...tags];
  return tags;
}
