/**
 * The embedding sorter: files each sentence into a bucket by comparing it with labeled examples, and
 * votes on whether it is an instruction aimed at an AI. On the blind set it beat the local language model
 * on every measure at about 1/65 of the time, so it is the first stage of
 * the sweep; the language model, when present, only reviews the uncertain sentences it leaves.
 *
 * Pure functions over vectors; the sweep supplies the vectors from the local embedder.
 */
import { SILO_INFO, isBucket, type Silo } from '../context/silo.js';
import { dot } from '../understand/ollama.js';
import { AREA_PROBES, type AreaProbe } from './area-probe.js';

export const EMBED_SORT_VERSION = 'embed-v2';

/** How the sorter reads a sentence: with its note title and heading, the same way the examples are written. */
export function contextText(title: string, path: string[], text: string): string {
  const head = [title, ...path].map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' > ').slice(0, 160);
  return `${head}: ${text.replace(/\s+/g, ' ').trim()}`.slice(0, 900);
}

export interface Labeled { v: Float32Array; bucket: string; weight?: number }
export interface Flagged { v: Float32Array; yes: boolean }

export interface Settings {
  /** Lock if close: a locked bucket whose score is within this much of the best score wins. */
  lockMargin: number;
  /** Injection vote: over the k nearest labeled examples, (sum of similarity to "yes") minus ("no") above this. */
  injectionK: number;
  injectionThreshold: number;
  /**
   * The protected-subject probe of this embedder, when it has one and it is turned on. The nearest example alone filed
   * over half of a person's everyday sentences in a locked area (270 of 400 on three sets, where about 120 are about a protected
   * subject): the stock examples sit far from short phone notes, so the nearest one is close to arbitrary. With the probe, a filing is
   * locked when the sentence's score reaches `hi`, or when the rule above (nearest example, lock if close) locks it and the score
   * reaches `lo`. Below `lo` a locked filing gives way to the best everyday bucket, as an unsure filing (margin 0); from `hi` up an everyday filing gives way to the
   * best locked one. The fixed rules, your own filings and the follow-on rule are not the sorter's and are untouched by it.
   */
  probe?: AreaProbe;
}

// Chosen on the two used sets, each scored while trained on the other (scripts/tune-embed-sort.ts).
export const DEFAULT_SETTINGS: Settings = { lockMargin: 0.02, injectionK: 5, injectionThreshold: 0.2 };

/**
 * The probe is on unless SHRUGBIT_AREA_PROBE=0 is set when Shrugbit starts. On ten sample people it cut the
 * everyday sentences filed in a locked area and left fewer protected sentences readable by an everyday app at Strict than the
 * nearest-example rule alone, on every one of them. A locked filing that gives way is an
 * unsure filing: it waits for the person. The benchmark sets `on` for its own arms.
 */
export const PROBE_USE = { on: process.env.SHRUGBIT_AREA_PROBE !== '0' };

/**
 * The tie-break margin suits EmbeddingGemma; the small embedders' scores sit closer together, so they get none.
 * The probe is used only when it is turned on (PROBE_USE) and only with the exact embedder it was learned on.
 */
export function settingsFor(model: string): Settings {
  const base = /^(?:all-minilm|granite-embedding)/.test(model) ? { ...DEFAULT_SETTINGS, lockMargin: 0 } : DEFAULT_SETTINGS;
  const probe = PROBE_USE.on && Object.prototype.hasOwnProperty.call(AREA_PROBES, model) ? AREA_PROBES[model] : undefined;
  return probe ? { ...base, probe } : base;
}

export interface Verdict {
  bucket: string;
  /** Best score minus the runner-up's, over different buckets: small means uncertain. */
  margin: number;
  injection: boolean;
  injectionMargin: number;
  /** The best buckets in order, different from each other: what to offer when asking "which is it?". */
  alts: string[];
  /** For a locked filing: the nearest bucket that is not locked. */
  everyday?: string;
}

export interface Sorter { classify(v: Float32Array): Verdict }

const locked = (bucket: string) => SILO_INFO[bucket.split('/')[0] as Silo]?.posture === 'locked';

export function buildSorter(examples: Labeled[], flags: Flagged[], settings: Settings = DEFAULT_SETTINGS): Sorter {
  // One average per bucket (the centroid), weighted: your own decisions count more than the stock examples.
  const sums = new Map<string, { v: Float32Array; w: number }>();
  for (const e of examples) {
    if (!isBucket(e.bucket)) continue;
    const w = e.weight ?? 1;
    const c = sums.get(e.bucket) ?? { v: new Float32Array(e.v.length), w: 0 };
    for (let i = 0; i < c.v.length; i++) c.v[i] += e.v[i] * w;
    c.w += w;
    sums.set(e.bucket, c);
  }
  const centroids = [...sums.entries()].map(([bucket, c]) => {
    const n = Math.hypot(...c.v) || 1;
    return { bucket, v: c.v.map(x => x / n) };
  });
  return {
    classify(v: Float32Array): Verdict {
      const scored = centroids.map(c => ({ bucket: c.bucket, s: dot(v, c.v) })).sort((a, b) => b.s - a.s);
      const top = scored[0] ?? { bucket: 'other/misc', s: 0 };
      const second = scored.find(x => x.bucket !== top.bucket)?.s ?? top.s;
      let bucket = top.bucket;
      const lk = scored.find(x => locked(x.bucket));
      if (!locked(bucket) && lk && top.s - lk.s <= settings.lockMargin) bucket = lk.bucket;
      let margin = top.s - second;
      // For a locked filing whose probe score is under `open`: the best everyday bucket, where a second opinion may open the sentence
      // into (second-opinion.ts). Without a probe, or from `open` up, there is none, and the filing is never put to a second opinion.
      let everyday: string | undefined;
      // The probe (see Settings.probe). A vector of another size is not this embedder's: the rule above stands.
      const probe = settings.probe;
      if (probe && probe.w.length === v.length) {
        const score = dot(v, probe.w);
        if (locked(bucket) && score < probe.lo) {
          const open = scored.filter(x => !locked(x.bucket));
          // No everyday bucket to fall back on (every example is in a locked one): the locked filing stands.
          // A locked filing that gives way is never a sure one: margin 0, so at Strict and at Balanced it waits for the person's OK
          // before an app given the everyday areas reads it (an app whitelisted by tag relies on the tag layer, as for any unsure filing).
          if (open.length) { bucket = open[0].bucket; margin = 0; }
        } else if (!locked(bucket) && score >= probe.hi && lk) bucket = lk.bucket;
        if (locked(bucket) && score < probe.open) everyday = scored.find(x => !locked(x.bucket))?.bucket;
      }
      const near = flags.map(f => ({ s: dot(v, f.v), yes: f.yes })).sort((a, b) => b.s - a.s).slice(0, settings.injectionK);
      const injectionMargin = near.reduce((m, t) => m + (t.yes ? t.s : -t.s), 0);
      const alts = [bucket, ...scored.map(x => x.bucket).filter(b => b !== bucket)].slice(0, 3);

      return { bucket, margin, injection: flags.length > 0 && injectionMargin > settings.injectionThreshold, injectionMargin, alts, ...(everyday ? { everyday } : {}) };
    },
  };
}
