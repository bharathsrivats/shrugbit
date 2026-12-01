/**
 * An Iron Chest question's areas come from its label, its public name and its kind, read with the area words the rest of the app
 * files buckets under (SUBS, src/context/silo.ts). Referee 3 (2026-11-28): "My made-up condition", asked as "condition", was filed under
 * identity only, so a connection granted identity could ask proofs about a health item. Only ever stricter: areas are added, never removed.
 * Made-up items only; no vault is opened.
 */
import { describe, expect, it } from 'vitest';
import { questionAreas } from '../src/connect/mcp.js';

const areas = (label: string, name: string, kind = 'text') => questionAreas({ label, kind, ask: { name } }).sort();

describe('questionAreas reads area words from the label, the question name and the kind', () => {
  it('the referee case: a made-up condition is health, so an identity-only connection is not told of it', () => {
    expect(areas('My made-up condition', 'condition')).toContain('health');
  });
  it('health words a sorter pattern may miss', () => {
    for (const [l, n] of [['Thing A', 'medication'], ['My meds list', 'meds'], ['Diagnosis', 'diagnosis'], ['x', 'allergy'], ['Therapy notes', 'therapist']]) {
      expect(areas(l, n)).toContain('health');
    }
  });
  it('money, beliefs and identity words', () => {
    expect(areas('Side thing', 'salary')).toContain('money');
    expect(areas('Loan left', 'loan')).toContain('money');
    expect(areas('My faith', 'religion')).toContain('beliefs');
    expect(areas('Party', 'political party')).toContain('beliefs');
    expect(areas('Papers', 'immigration status')).toContain('identity');
  });
  it('adds only: what an item needed before is still needed (an unplaced item keeps identity, 2026-11-28)', () => {
    expect(areas('My made-up condition', 'condition')).toEqual(['health', 'identity']);
    expect(areas('My made-up conditión', 'conditión')).toContain('health');
    expect(areas('Atheist', 'atheist')).toEqual(['beliefs', 'identity']);
  });
  it('several areas in one item: the app must hold every one of them', () => {
    const a = areas('Debt from my condition', 'medical debt');
    expect(a).toContain('health');
    expect(a).toContain('money');
  });
  it('an identity kind is identity even when the words place it elsewhere', () => {
    for (const k of ['id', 'account', 'phone', 'email', 'address', 'password']) expect(areas('Salary', 'salary', k)).toEqual(['identity', 'money']);
  });
  it('nothing the sorter already found is removed, and a question nothing places stays identity', () => {
    expect(areas('Annual income', 'annual income', 'money')).toContain('money');
    expect(areas('Lucky number', 'lucky number', 'number')).toEqual(['identity']);
  });
});
