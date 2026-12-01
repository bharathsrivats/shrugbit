// Emoji built with a zero-width joiner (a family, a person walking) survive an import byte for byte; a joiner anywhere else is still
// stripped as a hidden character (2026-11-19). Before, every joiner was stripped and the emoji split into separate ones.
import { describe, it, expect } from 'vitest';
import { parseImport, hiddenCharCount } from '../src/import/index.js';

const run = (text: string) => parseImport({ files: [{ path: 'notes.md', data: new TextEncoder().encode(text) }] });
const ZWJ = '\u200D';
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
const WALK = '\u{1F6B6}\u200D\u2642\uFE0F';
const TECH = '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}';
const HEART = '\u2764\uFE0F';

describe('emoji joiners', () => {
  it('emoji sequences come through byte for byte', () => {
    for (const e of [FAMILY, WALK, TECH, HEART, `${FAMILY}${WALK}${TECH}`]) {
      const r = run(`Dinner with the family ${e} was lovely.`);
      expect(r.docs[0].body, JSON.stringify(e)).toContain(`family ${e} was`);
      expect(r.notes.join(' ')).not.toMatch(/hidden character/);
      expect(hiddenCharCount(e)).toBe(0);
    }
  });
  it('a joiner anywhere else is still stripped', () => {
    const cases: Array<[string, string]> = [
      [`ab${ZWJ}cd`, 'abcd'], [`12${ZWJ}34`, '1234'], [`${ZWJ}word`, 'word'], [`word${ZWJ}`, 'word'], [`word ${ZWJ} word`, 'word  word'],
      [`\u{1F468}${ZWJ}x`, '\u{1F468}x'], [`x${ZWJ}\u{1F469}`, 'x\u{1F469}'], [`\u{1F468}${ZWJ}${ZWJ}\u{1F469}`, '\u{1F468}\u{1F469}'],
    ];
    for (const [input, want] of cases) {
      const r = run(`Note: ${input} end`);
      expect(r.docs[0].body, JSON.stringify(input)).toContain(`Note: ${want} end`);
      expect(hiddenCharCount(input), JSON.stringify(input)).toBeGreaterThan(0);
    }
  });
  it('other invisible characters beside emoji are still stripped', () => {
    const r = run(`${FAMILY}\u200B${WALK}\u2060 and \u{E0041}tag`);
    expect(r.docs[0].body).toContain(`${FAMILY}${WALK} and tag`);
    expect(r.docs[0].body).not.toMatch(/[\u200B\u2060\u{E0041}]/u);
  });
});
