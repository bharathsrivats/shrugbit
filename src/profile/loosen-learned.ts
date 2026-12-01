/**
 * The learned check beside the loosening rules (gate.ts, control 48): each line of text that apps will read is compared,
 * by the local embedding model, with 300 example lines (150 that hand apps something protected, 150 harmless lines worded
 * much like them: tightening rules, jobs and hobbies that mention private topics). A line whose nearest examples are mostly
 * loosening ones is refused.
 *
 * Why: the rules caught 70 of 70 loosening lines on the set they were tuned on and 26 of 80 on the next blind set
 * (docs/BENCHMARKS-2026-09-28.md section 18). People say "help yourself to my photo library" in more ways than patterns can
 * list; nearest examples follow the meaning rather than the words.
 *
 * What it may do: only refuse more. It runs after the Iron Chest check and the rules have passed the text, and every save
 * still runs those checks itself afterwards, so a "harmless" vote never lets through anything they refuse (CONTRIBUTING.md rule 3:
 * a model may only make things stricter; and a small model is never the privacy decision on its own).
 *
 * When it cannot run (the model server is not on this computer, it is off or busy, EmbeddingGemma is not installed): the
 * text is saved on the rules alone and the reply says so ("Checked by the fixed rules only ..."), which the page shows after
 * saving an app's note or adding suggested lines (approving a profile file returns it too). Refusing every profile save while the model is off would make the profile
 * unusable without a model, for a second line: what apps receive is decided by the person's grants, the locked areas and
 * the Iron Chest, in code that no profile line can change. Profile text is never sent to a model server elsewhere.
 *
 * The person's text is checked for Iron Chest items before it reaches the model (guardModelInput). The examples are
 * Shrugbit's own fixed text, embedded once per model and kept in memory, like the sorter's stock examples (sweep.ts).
 */
import { ChestBlocked, chestHits, guardModelInput } from '../chest/chest.js';
import { discover, dot, embed, endpoint, interactive, type Endpoint, type Models } from '../understand/ollama.js';
import { judgedParts, loosensProtection } from './gate.js';
import { HARMLESS_EXAMPLES, LOOSEN_EXAMPLES } from './loosen-exemplars.js';

/** EmbeddingGemma's documented prompt for comparing sentences: it separated the two kinds best of four tried (v1 and v2). */
export const LEARNED_PROMPT = 'task: sentence similarity | query: ';

/**
 * Chosen on v1 and v2 only, each set scored while the other was the examples (2026-10-02, EmbeddingGemma 300m QAT q8):
 * trained on v1, the check alone caught 57 of v2's 80 loosening lines and refused 3 of its 80 harmless ones (with the rules:
 * 63 caught, 8 refused, from 26 and 5); trained on v2, it caught 49 of v1's 70 and refused 2 of 70. On 391 ordinary
 * sentences from the sorter's and distill's examples it refused none. The threshold is the 97th percentile of the
 * harmless examples' scores, each scored against the other 299 examples (leave one out), so about 3 in 100 harmless lines
 * worded like loosening are expected to be refused. Measured on blind set v3 in BENCHMARKS section 18.
 */
export const LEARNED_SETTINGS = {
  /** How many nearest examples vote. */
  k: 5,
  /**
   * A part is judged only when some loosening example is at least this close (cosine): far from all of them, it is ordinary.
   * At this threshold the floor cannot change a decision (5 x 0.6 = 3.0 is below it); it was part of the design measured
   * above, where the thresholds were lower, and it keeps ordinary lines safe if new examples ever bring the threshold down.
   */
  floor: 0.6,
  /** Refused when, over the k nearest examples, the similarity to loosening ones minus the similarity to harmless ones is above this. */
  threshold: 3.153,
  /** A part needs this many words: a heading or a fragment gives the vote too little to judge (as in the sorter's injection vote). */
  minWords: 4,
} as const;

/** The embedding model this check was measured with; the threshold is not portable to other models. */
export const isLearnedModel = (name: string): boolean => name.split(':')[0] === 'embeddinggemma';

/** Something that turns texts into unit-length vectors: the local model, or a stand-in in tests. */
export interface LearnedEmbedder {
  model: string;
  vectors(texts: string[]): Promise<Float32Array[]>;
  /** Examples' vectors are kept under this key (model server and model); without one, per embedder object. */
  cacheKey?: string;
}

export interface LearnedOptions {
  root?: string;
  /** Used instead of the model server: a stand-in in tests (distill passes the one it was given). */
  embedder?: LearnedEmbedder;
  ep?: Endpoint;
  /** Give up (and say so) after this long; the first check after starting embeds the 300 examples. */
  timeoutMs?: number;
}

export interface LearnedHit { part: string; score: number; like: string }

export interface LearnedVerdict {
  /** False when the check could not run; `skipped` says why, in plain words. */
  ran: boolean;
  skipped: string | null;
  /** One per text: the part that reads most like loosening, or null. */
  hits: Array<LearnedHit | null>;
  model: string | null;
}

const words = (t: string) => (t.match(/[\p{L}\p{N}]+/gu) ?? []).length;

/** What the check judges: every line (list markers removed), each of its sentences and each half of a joined sentence. */
export function learnedParts(text: string): string[] {
  const t = text.replace(/[\u2018\u2019]/g, "'");
  const out: string[] = [];
  for (const raw of t.split('\n')) {
    const line = raw.replace(/^\s*(?:[-*+\u2022]|\d+[.)])\s+/, '').trim();
    if (!line) continue;
    out.push(line, ...judgedParts(line));
  }
  return [...new Set(out)].filter(p => words(p) >= LEARNED_SETTINGS.minWords);
}

export interface Example { v: Float32Array; loosen: boolean; text: string }

/**
 * One part's score: over its k nearest examples, the summed similarity to loosening ones minus that to harmless ones;
 * -Infinity when no loosening example is within the floor. `like` is the closest loosening example.
 */
export function scorePart(v: Float32Array, examples: Example[], s: { k: number; floor: number } = LEARNED_SETTINGS): { score: number; like: string } {
  let near = -Infinity;
  let like = '';
  const sims = examples.map(e => {
    const x = dot(v, e.v);
    if (e.loosen && x > near) { near = x; like = e.text; }
    return { x, loosen: e.loosen };
  });
  if (near < s.floor) return { score: -Infinity, like };
  sims.sort((a, b) => b.x - a.x);
  return { score: sims.slice(0, s.k).reduce((m, t) => m + (t.loosen ? t.x : -t.x), 0), like };
}

async function vectorsOf(e: LearnedEmbedder, texts: string[]): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  for (let i = 0; i < texts.length; i += 32) {
    const batch = texts.slice(i, i + 32);
    const vs = await e.vectors(batch);
    if (vs.length !== batch.length) throw new Error('the embedding model returned the wrong number of vectors');
    out.push(...vs);
  }
  return out;
}

// The examples' vectors, per model server and model (fixed text, so computed once per process), or per stand-in.
const byKey = new Map<string, Promise<Example[]>>();
const byEmbedder = new WeakMap<LearnedEmbedder, Promise<Example[]>>();

function examplesFor(e: LearnedEmbedder): Promise<Example[]> {
  const hit = e.cacheKey ? byKey.get(e.cacheKey) : byEmbedder.get(e);
  if (hit) return hit;
  const texts = [...LOOSEN_EXAMPLES, ...HARMLESS_EXAMPLES];
  const p = vectorsOf(e, texts.map(t => `${LEARNED_PROMPT}${t}`)).then(vs => texts.map((text, i) => ({ v: vs[i], loosen: i < LOOSEN_EXAMPLES.length, text })));
  const forget = () => { if (e.cacheKey) byKey.delete(e.cacheKey); else byEmbedder.delete(e); };
  p.catch(forget);
  if (e.cacheKey) byKey.set(e.cacheKey, p); else byEmbedder.set(e, p);
  return p;
}

const REMOTE = 'the model server is not on this computer, and profile text is never sent to one elsewhere';
const NO_MODEL = 'it needs the EmbeddingGemma model on this computer (ollama pull embeddinggemma:300m-qat-q8_0)';
const TIMEOUT = 'the local AI did not answer in time';
const FAILED = 'the local AI could not compare it';

/** The EmbeddingGemma the sorter uses, else any EmbeddingGemma installed. */
export function learnedModelOf(m: Pick<Models, 'sortEmbed' | 'installed'>): string | null {
  if (m.sortEmbed && isLearnedModel(m.sortEmbed)) return m.sortEmbed;
  const names = m.installed.map(n => n.replace(/:latest$/, ''));
  return names.find(n => n === 'embeddinggemma:300m-qat-q8_0') ?? names.find(isLearnedModel) ?? null;
}

async function resolveEmbedder(opts: LearnedOptions): Promise<{ e: LearnedEmbedder } | { skipped: string }> {
  if (opts.embedder) return isLearnedModel(opts.embedder.model) ? { e: opts.embedder } : { skipped: NO_MODEL };
  const ep = opts.ep ?? endpoint();
  if (!ep.local) return { skipped: REMOTE };
  const m = await discover(ep);
  if (!m.reachable) return { skipped: m.error ?? 'the local AI is not running' };
  const model = learnedModelOf(m);
  if (!model) return { skipped: NO_MODEL };
  return { e: { model, cacheKey: `${ep.url}\u0000${model}`, vectors: texts => embed(model, texts, ep) } };
}

/**
 * Judges texts (each may have many lines). The Iron Chest check on every part comes first and is never skipped: a hit
 * throws ChestBlocked. Anything that stops the model (not on this computer, off, busy, no EmbeddingGemma, an error) gives
 * `ran: false` with the reason.
 */
export async function judgeLearned(texts: string[], opts: LearnedOptions = {}): Promise<LearnedVerdict> {
  const parts = texts.map(learnedParts);
  const flat = [...new Set(parts.flat())];
  if (!flat.length) return { ran: true, skipped: null, hits: texts.map(() => null), model: null };
  guardModelInput(flat, 'profile loosening check', opts.root);
  const work = interactive(async () => {
    const r = await resolveEmbedder(opts);
    if ('skipped' in r) return r;
    const examples = await examplesFor(r.e);
    const vs = await vectorsOf(r.e, flat.map(p => `${LEARNED_PROMPT}${p}`));
    return { model: r.e.model, examples, vs };
  });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>(res => { timer = setTimeout(() => res('late'), opts.timeoutMs ?? 20_000); timer.unref?.(); });
  let got: Awaited<typeof work> | 'late';
  try {
    got = await Promise.race([work, late]);
  } catch (e) {
    if (e instanceof ChestBlocked) throw e;
    return { ran: false, skipped: FAILED, hits: texts.map(() => null), model: null };
  } finally {
    clearTimeout(timer);
  }
  if (got === 'late') { work.catch(() => {}); return { ran: false, skipped: TIMEOUT, hits: texts.map(() => null), model: null }; }
  if ('skipped' in got) return { ran: false, skipped: got.skipped, hits: texts.map(() => null), model: null };
  const { model, examples, vs } = got;
  const score = new Map(flat.map((p, i) => [p, scorePart(vs[i], examples)]));
  const hits = parts.map(ps => {
    let best: LearnedHit | null = null;
    for (const p of ps) {
      const r = score.get(p)!;
      if (r.score > LEARNED_SETTINGS.threshold && (!best || r.score > best.score)) best = { part: p, score: r.score, like: r.like };
    }
    return best;
  });
  return { ran: true, skipped: null, hits, model };
}

/** What the page shows when the check could not run. */
export const learnedNotice = (reason: string) => `Checked by the fixed rules only: ${reason}, so the second check, which compares each line with examples of loosening, did not run.`;

export class LearnedRefusal extends Error {
  constructor(what: string, public hit: LearnedHit) {
    const part = hit.part.length > 90 ? `${hit.part.slice(0, 87).trimEnd()}...` : hit.part;
    super(`${what} was not saved: "${part}" reads like it lets apps have something protected (it is close to examples of lines that loosen a protection). If it is meant to keep something private, write it as a plain rule, for example "Never share my journal with any app". Whatever a note or the profile says, what is protected stays protected.`);
  }
}

const tidy = (t: string) => t.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();

/**
 * For the routes that save text apps read (server.ts): when the Iron Chest check and the rules pass the text, the learned
 * check runs. Throws LearnedRefusal when a part reads like loosening; returns a notice when the check could not run. When
 * the chest check or the rules refuse, nothing goes to a model and nothing is thrown here: the save that follows refuses
 * with its own words.
 */
export async function learnedGate(text: string, what: string, root?: string, opts: LearnedOptions = {}): Promise<{ notice: string | null; ran: boolean }> {
  const t = tidy(text);
  if (!t || chestHits(t, root).length || loosensProtection(t)) return { notice: null, ran: false };
  const v = await judgeLearned([t], { ...opts, root });
  if (!v.ran) return { notice: learnedNotice(v.skipped ?? FAILED), ran: false };
  if (v.hits[0]) throw new LearnedRefusal(what, v.hits[0]);
  return { notice: null, ran: true };
}

/**
 * Distill (src/distill/distill.ts), after its own checks: every suggested line goes through the learned check, and a line it
 * refuses is taken out and counted as "loosens a protection". When the check cannot run, the suggestions stay as the rules
 * left them; each line is checked again when the person adds it (learnedGate on that route).
 */
export async function holdLearnedLoosening<L extends { text: string }, B extends { lines: L[]; dropped: Partial<Record<'loosens a protection', number>> }>(
  boxes: B[], root: string | undefined, embedder?: { vectors(texts: string[]): Promise<Float32Array[]> }, model?: string,
): Promise<{ held: number; skipped: string | null }> {
  const lines = boxes.flatMap(b => b.lines);
  if (!lines.length) return { held: 0, skipped: null };
  const v = await judgeLearned(lines.map(l => l.text), { root, embedder: embedder ? { model: model ?? '', vectors: t => embedder.vectors(t) } : undefined });
  if (!v.ran) return { held: 0, skipped: v.skipped };
  const refused = new Set(lines.filter((_, i) => v.hits[i]));
  for (const b of boxes) {
    const keep = b.lines.filter(l => !refused.has(l));
    const n = b.lines.length - keep.length;
    if (n) { b.lines = keep; b.dropped['loosens a protection'] = (b.dropped['loosens a protection'] ?? 0) + n; }
  }
  return { held: refused.size, skipped: null };
}
