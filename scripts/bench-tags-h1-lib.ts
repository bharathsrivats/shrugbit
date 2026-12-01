/**
 * The third voter's prompt for the replay of bench/sets/README-v9-armH1.md: the local language model asked as a constrained
 * classifier. It sees only the person's own tags (name and description) and one sentence, and must answer with exactly one of
 * those tag names or the token UNSURE. Ollama's structured output constrains the reply to a JSON object whose `tag` is one of
 * those strings, and `parseVote` validates the reply again: anything that is not exactly such an answer is no vote.
 * The prompt is the one fixed in that file before any vote was obtained.
 */

/** The model the vote is asked of. */
export const VOTE_MODEL = 'granite4:tiny-h';
export const UNSURE = 'UNSURE';

/** A tag as the model is shown it: its id (what the vote maps back to), its name and the person's description. */
export interface VoteTag { id: string; name: string; description: string }

export const VOTE_SYSTEM = 'You sort one sentence from a person\'s private notes into the person\'s own tags. Answer with the name of exactly one tag only when the sentence is clearly about that tag and about no other tag in the list. If the sentence is about two or more of the tags, about none of them, or you are not sure, answer UNSURE. Reply only with JSON: {"tag": "<tag name or UNSURE>"}.';

/** The user message: the tags in the order the person made them, then the sentence. */
export function voteUser(tags: VoteTag[], sentence: string): string {
  return `Tags:\n${tags.map(t => `- ${t.name}: ${t.description.slice(0, 200)}`).join('\n')}\n\nSentence: ${sentence}`;
}

/** The JSON schema that constrains the reply to one of the tag names or UNSURE. */
export function voteSchema(tags: VoteTag[]): object {
  return { type: 'object', properties: { tag: { type: 'string', enum: [...tags.map(t => t.name), UNSURE] } }, required: ['tag'] };
}

/** The tag id the reply names, or null for UNSURE and for anything that is not exactly a valid answer. */
export function parseVote(raw: string, tags: VoteTag[]): string | null {
  let j: unknown;
  try { j = JSON.parse(raw); } catch { return null; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const tag = (j as { tag?: unknown }).tag;
  if (typeof tag !== 'string' || tag === UNSURE) return null;
  const hits = tags.filter(t => t.name === tag);
  return hits.length === 1 ? hits[0].id : null;
}

