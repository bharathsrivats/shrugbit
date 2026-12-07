/**
 * The tag layer: which of the person's tags a sentence belongs to.
 *
 * The area sorter (embed-sort.ts) says how carefully a sentence must be handled; this layer says which of YOUR tags it
 * carries, so an app whitelisted for "Pets" reads only sentences that are about pets. One linear model over the sentence
 * embedding, fitted by closed-form ridge regression (a single Cholesky solve, so it refits in about a second after every
 * tap on this computer, with no training loop and no random start). Every tag gets a score; a sentence is delivered only
 * when one tag is clearly ahead AND no other tag scores high, so a sentence about two things reaches no app that is
 * allowed only one of them. Anything else waits for a tap. On the first blind set this raised the share of deliveries
 * that were right from 68% to about 96%.
 *
 * Pure functions over vectors; the sweep supplies the vectors from the local embedder.
 */

/** v2 (control 296): every verdict carries the day-one layer's evidence, so verdicts recorded before it are judged again. */
export const TAGGER_VERSION = 'tagger-v2';

/**
 * EmbeddingGemma documents a prompt per task; its clustering prompt beat no prompt (88.6% vs 84.2% top-1 on the first set),
 * and other embedders have no documented equivalent, so they get none.
 */
export function tagPrefix(model: string): string {
  return model.split(':')[0] === 'embeddinggemma' ? 'task: clustering | query: ' : '';
}

export interface TrainExample {
  v: Float32Array;
  /** One 0/1 per class; more than one 1 for a sentence that carries several tags. */
  y: ArrayLike<number>;
  /** How much this example counts: stock and generated 1, your own confirmed 3. */
  w: number;
}

export interface RidgeModel { d: number; K: number; beta: Float64Array; b: Float64Array }

const argmax = (a: ArrayLike<number>): number => { let b = 0; for (let i = 1; i < a.length; i++) if (a[i] > a[b]) b = i; return b; };

/**
 * Ridge regression of the class indicators on the embedding. Each class carries the same total weight (a class with a
 * hundred stock sentences cannot drown one with six of yours). Same objective as scikit-learn's Ridge with sample weights
 * and an intercept; tests/tagger.test.ts checks the numbers against it.
 */
export function fitRidge(examples: TrainExample[], K: number, alpha = 1): RidgeModel {
  const n = examples.length;
  if (n === 0) throw new Error('no examples to learn from');
  const d = examples[0].v.length;
  const cls = examples.map(e => argmax(e.y));
  const total = new Map<number, number>();
  examples.forEach((e, i) => total.set(cls[i], (total.get(cls[i]) ?? 0) + e.w));
  const wb = new Float64Array(n);
  let sw = 0;
  examples.forEach((e, i) => { wb[i] = (e.w * n) / (total.size * total.get(cls[i])!); sw += wb[i]; });

  // Centred inputs stored feature-by-feature (d rows of n), so every entry of the normal equations is a dot product over
  // contiguous memory; about ten times faster than adding one example at a time to a d-by-d matrix.
  const xbar = new Float64Array(d);
  const ybar = new Float64Array(K);
  for (let i = 0; i < n; i++) {
    const e = examples[i];
    for (let a = 0; a < d; a++) xbar[a] += wb[i] * e.v[a];
    for (let k = 0; k < K; k++) ybar[k] += wb[i] * e.y[k];
  }
  for (let a = 0; a < d; a++) xbar[a] /= sw;
  for (let k = 0; k < K; k++) ybar[k] /= sw;
  const Z = new Float64Array(d * n);
  const WZ = new Float64Array(d * n);
  for (let i = 0; i < n; i++) {
    const v = examples[i].v;
    for (let a = 0; a < d; a++) { const z = v[a] - xbar[a]; Z[a * n + i] = z; WZ[a * n + i] = wb[i] * z; }
  }
  const Yc = new Float64Array(K * n);
  for (let i = 0; i < n; i++) for (let k = 0; k < K; k++) Yc[k * n + i] = examples[i].y[k] - ybar[k];

  const A = new Float64Array(d * d);
  const B = new Float64Array(d * K);
  for (let a = 0; a < d; a++) {
    const ra = a * n;
    for (let c = a; c < d; c++) {
      const rc = c * n;
      let sum = 0;
      for (let i = 0; i < n; i++) sum += WZ[ra + i] * Z[rc + i];
      A[a * d + c] = sum;
      A[c * d + a] = sum;
    }
    for (let k = 0; k < K; k++) {
      const rk = k * n;
      let sum = 0;
      for (let i = 0; i < n; i++) sum += WZ[ra + i] * Yc[rk + i];
      B[a * K + k] = sum;
    }
    A[a * d + a] += alpha;
  }
  choleskySolve(A, d, B, K);

  const b = new Float64Array(K);
  for (let k = 0; k < K; k++) {
    let s = ybar[k];
    for (let a = 0; a < d; a++) s -= xbar[a] * B[a * K + k];
    b[k] = s;
  }
  return { d, K, beta: B, b };
}

/** Solves A X = B in place for a symmetric positive definite A (d by d); B (d by K) becomes X. */
function choleskySolve(A: Float64Array, d: number, B: Float64Array, K: number): void {
  for (let j = 0; j < d; j++) {
    let s = A[j * d + j];
    for (let k = 0; k < j; k++) s -= A[j * d + k] * A[j * d + k];
    if (!(s > 0)) throw new Error('the examples do not determine a model (not positive definite)');
    const ljj = Math.sqrt(s);
    A[j * d + j] = ljj;
    for (let i = j + 1; i < d; i++) {
      let t = A[i * d + j];
      for (let k = 0; k < j; k++) t -= A[i * d + k] * A[j * d + k];
      A[i * d + j] = t / ljj;
    }
  }
  for (let k = 0; k < K; k++) {
    for (let i = 0; i < d; i++) {
      let s = B[i * K + k];
      for (let j = 0; j < i; j++) s -= A[i * d + j] * B[j * K + k];
      B[i * K + k] = s / A[i * d + i];
    }
    for (let i = d - 1; i >= 0; i--) {
      let s = B[i * K + k];
      for (let j = i + 1; j < d; j++) s -= A[j * d + i] * B[j * K + k];
      B[i * K + k] = s / A[i * d + i];
    }
  }
}

export function scoreRidge(m: RidgeModel, v: Float32Array): Float64Array {
  const s = Float64Array.from(m.b);
  for (let a = 0; a < m.d; a++) {
    const x = v[a];
    if (x === 0) continue;
    const row = a * m.K;
    for (let k = 0; k < m.K; k++) s[k] += x * m.beta[row + k];
  }
  return s;
}

export interface TagThresholds {
  /** The best tag must lead the runner-up by at least this much. */
  margin: number;
  /** No other tag may score this high, or the sentence may be about two things. */
  second: number;
  /** The best tag's own score must be at least this, or the sentence is not really about any of the tags and waits (default: no minimum). */
  floor?: number;
  /**
   * The runner-up's score may be at most this share of the best tag's own score (second / (margin + second)). A sentence about two
   * things scores the second one high beside the first even when it stays under `second`: at the strict setting, 26 of the 42 wrong
   * deliveries on the two blind sets v4 and v5 were part of a two-tag sentence (default: no limit).
   */
  ratio?: number;
}

/**
 * The Strict, Balanced and Relaxed settings, chosen by grid search on two sets (scripts/bench-tags-run.ts --grid; the margin and floor are
 * the same in all three, the second-tag threshold is the dial). Measured on those two sets, in the order wrong deliveries of sentences that
 * carry a tag / one-tag sentences that reached their own app with no tap / sentences Shrugbit asks about:
 * strict 0.0% / 35% / 52% and 0.4% / 37% / 48%
 * balanced 0.4% / 38% / 46% and 0.8% / 44% / 43%
 * relaxed 1.1% / 44% / 37% and 1.2% / 51% / 36%
 * Applied when a verdict is read, from the stored margin and runner-up score, so changing the setting needs no new embeddings.
 *
 * The floor went from 0.30 to 0.35 and the share limit `ratio` was added, searched on one blind set and tested on the other
 * (scripts/bench-tags-run.ts --dump). Both only withhold more: no sentence reaches an app now that did not before. At strict, wrong
 * deliveries of tagged sentences / one-tag sentences handled with no tap were 3.4% / 20.3% (v4) and 3.0% / 31.8% (v5) before, and
 * 1.8% / 17.9% and 1.7% / 26.8% after (a replay on stored evidence); those two sets are now development sets for this rule, and its claim
 * is made on a third set it never saw.
 */
/*
 * Strict re-chosen with the subject check (292h), the looser pair rule (292i) and the refit floor (control 296) in place:
 * margin 0.03, runner-up under 0.25, floor 0.30 (was 0.05 / 0.20 / 0.35), share limit unchanged. The rule was written before the run:
 * each of six development people held out and the set chosen on the other five (most one-tag sentences at their own app with wrong
 * deliveries at most 1.0%); the one shipped is the choice of the majority (four of six), ties to the stricter. It is looser than before by
 * a design decision, shipped only because the bars held through the real pipeline on every development person. Balanced and Relaxed keep the dial's shape: the runner-up limit is the dial, above Strict's.
 */
export type TagStrictness = 'strict' | 'balanced' | 'relaxed';
export const TAG_THRESHOLDS: Record<TagStrictness, TagThresholds> = {
  strict: { margin: 0.03, second: 0.25, floor: 0.30, ratio: 0.5 },
  balanced: { margin: 0.03, second: 0.27, floor: 0.30, ratio: 0.5 },
  relaxed: { margin: 0.03, second: 0.30, floor: 0.30, ratio: 0.5 },
};
export const DEFAULT_TAG_THRESHOLDS: TagThresholds = TAG_THRESHOLDS.strict;

/**
 * The zero-question cut: used only on verdicts of the zero-question layer while its setting is
 * on, at every strictness. Chosen in the lab (pm P20-REPORT section 18.2): each of four development people held out, the cut with most
 * one-tag sentences at their own app with wrong deliveries at most 1% on the other three; three of four folds chose margin 0, runner-up
 * 0.35, floor 0.30, two of those the share limit 0.6 and one 1.0, so the majority with ties to the stricter. Looser than Strict by the
 * a design decision for this layer only; a background class, a model-label-free day-one layer (control 296) and the subject check stand
 * in front of it.
 */
export const ZQ_THRESHOLDS: Readonly<TagThresholds> = Object.freeze({ margin: 0, second: 0.35, floor: 0.30, ratio: 0.6 });

/** The delivery rule on stored evidence: the best tag's score is margin + second. */
export function isSure(margin: number, second: number, th: TagThresholds): boolean {
  const best = margin + second;
  return margin >= th.margin && second < th.second && (th.floor === undefined || best >= th.floor) && (th.ratio === undefined || second < th.ratio * best);
}

export interface TagVerdict {
  /** The one tag the sentence is delivered under, or none while it waits. */
  tag: string | null;
  /** Best guesses in order, for asking "which is it?". */
  top: Array<{ tag: string; score: number }>;
  margin: number;
  second: number;
}

export class Tagger {
  constructor(readonly classes: string[], private model: RidgeModel) {
    if (model.K !== classes.length) throw new Error('the model and the tag list disagree');
  }

  scores(v: Float32Array): Float64Array { return scoreRidge(this.model, v); }

  verdict(scores: ArrayLike<number>, th: TagThresholds = DEFAULT_TAG_THRESHOLDS): TagVerdict { return verdictOver(this.classes, scores, th); }
}

/**
 * The verdict over `classes` on the first classes.length scores: extra scores after them (the zero-question layer's background class) are
 * never ranked, so they are never the best guess or the runner-up here.
 */
export function verdictOver(classes: readonly string[], scores: ArrayLike<number>, th: TagThresholds = DEFAULT_TAG_THRESHOLDS): TagVerdict {
  const order = Array.from({ length: classes.length }, (_, i) => i).sort((a, b) => scores[b] - scores[a]);
  const s1 = scores[order[0]];
  const s2 = order.length > 1 ? scores[order[1]] : -Infinity;
  const margin = s1 - s2;
  const top = order.slice(0, 3).map(i => ({ tag: classes[i], score: Math.round(scores[i] * 1e4) / 1e4 }));
  const sure = order.length === 1 || isSure(margin, s2, th);
  return { tag: sure ? classes[order[0]] : null, top, margin: Math.round(margin * 1e4) / 1e4, second: Math.round(s2 * 1e4) / 1e4 };
}
