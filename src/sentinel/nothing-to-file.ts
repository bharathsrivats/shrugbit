/**
 * The "nothing to file" verdict. A held line (waiting for the
 * person's tap) for which the whole-note reader named no tag AND the zero-question label is "none" needs no card: on simulated development
 * people the rule took about 60% of the waiting cards for lines no tag applies to out of the queue, and marked about 0.4% of the lines that
 * should be filed (1.2% of those that would have had a card), a few of them protected. So it never deletes and never files: such a line stays
 * unshared exactly as a waiting line does, is listed under "Nothing to file" on the Review page, and one tap brings it back as a card.
 *
 * Exactly the rule, no threshold and no other condition. A missing signal never marks (fail closed): the reader did not run, or named one or
 * several tags, or any reader could not answer (whole-note.ts stores "none" only when every reader answered with no tag); no label, a label
 * for other tags or another model, a label naming a tag or "more than one"; the zero-question setting off; a line that is not held, that the
 * person answered, or that carries a tag. The recorded verdict hides a card only while the rule still holds now.
 */
import type { SpanView } from './analyze.js';
import { analyzeVault, type FileAnalysis } from './analyze.js';
import { loadState, recordNothingToFile, type TagDecision } from './state.js';
import { ZQ_MODELS, ZQ_NONE, labelVersion } from './zero-question.js';
import { getZeroQuestion } from '../context/tags.js';

export const NTF_LOG = 'nothing-to-file';
export const NTF_BACK_LOG = 'nothing-to-file-back';

/** Every reader answered for the line and named no tag. A missing or malformed answer of any reader is not "no tag". */
/** A reader's answer for one line (whole-note.ts ReaderLine), by shape only: this module is not an importer of the reader (its import guard). */
export function readerNamedNone(answers: ReadonlyArray<{ tags: unknown } | null | undefined>): boolean {
  return answers.length > 0 && answers.every(a => !!a && Array.isArray(a.tags) && a.tags.length === 0);
}

/** The rule for one line, on what is true now. `zq`: the zero-question setting and the current label version. */
export function ntfHolds(sp: SpanView, v: TagDecision | undefined, zq: { on: boolean; version: string }): boolean {
  if (sp.state !== 'pending' || sp.user || (sp.tags?.length ?? 0) > 0) return false;
  if (sp.readerNone !== true || sp.readerTag) return false;
  const l = v?.zl;
  return zq.on && !!l && typeof l === 'object' && l.pick === ZQ_NONE && l.for === zq.version && typeof l.model === 'string' && ZQ_MODELS.includes(l.model);
}

export interface NtfLine { fileId: string; key: string; title: string; text: string; holds: boolean; recorded: boolean; back: boolean }

/** Every line the rule holds for now, and every line with a stored verdict, with its record. A check that cannot be made lists nothing. */
export function nothingToFileLines(root?: string, vault?: readonly FileAnalysis[]): NtfLine[] {
  try {
    const verdicts = loadState(root).state.tag ?? {};
    const zq = { on: getZeroQuestion(root), version: labelVersion(root) };
    const out: NtfLine[] = [];
    for (const a of vault ?? analyzeVault(root)) {
      for (const sp of a.spans) {
        if (sp.unit === 'heading') continue;
        const v = verdicts[sp.key];
        const holds = ntfHolds(sp, v, zq);
        if (!holds && !v?.ntf) continue;
        out.push({ fileId: a.file.id, key: sp.key, title: a.file.title, text: sp.text, holds, recorded: !!v?.ntf, back: v?.ntf?.back !== undefined });
      }
    }
    return out;
  } catch { return []; }
}

/** Keys (`fileId|key`) whose card is out of the queue now: the rule holds, the verdict is recorded, and the person has not brought it back. */
export function nothingToFileNow(root?: string, vault?: readonly FileAnalysis[]): Map<string, NtfLine> {
  return new Map(nothingToFileLines(root, vault).filter(l => l.holds && l.recorded && !l.back).map(l => [`${l.fileId}|${l.key}`, l]));
}

/** Records the verdict for every line the rule holds for that has none yet (run after the sweep's tag stages). Returns how many. */
export function markNothingToFile(root?: string, now = new Date()): number {
  const fresh = nothingToFileLines(root).filter(l => l.holds && !l.recorded);
  return fresh.length ? recordNothingToFile(root, 'mark', fresh, NTF_LOG, now) : 0;
}

/** The person's one tap: the line comes back as a normal card and stays one. False when the line is not out of the queue now. */
export function bringBackNothingToFile(root: string | undefined, fileId: string, key: string, now = new Date()): boolean {
  if (!nothingToFileNow(root).has(`${fileId}|${key}`)) return false;
  return recordNothingToFile(root, 'back', [{ fileId, key }], NTF_BACK_LOG, now) === 1;
}
