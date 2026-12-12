/**
 * Hybrid retrieval: keyword (BM25 over text plus analyst notes) and meaning
 * (embeddings of the chunk, its context, and its questions), fused by
 * reciprocal rank. The sharing level is always read from the live vault, never
 * from the index, so a note made private stops appearing immediately.
 */
import { listContext } from '../context/vault.js';
import { stem, tokenize } from '../context/tokenize.js';
import type { ContextFile, ContextKind, Share } from '../context/doc.js';
import { strictest, type Silo } from '../context/silo.js';
import { analyzeVault, safeTitle, type FileAnalysis, type SpanView } from '../sentinel/analyze.js';
import { chunkFile, indexable, type Chunk } from './chunk.js';
import type { AnalystNote } from './notes.js';
import { discover, dot, embed, endpoint, mayProcess, prefixes, sticky, type Endpoint } from './ollama.js';
import { crossLanguage, embedTexts, installedMultilingual, isMultilingual, textLanguage } from './indexer.js';
import { withoutChest } from '../chest/chest.js';
import { IndexStore } from './store.js';
import { latinOf, sameSound, skeleton } from '../sentinel/translit.js';

export interface RetrieveOptions {
  /**
   * Which passages this caller may see, judged live: the note's sharing level and section, and every
   * sentence in the passage as it stands now (its silo, bucket and state).
   */
  allow: (share: Share, kind: ContextKind, fileId: string, silo: Silo | null, secret: boolean, x?: { file: ContextFile; spans: SpanView[] }) => boolean;
  k?: number;
  mode?: 'hybrid' | 'keyword' | 'meaning';
  /** Add analyst-note text to keyword search. */
  useNotes?: boolean;
  /** Which vectors meaning search compares against: plain text, text with its note, generated questions. */
  vectorRoles?: 'raw' | 'raw+ctx' | 'raw+q' | 'all';
  /** Weighted reciprocal rank fusion for hybrid mode. */
  fusion?: { keyword: number; meaning: number };
  /** The rank constant of that fusion: small values let rank differences matter on a small vault. */
  rrfK?: number;
  /**
   * The caller is an app. It is ranked only by text it may read: never a note's own title or section headings (apps are
   * not shown them) and never analyst notes written from them. 
   */
  forApp?: boolean;
  /**
   * Relevance floor. A passage with no keyword match is kept only if the question is closer to it than
   * a content-free question is, by at least this much. Off when unset.
   */
  floor?: number;
  ep?: Endpoint;
  /**
   * The vault as the caller already read it for this request. A search read every note twice (once to list what the
   * app may see, once here), and reading means checking every note file for changes; passing the first read saves the
   * second. Never kept across requests: an edit made outside Shrugbit must be seen on the next request.
   */
  snapshot?: VaultSnapshot;
  /**
   * The owner asked one of the Ask page's suggested questions, which stands for an area of life ("What are my interests?" for
   * interests). Passages filed in that area, among those this caller may already see, come first, so the question surfaces its own
   * area's notes even when no word of it is in them ("I paint watercolour harbours on weekends." never came up).
   * Ignored for an app (forApp): only the owner's own page passes it. Ignored too when the model is on another machine, so nothing
   * extra is sent there. It reorders and adds what `allow` already let through; it never lets more through.
   */
  area?: Silo;
  /**
   * What the embedder reads in place of the query (design E, ASK-ORACLE-P1): for an app's question while the Iron Chest holds an item of
   * words, the question with every stretch the readable notes cannot vouch for replaced by a marker (understand/vouch.ts). The keyword search
   * still reads the query as typed, here on this computer. Unset: the query, as always.
   */
  meaningText?: string;
  /** What the chat model reads as the question in place of the typed one (the same vouched text; ask.ts). Unset: the question. */
  modelQuestion?: string;
}

export interface VaultSnapshot { files: ContextFile[]; analyses: FileAnalysis[] }

/** One read of the vault for one request: the notes and their analyses, to pass to every step that needs them. */
export function snapshotVault(root?: string): VaultSnapshot {
  const files = listContext(root);
  return { files, analyses: analyzeVault(root, files) };
}

/**
 * Defaults from scripts/eval-understand.ts:
 * best of 30 setups on 20 tuning questions, then checked on 12 held-out questions (MRR 0.931 vs 0.917 for meaning-only).
 * Question vectors are off: they lowered MRR in every setup that used them.
 */
export const DEFAULT_ROLES: NonNullable<RetrieveOptions['vectorRoles']> = 'raw+ctx';
export const DEFAULT_FUSION = { keyword: 1, meaning: 3 };
// Chosen on the 20 tuning questions, confirmed on the 12 held-out ones.
export const DEFAULT_RRF_K = 5;
/** A question with no content: how close a passage is to it measures how close it is to everything. */
export const NULL_QUERY = 'a note';
// Chosen on the tuning questions plus unanswerable ones: every relevant
// passage kept; held out, 10 of 11 relevant kept and 3 of 4 unanswerable refused with mxbai-embed-large.
export const DEFAULT_FLOOR = 0.07;
/**
 * The floor of the multilingual vector, against its own model's content-free question: a passage in another language than
 * the question is kept by meaning alone only this far above it. Chosen on simulated development sentences with embeddinggemma (questions
 * in English over notes in Portuguese, Spanish and German, and the other way round): related pairs 0.29 to 0.42 above, unrelated ones
 * 0.13 at most. Not a measured result: a fixed in advance run on unseen people who write in two languages is what would show one.
 */
export const CROSS_LANGUAGE_FLOOR = 0.2;
/** Passages not in the index yet that are embedded with a question: one batch, so a question waits for one call. */
export const LATE_EMBED_MAX = 32;

export interface Hit {
  chunk: Chunk;
  /** The live sentences behind this passage. */
  spans: SpanView[];
  note: AnalystNote | null;
  score: number;
  keywordRank: number | null;
  meaningRank: number | null;
  meaning: number;
}

export interface Retrieval {
  hits: Hit[];
  mode: 'hybrid' | 'keyword' | 'meaning';
  fallback?: string;
  /** Passages this caller may read that the search index has not reached yet, found by their words only. */
  late?: number;
}

/**
 * The index's passages whose sentences are all still in the vault, and the sentences they cover. A passage holding a
 * sentence no model may read now (an instruction to an AI, junk, an Iron Chest item added since) covers nothing.
 */
function indexed(store: IndexStore, analyses: Map<string, FileAnalysis>): { chunks: Chunk[]; covered: Set<string> } {
  const chunks: Chunk[] = [];
  const covered = new Set<string>();
  for (const c of store.chunks()) {
    const a = analyses.get(c.fileId);
    if (!a || !c.spans.length) continue;
    const spans = c.spans.map(k => a.byKey.get(k));
    if (spans.some(s => !s)) continue; // the note changed since indexing
    chunks.push(c);
    if (spans.every(s => indexable(s!))) for (const k of c.spans) covered.add(k);
  }
  return { chunks, covered };
}

/**
 * An app's passages, cut from the sentences it may read and from nothing else. The index cuts passages from the whole note and groups neighbouring sentences
 * only while they share an area, so a sentence an app may not see, between two it may, split them into two passages;
 * without it they were one. Which passage a search found, how an answer was grounded and how ties were ordered then told
 * the app that something it may not see sits there. Cut from the app's own sentences, its passages are the same whether
 * the hidden ones exist or not. Headings and dividers the app may read still end a passage, as they do in the index.
 */
function appPassages(snap: VaultSnapshot, live: Map<string, ContextFile>, allow: RetrieveOptions['allow']): Chunk[] {
  const out: Chunk[] = [];
  for (const a of snap.analyses) {
    const f = live.get(a.file.id);
    if (!f) continue;
    const mine = a.spans.filter(s => allow(f.share, f.kind, f.id, s.silo, s.secret, { file: f, spans: [s] }));
    if (mine.some(indexable)) out.push(...chunkFile(f, { ...a, spans: mine }));
  }
  return out;
}

/**
 * The sentences an app's passages are cut from (appPassages): the ones it may read that a model may read. Iron Chest lines are out of them
 * already (sentinel/analyze.ts holds them as secret). Read by the vouching of an app's question (understand/vouch.ts) and by its number
 * rule (ask.ts): what the readable notes say, decided without the chest.
 */
export function readableSentences(snap: VaultSnapshot, allow: RetrieveOptions['allow']): string[] {
  const live = new Map(snap.files.map(f => [f.id, f]));
  const out: string[] = [];
  for (const a of snap.analyses) {
    const f = live.get(a.file.id);
    if (!f) continue;
    for (const s of a.spans) if (indexable(s) && allow(f.share, f.kind, f.id, s.silo, s.secret, { file: f, spans: [s] })) out.push(s.text);
  }
  return out;
}

/** The index's vectors by the words of their passage, for passages cut from an app's own sentences. */
function byWords(chunks: Chunk[], vectors: Map<string, Map<string, Float32Array>>): (c: Chunk) => Map<string, Float32Array> | undefined {
  const m = new Map<string, Map<string, Float32Array>>();
  for (const c of chunks) { const v = vectors.get(c.id); if (v?.has('body') && !m.has(c.text)) m.set(c.text, v); }
  return c => m.get(c.text);
}

/** How far the search index lags the notes: sentences it has not reached, plus passages without the vector apps are ranked by. 0 when current. */
export function indexBehind(root: string | undefined, snapshot?: VaultSnapshot): number {
  const snap = snapshot ?? snapshotVault(root);
  const store = new IndexStore(root);
  try {
    const { covered } = indexed(store, new Map(snap.analyses.map(a => [a.file.id, a])));
    let n = store.lackingRole('body');
    // Passages whose note is gone count too: otherwise a plain Trash read as current and started no clean-up.
    n += store.orphanCount(new Set(snap.analyses.map(a => a.file.id)));
    for (const a of snap.analyses) for (const s of a.spans) if (indexable(s) && !covered.has(s.key)) n++;
    return n;
  } finally {
    store.close();
  }
}

/**
 * Everyday words that name nothing (English and Spanish articles, pronouns, question and linking words), as `tokenize` writes them.
 * A profile line "My favourite colour is teal" was offered for a question about a plumber because both hold "is" and "my":
 * a profile line must share a word that names something. Keyword search over the notes still counts every word (see retrieve).
 */
export const EVERYDAY_WORDS = new Set(('a an the of to in on for with at by from and or but is are was were be been am do does did has have had will would can '
  + 'could should shall may might must what whats which who whos whom whose when where why how my me mine we our ours you your yours he his him '
  + 'she her hers they their them it its this that these those there here im ive id dont doesnt any some all just about into than then so if not '
  + 'no also too very el la los las lo un una unos unas de del al en que cual quien cuando donde como por para con mi mis tu tus su sus se es son y o')
  .split(' ').flatMap(w => [w, stem(w)]));
/** A question's words without the everyday ones: what a profile line must share with the question to be offered (ask.ts extraHits). */
export const searchWords = (question: string): string[] => tokenize(question).filter(w => !EVERYDAY_WORDS.has(w));

/** Runs of Devanagari, and of kana, in a passage: the words a Latin-letter question may name in another script. */
const OTHER_SCRIPT_RUN = /[\p{Script=Devanagari}]+|[\p{Script=Hiragana}\p{Script=Katakana}ー]+/gu;
/**
 * Keyword search across scripts (development persons F and G): a question typed in Latin letters about notes written in
 * Devanagari or kana shared no word with them ("When is Pinki Mausi's birthday?" over "पिंकी (मौसी) - 19 दिसंबर", "When is
 * Obaachan's birthday?" over "おばあちゃん 1/15"), and the passage was not found at all. Each word of the question that names
 * something (not an everyday word) is compared with the passage's Devanagari words and kana runs written in Latin letters, the way
 * the answer check compares names (src/sentinel/translit.ts): the same sound ("Pinki" and "पिंकी", "Kanpur" and "कानपुर"), or, for a
 * word of four letters or more, inside a run of kana ("Chikuwa" in "ちくわのお世話メモ"). A match adds one marked word to both sides,
 * so it only ever meets a match. Search only: it decides which passages are read, and every answer check still runs on what is quoted.
 */
export function soundMatches(question: string, passage: string): string[] {
  const runs = passage.normalize('NFC').match(OTHER_SCRIPT_RUN);
  if (!runs) return [];
  const asked = questionSounds(question);
  if (!asked.length) return [];
  const forms = runs.map(r => ({ latin: latinOf(r), kana: !/\p{Script=Devanagari}/u.test(r) }));
  return asked.filter(w => forms.some(f => sameSound(w, f.latin) || (f.kana && skeleton(w).length >= 4 && skeleton(f.latin).includes(skeleton(w))))).map(w => `~${skeleton(w)}`);
}
/** The words of a question that may name something in another script: Latin letters, three or more, not an everyday word. */
export function questionSounds(question: string): string[] {
  return [...new Set((question.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter(w => !EVERYDAY_WORDS.has(w) && !EVERYDAY_WORDS.has(stem(w)) && skeleton(w).length >= 3))];
}

export function bm25(docs: string[][], query: string[], k1 = 1.2, b = 0.75, idfPower = 1): number[] {
  const N = docs.length;
  if (N === 0 || query.length === 0) return docs.map(() => 0);
  const avgdl = docs.reduce((s, d) => s + d.length, 0) / N || 1;
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  const terms = [...new Set(query)];
  return docs.map(d => {
    const tf = new Map<string, number>();
    for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
    let s = 0;
    for (const t of terms) {
      const f = tf.get(t) ?? 0;
      if (!f) continue;
      const n = df.get(t) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      s += Math.pow(idf, idfPower) * (f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.length) / avgdl));
    }
    return s;
  });
}

/** Reciprocal rank fusion (k = 60): robust without tuning score scales. Optional per-list weights. */
export function rrf(ranks: Array<number | null>, k = 60, weights?: number[]): number {
  return ranks.reduce<number>((s, r, i) => (r === null ? s : s + (weights?.[i] ?? 1) / (k + r)), 0);
}

function noteText(n: AnalystNote | null | undefined): string {
  return n ? ` ${n.summary} ${n.topics.join(' ')} ${n.entities.join(' ')} ${n.questions.join(' ')}` : '';
}

export async function retrieve(root: string | undefined, query: string, opts: RetrieveOptions): Promise<Retrieval> {
  const k = opts.k ?? 6;
  const ep = opts.ep ?? endpoint();
  const useNotes = opts.useNotes ?? true;
  const roles = opts.vectorRoles ?? DEFAULT_ROLES;
  const roleOk = (role: string) => role === 'raw' || (role === 'ctx' && (roles === 'raw+ctx' || roles === 'all')) || (role.startsWith('q') && (roles === 'raw+q' || roles === 'all'));
  const snap = opts.snapshot ?? snapshotVault(root);
  const live = new Map(snap.files.map(f => [f.id, f]));
  const analyses = new Map(snap.analyses.map(a => [a.file.id, a]));
  const spansOf = new Map<string, SpanView[]>();
  const store = new IndexStore(root);
  try {
    const notes = store.notes();
    // An app's passages are cut from the sentences it may read (appPassages); everyone else's come from the index.
    const own = opts.forApp ? appPassages(snap, live, opts.allow) : null;
    const ix = own ? { chunks: [], covered: new Set<string>() } : indexed(store, analyses);
    // What the index has not reached yet (a note added or edited since it was built, or an index never built) is cut
    // into passages on the spot, so it is found until the index catches up. Before, a question about a new note got a
    // confident "not in my notes".
    const late = new Set<string>();
    const lateChunks: Chunk[] = [];
    const known = new Set(ix.chunks.map(c => c.id));
    for (const a of own ? [] : snap.analyses) {
      if (!a.spans.some(s => !ix.covered.has(s.key) && indexable(s))) continue;
      for (const c of chunkFile(a.file, a)) if (!known.has(c.id) && c.spans.some(k => !ix.covered.has(k))) { late.add(c.id); lateChunks.push(c); }
    }
    // For an app, late is a passage whose words no passage in the index has.
    if (own) { const reached = new Set(store.chunks().map(c => c.text)); for (const c of own) if (!reached.has(c.text)) late.add(c.id); }
    // Live sharing level, section and sentences win over the snapshot in the index. A passage whose
    // sentences changed since indexing, or that holds a sentence no model may read, is never used.
    const chunks = (own ?? [...ix.chunks, ...lateChunks])
      .map(c => {
        const f = live.get(c.fileId);
        const a = analyses.get(c.fileId);
        if (!f || !a || !c.spans.length) return null;
        const spans = c.spans.map(k => a.byKey.get(k));
        if (spans.some(s => !s || !indexable(s))) return null;
        const ok = spans as SpanView[];
        if (!opts.allow(f.share, f.kind, c.fileId, strictest(ok.map(s => s.silo)), ok.some(s => s.secret), { file: f, spans: ok })) return null;
        spansOf.set(c.id, ok);
        // The live title, unless it holds a secret or an Iron Chest item: then the neutral one the index was built with.
        return { ...c, share: f.share, kind: f.kind, title: safeTitle(a) };
      })
      .filter((c): c is Chunk => c !== null);
    if (chunks.length === 0) return { hits: [], mode: opts.mode ?? 'hybrid' };
    const lateSeen = chunks.filter(c => late.has(c.id)).length;

    // Only profile lines drop them (ask.ts).
    // A word of the question that names something in another script also matches it there (soundMatches).
    const sounds = questionSounds(query).map(w => `~${skeleton(w)}`);
    const qTokens = [...tokenize(query), ...sounds];
    const kw = bm25(chunks.map(c => {
      const own = opts.forApp ? c.text : `${c.title} ${c.heading} ${c.text}${useNotes ? noteText(notes.get(c.id)) : ''}`;
      return [...tokenize(own), ...(sounds.length ? soundMatches(query, opts.forApp ? c.text : `${c.title} ${c.heading} ${c.text}`) : [])];
    }), qTokens, 1.2, 0.75, opts.meaningText !== undefined ? 2 : 1);

    let meaning: number[] | null = null;
    let baseline: number[] | null = null;
    let fallback: string | undefined;
    let lateEmbedded = 0;
    /** The multilingual margin of a passage in another language than the question, kept above its floor; -1 elsewhere. */
    let cross: number[] | null = null;
    const wantMeaning = (opts.mode ?? 'hybrid') !== 'keyword';
    if (wantMeaning) {
      // Not allowed first: such a server is not asked anything. A server that answers but has no embedding model is not
      // "not running": the person is told which of the two it is, and what to do.
      const models = !ep.local && !ep.remoteAllowed ? null : await discover(ep);
      if (!models) fallback = 'the model server is not on this Mac, so this used keywords only';
      else if (!models.reachable) fallback = 'the local AI is not running, so this used keywords only';
      else if (!models.embed) fallback = 'no embedding model is installed (run: ollama pull mxbai-embed-large), so this used keywords only';
      else {
        // Query with the model that built the index; vectors from different models are not comparable.
        const model = sticky(store.indexEmbedModel(), models.installed, models.embed)!;
        const want = (r: string) => (opts.forApp ? r === 'body' : roleOk(r));
        const vectors = store.vectors(model, opts.forApp ? { only: 'body' } : { not: 'body' });
        // An app's passage is looked up by its words: the 'body' vector is made from the passage's words alone.
        const vecOf = own ? byWords(store.chunks(), vectors) : (c: Chunk) => vectors.get(c.id);
        // Late passages are embedded with the question (one batch, best word matches first) under the index build's
        // own rules: nothing this model server may not process, nothing holding an Iron Chest item. The rest are found
        // by their words only.
        // For an app, so are passages without its kind of vector.
        const role = opts.forApp ? 'body' : 'raw';
        const lacking = (c: Chunk) => late.has(c.id) || (!!opts.forApp && !vecOf(c)?.has('body'));
        const lateIdx = chunks.map((c, i) => ({ c, i }))
          .filter(x => lacking(x.c) && mayProcess(x.c.share, ep) && (ep.local || x.c.state !== 'secret'))
          .sort((a, b) => kw[b.i] - kw[a.i] || a.i - b.i)
          .slice(0, LATE_EMBED_MAX);
        const lateTexts = lateIdx.length ? withoutChest(lateIdx.map(x => ({ id: x.c.id, text: embedTexts(x.c, undefined, model).find(e => e.role === role)!.text })), t => t.text, 'search', root) : [];
        const head = [`${prefixes(model).query}${opts.meaningText ?? query}`, ...(opts.floor !== undefined ? [`${prefixes(model).query}${NULL_QUERY}`] : [])];
        const out = await embed(model, [...head, ...lateTexts.map(t => t.text)], ep);
        const [qv, nv] = [out[0], opts.floor !== undefined ? out[1] : undefined];
        const lateVec = new Map(lateTexts.map((t, j) => [t.id, out[head.length + j]]));
        lateEmbedded = [...lateVec.keys()].filter(id => late.has(id)).length;
        const best = (q: Float32Array, c: Chunk) => {
          const fly = lateVec.get(c.id);
          if (fly) return dot(q, fly);
          const byRole = vecOf(c);
          if (!byRole) return -1;
          let b = -1;
          for (const [r, v] of byRole) {
            if (!want(r)) continue;
            b = Math.max(b, dot(q, v));
          }
          return b;
        };
        meaning = chunks.map(c => best(qv, c));
        if (nv) baseline = chunks.map(c => best(nv, c));
        // An app's question in another language than a passage: the index's model is English-first, so it is also ranked by a
        // multilingual model's 'body' vector, against that model's own content-free question and floor. Only passages in the other
        // language take part, so a question and notes in one language are ranked exactly as before, and nothing more is called for them.
        // Which passages take part is read from the question and this app's own passages, never from a note it cannot see.
        const second = opts.forApp && (opts.mode ?? 'hybrid') === 'hybrid' && !isMultilingual(model) ? installedMultilingual(models.installed) : null;
        const qLang = second ? textLanguage(query) : null;
        const crossIdx = second ? chunks.map((c, i) => ({ c, i })).filter(x => crossLanguage(qLang, x.c.text) && mayProcess(x.c.share, ep) && (ep.local || x.c.state !== 'secret')) : [];
        if (second && crossIdx.length) {
          const p2 = prefixes(second);
          const vec2 = byWords(store.chunks(), store.vectors(second, { only: 'body' }));
          const missing = crossIdx.filter(x => !vec2(x.c)?.has('body')).slice(0, LATE_EMBED_MAX);
          const fly2 = missing.length ? withoutChest(missing.map(x => ({ id: x.c.id, text: `${p2.doc}${x.c.text}` })), t => t.text, 'search', root) : [];
          const head2 = [`${p2.query}${opts.meaningText ?? query}`, `${p2.query}${NULL_QUERY}`];
          const out2 = await embed(second, [...head2, ...fly2.map(t => t.text)], ep);
          const flyVec = new Map(fly2.map((t, j) => [t.id, out2[head2.length + j]]));
          cross = new Array<number>(chunks.length).fill(-1);
          for (const { c, i } of crossIdx) {
            const v = flyVec.get(c.id) ?? vec2(c)?.get('body');
            if (!v) continue;
            const margin = dot(out2[0], v) - dot(out2[1], v);
            if (opts.floor === undefined || margin >= CROSS_LANGUAGE_FLOOR) cross[i] = margin;
          }
        }
      }
    }

    const rankOf = (scores: number[], keep: (s: number) => boolean) => {
      const order = scores.map((s, i) => ({ s, i })).filter(x => keep(x.s)).sort((a, b) => b.s - a.s || a.i - b.i);
      const r = new Array<number | null>(scores.length).fill(null);
      order.forEach((x, pos) => { r[x.i] = pos + 1; });
      return r;
    };
    const kwRank = rankOf(kw, s => s > 0);
    const mRank = meaning ? rankOf(meaning, s => s > -1) : new Array<number | null>(chunks.length).fill(null);
    if (cross) {
      // The higher of the two meaning ranks: the passage competes at its place among the passages in the other language.
      const cRank = rankOf(cross, s => s > -1);
      cRank.forEach((r, i) => { if (r !== null && (mRank[i] === null || r < mRank[i]!)) mRank[i] = r; });
    }
    const mode: Retrieval['mode'] = meaning ? (opts.mode === 'meaning' ? 'meaning' : opts.mode === 'keyword' ? 'keyword' : 'hybrid') : 'keyword';

    const scored = chunks.map((c, i) => {
      const w = opts.fusion ?? DEFAULT_FUSION;
      const score = mode === 'keyword' ? kw[i] : mode === 'meaning' ? (meaning![i] > -1 ? meaning![i] : 0) : rrf([kwRank[i], mRank[i]], opts.rrfK ?? DEFAULT_RRF_K, [w.keyword, w.meaning]);
      const relevant = opts.floor === undefined || !meaning || !baseline || kw[i] > 0 || meaning[i] - baseline[i] >= opts.floor || (!!cross && cross[i] > -1);
      return { chunk: c, spans: spansOf.get(c.id) ?? [], note: notes.get(c.id) ?? null, score: relevant ? score : 0, keywordRank: kwRank[i], meaningRank: mRank[i], meaning: meaning ? meaning[i] : 0 };
    }).filter(h => h.score > 0);
    scored.sort((a, b) => b.score - a.score || (a.chunk.id < b.chunk.id ? -1 : 1));
    // Not when the model is on another machine: the area would add passages, and an answer would send them there.
    if (opts.area && !opts.forApp && ep.local) {
      const inArea = (c: Chunk) => (spansOf.get(c.id) ?? []).some(s => s.silo === opts.area);
      const have = new Set(scored.map(h => h.chunk.id));
      const added = chunks.map((c, i) => ({ c, i })).filter(x => inArea(x.c) && !have.has(x.c.id))
        .map(({ c, i }) => ({ chunk: c, spans: spansOf.get(c.id) ?? [], note: notes.get(c.id) ?? null, score: 0, keywordRank: kwRank[i], meaningRank: mRank[i], meaning: meaning ? meaning[i] : 0 }));
      const all = [...scored, ...added];
      const first = all.filter(h => inArea(h.chunk));
      // The page draws the closest notes by score (ui/ask.ts), so the area's passages carry the top scores too, in their order (an added passage kept score 0 and fell out of the five drawn with on-device answers on).
      const top = all.reduce((m, h) => Math.max(m, h.score), 0);
      first.forEach((h, n) => { h.score = top + 1 + (first.length - n) / (first.length + 1); });
      scored.splice(0, scored.length, ...first, ...all.filter(h => !inArea(h.chunk)));
    }
    if (lateSeen > lateEmbedded && mode !== 'keyword') fallback ??= 'some of your newest notes are not in the search index yet, so they were matched by their words only';
    return { hits: scored.slice(0, k), mode, fallback, ...(lateSeen ? { late: lateSeen } : {}) };
  } finally {
    store.close();
  }
}

/** Device use (your own questions): everything the model endpoint may process; secrets only on this computer. */
export const deviceScope = (ep = endpoint()) => (share: Share, _kind?: ContextKind, _id?: string, _silo?: Silo | null, secret = false) => mayProcess(share, ep) && (ep.local || !secret);
