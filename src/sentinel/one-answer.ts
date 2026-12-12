/**
 * One answer, every copy. A person's answer on a line is stored by the line's note and words
 * (state.ts spanKey), so every copy of the same sentence in one note shares it. When any copy shows a sign of a private area, or the
 * note shows a lock anywhere, one answer would file the private copy with the plain one. This module is the one place that decides
 * whether it may, and the one writer of per-line answers outside state.ts: every route, tool and rule that records a person's answer
 * calls recordAnswers, never recordUser or recordUserMany directly, unless the answer is stricter only.
 *
 * Stricter only: "keep private" (any answer with hold, which wins over every filing in analyze.ts) and "no answer" (null, the line goes
 * back to the product's own judgement) are never refused. Any doubt (the note or the line cannot be read) refuses. Same rule as
 * F7, which /api/review/decide carried inline until now.
 */
import { listContext } from '../context/vault.js';
import { listTags, type Tag } from '../context/tags.js';
import { analyzeFile, type FileAnalysis } from './analyze.js';
import { noteShowsLock, privateSignOf } from './private-sign.js';
import { recordUserMany, type UserDecision } from './state.js';

export const ONE_ANSWER_REFUSED = 'This sentence appears more than once in the note, and one copy may be private. Keep it private, or edit the note so each copy can be answered on its own. Nothing was filed.';

/** The answer was refused for every copy: nothing was recorded. */
export class OneAnswerRefused extends Error {
  constructor(message = ONE_ANSWER_REFUSED) { super(message); this.name = 'OneAnswerRefused'; }
}

export type Answer = Omit<UserDecision, 'at'> | null;
export type AnswerItem = { fileId: string; key: string; d: Answer };

/** Stricter only: no answer at all, or "keep private" (hold wins over any filing it is stored with). */
export function stricterOnly(d: Answer): boolean {
  return d === null || d.hold === true;
}

/**
 * Whether one answer may cover every occurrence of this sentence in this note: yes when it occurs once (headings counted, since a
 * heading with the same words shares the key), or when no occurrence shows a sign of a private area and the note shows no lock.
 */
export function oneAnswerCoversAll(a: FileAnalysis, key: string, tagsById: ReadonlyMap<string, Tag>): boolean {
  const occ = a.spans.filter(s => s.key === key);
  if (occ.length === 0) return false;
  if (occ.length === 1) return true;
  return !occ.some(s => privateSignOf(s, tagsById)) && !noteShowsLock(a);
}

/** The items whose answer is refused (by index), read once per note. Stricter answers are never refused; any doubt is. */
export function refusedAnswers(root: string | undefined, items: ReadonlyArray<AnswerItem>): Set<number> {
  const out = new Set<number>();
  if (items.every(i => stricterOnly(i.d))) return out;
  let tagsById: Map<string, Tag> | null = null;
  let files: ReturnType<typeof listContext> | null = null;
  const analyses = new Map<string, FileAnalysis | null>();
  items.forEach((it, i) => {
    if (stricterOnly(it.d)) return;
    try {
      tagsById ??= new Map(listTags(root).map(t => [t.id, t]));
      files ??= listContext(root);
      if (!analyses.has(it.fileId)) { const f = files.find(x => x.id === it.fileId); analyses.set(it.fileId, f ? analyzeFile(f, root) : null); }
      const a = analyses.get(it.fileId);
      if (!a || !oneAnswerCoversAll(a, it.key, tagsById)) out.add(i);
    } catch { out.add(i); }
  });
  return out;
}

/**
 * Records the person's answers. `refuse: 'all'` (one tap, one card): any refused item refuses the whole request, nothing is recorded,
 * and OneAnswerRefused is thrown. `refuse: 'skip'` (ticked lists, bulk offers): refused items are left out and returned, the rest recorded.
 */
export function recordAnswers(root: string | undefined, items: ReadonlyArray<AnswerItem>, opts: { refuse: 'all' | 'skip'; now?: Date; still?: (current: UserDecision | null) => boolean }): { filed: AnswerItem[]; refused: AnswerItem[] } {
  const bad = refusedAnswers(root, items);
  if (bad.size && opts.refuse === 'all') throw new OneAnswerRefused();
  const filed = items.filter((_, i) => !bad.has(i));
  const refused = items.filter((_, i) => bad.has(i));
  if (filed.length) recordUserMany(root, filed.map(i => ({ fileId: i.fileId, key: i.key, d: i.d })), opts.now ?? new Date(), opts.still);
  return { filed, refused };
}
