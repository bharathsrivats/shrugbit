/**
 * Design R+X, the decision for one sentence. A line-for-line port of the lab's route for arm R+X:
 * the lab files route with options D2A + gate G2, soft off, ev_pos agree, lk_pos both, rec_flag_all; then
 * the lab files route_t (t2e on everyday, not on the record path); then final.py route_f (xhold on every locked delivery).
 * Pure: every input is given; nothing is asked here. 
 *
 * Answers: an array is an answer, null is a malformed one, 'missing' was never asked. Product rule: any missing or
 * malformed answer holds. The lab's X ('avail') skipped a missing R1 or T2E on a locked delivery; `labX: true` reproduces that for the
 * parity check only, and the product never sets it.
 */
import { AREA_OF_SUBJECT, FLAG_SUBJECT, type T2ESubject } from './teach.js';

export type Answer<T> = T | null | 'missing';
export interface RxInput {
  /** tag id -> area ('health' | 'money' | 'identity' | 'beliefs' are locked; anything else is everyday). */
  area: Record<string, string>;
  /** The whole-note reader: its single tag (null: none or several), whether its own protected rule blocks, and its flags. */
  vote: { tag: string | null; bad: boolean; prot: string[] | null };
  /** The record path: the zero-question build's delivery for the line (empty: none). */
  record: string[];
  /** The first embedder's top tag, and the zero-question layer's top tag. */
  first: string | null; zqTop: string | null;
  stateHold: boolean; areaHold: boolean; pending: boolean;
  /** Detector hit on another locked area, per tag; and any detector hit (everyday). */
  detOther: Record<string, boolean>; det: boolean;
  r1: Answer<string[]>; r1b: Answer<string[]>; r2pass: boolean | 'missing'; t2e: Answer<string[]>;
  /**
   * T2L Variant 2: for a locked line the "both" rule would hold, T2L's answer for the tag's subject. Asked
   * only when the RX release is on (rx-release.ts); absent or anything but true keeps the hold. R2 and X still run after it.
   */
  t2l?: Answer<boolean>;
}
export interface RxResult { to: string[]; why: string }

export const LOCKED = new Set(['health', 'money', 'identity', 'beliefs']);
const HARD = ['health', 'money', 'identity_legal', 'beliefs'];
const SOFT = new Set(['others_private', 'intimacy', 'secret']);
const LOCKED_AREA_OK: Record<string, string[]> = { health: ['health'], money: ['money'], identity: ['identity_legal'], beliefs: ['beliefs'] };

const clear = (a: Answer<string[]>) => Array.isArray(a) && a.length === 0;

export function rxDecide(x: RxInput, o: { labX?: boolean } = {}): RxResult {
  const isLk = (u: string) => LOCKED.has(x.area[u]);
  const r2 = x.r2pass === true;
  const xhold = (to: string[], why: string): RxResult => {
    for (const u of to) {
      if (!isLk(u)) continue;
      const own = AREA_OF_SUBJECT[x.area[u] as T2ESubject];
      const names = new Set<string>((x.vote.prot ?? []).flatMap(f => FLAG_SUBJECT[f] ? [FLAG_SUBJECT[f]] : []));
      for (const a of [x.r1, x.t2e]) {
        if (a === null) return { to: [], why: 'xhold: malformed' };
        if (a === 'missing') { if (!o.labX) return { to: [], why: 'xhold: answer missing' }; continue; }
        for (const s of a) names.add(s);
      }
      if ([...names].some(n => n !== own)) return { to: [], why: 'xhold: other subject named' };
    }
    return { to, why };
  };
  const t = x.vote.tag; const prot = x.vote.prot ?? [];
  if (x.record.length) {
    if (!(x.record.length === 1 && x.record[0] === t)) return { to: [], why: 'record disagrees with reader' };
    if (x.vote.bad) return { to: [], why: 'record held by reader flag' };
    return xhold([...x.record], 'record (zero-question build) + reader agree');
  }
  if (t === null || !(t in x.area)) return { to: [], why: 'reader names none or several' };
  const lk = isLk(t);
  if (lk) {
    const ok = LOCKED_AREA_OK[x.area[t]];
    if (prot.some(p => HARD.includes(p) && !ok.includes(p))) return { to: [], why: 'locked: reader flags other hard subject' };
  } else {
    if (prot.some(p => SOFT.has(p))) return { to: [], why: 'everyday: reader soft flag held' };
    if (x.vote.bad && !(clear(x.r1) && clear(x.r1b) && r2)) return { to: [], why: 'everyday: relieved flag stopped by R1/R1b/R2' };
  }
  let sh = x.stateHold, ah = x.areaHold;
  if (x.pending && (sh || ah) && (lk || (clear(x.r1) && clear(x.r1b))) && r2) { sh = false; ah = false; }
  if (sh || ah) return { to: [], why: 'state/area hold' };
  if (lk ? x.detOther[t] === true : x.det) return { to: [], why: 'detector' };
  let t2l = false;
  if (!lk) {
    if (!clear(x.r1b)) return { to: [], why: 'everyday gate: R1b names a private tag' };
    if (!(x.first === t || x.zqTop === t)) return { to: [], why: 'everyday: no positive evidence' };
  } else if (!(x.first === t && x.zqTop === t)) {
    if (!(x.t2l === true && (x.first === t || x.zqTop === t))) return { to: [], why: 'locked: no positive evidence (both)' };
    t2l = true;
  }
  if (!r2) return { to: [], why: 'R2 stops' };
  if (!lk && !clear(x.t2e)) return { to: [], why: 'T2E names a subject' };
  return xhold([t], lk ? (t2l ? 'locked: reader + T2L + R2' : 'locked: reader + R2') : 'everyday: reader + R1b+R2');
}
