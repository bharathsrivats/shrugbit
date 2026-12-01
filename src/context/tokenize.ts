/** Words for keyword search, in any script, shared by search, answers, analyst notes and the app connection. */

// Words whose trailing "s" is not a plural.
const NO_STEM = new Set([
  'news', 'series', 'species', 'physics', 'mathematics', 'economics', 'politics', 'ethics', 'analytics',
  'statistics', 'lens', 'gas', 'bias', 'chaos', 'atlas', 'canvas', 'kubernetes', 'aws', 'ios', 'macos', 'js',
]);

export function stem(w: string): string {
  if (NO_STEM.has(w)) return w;
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ied')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

/**
 * Words for keyword search, in any script. Until 2026-10-03 only a to z and digits counted, so a note in Hindi, Japanese
 * or Russian had no words to find at all, and "pływalnia" was searched as "ywalnia". Accents fold away in Latin letters
 * ("café" is "cafe"); scripts written without spaces (Chinese, Japanese) are read as overlapping pairs of characters, the
 * usual way to search them, with each kanji on its own too, so "薬" finds "高血圧の薬". Korean keeps whole words and adds
 * their pairs of letters, for the particles written onto them.
 */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []) {
    const w = /^[\p{Script=Latin}\p{M}\p{N}]+$/u.test(raw) ? raw.normalize('NFD').replace(/\p{M}/gu, '') : raw;
    if (/^[a-z0-9]+$/.test(w)) { if (w.length >= 2) out.push(stem(w)); continue; }
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w)) {
      const cs = [...w];
      for (let i = 0; i < cs.length; i++) {
        if (/\p{Script=Han}/u.test(cs[i])) out.push(cs[i]);
        if (i + 1 < cs.length) out.push(cs[i] + cs[i + 1]);
      }
      continue;
    }
    // Korean writes particles onto the word ("준호랑", with Junho): the whole word, and its overlapping pairs, so "준호"
    // finds it (a blind test of 2026-10-11 found a name missed this way).
    if (/\p{Script=Hangul}/u.test(w)) {
      const cs = [...w];
      if (cs.length >= 2) out.push(w);
      if (cs.length > 2) for (let i = 0; i + 1 < cs.length; i++) out.push(cs[i] + cs[i + 1]);
      continue;
    }
    if ([...w].length >= 2) out.push(w);
  }
  return out;
}
