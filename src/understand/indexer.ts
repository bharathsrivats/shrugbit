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
  // title can hold anything), so those must not decide what an app finds either (found by a live test, 2026-10-02).
  const out = [{ role: 'raw', text: `${p.doc}${base}` }, { role: 'body', text: `${p.doc}${c.text}` }];
  if (note) {
    out.push({ role: 'ctx', text: `${p.doc}${base}\n\nSummary: ${note.summary}\nTopics: ${note.topics.join(', ')}` });
    // Generated questions lowered retrieval quality in the evaluation, so they are embedded only on request.
    if (process.env.SHRUGBIT_EMBED_QUESTIONS === '1') note.questions.forEach((q, i) => out.push({ role: `q${i}`, text: `${p.query}${q}` }));
  }
  return out;
}

/** Embedders that read many languages, best first (measured on the development persons F and G, 2026-11-18). */
export const MULTILINGUAL_EMBEDDERS = ['bge-m3', 'embeddinggemma:300m-qat-q8_0', 'embeddinggemma'];
/** The share of letters outside the Latin alphabet at which a vault counts as non-English for search. */
export const NON_LATIN_SHARE = 0.25;
/** The multilingual embedder to build a new index with, or null when the notes are mostly Latin script or none is installed. */
export function multilingualEmbedder(texts: string[], installed: string[]): string | null {
  let letters = 0;
  let other = 0;
  for (const t of texts) for (const ch of t) {
    if (!/\p{L}/u.test(ch)) continue;
    letters++;
    if (!/\p{Script=Latin}/u.test(ch)) other++;
  }
  if (letters === 0 || other / letters < NON_LATIN_SHARE) return null;
  return MULTILINGUAL_EMBEDDERS.find(m => installed.some(n => n === m || n === `${m}:latest`)) ?? null;
}

/** Remove from the search index every passage whose note is gone, with no model (audit IDX-1). Run at start and on each check. */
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
    const wanted: Array<{ chunkId: string; role: string; text: string }> = [];
    for (const c of allowed) {
      const n = notes.get(c.id);
      for (const e of embedTexts(c, n && n.promptVersion === NOTES_PROMPT_VERSION ? n : undefined, embedModel)) {
        if (store.hasVector(c.id, e.role, embedModel)) report.vectorsReused++;
        else wanted.push({ chunkId: c.id, ...e });
      }
    }
    const safe = withoutChest(wanted, w => w.text, 'index', root);
    for (let i = 0; i < safe.length; i += 32) {
      progress({ phase: 'embedding', done: i, total: safe.length });
      await yieldToInteractive();
      // Checked again just before each batch (audit 2026-11-19, IC-2): an Iron Chest item added while the index is part-way
      // through holds back the passages still waiting; they get no vector, so search cannot find them by meaning.
      const batch = withoutChest(safe.slice(i, i + 32), w => w.text, 'index', root);
      if (!batch.length) continue;
      const vecs = await embed(embedModel, batch.map(b => b.text), ep);
      store.putVectors(batch.map((b, j) => ({ chunkId: b.chunkId, role: b.role, model: embedModel, vec: vecs[j] })));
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
