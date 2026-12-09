/**
 * The person's one tap on a tag's area. Confirming the area the product
 * proposed changes nothing but the mark. CHANGING it is a loosening the person must see first, because a line filed under the tag would
 * otherwise follow the tag into another area and be read by the apps of that area:
 * - every line the person filed under the tag (a tap that named it, or a tick when the tag was made, which pinned the line to the tag's
 * old area) is counted first, and the change is refused until the request names that exact count (the page shows the count and the
 * apps that read the new area or the tag, and asks);
 * - those lines are then held: "Keep private" is written on each (shared with no app), before the area changes. Chosen over moving them
 * or holding only the lines that would reach more apps: it is stricter than both, and the person files each again from its note, under
 * the tag's new area, when they want an app to read it;
 * - every confirmation and every change is written to the decisions chain (the Ledger page) BEFORE the tag is touched (which marks the area confirmed, so a failed record left a
 * proposed area confirmed that nobody confirmed). If the record cannot be written the call throws and the tag is exactly as before
 * (a proposed area stays unconfirmed); the held lines stay held (stricter). If the tag cannot be saved after its record, a second
 * record says the change was not made.
 *
 * Deleting one of the person's own tags never widens what an app reads: a line ticked into the tag when
 * it was made is pinned to the tag's bucket, and with the tag gone it would have read as the area's starter tag ("Family and friends"),
 * which an app limited to that starter tag reads. Those lines are kept private first, and the count is returned.
 */
import { deleteTag, listTags, setTagArea, tagSilo } from '../context/tags.js';
import { SILO_INFO, isSilo, type Silo } from '../context/silo.js';
import { analyzeVault } from './analyze.js';
import { appendDecisionRecord, recordUserMany } from './state.js';
import { grantActive, loadGrants } from '../connect/grants.js';
import { listContext, trashedNotes } from '../context/vault.js';

/**
 * Every note a per-line hold must reach: the notes AND the Trash (a tag moved to Health or deleted while its note
 * was in Trash held nothing, and Put back gave an app without Health the line). As the backup restore's tag rule reads them
 * (vault/restore-tags.ts). A Trash that cannot be read throws: the change is refused, never made with lines left open.
 */
function notesAndTrash(root: string | undefined) {
  const t = trashedNotes(root);
  if (t.unreadable) throw new Error(`${t.unreadable} ${t.unreadable === 1 ? 'note' : 'notes'} in Trash cannot be read, so Shrugbit cannot keep their lines private. Nothing was changed.`);
  return analyzeVault(root, [...listContext(root), ...t.notes]);
}

export type AreaChange =
  | { done: true; tag: string; from: Silo; to: Silo; held: number }
  | { done: false; confirm: { lines: number; apps: string[]; from: Silo; to: Silo } };

/** The person's own filings under the tag: lines whose answer names it, and lines ticked into it when it was made. */
export function linesFiledUnder(root: string | undefined, id: string): Array<{ fileId: string; key: string }> {
  const out: Array<{ fileId: string; key: string }> = [];
  for (const a of notesAndTrash(root)) for (const s of a.spans) {
    const u = s.user;
    if (!u || u.hold) continue;
    if (u.tags?.includes(id) || u.sub === id) out.push({ fileId: a.file.id, key: s.key });
  }
  return out;
}

/** Apps that read the tag, or the area it would move to (by the grant's own areas or tags), named for the person. */
function appsReading(root: string | undefined, id: string, to: Silo): string[] {
  return loadGrants(root).filter(g => grantActive(g) && (g.scope.tags?.includes(id) || g.scope.silos?.includes(to))).map(g => g.vendor);
}

export function changeTagArea(root: string | undefined, id: string, to: string, opts: { moveLines?: number } = {}): AreaChange {
  if (!isSilo(to)) throw new Error('unknown area');
  const t = listTags(root).find(x => x.id === id && x.custom);
  if (!t) throw new Error('only your own tags have an area to confirm');
  const from = tagSilo(t);
  if (from === to) {
    appendDecisionRecord(root, 'tag-area', { tag: id, from, to, confirmed: true, held: 0 });
    saveAfterRecord(root, id, from, to);
    return { done: true, tag: id, from, to, held: 0 };
  }
  const lines = linesFiledUnder(root, id);
  if (lines.length && opts.moveLines !== lines.length) return { done: false, confirm: { lines: lines.length, apps: appsReading(root, id, to), from, to } };
  // Stricter first: the lines are held before the tag moves, so no moment exists where they sit in the new area.
  if (lines.length) recordUserMany(root, lines.map(l => ({ ...l, d: { hold: true } })));
  appendDecisionRecord(root, 'tag-area', { tag: id, from, to, confirmed: true, held: lines.length, locked: SILO_INFO[to].posture === 'locked' });
  saveAfterRecord(root, id, from, to);
  return { done: true, tag: id, from, to, held: lines.length };
}

/** The tag's new area and mark, written only after its record; a save that fails is recorded as not made (best effort) and thrown. */
function saveAfterRecord(root: string | undefined, id: string, from: Silo, to: Silo): void {
  try { setTagArea(id, to, root); } catch (e) {
    try { appendDecisionRecord(root, 'tag-area', { tag: id, from, to, confirmed: false, undone: true }); } catch { /* the tag is unchanged either way */ }
    throw e instanceof Error ? e : new Error(String(e));
  }
}

/**
 * The person deletes one of their own tags. Every line ticked into it when it was made (pinned to its bucket) is kept
 * private first, then the tag is deleted; if keeping them private fails, nothing is deleted. Lines whose answer names the tag wait again
 * by themselves (analyze.ts tagsFrom). Returns whether a tag was deleted and how many lines were kept private.
 */
export function deleteOwnTag(root: string | undefined, id: string): { deleted: boolean; held: number } {
  const t = listTags(root).find(x => x.id === id && x.custom);
  if (!t) return { deleted: false, held: 0 };
  const pinned: Array<{ fileId: string; key: string }> = [];
  for (const a of notesAndTrash(root)) for (const s of a.spans) {
    const u = s.user;
    if (u && !u.hold && !u.tags?.length && u.sub === id) pinned.push({ fileId: a.file.id, key: s.key });
  }
  if (pinned.length) recordUserMany(root, pinned.map(l => ({ ...l, d: { hold: true } })));
  return { deleted: deleteTag(id, root), held: pinned.length };
}
