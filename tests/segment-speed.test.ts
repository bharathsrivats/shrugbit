// The sentence splitter reads a long sentence in time (2026-10-09). At every period it ran two patterns on the sentence so far,
// so a sentence that does not end cost its whole length again at each period. In chat a period is often followed by lower
// case, which does not end a sentence, so one can run for a whole conversation: 200,000 characters of "the cat sat on the mat."
// took 3.3 to 3.8 s to split, and every note is split when it is sorted. The splitter now reads only the word before the
// period. The splitter as it was is kept here as the reference: on random text the new one must cut in exactly the same places.
import { describe, it, expect } from 'vitest';
import { sentenceRanges, segment, ABBREV, BEFORE_NUMBER, MAX_PIECE_CHARS } from '../src/sentinel/segment.js';

const isSpace = (c: string) => /\s/.test(c);
// The splitter of commit b9356cc, unchanged.
function referenceRanges(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const n = text.length;
  let s = 0;
  while (s < n && isSpace(text[s])) s++;
  let i = s;
  const close = (e: number) => {
    let end = e;
    while (end > s && isSpace(text[end - 1])) end--;
    if (end > s) out.push([s, end]);
  };
  while (i < n) {
    const ch = text[i];
    if ('.!?…'.includes(ch)) {
      let j = i + 1;
      while (j < n && '.!?…'.includes(text[j])) j++;
      while (j < n && `"'”’)]»`.includes(text[j])) j++;
      if (j >= n) break;
      if (!isSpace(text[j])) { i = j; continue; } // 3.5, e.g.x, a URL
      let k = j;
      while (k < n && isSpace(text[k])) k++;
      if (k >= n) break;
      const next = text[k];
      // A list marker at the start ("1.", "a)") is not a sentence of its own.
      if (/^\s*(?:\d{1,3}|[a-z])[.)]$/i.test(text.slice(s, i + 1))) { i = j; continue; }
      // "June!! (Ross's wee one)", "so?? try it": a "!" or "?" goes on into an aside or a word in lower case.
      if (ch !== '.' && (next === '(' || /\p{Ll}/u.test(next))) { i = j; continue; }
      if (ch === '.') {
        // The whole word before the period: "Dr." and "J." count, the M of "$212M." does not.
        // Letters of any alphabet: "św." (saint) and "śr." (Wednesday) are abbreviations too.
        const before = /(?:^|[\s("'“‘])(\p{L}[\p{L}.]*)\.$/u.exec(text.slice(s, i + 1));
        const word = before?.[1]?.toLowerCase() ?? '';
        if (ABBREV.has(word)) { i = j; continue; }
        if (BEFORE_NUMBER.has(word) && /\d/.test(next)) { i = j; continue; }
        if (/^[a-z]$/i.test(word) && /[A-Z]/.test(next)) { i = j; continue; } // an initial, as in "J. Smith"
        if (/\p{Ll}/u.test(next)) { i = j; continue; }
      }
      close(j);
      s = k;
      i = k;
      continue;
    }
    if ('。！？।'.includes(ch)) {
      let j = i + 1;
      while (j < n && `"'”’)」』]`.includes(text[j])) j++;
      close(j);
      s = j;
      while (s < n && isSpace(text[s])) s++;
      i = s;
      continue;
    }
    i++;
  }
  if (s < n) close(n);
  // Very long runs (no punctuation) are cut at a space so no piece is too big to judge.
  const capped: Array<[number, number]> = [];
  for (const [a, b] of out) {
    let x = a;
    while (b - x > MAX_PIECE_CHARS) {
      let cut = text.lastIndexOf(' ', x + MAX_PIECE_CHARS);
      if (cut <= x) cut = x + MAX_PIECE_CHARS;
      let e = cut;
      while (e > x && isSpace(text[e - 1])) e--;
      capped.push([x, e]);
      x = cut;
      while (x < b && isSpace(text[x])) x++;
    }
    if (x < b) capped.push([x, b]);
  }
  return capped;
}

function generator(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

describe('the sentence splitter', () => {
  it('cuts random text exactly where the splitter as it was cut it', () => {
    const rnd = generator(7);
    const alphabet = ['.', '. ', '! ', '? ', ' ', 'a', 'A', 'Dr', 'dr', 'J', 'ok', '3', '12', 'e.g', 'św', 'Św', '"', '(', ')', '“', '‘', '…', '。', '！', '\n', 'x', 'The', 'the', '𝒜', '🙂', 'kl', '8', 'ul', '1', 'b)', '  ', '.,', 'Ü', 'ß'];
    let split = 0;
    for (let n = 0; n < 20000; n++) {
      const text = Array.from({ length: 1 + rnd(18) }, () => alphabet[rnd(alphabet.length)]).join('');
      const want = referenceRanges(text);
      if (want.length > 1) split++;
      expect(sentenceRanges(text), JSON.stringify(text)).toEqual(want);
    }
    expect(split).toBeGreaterThan(5000);
  });
  it('splits a 200,000-character sentence that never ends in well under a second', () => {
    const text = 'the cat sat on the mat. '.repeat(8334).slice(0, 200_000);
    const t0 = performance.now();
    const pieces = segment(text);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(pieces.length).toBeGreaterThan(300);
  }, 120_000);
});
