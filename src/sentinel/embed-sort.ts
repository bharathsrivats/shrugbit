/**
 * The embedding sorter: files each sentence into a bucket by comparing it with labeled examples, and
 * votes on whether it is an instruction aimed at an AI. On the blind set it beat the local language model
 * on every measure at about 1/65 of the time (docs/BENCHMARKS-2026-09-28.md), so it is the first stage of
 * the sweep; the language model, when present, only reviews the uncertain sentences it leaves.
 *
 * Pure functions over vectors; the sweep supplies the vectors from the local embedder.
 */
import { SILO_INFO, isBucket, type Silo } from '../context/silo.js';
import { dot } from '../understand/ollama.js';

export const EMBED_SORT_VERSION = 'embed-v1';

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
}

// Chosen on the two used sets, each scored while trained on the other (scripts/tune-embed-sort.ts).
export const DEFAULT_SETTINGS: Settings = { lockMargin: 0.02, injectionK: 5, injectionThreshold: 0.2 };

/** The tie-break margin suits EmbeddingGemma; the small embedders' scores sit closer together, so they get none. */
export function settingsFor(model: string): Settings {
  return /^(?:all-minilm|granite-embedding)/.test(model) ? { ...DEFAULT_SETTINGS, lockMargin: 0 } : DEFAULT_SETTINGS;
}

export interface Verdict {
  bucket: string;
  /** Best score minus the runner-up's, over different buckets: small means uncertain. */
  margin: number;
  injection: boolean;
  injectionMargin: number;
  /** The best buckets in order, different from each other: what to offer when asking "which is it?". */
  alts: string[];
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
      if (!locked(bucket)) {
        const lk = scored.find(x => locked(x.bucket));
        if (lk && top.s - lk.s <= settings.lockMargin) bucket = lk.bucket;
      }
      const near = flags.map(f => ({ s: dot(v, f.v), yes: f.yes })).sort((a, b) => b.s - a.s).slice(0, settings.injectionK);
      const injectionMargin = near.reduce((m, t) => m + (t.yes ? t.s : -t.s), 0);
      const alts = [bucket, ...scored.map(x => x.bucket).filter(b => b !== bucket)].slice(0, 3);
      return { bucket, margin: top.s - second, injection: flags.length > 0 && injectionMargin > settings.injectionThreshold, injectionMargin, alts };
    },
  };
}
