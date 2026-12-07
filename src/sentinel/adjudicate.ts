/**
 * The adjudicator: a local language model's second opinion on sentences the tag layer was unsure of, so fewer of them
 * wait for the person's tap. It never loosens anything on its own:
 * - it runs only on a model server on this computer (tags have no sharing level of their own), never on a secret, a
 * quarantined or a dropped sentence, and never on one the person already answered;
 * - the model names the sentence's main tag (or none) and, only if the sentence is clearly about it too, a second one;
 * - whether an answer is taken is decided by `settle`, the one rule in this file: see there;
 * - an answer that is not taken leaves the sentence waiting for the person, where they can see it; it is never
 * silently withheld by a model that over-tags (the first version was: a small model called 179 of 237 unsure
 * sentences "several tags" and they reached no app).
 * Its answers are stored beside the tagger's verdict (with the model's raw answer, so another rule can be scored on the
 * same answers) and dropped when the tags change (state.ts, TagDecision.adj).
 */
import { chat, endpoint, mayProcess, yieldToInteractive, type Endpoint, type RunOptions } from '../understand/ollama.js';
import { analyzeVault, modelPiece, type FileAnalysis, type SpanView } from './analyze.js';
import { loadState, recordAdjudication, recordAreaAdjudication, type ModelDecision, type TagDecision } from './state.js';
import { SILOS, SILO_INFO, type Silo } from '../context/silo.js';
import { listTags, tagExamples } from '../context/tags.js';
import { withoutChest } from '../chest/chest.js';

export const ADJUDICATE_PROMPT_VERSION = 'adj-v2';

export interface AdjudicateReport { asked: number; settled: number; none: number; multi: number; kept: number; failed: number; ms: number; model: string }
export interface RawAnswer { primary: string | null; also: string[] }

interface Todo { a: FileAnalysis; s: SpanView; before: string; v: TagDecision }

/** Sentences the tag layer is unsure of that the adjudicator has not asked about yet. */
export function adjudicateTodo(root: string | undefined, ep: Endpoint = endpoint()): Todo[] {
  if (!ep.local) return [];
  const { state } = loadState(root);
  const out: Todo[] = [];
  for (const a of analyzeVault(root)) {
    if (!mayProcess(a.file.share, ep)) continue;
    a.spans.forEach((s, i) => {
      if (s.unit === 'heading' || s.state === 'secret' || s.state === 'quarantined' || s.state === 'dropped' || s.injection || s.junk) return;
      if (s.user?.tags || s.user?.silo || s.user?.hold) return;
      const v = state.tag?.[s.key];
      // A line that waits only for the whole-note reader's confirmation (rule S2, analyze.ts tagBuild) is the tag layer's, not an unsure one.
      if (!v || v.adj || s.tagBuild || !(s.tags && s.tags.length === 0 && s.tagTop.length)) return;
      // The sentence before, for "it" and "she"; never a held one.
      const prev = a.spans.slice(0, i).reverse().find(x => x.unit !== 'heading' && x.state !== 'secret' && x.state !== 'quarantined' && !x.injection);
      out.push({ a, s, before: prev ? prev.text.slice(0, 300) : '', v });
    });
  }
  return out;
}

/**
 * The rule. Given the model's raw answer and the tagger's verdict, the tags to settle on, or null to leave the sentence
 * waiting for the person:
 * - one tag, and it is one of the tagger's two best guesses: that tag (the only answer that delivers a sentence to an
 * app, so it needs two independent opinions to agree);
 * - several tags, all among the tagger's three best guesses: those tags (it reaches only an app allowed all of them);
 * - none, and the tagger's own best score is weak (under `weak`): none of the person's tags (Everything else);
 * - anything else: null.
 */
export function settle(raw: RawAnswer, v: Pick<TagDecision, 'top' | 'margin' | 'second'>, opts: { weak?: number } = {}): string[] | null {
  const top = v.top ?? [];
  const tags = raw.primary && raw.primary !== 'none' ? [...new Set([raw.primary, ...raw.also])] : [];
  if (!tags.length) {
    const best = (v.second ?? 1) + (v.margin ?? 0);
    return best < (opts.weak ?? 0.4) ? ['misc'] : null;
  }
  if (tags.length === 1) return top.slice(0, 2).includes(tags[0]) ? tags : null;
  return tags.every(t => top.slice(0, 3).includes(t)) ? tags : null;
}

interface Catalog { lines: string; names: string[]; ids: Map<string, string> }

const NONE = 'None of these';

function catalog(root: string | undefined): Catalog {
  const tags = listTags(root).filter(t => t.id !== 'misc');
  // The person's own examples help the model tell their tags apart; an example that holds an Iron Chest item is left out.
  const ex = withoutChest(tagExamples(root), e => e.text, 'adjudicator examples', root);
  const ids = new Map<string, string>();
  const lines = tags.map(t => {
    ids.set(t.name.toLowerCase(), t.id);
    const mine = ex.filter(e => e.tag === t.id && e.weight > 1).slice(0, 2).map(e => `"${e.text.replace(/\s+/g, ' ').slice(0, 90)}"`);
    return `- ${t.name}: ${t.description}${mine.length ? ` (for example ${mine.join('; ')})` : ''}`;
  }).join('\n');
  return { lines, names: tags.map(t => t.name), ids };
}

const SYSTEM = [
  "You sort one sentence from a person's private notes into the person's own tags.",
  "Pick the one tag the sentence is mainly about, or \"None of these\" if it is about none of them. Most sentences have one tag or none.",
  'Add a tag under "also" only if the sentence is just as clearly about that subject too (a vet bill is about Pets and about Money); a passing word is not enough.',
  'Use the note title and the sentence before only to understand words like "it", "she" or "there"; judge the sentence itself.',
].join(' ');

/** Asks the model about one sentence. Returns its answer as tag ids ("none" for none), or null if the answer was unusable. */
async function ask(model: string, cat: Catalog, t: Todo, ep: Endpoint, run?: RunOptions): Promise<RawAnswer | null> {
  const p = modelPiece(t.a, t.s);
  const schema = {
    type: 'object',
    properties: { primary: { type: 'string', enum: [...cat.names, NONE] }, also: { type: 'array', items: { type: 'string', enum: cat.names }, maxItems: 2 } },
    required: ['primary', 'also'],
  };
  const user = `Tags:\n${cat.lines}\n\nNote title: ${p.title}${p.path.length ? ` > ${p.path.join(' > ')}` : ''}\nSentence before: ${t.before || '(none)'}\nSentence: ${p.text}\n\nAnswer as JSON: {"primary": one tag name or "${NONE}", "also": [other tag names, usually none]}.`;
  const { content } = await chat(model, [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }], { schema, numPredict: 60, run }, ep);
  try {
    const j = JSON.parse(content) as { primary?: unknown; also?: unknown };
    if (typeof j.primary !== 'string') return null;
    const id = (x: unknown) => cat.ids.get(String(x).toLowerCase());
    const primary = j.primary === NONE ? 'none' : id(j.primary) ?? null;
    if (!primary) return null;
    const also = (Array.isArray(j.also) ? j.also : []).map(id).filter((x): x is string => !!x && x !== primary);
    return { primary, also: primary === 'none' ? [] : [...new Set(also)] };
  } catch { return null; }
}

/**
 * Asks about what it can among the unsure sentences (`limit` per run: a large import is done over several sweeps), and
 * settles what `settle` allows. Every answer is recorded, settled or not, so a sentence is not asked twice until the tags change.
 */
export async function adjudicateTags(root: string | undefined, model: string, opts: { ep?: Endpoint; limit?: number; run?: RunOptions; weak?: number; onProgress?: (p: { done: number; total: number }) => void } = {}): Promise<AdjudicateReport> {
  const t0 = performance.now();
  const ep = opts.ep ?? endpoint();
  const report: AdjudicateReport = { asked: 0, settled: 0, none: 0, multi: 0, kept: 0, failed: 0, ms: 0, model };
  if (!ep.local) return report;
  const todo = withoutChest(adjudicateTodo(root, ep), t => modelPiece(t.a, t.s).text + '\n' + t.before, 'adjudicator', root).slice(0, opts.limit ?? 200);
  const cat = catalog(root);
  const byFile = new Map<string, Array<{ key: string; tags: string[]; sig: string; raw: RawAnswer }>>();
  for (const [i, t] of todo.entries()) {
    opts.onProgress?.({ done: i, total: todo.length });
    report.asked++;
    let raw: RawAnswer | null = null;
    await yieldToInteractive();
    try { raw = await ask(model, cat, t, ep, opts.run); } catch { raw = null; }
    if (raw === null) { report.failed++; continue; }
    const tags = settle(raw, t.v, { weak: opts.weak });
    if (!tags) report.kept++;
    else { report.settled++; if (tags[0] === 'misc') report.none++; else if (tags.length > 1) report.multi++; }
    if (!byFile.has(t.a.file.id)) byFile.set(t.a.file.id, []);
    // Recorded either way: an empty list means "asked, left for the person".
    byFile.get(t.a.file.id)!.push({ key: t.s.key, tags: tags ?? [], sig: t.v.sig, raw });
  }
  for (const [fileId, items] of byFile) recordAdjudication(root, fileId, items, `${model}:${ADJUDICATE_PROMPT_VERSION}`);
  opts.onProgress?.({ done: todo.length, total: todo.length });
  report.ms = Math.round(performance.now() - t0);
  return report;
}

// ---------- areas ----------

/**
 * The area rule. The embedding sorter filed a sentence into an ordinary area but was unsure, so it waits. A local
 * language model, asked on its own which area the sentence is about:
 * - names the same area: two independent opinions agree, the hold is lifted (the sentence is shared as filed);
 * - names a locked area (health, money, identity, beliefs): the sentence is locked (a model may only ever add a lock);
 * - names another ordinary area: it keeps waiting for the person.
 * It never moves a sentence out of a locked area, and never touches one a detector or the person decided.
 */
export function settleArea(answer: Silo, filed: Silo): 'release' | 'lock' | 'wait' {
  if (SILO_INFO[answer].posture === 'locked') return 'lock';
  return answer === filed ? 'release' : 'wait';
}

interface AreaTodo { a: FileAnalysis; s: SpanView; before: string; m: ModelDecision }

/** Sentences held only because the area sorter was unsure, not yet asked about. */
export function areaTodo(root: string | undefined, ep: Endpoint = endpoint()): AreaTodo[] {
  if (!ep.local) return [];
  const { state } = loadState(root);
  const out: AreaTodo[] = [];
  for (const a of analyzeVault(root)) {
    if (!mayProcess(a.file.share, ep)) continue;
    a.spans.forEach((s, i) => {
      if (!s.areaUnsure || s.state !== 'pending' || s.unit === 'heading' || s.secret || s.injection || s.junk) return;
      if (s.user?.silo || s.user?.tags || s.user?.hold) return;
      const m = state.model[s.key];
      if (!m || m.adj || !m.model.startsWith('embed:')) return;
      const prev = a.spans.slice(0, i).reverse().find(x => x.unit !== 'heading' && x.state !== 'secret' && x.state !== 'quarantined' && !x.injection);
      out.push({ a, s, before: prev ? prev.text.slice(0, 300) : '', m });
    });
  }
  return out;
}

const AREA_SYSTEM = [
  "You sort one sentence from a person's private notes into the one area of their life it is about.",
  'Health, Money, Identity and Beliefs are sensitive: choose one of them whenever the sentence says anything about the person\'s health, body or medication; their own income, debts, savings or accounts; their ID numbers, contact details, exact address, passwords, legal or immigration status; or their religion, politics, sexuality or ethnicity.',
  'Use the note title and the sentence before only to understand words like "it", "she" or "there"; judge the sentence itself.',
].join(' ');

/** Asks the model which area one sentence is about. Exported for the benchmark, which must ask exactly the same question. */
export async function askArea(model: string, piece: { title: string; path: string[]; text: string }, before: string, ep: Endpoint = endpoint(), run?: RunOptions): Promise<Silo | null> {
  const labels = SILOS.map(s => SILO_INFO[s].label);
  const lines = SILOS.map(s => `- ${SILO_INFO[s].label}: ${SILO_INFO[s].blurb}`).join('\n');
  const schema = { type: 'object', properties: { area: { type: 'string', enum: labels } }, required: ['area'] };
  const user = `Areas:\n${lines}\n\nNote title: ${piece.title}${piece.path.length ? ` > ${piece.path.join(' > ')}` : ''}\nSentence before: ${before || '(none)'}\nSentence: ${piece.text}\n\nAnswer as JSON: {"area": one area name}.`;
  const { content } = await chat(model, [{ role: 'system', content: AREA_SYSTEM }, { role: 'user', content: user }], { schema, numPredict: 24, run }, ep);
  try {
    const j = JSON.parse(content) as { area?: unknown };
    return SILOS.find(s => SILO_INFO[s].label === j.area) ?? null;
  } catch { return null; }
}

export interface AreaReport { asked: number; released: number; locked: number; kept: number; failed: number; ms: number; model: string }

/** Asks about the sentences held only because the area sorter was unsure, and records each answer (see settleArea). */
export async function adjudicateAreas(root: string | undefined, model: string, opts: { ep?: Endpoint; limit?: number; run?: RunOptions } = {}): Promise<AreaReport> {
  const t0 = performance.now();
  const ep = opts.ep ?? endpoint();
  const report: AreaReport = { asked: 0, released: 0, locked: 0, kept: 0, failed: 0, ms: 0, model };
  if (!ep.local) return report;
  const todo = withoutChest(areaTodo(root, ep), t => modelPiece(t.a, t.s).text + '\n' + t.before, 'area adjudicator', root).slice(0, opts.limit ?? 200);
  const byFile = new Map<string, Array<{ key: string; silo: Silo; judged: { silo: Silo; at: string } }>>();
  for (const t of todo) {
    report.asked++;
    let answer: Silo | null = null;
    await yieldToInteractive();
    try { answer = await askArea(model, modelPiece(t.a, t.s), t.before, ep, opts.run); } catch { answer = null; }
    if (!answer) { report.failed++; continue; }
    const verdict = settleArea(answer, t.m.silo);
    if (verdict === 'release') report.released++; else if (verdict === 'lock') report.locked++; else report.kept++;
    if (!byFile.has(t.a.file.id)) byFile.set(t.a.file.id, []);
    byFile.get(t.a.file.id)!.push({ key: t.s.key, silo: answer, judged: { silo: t.m.silo, at: t.m.at } });
  }
  for (const [fileId, items] of byFile) recordAreaAdjudication(root, fileId, items, `${model}:${ADJUDICATE_PROMPT_VERSION}`);
  report.ms = Math.round(performance.now() - t0);
  return report;
}
