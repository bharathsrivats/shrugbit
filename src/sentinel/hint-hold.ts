/**
 * The hint hold. A protected matter said only by hint can pass every model check: on two untouched people a line of
 * that kind reached an everyday tag with no tap (a money hardship hint each time) while the whole-note reader, R1, R1b, T2E and R2 all
 * cleared it. The area sorter's own record had a locked area among its nearest guesses on both lines, as it had on every protected line
 * the model checks missed on the development people. So a line goes to an everyday tag with no tap only when what the area sorter stored
 * for it holds no locked area anywhere: the test of connect/caretaker.ts everydayUnsure, read here for a line in any state and with the
 * RX release on or off. Anything that cannot be read counts as locked (fail closed). The caller (analyze.ts) only ever holds more with it:
 * the line waits as a one-tap card naming the same tags; locked tags and the person's own tap are left as they are.
 */
import { SILO_INFO, isSilo, type Silo } from '../context/silo.js';
import type { SpanView } from './analyze.js';

/** True when the sorter's record of the line holds a locked area anywhere, or there is no record, or it cannot be read. */
export function lockedInRecord(s: Pick<SpanView, 'model' | 'silo' | 'silos' | 'buckets' | 'detections'>): boolean {
  try {
    const m = s.model;
    if (!m || typeof m.model !== 'string') return true;
    const lockedArea = (x: unknown): boolean => { const top = String(x ?? '').split('/')[0]; return !isSilo(top) || SILO_INFO[top as Silo].posture === 'locked'; };
    const seen: unknown[] = [s.silo, ...s.silos, ...s.buckets, m.silo, ...(m.alts ?? []), ...(m.ctx ?? []), ...s.detections.map(d => d.silo),
      ...((m as { was?: unknown[] }).was ?? []).map(w => (w && typeof w === 'object' ? (w as { silo?: unknown }).silo : w))];
    if (m.adj) seen.push(m.adj.silo);
    if (m.second) seen.push(m.second.of);
    return seen.some(lockedArea);
  } catch { return true; }
}
