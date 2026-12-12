/**
 * Later notes on the same matter. A search ranks each passage alone against the question, so a note that changed a plan
 * ("not coming Wednesday, now Friday") and shares no word with the question was never listed beside the note it changes, and an app
 * answered from the old plan. After ranking, each listed note brings the notes written after it that share a rare word with it (a name, a
 * word in few notes), placed right after it; the lowest-ranked notes give way, so the list keeps its length.
 *
 * Read only from what the app may already read: `views` are this connection's readable notes (each one gated as every listed note is,
 * viewFor in sentinel/policy.ts), and the words are taken from each note's delivered text, never from a held line, a title or a note the
 * app cannot see. How rare a word is is counted over those same notes, so a hidden note changes nothing here, and the work done depends
 * only on what the app may read.
 */
import { tokenize } from '../context/tokenize.js';
import type { GrantView } from '../sentinel/policy.js';
import { EVERYDAY_WORDS } from '../understand/retrieve.js';

/** A word in more readable notes than this is not rare enough to tie two notes together. */
export const RARE_NOTES = 3;
/** At most this many later notes per listed note, and in all. */
export const LATER_PER_NOTE = 2;
export const LATER_TOTAL = 3;

/** The words of a note's delivered text that may tie it to another: three letters or more, not an everyday word, not a number. */
function linkWords(text: string): Set<string> {
  return new Set(tokenize(text).filter(w => w.length >= 3 && /\p{L}/u.test(w) && !EVERYDAY_WORDS.has(w)));
}

/**
 * The listed file ids with later notes on the same matter inserted after each, at most `size` long. `listed` is in rank order; every id
 * it holds and every id added is a key of `views`. Ties between later notes go by when they were written, then by `order`. `may`, when
 * given, says which notes may be added (rarity is still counted over every view, so it changes only which notes come back).
 */
export function withLaterNotes(listed: string[], views: GrantView[], size: number, order: (fileId: string) => string, may: (fileId: string) => boolean = () => true): string[] {
  const byId = new Map(views.map(v => [v.analysis.file.id, v]));
  const words = new Map(views.map(v => [v.analysis.file.id, linkWords(v.text)]));
  const df = new Map<string, number>();
  for (const ws of words.values()) for (const w of ws) df.set(w, (df.get(w) ?? 0) + 1);
  const rare = (w: string) => { const n = df.get(w) ?? 0; return n >= 2 && n <= RARE_NOTES; };
  const written = (id: string) => byId.get(id)?.analysis.file.created ?? '';
  const out: string[] = [];
  const seen = new Set(listed);
  let added = 0;
  for (const id of listed) {
    out.push(id);
    if (added >= LATER_TOTAL || !byId.has(id)) continue;
    const mine = [...(words.get(id) ?? [])].filter(rare);
    const at = written(id);
    if (!mine.length || !at) continue;
    const later = views
      .map(v => v.analysis.file.id)
      .filter(o => !seen.has(o) && may(o) && written(o) > at && mine.some(w => words.get(o)!.has(w)))
      .sort((a, b) => (written(a) < written(b) ? -1 : written(a) > written(b) ? 1 : order(a) < order(b) ? -1 : 1))
      .slice(0, Math.min(LATER_PER_NOTE, LATER_TOTAL - added));
    for (const o of later) { out.push(o); seen.add(o); added++; }
  }
  return out.slice(0, size);
}
