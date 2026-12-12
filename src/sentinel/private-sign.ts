/**
 * A sign of a private area on a line, in one place, so every bulk path reads the
 * same signs: the Review page's cards, batches, grid columns and quick cards (server.ts showsPrivateSign), the bulk phone-line filing
 * (server.ts phoneOnlyLines) and the copies one answer would file in other notes (server.ts /api/review/decide). Read-only: it only
 * ever keeps a line out of a bulk path. Any doubt (an unknown tag or area) counts as a sign.
 */
import { SILO_INFO, isSilo, type Silo } from '../context/silo.js';
import type { Tag } from '../context/tags.js';
import type { FileAnalysis, SpanView } from './analyze.js';

const lockedSilo = (s: string): boolean => !isSilo(s) || SILO_INFO[s as Silo].posture === 'locked';

/** Whether a tag is one of a locked area (or sensitive, or unknown: stricter). */
export function lockedTagOf(id: string, byId: ReadonlyMap<string, Tag>): boolean {
  const t = byId.get(id);
  return !t || !!t.sensitive || (!!t.silo && lockedSilo(t.silo));
}

/**
 * The signs stored about the line itself: a secret, hidden or instruction line; a held tag guess; a locked area anywhere among its own areas,
 * the areas it took from the line before (lean-on and context locks are in `silos`), its detections or the sorter's areas; a locked or
 * unknown tag among the first three guesses of either embedder or of the reading with the lines before; a locked area among the sorter's
 * first three areas; a protected subject named by the subject check or by the whole-note reader.
 */
export function privateSignOf(sp: SpanView, byId: ReadonlyMap<string, Tag>): boolean {
  if (sp.secret || sp.hidden || !!sp.injection || sp.tagGuessHeld || sp.state === 'secret' || sp.state === 'quarantined') return true;
  if ([sp.silo, ...sp.silos, ...sp.detections.map(d => d.silo), ...(sp.model ? [sp.model.silo] : []), ...(sp.model?.adj ? [sp.model.adj.silo] : []), ...(sp.model?.ctx ?? []).map(b => b.split('/')[0])].some(s => typeof s === 'string' && lockedSilo(s))) return true;
  const pairTop = sp.tagEvidence?.pair && 'top' in sp.tagEvidence.pair ? sp.tagEvidence.pair.top : [];
  if ([...sp.tagTop.slice(0, 3), ...(sp.tagTopCtx ?? []).slice(0, 3), ...pairTop.slice(0, 3)].some(id => lockedTagOf(id, byId))) return true;
  if ((sp.model?.alts ?? []).slice(0, 3).some(b => lockedSilo(b.split('/')[0]))) return true;
  if (sp.subjectCheck?.mentions?.some(m => m.startsWith('protected:'))) return true;
  if (sp.readerTag?.prot.length) return true;
  return false;
}

/**
 * A note that shows a lock anywhere (F3): any line of it in or leaning on a locked area, detected as one, filed there by the person, kept
 * private by the person, or secret; or the note's own area chosen by the person as a locked one. A copy of a line in such a note is never
 * filed by an answer given on another note's card.
 */
export function noteShowsLock(a: FileAnalysis): boolean {
  if (a.file.siloBy === 'user' && a.file.silo && lockedSilo(a.file.silo)) return true;
  return a.spans.some(s => s.secret || s.state === 'secret' || !!s.user?.hold || [s.silo, ...s.silos, ...s.detections.map(d => d.silo), ...(s.user?.silo ? [s.user.silo] : [])].some(x => typeof x === 'string' && lockedSilo(x)));
}
