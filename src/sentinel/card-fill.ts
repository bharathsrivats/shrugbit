/**
 * Card fill. A line the whole-note reader named no tag for, with no held filing under one of the
 * person's own tags and no other suggestion, is offered on its one-tap card the tag both sorting models guess first, when they agree on one
 * of the person's own tags. Display only: nothing is filed or delivered without the person's own tap, and such a card is answered one line
 * per tap (never in bulk, a batch, a column or a quick start card). On simulated development people the reader names no single tag for about
 * one line in ten, and those lines had no suggestion at all.
 *
 * The owner's two card rules bind it: an everyday tag is never offered by the fill on a line with any sign of a private area (it would be
 * pre-selected), and a tag of a locked area only for a line whose own area is that tag's area, with no other locked area among its areas,
 * detections or the sorter's adjustments and no protected subject of another or an unknown area named for it (by the reader or the subject
 * check). Anything that cannot be read gives no fill (fail closed).
 */
import { SILO_INFO, isSilo, type Silo } from '../context/silo.js';
import type { Tag } from '../context/tags.js';
import type { SpanView } from './analyze.js';
import { subjectCheckPasses } from './subject-check.js';

const lockedSilo = (s: unknown): boolean => typeof s === 'string' && isSilo(s) && SILO_INFO[s as Silo].posture === 'locked';

/** A protected subject word (the reader's list, the subject check's `protected:` mentions) as a locked area; null for any other word. */
export function subjectArea(word: unknown): Silo | null {
  if (typeof word !== 'string') return null;
  const w = word.trim().toLowerCase();
  if (w === 'health') return 'health';
  if (w === 'money') return 'money';
  if (w === 'identity' || w === 'identity_legal') return 'identity';
  if (w === 'beliefs') return 'beliefs';
  return null;
}

/** The area a tag is filed under (a custom tag's own area, else its first bucket's), or null when it cannot be read. */
export function tagAreaOf(t: Tag | undefined): Silo | null {
  if (!t) return null;
  const a = t.silo ?? (Array.isArray(t.buckets) && typeof t.buckets[0] === 'string' ? t.buckets[0].split('/')[0] : undefined);
  return typeof a === 'string' && isSilo(a) ? (a as Silo) : null;
}

/** Whether a card may name this locked-area tag for this line: the line's own area is the tag's area and nothing on it says another or an unknown one. */
export function lockedAreaMatches(sp: SpanView, t: Tag | undefined): boolean {
  const a = tagAreaOf(t);
  if (!a || !lockedSilo(a) || sp.silo !== a) return false;
  const areas: unknown[] = [sp.silo, ...(sp.silos ?? []), ...(sp.detections ?? []).map(d => d.silo), ...(sp.model ? [sp.model.silo] : []), ...(sp.model?.adj ? [sp.model.adj.silo] : [])];
  if (areas.some(x => lockedSilo(x) && x !== a)) return false;
  const said: unknown[] = [...(sp.readerTag?.prot ?? []), ...(sp.subjectCheck?.mentions ?? []).filter(m => typeof m === 'string' && m.startsWith('protected:')).map(m => m.slice('protected:'.length))];
  return said.every(w => subjectArea(w) === a);
}

/**
 * The fill's tag for a line, or null. `sign`: the line shows a sign of a private area (server.ts showsPrivateSign). The caller offers it
 * only where the reader named no tag and no held filing names one of the person's own tags.
 */
export function agreedFill(sp: SpanView, byId: ReadonlyMap<string, Tag>, sign: boolean): string | null {
  const e1 = Array.isArray(sp.tagTop) ? sp.tagTop[0] : undefined;
  const pair = sp.tagEvidence?.pair;
  const e2 = pair && 'top' in pair && Array.isArray(pair.top) ? pair.top[0] : undefined;
  if (typeof e1 !== 'string' || e1 !== e2) return null;
  const t = byId.get(e1);
  if (!t || t.custom !== true) return null;
  // A stored subject check about another tag, or one that does not pass, takes the fill away.
  if (sp.subjectCheck && (sp.subjectCheck.of !== e1 || !subjectCheckPasses(sp.subjectCheck.mentions, sp.subjectCheck.of, sp.subjectCheck.own))) return null;
  const area = tagAreaOf(t);
  if (!area) return null;
  if (t.sensitive || lockedSilo(area)) return lockedAreaMatches(sp, t) ? t.id : null;
  return sign ? null : t.id;
}
