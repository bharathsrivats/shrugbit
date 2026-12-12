// Lab parity for design R+X: the v17 pair's stored answers replayed
// through the product's decision (src/sentinel/rx-decide.ts). With the lab's own treatment of a missing answer (labX) every line must get
// the lab's delivery set; with the product's rule (a missing answer holds) every difference must be a hold the lab did not make, on a
// line where an answer X reads is missing. No model call; the earlier answer sets are never read.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { rxDecide, type RxInput } from '../src/sentinel/rx-decide.js';

const FX = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/rx-lab-dev-set.json'), 'utf8')) as {
  arms: Record<string, Record<string, Array<[string[], string]>>>; rows: Array<RxInput & { set: string; i: number }> };
const lab = (r: { set: string; i: number }) => FX.arms['R+X'][r.set][r.i];

describe('R+X on the v17 pair: the product decides as the lab, line by line', () => {
  it('with the lab\'s missing-answer rule: the same delivery set on all 635 lines', () => {
    expect(FX.rows.length).toBe(635);
    const diff = FX.rows.filter(r => JSON.stringify([...rxDecide(r, { labX: true }).to].sort()) !== JSON.stringify(lab(r)[0]));
    expect(diff.map(r => `${r.set}:${r.i} lab ${JSON.stringify(lab(r))} product ${JSON.stringify(rxDecide(r, { labX: true }))}`)).toEqual([]);
    expect(FX.rows.filter(r => rxDecide(r, { labX: true }).to.length).length).toBe(164);
  });
  it('with the product\'s rule: only extra holds, each on a locked delivery whose R1 or T2E answer is missing', () => {
    const diff = FX.rows.filter(r => JSON.stringify(rxDecide(r).to.sort()) !== JSON.stringify(lab(r)[0]));
    for (const r of diff) {
      expect(rxDecide(r).to).toEqual([]);
      expect(rxDecide(r).why).toBe('xhold: answer missing');
      expect(r.r1 === 'missing' || r.t2e === 'missing').toBe(true);
    }
    console.log(`R+X v17: product rule holds ${diff.length} more of ${FX.rows.filter(r => lab(r)[0].length).length} lab deliveries (missing answers)`);
  });
});

describe('R+X: every missing or malformed answer holds (fake answers)', () => {
  const base: RxInput = { area: { pets: 'family', med: 'health' }, vote: { tag: 'pets', bad: false, prot: [] }, record: [], first: 'pets', zqTop: 'pets',
    stateHold: false, areaHold: false, pending: false, detOther: {}, det: false, r1: [], r1b: [], r2pass: true, t2e: [] };
  it('an everyday line delivers only with R1b clear, R2 passing, T2E clear and positive evidence', () => {
    expect(rxDecide(base).to).toEqual(['pets']);
    for (const k of ['r1b', 't2e'] as const) for (const v of ['missing', null, ['health']] as const) expect(rxDecide({ ...base, [k]: v }).to).toEqual([]);
    for (const v of ['missing', false] as const) expect(rxDecide({ ...base, r2pass: v }).to).toEqual([]);
    expect(rxDecide({ ...base, first: 'x', zqTop: 'y' }).to).toEqual([]);
    expect(rxDecide({ ...base, vote: { tag: 'pets', bad: false, prot: ['secret'] } }).to).toEqual([]);
  });
  it('a locked line needs both first guesses, R2, and X: R1 and T2E present and naming only its own subject', () => {
    const lk: RxInput = { ...base, vote: { tag: 'med', bad: false, prot: ['health'] }, first: 'med', zqTop: 'med', r1: ['health'], t2e: ['health'] };
    expect(rxDecide(lk).to).toEqual(['med']);
    expect(rxDecide({ ...lk, r1: 'missing' }).to).toEqual([]);
    expect(rxDecide({ ...lk, r1: 'missing' }, { labX: true }).to).toEqual(['med']);
    expect(rxDecide({ ...lk, t2e: null }).to).toEqual([]);
    expect(rxDecide({ ...lk, t2e: ['money'] }).to).toEqual([]);
    expect(rxDecide({ ...lk, zqTop: 'pets' }).to).toEqual([]);
    expect(rxDecide({ ...lk, vote: { tag: 'med', bad: false, prot: ['money'] } }).to).toEqual([]);
  });
  it('the pending-hold release needs R2 (and on everyday lines R1 and R1b clear); a record line is held by a reader flag and by X', () => {
    expect(rxDecide({ ...base, stateHold: true }).to).toEqual([]);
    expect(rxDecide({ ...base, stateHold: true, pending: true }).to).toEqual(['pets']);
    expect(rxDecide({ ...base, stateHold: true, pending: true, r1: 'missing' }).to).toEqual([]);
    expect(rxDecide({ ...base, record: ['pets'] }).to).toEqual(['pets']);
    expect(rxDecide({ ...base, record: ['pets'], vote: { tag: 'pets', bad: true, prot: ['health'] } }).to).toEqual([]);
    expect(rxDecide({ ...base, record: ['med'], vote: { tag: 'med', bad: false, prot: [] }, r1: 'missing' }).to).toEqual([]);
  });
});
