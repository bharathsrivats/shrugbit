/**
 * Build or refresh the local index: chunk every note, write analyst notes with
 * the local model, and embed chunks (plain, with context, and their questions).
 * Everything is keyed by content, so a second run
 * redoes only what changed. Private notes are never sent to a remote model.
 */
import { listContext } from '../context/vault.js';
import { analyzeVault } from '../sentinel/analyze.js';
import { chunkFile, type Chunk } from './chunk.js';
import { discover, embed, endpoint, mayProcess, prefixes, sticky, yieldToInteractive, type Endpoint } from './ollama.js';
import { writeNote, NOTES_PROMPT_VERSION, type AnalystNote } from './notes.js';
import { IndexStore, pruneIndexTo } from './store.js';
import { withoutChest } from '../chest/chest.js';

export interface IndexReport {
  files: number;
  chunks: number;
  notesWritten: number;
  notesReused: number;
  notesFailed: number;
  vectorsWritten: number;
  vectorsReused: number;
  skippedByPolicy: number;
  removed: number;
  ms: number;
  models: { embed: string | null; notes: string | null };
  endpoint: { url: string; local: boolean };
}

export interface Progress {
  phase: 'chunking' | 'notes' | 'embedding' | 'done';
  done: number;
  total: number;
}

/** What gets embedded for each role. The chunk's place in the vault travels with its text. */
export function embedTexts(c: Chunk, note: AnalystNote | undefined, model: string): Array<{ role: string; text: string }> {
  const p = prefixes(model);
  const base = `${c.heading}\n\n${c.text}`;
  // 'body' is what apps are ranked by: the passage's own words only. Apps are never shown a note's title or headings (a
  // title can hold anything), so those must not decide what an app finds either.
  const out = [{ role: 'raw', text: `${p.doc}${base}` }, { role: 'body', text: `${p.doc}${c.text}` }];
  if (note) {
    out.push({ role: 'ctx', text: `${p.doc}${base}\n\nSummary: ${note.summary}\nTopics: ${note.topics.join(', ')}` });
    // Generated questions lowered retrieval quality in the evaluation, so they are embedded only on request.
    if (process.env.SHRUGBIT_EMBED_QUESTIONS === '1') note.questions.forEach((q, i) => out.push({ role: `q${i}`, text: `${p.query}${q}` }));
  }
  return out;
}

/** Embedders that read many languages, best first (measured on the development persons F and G). */
export const MULTILINGUAL_EMBEDDERS = ['bge-m3', 'embeddinggemma:300m-qat-q8_0', 'embeddinggemma'];
/** The share of letters outside the Latin alphabet at which a vault counts as non-English for search. */
export const NON_LATIN_SHARE = 0.25;
/** The multilingual embedder to build a new index with, or null when the notes are English (mostly Latin script with English's function
 * words), too short to judge, or none is installed. */
export function multilingualEmbedder(texts: string[], installed: string[]): string | null {
  let letters = 0;
  let other = 0;
  for (const t of texts) for (const ch of t) {
    if (!/\p{L}/u.test(ch)) continue;
    letters++;
    if (!/\p{Script=Latin}/u.test(ch)) other++;
  }
  if (letters === 0) return null;
  if (other / letters < NON_LATIN_SHARE && !latinNotEnglish(texts)) return null;
  return MULTILINGUAL_EMBEDDERS.find(m => installed.some(n => n === m || n === `${m}:latest`)) ?? null;
}

/** English's short function words. Their share of a vault's words tells English from other Latin-script languages. */
const ENGLISH_FUNCTION_WORDS = new Set(('the a an and or but of to in on at for with from by is are was were be been am i my me we our you your he she '
  + 'it its they them their this that these those have has had do does did not no will would can could should just so as if then there here what '
  + 'when where who which how about into up out over after before than too very').split(' '));
/** Below this share of English function words a Latin-script vault is another language (every English vault of
 * 31 people at 0.176 or more, every Latin-script vault in another language of 11 people at 0.094 or less). */
export const ENGLISH_WORD_SHARE = 0.13;
/** Fewer words than this and the language is not judged (the default model stays). */
export const LANGUAGE_MIN_WORDS = 30;
/** True when the notes have enough words to judge and few enough English function words to be another Latin-script language. */
export function latinNotEnglish(texts: string[]): boolean {
  let words = 0;
  let english = 0;
  for (const t of texts) for (const w of t.toLowerCase().match(/[\p{L}]+/gu) ?? []) {
    words++;
    if (ENGLISH_FUNCTION_WORDS.has(w)) english++;
  }
  return words >= LANGUAGE_MIN_WORDS && english / words < ENGLISH_WORD_SHARE;
}

/**
 * Short function words of the Latin-script languages other than English most often met in notes (Portuguese, Spanish, French, Italian,
 * German), none of them also an English word. With the letters only those languages use, they tell one passage or one question apart
 * from English, where `latinNotEnglish` judges a whole vault and needs 30 words.
 */
const OTHER_FUNCTION_WORDS = new Set(('um uma uns umas os da das dos na nas nos pelo pela pelos pelas em com para pra que eu ela ele meu minha '
  + 'mais mas por de e é não sim vai vem tem quando onde como quero também ainda já muito el la los las del al y una unos unas es en con '
  + 'para por qué cuándo dónde mi mis su sus muy pero le les des du et est une avec pour dans sur pas je il elle nous vous ce cette qui quand '
  + 'où mais très di che il gli non sono della delle quando dove der und ist nicht mit ein eine einen dem ich zu auf wann wo wie '
  + 'oder aber sehr auch noch schon').split(' '));
/** Letters English does not use. */
const OTHER_LETTERS = /[ãõçñßäöüœâêôàèìòùíóúáëïÿ¿¡]/u;
/**
 * The language of one passage or one question, as far as search needs it: 'other' for notes written mostly outside the Latin alphabet or
 * with more function words (and words in letters English does not use) of another Latin-script language than of English, 'en' when
 * English's function words win, and null when it holds neither (a list of names, a single word): then it counts as no change of language.
 */
export function textLanguage(text: string): 'en' | 'other' | null {
  let letters = 0;
  let nonLatin = 0;
  for (const ch of text) {
    if (!/\p{L}/u.test(ch)) continue;
    letters++;
    if (!/\p{Script=Latin}/u.test(ch)) nonLatin++;
  }
  if (letters && nonLatin / letters >= NON_LATIN_SHARE) return 'other';
  let en = 0;
  let other = 0;
  for (const w of text.toLowerCase().match(/[\p{L}]+/gu) ?? []) {
    if (ENGLISH_FUNCTION_WORDS.has(w)) en++;
    else if (OTHER_FUNCTION_WORDS.has(w) || OTHER_LETTERS.test(w)) other++;
  }
  if (other > en) return 'other';
  return en > 0 ? 'en' : null;
}
/** Whether a question and a passage are in different languages (one English, the other not). Unknown counts as the same. */
export function crossLanguage(question: 'en' | 'other' | null, passage: string): boolean {
  const p = textLanguage(passage);
  return question !== null && p !== null && question !== p;
}
/** The multilingual embedder installed, or null. */
export function installedMultilingual(installed: string[]): string | null {
  return MULTILINGUAL_EMBEDDERS.find(m => installed.some(n => n === m || n === `${m}:latest`)) ?? null;
}
/** Whether a model is itself one of the multilingual embedders. */
export const isMultilingual = (model: string): boolean => MULTILINGUAL_EMBEDDERS.some(m => m === model || m === model.replace(/:latest$/, '') || m.split(':')[0] === model.split(':')[0]);

/** Remove from the search index every passage whose note is gone, with no model. Run at start and on each check. */
export function pruneRemovedNotes(root: string | undefined): number {
  return pruneIndexTo(root, new Set(listContext(root).map(f => f.id)));
}

export async function buildIndex(
  root: string | undefined,
  opts: { withNotes?: boolean; onProgress?: (p: Progress) => void; ep?: Endpoint } = {},
): Promise<IndexReport> {
  const t0 = performance.now();
  const ep = opts.ep ?? endpoint();
  const models = await discover(ep);
  if (!models.reachable) throw new Error(`Local AI is not available: ${models.error}.${/busy/.test(models.error ?? '') ? ' Try again in a moment.' : ' Open the Ollama app and try again.'}`);
  if (!models.embed) throw new Error('No embedding model is installed. Run: ollama pull mxbai-embed-large');
  if (!ep.local && !ep.remoteAllowed) throw new Error('The model server is not on this Mac. Set SHRUGBIT_REMOTE_MODEL_OK=1 to allow it for non-private notes.');
  // Keep using the models that built this index while they are installed; switching would redo every note and vector.
  const probe = new IndexStore(root);
  const hadIndex = probe.indexEmbedModel() !== null;
  let embedModel: string = sticky(probe.indexEmbedModel(), models.installed, models.embed) ?? models.embed;
  const stickyNotes = sticky(probe.dominantNotesModel(), models.installed, models.notes);
  probe.close();

  const report: IndexReport = {
    files: 0, chunks: 0, notesWritten: 0, notesReused: 0, notesFailed: 0, vectorsWritten: 0, vectorsReused: 0,
    skippedByPolicy: 0, removed: 0, ms: 0,
    // Analyst notes are opt-in: on 2026-09-26 they moved retrieval by one question in twelve and cost 4.6 s per passage.
    models: { embed: embedModel, notes: opts.withNotes === true || process.env.SHRUGBIT_ANALYST_NOTES === '1' ? stickyNotes : null },
    endpoint: { url: ep.url, local: ep.local },
  };
  const progress = (p: Progress) => opts.onProgress?.(p);
  const store = new IndexStore(root);
  try {
    progress({ phase: 'chunking', done: 0, total: 1 });
    const files = listContext(root);
    const chunks = analyzeVault(root, files).flatMap(a => chunkFile(a.file, a));
    report.files = files.length;
    report.chunks = chunks.length;
    report.removed = store.replaceChunks(chunks);
    // A new index for notes written mostly outside the Latin alphabet uses a multilingual embedder when one is installed (the
    // default English-first model found 1 of 14 answerable questions on a Hindi vault). An existing index keeps its model, and a
    // model the person named is used as named.
    if (!hadIndex && !process.env.SHRUGBIT_EMBED_MODEL) {
      const m = multilingualEmbedder(chunks.map(c => c.text), models.installed);
      if (m) { embedModel = m; report.models.embed = m; }
    }
    // A model server elsewhere never sees private notes, and never sees a secret.
    const allowed = chunks.filter(c => mayProcess(c.share, ep) && (ep.local || c.state !== 'secret'));
    report.skippedByPolicy = chunks.length - allowed.length;

    // Analyst notes, one chunk at a time (a small model on a laptop is the bottleneck).
    const noteModel = report.models.notes;
    if (noteModel) {
      const todo = allowed.filter(c => !store.noteIsCurrent(c.id, noteModel, NOTES_PROMPT_VERSION));
      report.notesReused = allowed.length - todo.length;
      for (let i = 0; i < todo.length; i++) {
        progress({ phase: 'notes', done: i, total: todo.length });
        try {
          if (!withoutChest([todo[i]], c => `${c.heading}\n${c.text}`, 'notes', root).length) { report.notesFailed++; continue; }
          const note = await writeNote(noteModel, todo[i], ep);
          if (note) { store.putNote(todo[i].id, note); report.notesWritten++; } else report.notesFailed++;
        } catch {
          report.notesFailed++;
        }
      }
    }

    // Embeddings for every role that is missing, in batches.
    const notes = store.notes();
    const wanted: Array<{ chunkId: string; role: string; text: string; model?: string }> = [];
    for (const c of allowed) {
      const n = notes.get(c.id);
      for (const e of embedTexts(c, n && n.promptVersion === NOTES_PROMPT_VERSION ? n : undefined, embedModel)) {
        if (store.hasVector(c.id, e.role, embedModel)) report.vectorsReused++;
        else wanted.push({ chunkId: c.id, ...e });
      }
    }
    // A second 'body' vector from a multilingual embedder, for apps' search across languages: a question in English about
    // a note in Portuguese, or the other way round, shares no word with it, and the English-first model puts them far apart. Only when
    // the index's own model is not multilingual and a multilingual one is installed. Every passage gets it, whatever its language: if only
    // vaults with a passage in another language had it, how fast an app's question in another language is answered (vectors read, or
    // made on the spot) would tell the app that a note it cannot see is in another language. Search uses it only across languages
    // (retrieve.ts), so an English vault's model choice and results are unchanged.
    const second = !isMultilingual(embedModel) ? installedMultilingual(models.installed) : null;
    if (second) {
      const p = prefixes(second);
      for (const c of allowed) {
        if (store.hasVector(c.id, 'body', second)) report.vectorsReused++;
        else wanted.push({ chunkId: c.id, role: 'body', text: `${p.doc}${c.text}`, model: second });
      }
    }
    const safe = withoutChest(wanted, w => w.text, 'index', root);
    for (let i = 0; i < safe.length; i += 32) {
      progress({ phase: 'embedding', done: i, total: safe.length });
      await yieldToInteractive();
      // Checked again just before each batch: an Iron Chest item added while the index is part-way
      // through holds back the passages still waiting; they get no vector, so search cannot find them by meaning.
      const batch = withoutChest(safe.slice(i, i + 32), w => w.text, 'index', root);
      if (!batch.length) continue;
      // One model per call: a batch can hold both models' texts.
      for (const m of [...new Set(batch.map(b => b.model ?? embedModel))]) {
        const part = batch.filter(b => (b.model ?? embedModel) === m);
        const vecs = await embed(m, part.map(b => b.text), ep);
        store.putVectors(part.map((b, j) => ({ chunkId: b.chunkId, role: b.role, model: m, vec: vecs[j] })));
      }
      report.vectorsWritten += batch.length;
    }

    report.ms = Math.round(performance.now() - t0);
    store.setMeta('lastReport', JSON.stringify({ ...report, at: new Date().toISOString() }));
    progress({ phase: 'done', done: 1, total: 1 });
    return report;
  } finally {
    store.close();
  }
}
