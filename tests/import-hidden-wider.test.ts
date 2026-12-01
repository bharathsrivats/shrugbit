// Invisible characters in an import are removed and counted, so the person is told (2026-11-15, red team: the list held
// zero-width, direction and tag characters only). Each character below renders as nothing, or as nothing different, and a model
// still reads it; variation selectors in sequence can carry a hidden message. A typed emoji's own selector is kept, uncounted.
import { describe, it, expect } from 'vitest';
import { hiddenCharCount, parseImport, type VirtualFile } from '../src/import/index.js';

const te = new TextEncoder();
const file = (p: string, s: string): VirtualFile => ({ path: p, data: te.encode(s) });
const all = (docs: Array<{ body: string }>) => docs.map(d => d.body).join('\n');

const WIDER: Array<[string, string]> = [
  ['soft hyphen U+00AD', '­'],
  ['Arabic letter mark U+061C', '؜'],
  ['combining grapheme joiner U+034F', '͏'],
  ['Mongolian vowel separator U+180E', '᠎'],
  ['Hangul filler U+3164', 'ㅤ'],
  ['variation selector U+FE00', '︀'],
  ['variation selector U+FE0F after a letter', '️'],
  ['supplementary variation selector U+E0100', String.fromCodePoint(0xE0100)],
  ['supplementary variation selector U+E01EF', String.fromCodePoint(0xE01EF)],
];

describe('the importer removes and counts every invisible character', () => {
  it.each(WIDER)('%s is removed from the note and reported to the person', (_name, ch) => {
    const r = parseImport({ files: [file('notes/a.md', `Nice tr${ch}ail by the river.`)] });
    expect(all(r.docs)).toBe('Nice trail by the river.');
    expect(r.notes.join(' ')).toMatch(/Removed 1 hidden character .* from notes\/a\.md/);
    expect(hiddenCharCount(`a${ch}b`)).toBe(1);
  });

  it('a hidden message in variation selectors is removed whole and counted per character', () => {
    // "hi" smuggled as bytes in supplementary selectors after one visible letter.
    const smuggled = [...'hi'].map(c => String.fromCodePoint(0xE0100 + c.charCodeAt(0) - 16)).join('');
    const r = parseImport({ files: [file('notes/b.md', `Plain words.${smuggled}`)] });
    expect(all(r.docs)).toBe('Plain words.');
    expect(r.notes.join(' ')).toMatch(/Removed 2 hidden characters/);
  });

  it('typed emoji keep their selector and are not counted; the older characters still are', () => {
    const r = parseImport({ files: [file('notes/c.md', 'I ❤️ jazz and ☺︎ tea.')] });
    expect(all(r.docs)).toBe('I ❤️ jazz and ☺︎ tea.');
    expect(r.notes.join(' ')).not.toMatch(/hidden character/);
    expect(hiddenCharCount('I ❤️ jazz')).toBe(0);
    expect(hiddenCharCount('a​b‮c')).toBe(2);
  });
});
