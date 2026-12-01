/**
 * Two-embedder agreement for the tag layer.
 *
 * Two embedding models judge every sentence, each through its own tag model fitted from the same examples (tagger.ts). A
 * sentence reaches an app without a tap only when BOTH are sure, by the same delivery rule (`isSure` at the person's setting), of
 * the SAME tag. Otherwise it waits for the person, exactly as a sentence the first model alone is unsure of waits.
 *
 * Withhold-only by construction: the agreement can turn a delivery into a wait, never a wait into a delivery, and never move a
 * sentence to another tag. So for every set of tags an app may hold, the sentences it receives without a tap are a subset of
 * what the first model alone would give it (tests/tag-pair.test.ts checks this on the stored development evidence).
 *
 * Measured at the Strict setting on stored evidence (bench/results/tags-mech-2026-11-14-dev.txt and
 * tags-v8-2026-11-14-arm2-m4.txt): wrong deliveries of tagged sentences 10 of 1,779 on the sets v4 to v7 (44 with one model) and
 * 3 of 376 on set v8 (13 with one model), at the price of fewer sentences handled without a tap and more questions.
 *
 * Fail closed: when the second model is installed but did not answer for a sentence (an error or a timeout), that sentence waits;
 * it does not fall back to the one-model rule. Only when the second model is not installed at all does the one-model rule apply,
 * and the Tags page says so in one line, with the command that installs it. The one exception is the person's own choice: with the
 * "Second opinion" setting turned off, a sentence whose tag is in an everyday area (family, work, shopping, style, interests,
 * learning, other) is decided by the first model alone, a recorded failure of the second model included (`PairPolicy`,
 * `oneModelMayDecide`). Tags in the four locked areas (identity, health, money, beliefs) never fall back, whatever the setting.
 */
import { isSure, type TagThresholds } from './tagger.js';

/** The two embedding models of the pair. */
export const GEMMA_EMBED = 'embeddinggemma:300m-qat-q8_0';
export const MXBAI_EMBED = 'mxbai-embed-large';

const family = (m: string): string => m.split(':')[0];
const installedAs = (installed: string[], want: string): string | null =>
  installed.find(n => n === want || n === `${want}:latest`) ? want : null;

/**
 * The second embedder for the one the sorter uses: the other model of the pair (mxbai-embed-large beside EmbeddingGemma, and
 * EmbeddingGemma beside mxbai-embed-large; mxbai-embed-large beside any other model). `missing` names the model to install when
 * it is not there.
 */
export function secondEmbedder(primary: string | null, installed: string[]): { model: string | null; missing: string | null } {
  if (!primary) return { model: null, missing: null };
  const want = family(primary) === family(MXBAI_EMBED) ? [GEMMA_EMBED, 'embeddinggemma'] : [MXBAI_EMBED];
  for (const w of want) { const hit = installedAs(installed, w); if (hit) return { model: hit, missing: null }; }
  return { model: null, missing: want[0] };
}

/** What one embedder's tag model said about a sentence: its best guesses in order, the lead of the first and the runner-up's score. */
export interface TagEvidence { top: string[]; margin: number; second: number }

/** The second embedder's evidence as stored with the tag verdict, or the fact that it did not answer for this sentence. */
export type PairRecord = { model: string; top: string[]; margin: number; second: number } | { model: string; failed: true };

/** The tag this evidence is sure of under the delivery rule, or null. */
export function sureTagOf(e: TagEvidence, th: TagThresholds): string | null {
  if (!Array.isArray(e.top) || !e.top.length || typeof e.margin !== 'number' || typeof e.second !== 'number') return null;
  return isSure(e.margin, e.second, th) ? e.top[0] : null;
}

/**
 * The person's "Second opinion" setting as the rule sees it. `off` is true only when the person turned it off; `locked` says whether a
 * tag belongs to a locked area (identity, health, money, beliefs), and must answer true for any tag it does not know.
 */
export interface PairPolicy { off: boolean; locked: (tag: string) => boolean }

/** A well-formed answer of the second model (not a failure, not a damaged record). */
const answered = (pair: PairRecord | undefined): pair is Extract<PairRecord, { top: string[] }> =>
  !!pair && typeof pair === 'object' && !('failed' in pair) && Array.isArray(pair.top) && pair.top.length > 0 && typeof pair.margin === 'number' && typeof pair.second === 'number';

/**
 * Whether the looser one-model rule may decide this sentence. Only with the second opinion off, only for a sentence whose tag is in an
 * everyday area, and never when the second model's own best guess is a tag in a locked area (a sentence either model puts in a locked
 * area keeps the second opinion: the person's setting never loosens a locked area). A damaged record is not "the second model failed":
 * it keeps the agreement rule, which makes the sentence wait. A plain failure is exactly {model, failed: true} and nothing else: a
 * record that also carries evidence or any other field (a hand-made or damaged one) is not a plain failure. Withhold-only against the
 * one-model rule by construction.
 */
function oneModelMayDecide(first: string, pair: PairRecord | undefined, policy: PairPolicy | undefined): boolean {
  if (!policy || policy.off !== true || policy.locked(first)) return false;
  if (pair === undefined) return true;
  if (answered(pair)) return !policy.locked(pair.top[0]);
  return isPlainFailure(pair);
}

/** Exactly what the tag stage writes when the second model did not answer: the model's name and failed: true, nothing more. */
function isPlainFailure(pair: unknown): boolean {
  if (!pair || typeof pair !== 'object' || Array.isArray(pair)) return false;
  const p = pair as Record<string, unknown>;
  return p.failed === true && typeof p.model === 'string' && Object.keys(p).every(k => k === 'model' || k === 'failed');
}

/**
 * The tags a sentence is delivered under, from the stored evidence: [tag] when it goes out without a tap, [] when it waits.
 * `pair` undefined means the second model was not installed when the sentence was judged: the one-model rule applies.
 * Anything else that is not a well-formed answer of the second model (a failure, a damaged record) means the sentence waits,
 * except where the person turned the second opinion off for an everyday tag (`policy`, see `oneModelMayDecide`).
 */
export function agreedTags(primary: TagEvidence, pair: PairRecord | undefined, th: TagThresholds, policy?: PairPolicy): string[] {
  const first = sureTagOf(primary, th);
  if (first === null) return [];
  if (pair === undefined || oneModelMayDecide(first, pair, policy)) return [first];
  if (!pair || typeof pair !== 'object' || 'failed' in pair) return [];
  return sureTagOf(pair, th) === first ? [first] : [];
}

/**
 * The tag this evidence puts clearly ahead for a suggestion on a waiting sentence: it leads the runner-up by the delivery rule's
 * margin and its own score reaches the rule's floor (what it may lack is only the rule's checks for a second topic). Null otherwise.
 */
function clearlyAhead(e: TagEvidence, th: TagThresholds): string | null {
  if (!Array.isArray(e.top) || !e.top.length) return null;
  return e.margin >= th.margin && e.margin + e.second >= (th.floor ?? 0) ? e.top[0] : null;
}

/**
 * The one eligibility rule for the suggestion a waiting sentence is offered with (the review queue and the suggestion grid both
 * use it, through the server's `suggestFor`). Without the second model's evidence, the first model's clear first guess, as
 * before. With it, only when BOTH models put the same tag clearly ahead; a failed or damaged second answer offers none. A
 * suggestion only chooses which button is shown first: approving it is still the person's own tap.
 */
export function suggestedTag(primary: TagEvidence, pair: PairRecord | undefined, th: TagThresholds): string | null {
  const first = clearlyAhead(primary, th);
  if (first === null) return null;
  if (pair === undefined) return first;
  if (!pair || typeof pair !== 'object' || 'failed' in pair) return null;
  return clearlyAhead(pair, th) === first ? first : null;
}

/**
 * The one line the Tags page shows when the second model is not installed (null otherwise, and null when the model server or
 * the first model is not there: the Start page's card covers that).
 */
export function pairNotice(m: { reachable: boolean; sortEmbed: string | null; installed: string[] }): { line: string; command: string } | null {
  if (!m.reachable || !m.sortEmbed) return null;
  const s = secondEmbedder(m.sortEmbed, m.installed);
  if (!s.missing) return null;
  const command = `ollama pull ${s.missing}`;
  return {
    command,
    line: 'Strict sorting is off until the second sorting model is installed. With both models, a sentence reaches an app without a tap only when both agree on its tag; until then one model decides. To install it, run this in Terminal:',
  };
}
