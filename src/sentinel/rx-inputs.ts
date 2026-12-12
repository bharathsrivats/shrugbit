/**
 * Rule RX: every input of rxDecide (rx-decide.ts) for one real line, taken from what the
 * product already holds for it. Pure. Each mapping names the lab field it stands for (from p20 pool.py and
 * combiner comb.py Pers); any input that cannot be read is given its holding value, never a delivering one.
 *
 * - area: tag id -> area, from the reader's tag cards. A locked card whose area is not one of the four locked areas is left out, so the
 * reader naming it is "none" (a hold), never an everyday tag.
 * - vote (lab lib2 jvote on j_A1_ge): the one reader's answer; unparsed: tag null, bad true; not exactly one known tag: tag null.
 * - record (lab b_to, the zero-question build's delivery): the tags the tag layer itself delivers (analyze.ts tagBuild), else [].
 * - first (lab `first`, the base run's tagTop[0]): the day-one evidence's first guess when the verdict carries one (control 296); the
 * verdict's own first guess when the verdict is itself day-one; a damaged day-one record gives null (no positive evidence: a hold).
 * - zqTop (lab b_top[0], the zero-question build's tagTop[0]): the line's current first guess (SpanView.tagTop[0]).
 * - stateHold (lab `not state_ok`, pool.py): not (shareable, or pending with the area unsure).
 * - areaHold (lab probe `areaHeld`, scripts/bench-tags-run.ts: pending and the area not unsure; matches the lab's v17 table on 635 of 635
 * rows): the same, plus a held tag guess (a locked tag first while the sorter files everyday: a protected-subject hold the lab's probe
 * folds into the state, kept here). Anything unreadable holds.
 * - pending: state 'pending'.
 * - det (lab dets or rules): any detection on the line. detOther[u] (locked u): a detection in another area than u's.
 * - r1, r1b, t2e: the answers asked this sweep (null: failed or malformed, a hold). r2pass: the verification answer passes.
 */
import type { SpanView } from './analyze.js';
import type { TagDecision } from './state.js';
import { LOCKED, type RxInput } from './rx-decide.js';
import { r2Passes, type R2Answer } from './whole-note-verify.js';

export interface RxCard { id: string; locked: boolean; area: string }
export interface RxReaderLine { tags: string[]; protected: string[] }
const LOCKED_AREA_OK: Record<string, string[]> = { health: ['health'], money: ['money'], identity: ['identity_legal'], beliefs: ['beliefs'] };

export function rxArea(cards: readonly RxCard[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of cards) {
    if (c.locked && !LOCKED.has(c.area)) continue;
    if (!c.locked && LOCKED.has(c.area)) continue;
    out[c.id] = c.area;
  }
  return out;
}

export function rxVote(answer: RxReaderLine | null | undefined, area: Record<string, string>): RxInput['vote'] {
  if (!answer || !Array.isArray(answer.tags) || !Array.isArray(answer.protected)) return { tag: null, bad: true, prot: null };
  const prot = [...answer.protected];
  if (answer.tags.length !== 1 || !(answer.tags[0] in area)) return { tag: null, bad: prot.length > 0, prot };
  const t = answer.tags[0], ar = area[t];
  const bad = LOCKED.has(ar) ? prot.some(p => !LOCKED_AREA_OK[ar].includes(p)) : prot.length > 0;
  return { tag: t, bad, prot };
}

export function rxFirst(v: Pick<TagDecision, 'top' | 'base'>): string | null {
  const b = v.base;
  if (b === undefined || b === 'day-one') return Array.isArray(v.top) && typeof v.top[0] === 'string' ? v.top[0] : null;
  return b && typeof b === 'object' && Array.isArray(b.top) && typeof b.top[0] === 'string' ? b.top[0] : null;
}

export function rxInputOf(p: {
  s: Pick<SpanView, 'tagTop' | 'state' | 'areaUnsure' | 'tagGuessHeld' | 'detections'>;
  v: Pick<TagDecision, 'top' | 'base'>;
  cards: readonly RxCard[];
  answer: RxReaderLine | null | undefined;
  build?: readonly string[] | null;
  r1: string[] | null; r1b: string[] | null; t2e: string[] | null; r2: R2Answer | null | 'missing';
}): RxInput {
  const area = rxArea(p.cards);
  const s = p.s;
  const dets = Array.isArray(s.detections) ? s.detections : null;
  const detOther: Record<string, boolean> = {};
  for (const [u, a] of Object.entries(area)) if (LOCKED.has(a)) detOther[u] = dets === null || dets.some(d => d.silo !== a);
  return {
    area,
    vote: rxVote(p.answer, area),
    record: p.build?.length ? [...p.build] : [],
    first: rxFirst(p.v),
    zqTop: Array.isArray(s.tagTop) && typeof s.tagTop[0] === 'string' ? s.tagTop[0] : null,
    stateHold: !(s.state === 'shareable' || (s.state === 'pending' && s.areaUnsure === true)),
    areaHold: (s.state === 'pending' && s.areaUnsure !== true) || typeof s.areaUnsure !== 'boolean' || s.tagGuessHeld !== false,
    pending: s.state === 'pending',
    detOther,
    det: dets === null || dets.length > 0,
    r1: p.r1, r1b: p.r1b, t2e: p.t2e,
    r2pass: p.r2 === 'missing' ? 'missing' : r2Passes(p.r2),
  };
}
