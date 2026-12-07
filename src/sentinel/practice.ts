/**
 * Practice sentences for the person's own tags. A tag made from a name, a description and a few examples gives the
 * tag layer little to learn from. Here a language model on this computer writes about twenty sample notes that belong under each of
 * the person's own tags, from the tag's name, description and examples only, and the tag layer learns from them at weight 1 (a
 * confirmed example counts 3). Measured through the sweep on four simulated people: more
 * sentences reach the right app without a tap, the wrong-delivery share does not rise, and no protected sentence becomes readable.
 *
 * What it can never do:
 * - deliver a sentence: the model writes training sentences, never a verdict. Every delivery is still decided by the tag layer's own
 * rules, the refit floor (control 296), the locked-area holds and the subject check;
 * - run on a model server that is not on this computer, or with a model it was not measured with (PRACTICE_MODELS);
 * - see a note other than the tag's own examples: it is told only the tag's name, description and up to six examples. The examples are
 * the lines the person typed or ticked from their own notes when making the tag: those vault lines do go to the local
 * model, never to one off this computer;
 * - keep a sentence that holds an Iron Chest value, looks like a secret, or (for an everyday tag) shows a sign of a locked area
 * (setPractice in context/tags.ts);
 * - outlive the tag it was written for: a change of name, description or examples writes them again; an unreadable answer or a
 * failure stores nothing and is tried again on the next sweep.
 */
import { chat, yieldToInteractive, type Endpoint, type RunOptions } from '../understand/ollama.js';
import { practiceDue, practiceSource, setPractice, TagsDamaged, type Tag } from '../context/tags.js';
import { withoutChest } from '../chest/chest.js';

export const PRACTICE_VERSION = 'practice-v1';
/** The language model the practice sentences were measured with. The sweep uses no other. */
export const PRACTICE_MODELS: readonly string[] = ['qwen3:8b'];
export const PRACTICE_N = 20;

/** The exact request for one tag. */
export function practiceRequest(t: Pick<Tag, 'name' | 'description' | 'examples'>) {
  const ex = (t.examples ?? []).slice(0, 6).join(' | ');
  const content = `A person keeps short notes on their phone and has a tag called "${t.name}". The tag's description: "${t.description}"\n`
    + `Six notes the person filed under it themselves: ${ex}\n\n`
    + 'Write one-sentence notes in the voice of that person (first person, plain, as typed on a phone: some terse, some full sentences, varied words and details, no numbering).\n'
    + `"about": ${PRACTICE_N} new notes that clearly belong under this tag, following the description exactly (respect anything it says is not included). `
    + 'Vary them: length from three words to two sentences, terse fragments and full sentences, different people, places, times and details of the tag\'s world; '
    + 'write in the same language or mix of languages the person\'s own notes use; never copy the six notes.\nAnswer as JSON.';
  return {
    messages: [{ role: 'user' as const, content }],
    schema: { type: 'object', properties: { about: { type: 'array', items: { type: 'string' }, maxItems: 30 } }, required: ['about'] },
  };
}

export type AskPractice = (model: string, req: ReturnType<typeof practiceRequest>, ep: Endpoint, run?: RunOptions) => Promise<unknown>;
/** One question to the model (exported so the sweep can make room for it first: ollama.ts makeRoomFor). */
export const askPractice: AskPractice = async (model, req, ep, run) => {
  await yieldToInteractive();
  const { content } = await chat(model, req.messages, { schema: req.schema, numPredict: 1500 + 60 * PRACTICE_N, timeoutMs: 600_000, run }, ep);
  return JSON.parse(content) as unknown;
};

/**
 * The most tags one sweep writes practice for. It was 3, so a new vault with ten tags waited four sweeps
 * before every tag had practice, and the zero-question layer, which needs them all, stayed off on the person's first day. Now one sweep
 * writes them all (one question per tag, about half a minute each with qwen3:8b), up to this bound; any rest is written on the next sweep.
 */
export const PRACTICE_SWEEP_MAX = 40;
/** No new practice question is started after this long in one sweep (a slow or stuck model cannot hold every sweep for hours); the rest wait for the next sweep. */
export const PRACTICE_SWEEP_BUDGET_MS = 15 * 60_000;

/**
 * Write practice sentences for the tags that need them, at most `limit` (default PRACTICE_SWEEP_MAX) tags a sweep. Each tag's sentences
 * are stored as soon as they are written, so a sweep that stops part way leaves only the rest due (resumable). `onTag` reports progress:
 * (done, total) before the first question and after each tag. Returns how many tags got them.
 */
export async function writePractice(root: string | undefined, model: string, opts: { ep: Endpoint; limit?: number; run?: RunOptions; ask?: AskPractice; onTag?: (done: number, total: number) => void; budgetMs?: number }): Promise<number> {
  if (!opts.ep.local || !PRACTICE_MODELS.includes(model)) return 0;
  let done = 0;
  const due = practiceDue(root).slice(0, Math.max(0, Math.min(PRACTICE_SWEEP_MAX, opts.limit ?? PRACTICE_SWEEP_MAX)));
  let tried = 0;
  const tick = () => { try { opts.onTag?.(tried, due.length); } catch { /* progress is display only */ } };
  if (due.length) tick();
  const t0 = Date.now();
  for (const t of due) {
    if (Date.now() - t0 > (opts.budgetMs ?? PRACTICE_SWEEP_BUDGET_MS)) break;
    try { done += await one(t); } finally { tried++; tick(); }
  }
  return done;
  async function one(t: Tag): Promise<number> {
    // The tag's own words go to the model only when none of them holds an Iron Chest value.
    const words = [t.name, t.description, ...(t.examples ?? [])];
    if (withoutChest(words, w => w, 'practice', root).length !== words.length) return 0;
    const from = practiceSource(t);
    let about: unknown;
    try { about = ((await (opts.ask ?? askPractice)(model, practiceRequest(t), opts.ep, opts.run)) as { about?: unknown })?.about; } catch { return 0; }
    if (!Array.isArray(about)) return 0;
    // A tags file that cannot be used whole is never written over (tags.ts TagsDamaged): this tag's practice waits, the sweep goes on.
    try { setPractice(t.id, about.slice(0, 30), root, from); } catch (e) { if (e instanceof TagsDamaged) return 0; throw e; }
    return 1;
  }
}
