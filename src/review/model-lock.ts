/**
 * A line held only because the sorting model put it in a locked area. Since a28260b the sample
 * export's "I lead the billing migration at work and we ship on Thursdays." is filed under Beliefs by the embedder alone, by more than
 * a close call's margin, so it was asked of no one: an app that looked for it was held back and the person was never told.
 *
 * Such a line is now, and only when a connected app given areas looked for it (wanted.ts, ask at the moment of need), offered on the
 * Review page as a one-line card with "Keep private" first. Nothing here changes a filing or a gate: the line stays where the sorter put
 * it, held from every app, until the person's own tap on that one card. A detector's or Iron Chest hold, a secret, an instruction, a hidden
 * or junk line, a lock it took from the sentence it follows, a note the person or a rule placed, and any protected subject a reader or the
 * subject check named are never such a line.
 */
import { SILO_INFO, isSilo, ruleSilos, type Silo } from '../context/silo.js';
import type { FileAnalysis, SpanView } from '../sentinel/analyze.js';

const locked = (s: Silo) => SILO_INFO[s].posture === 'locked';

/** The everyday area the sorter guessed next for a line held only by its own locked filing, or null when the line is not such a line. */
export function modelOnlyLock(a: FileAnalysis, sp: SpanView): Silo | null {
  if (sp.unit === 'heading' || sp.user || sp.state !== 'shareable' || sp.secret || sp.hidden || sp.injection || sp.junk || sp.followWait) return null;
  if (!locked(sp.silo) || sp.detections.length) return null;
  const m = sp.model;
  if (!m || !m.model.startsWith('embed:') || m.silo !== sp.silo || (m.adj && locked(m.adj.silo))) return null;
  // Its only area is the sorter's own: no area taken from the sentence it follows (follow-on), nothing a rule or a detector added.
  if (sp.silos.length !== 1 || sp.silos[0] !== sp.silo || sp.buckets.some(b => !b.startsWith(`${sp.silo}/`))) return null;
  if (sp.readerTag?.prot?.length || (sp.subjectCheck?.mentions ?? []).some(x => x.startsWith('protected:'))) return null;
  // The note: placed by the person, named by a rule into a locked area, or holding a detector's, chest's or secret's lock anywhere: never.
  if ((a.file.siloBy === 'user' && a.file.silo) || ruleSilos(a.file.title).silos.some(locked)) return null;
  if (a.spans.some(x => x.secret || x.state === 'secret' || x.injection || x.detections.some(d => locked(d.silo)))) return null;
  // Only when the sorter's very next guess (its runner-up bucket) is everyday: a line whose runner-up is another private bucket is never
  // put forward, however often an app looks for it.
  const next = (m.alts ?? []).find(b => b !== sp.bucket)?.split('/')[0];
  return next && isSilo(next) && !locked(next) ? next : null;
}
