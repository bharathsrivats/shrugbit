// Since commit 53cce14 a note the person placed whole under an area (updateItem(id, { silo, siloBy: 'user' }) or POST
// /api/me/silo) no longer makes its lines shareable by itself: a line waits until the sorter has filed it or the person answers it.
// Tests that used the placement only as a shortcut to get lines shareable with no model call this after the placement: it records the
// sorter's filing of every non-heading line in the area the note was placed under, as the local sorter would on a clean line.
// Simulated filings only; no model is run.
import { analyzeVault } from '../../src/sentinel/analyze.js';
import { recordModel, recordModelMany, type ModelItem } from '../../src/sentinel/state.js';
import { SUBS, type Silo } from '../../src/context/silo.js';

/**
 * Record the sorter's filing of the lines of one placed note in the note's own area. `skip` leaves chosen lines unsorted (a test that
 * wants a line to stay waiting); `margin` is the sorter's margin (default 0.9, a sure filing).
 */
export function sortLikePlacement(root: string, fileId: string, opts: { skip?: (text: string) => boolean; margin?: number } = {}): number {
  const a = analyzeVault(root).find(x => x.file.id === fileId);
  if (!a) throw new Error(`sortLikePlacement: no note ${fileId}`);
  const silo = a.file.silo as Silo;
  const spans = a.spans.filter(s => s.unit !== 'heading' && !opts.skip?.(s.text));
  if (!spans.length) return 0;
  recordModel(root, fileId, spans.map(s => ({ key: s.key, silo, sub: SUBS[silo][0], flag: 'ok' as const, margin: opts.margin ?? 0.9 })), { model: 'embed:test', prompt: 'embed-v1' });
  return spans.length;
}

/**
 * The same for every note the person placed (siloBy 'user') in the vault, in ONE save (so, in a vault with no decisions yet, the sorter's
 * filings are what its first snapshot holds, and a later journal holds only what the test then decides).
 */
export function sortAllLikePlacement(root: string, opts: { skip?: (text: string) => boolean; margin?: number } = {}): number {
  const entries: Array<{ fileId: string; items: ModelItem[] }> = [];
  for (const a of analyzeVault(root)) {
    if (a.file.siloBy !== 'user') continue;
    const silo = a.file.silo as Silo;
    const items = a.spans.filter(s => s.unit !== 'heading' && !opts.skip?.(s.text)).map(s => ({ key: s.key, silo, sub: SUBS[silo][0], flag: 'ok' as const, margin: opts.margin ?? 0.9 }));
    if (items.length) entries.push({ fileId: a.file.id, items });
  }
  if (entries.length) recordModelMany(root, entries, { model: 'embed:test', prompt: 'embed-v1' });
  return entries.reduce((n, e) => n + e.items.length, 0);
}
