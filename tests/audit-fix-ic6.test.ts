// Audit 2026-11-19, IC-6: a chest value typed in lower-case Cyrillic must be held when the same words are written in capitals, and the
// other way round. The look-alike table mapped some letters in one case only (б to 6 but not Б; Ь to b but not ь), and the table is read
// before lower-casing, so "белый барсук 5512" written "БЕЛЫЙ БАРСУК 5512" was not held. Made-up values only.
import { describe, it, expect } from 'vitest';
import { findChest, needleFor, type ChestKind } from '../src/chest/match.js';

const held = (kind: ChestKind, value: string, text: string) => findChest(text, [needleFor({ id: 'it', kind, value })]).length > 0;

describe('IC-6: a value in Cyrillic or Greek is held whatever its case', () => {
  it('the two sentences of the audit, in capitals and in lower case', () => {
    const pass = 'мой секретный пароль 7731';
    const badger = 'белый барсук 5512';
    expect(held('text', pass, pass.toUpperCase())).toBe(true);
    expect(held('text', badger, badger.toUpperCase())).toBe(true);
    expect(held('text', pass.toUpperCase(), pass)).toBe(true);
    expect(held('text', badger.toUpperCase(), badger)).toBe(true);
  });

  // Every letter whose look-alike was listed in one case only: a word built on it, kept in one case, written in the other. (The lunate
  // sigma is not here: Unicode folds it to an ordinary sigma before the table is read, so its entry never applied in either case.)
  const pairs: Array<[string, string]> = [['б', 'Б'], ['ь', 'Ь'], ['ё', 'Ё'], ['ї', 'Ї'], ['ӏ', 'Ӏ'], ['ԁ', 'Ԁ'], ['ԛ', 'Ԛ'], ['ԝ', 'Ԝ'], ['γ', 'Γ'], ['ω', 'Ω'], ['ζ', 'Ζ']];
  it.each(pairs)('%s and %s', (lower, upper) => {
    const word = (c: string) => `кот${c}ик дом${c}ов 4417`;
    expect(held('text', word(lower), word(upper)), `kept with ${lower}, written with ${upper}`).toBe(true);
    expect(held('text', word(upper), word(lower)), `kept with ${upper}, written with ${lower}`).toBe(true);
  });

  it('an ordinary different sentence is still not held', () => {
    expect(held('text', 'белый барсук 5512', 'ЧЁРНЫЙ ВОЛК 9034')).toBe(false);
  });
});
