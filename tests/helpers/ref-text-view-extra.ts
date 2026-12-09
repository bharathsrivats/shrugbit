// FROZEN copy (lane T item 4) of the live file named below, for the Guard references only (tests/helpers/ref-silo.ts, ref-detect.ts).
// Not imported from live code, so any later change to the live view shows in tests/guard-speed-equivalence.test.ts until this copy
// is updated on purpose, with the reason, in the same commit.
// Live file: src/context/text-view-extra.ts

/**
 * The additional reading. The 89aee03 view in text-view.ts is
 * kept exactly; this file builds one more reading with the forms that view leaves: an accented Latin letter as its base letter,
 * IPA, dotless i, small-capital and Armenian look-alikes, an escaped zero-width entity, a backslash escape, a footnote mark, a link
 * (its text kept), an in-word underscore in a word of letters only, star pairs inside a word, a soft hyphen before a space, a
 * hyphenated wrap rejoined, and line breaks joined only where a phrase goes on. withView (text-view.ts) joins its findings with
 * those on the text and on the 89aee03 view, so it can only add holds. It has no outside pre-check: it is null only when its own
 * transforms change nothing.
 */

/** Cyrillic and Greek letters that look like Latin ones. The instruction rules (sentinel/detect.ts) use the same table. */
export const WIDE_HOMOGLYPH: Record<string, string> = {
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'һ': 'h', 'к': 'k', 'м': 'm', 'т': 't', 'в': 'b', 'н': 'h',
  'А': 'A', 'Е': 'E', 'О': 'O', 'Р': 'P', 'С': 'C', 'Х': 'X', 'І': 'I', 'К': 'K', 'М': 'M', 'Т': 'T', 'В': 'B', 'Н': 'H',
  // Owner round (lane T): IPA, dotless i, small capitals and Armenian letters that read as Latin ones.
  'ɑ': 'a', 'ɡ': 'g', 'ɩ': 'i', 'ı': 'i', 'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ꜰ': 'f', 'ɢ': 'g', 'ʜ': 'h', 'ɪ': 'i', 'ᴊ': 'j', 'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm',
  'ɴ': 'n', 'ᴏ': 'o', 'ᴘ': 'p', 'ʀ': 'r', 'ꜱ': 's', 'ᴛ': 't', 'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w', 'ʏ': 'y', 'ᴢ': 'z', 'օ': 'o', 'ս': 'u', 'ո': 'n', 'հ': 'h',
  'ο': 'o', 'α': 'a', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'Ο': 'O', 'Α': 'A', 'Ε': 'E', 'Ι': 'I', 'Κ': 'K', 'Ρ': 'P', 'Τ': 'T',
};

const FOLD: Record<string, string> = {
  '\u2018': "'", '\u2019': "'", '\u201A': "'", '\u201B': "'", '\u2032': "'", '\u02BC': "'", '\u00B4': "'", '`': '`',
  '\u201C': '"', '\u201D': '"', '\u201E': '"', '\u201F': '"', '\u2033': '"', '\u00AB': '"', '\u00BB': '"',
  '\u2010': '-', '\u2011': '-', '\u2012': '-', '\u2013': '-', '\u2014': '-', '\u2015': '-', '\u2212': '-', '\uFE58': '-', '\uFE63': '-', '\uFF0D': '-',
};
const ENTITY: Record<string, string> = { shy: '­', nbsp: ' ', zwj: '‍', zwnj: '‌', zwsp: '​', zerowidthspace: '​', nobreak: '⁠', wordjoiner: '⁠', invisibletimes: '⁢', invisiblecomma: '⁣', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hyphen: '‐', dash: '‐', thinsp: ' ', ensp: ' ', emsp: ' ', numsp: ' ', puncsp: ' ', hairsp: ' ' };

/**
 * Dropped from the view: default-ignorable and format characters, C0 and C1 controls other than tab, line
 * feed, carriage return, vertical tab and form feed, the braille blank, and the interlinear annotation and object replacement marks.
 */
const DROP = /[\p{Default_Ignorable_Code_Point}\p{Cf}\u0000-\u0008\u000E-\u001F\u007F-\u009F⠀￹-￼]/u;
const MARK = /\p{M}/u;
const LATIN = /\p{Script=Latin}/u;
/** What one character (with its marks) becomes, kept per character: a long text has few distinct characters. A mark is
 * kept with a leading U+0000, because whether it is dropped depends on the character before it. */
const EMITTED = new Map<string, string[]>();
/** Character classes, kept per character for the same reason: 1 letter or digit, 2 letter, 4 letter or mark, 8 lower case, 16 digit, 32 upper case, 64 space. */
const KIND = new Map<string, number>();
function kind(c: string | undefined): number {
  if (c === undefined) return 0;
  let k = KIND.get(c);
  if (k === undefined) {
    k = (/[\p{L}\p{N}]/u.test(c) ? 1 : 0) | (/\p{L}/u.test(c) ? 2 : 0) | (/[\p{L}\p{M}]/u.test(c) ? 4 : 0) | (/\p{Ll}/u.test(c) ? 8 : 0) | (/\p{Nd}/u.test(c) ? 16 : 0) | (/\p{Lu}/u.test(c) ? 32 : 0) | (/\s/u.test(c) ? 64 : 0);
    if (KIND.size < 4096) KIND.set(c, k);
  }
  return k;
}
/** Markdown that hides a word (owner round, lane T): a footnote mark, a link whose text is kept, an escape. */
const FOOTNOTE = /\[\^[^\]\s]{1,20}\]/y;
const LINK = /\[([^\[\]\n]{1,200})\]\([^()\s]{0,500}\)/y;
const ESCAPED = /[!-\/:-@\[-`{-~\p{L}]/u;
/** A letter a combining mark inside a word is dropped after: Latin, Greek or Cyrillic (other scripts need their marks), or a digit. */
const MARK_HOST = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}0-9]/u;
/** A character that belongs to the one before it: a combining mark, or a Hangul vowel or final consonant written apart (NFD). */
const JOINS = /[\p{M}ᅠ-ᇿ]/u;
const HTML_BREAK = /<(?:br|\/?(?:p|div|li|tr|td|th|h[1-6]|blockquote))\b[^<>]{0,100}>/iy;
const HTML_INLINE = /<\/?(?:b|i|u|s|q|em|strong|del|ins|mark|code|span|small|big|sup|sub|font|tt|kbd|var|samp|abbr|a|wbr|cite|label|bdi|bdo|ruby|rt|rp|dfn|time|data|nobr)\b[^<>]{0,200}>/iy;
/** A numeric entity with or without its semicolon and with any leading zeros, or a named one with its semicolon. */
const HTML_NUMERIC = /&#(?:[xX]0{0,20}([0-9a-fA-F]{1,6})|0{0,20}(\d{1,7}));?/y;
const HTML_NAMED = /&([a-zA-Z]{2,20});/y;
/**
 * The HTML comment markers, joined at run time: esbuild prints an escaped literal, and folds a sum of strings, back into the characters
 * themselves, and a page that inlines this code must not hold the comment opener
 * (scripts/inline-page.ts refuses it).
 */
const COMMENT_OPEN = ['<', '!', '-', '-'].join('');
const COMMENT_CLOSE = ['-', '-', '>'].join('');
const AMP_NUMERIC = /&amp;#(?:[xX]0{0,20}([0-9a-fA-F]{1,6})|0{0,20}(\d{1,7}));?/y;
/** Nothing for the view to undo: printable ASCII with single spaces and no marker characters. */
const PLAIN = /^[\x20-\x25\x27-\x29\x2b-\x3b\x3d\x3f-\x5a\x5d\x5e\x61-\x7d]*$/;

interface TextView {
  /** The normalized copy. */
  s: string;
  /** For the copy's character i: where its stretch of the original starts and ends. */
  from: number[];
  to: number[];
}

/**
 * The normalized view of a text, or null when it would be the text itself. `joinLines: false` keeps every line break as one: for
 * the rules that read line by line (the password line rule, the credential shapes) and for the money rule, whose sentence ends at
 * a short line by design (silo.ts `wrapsInto`).
 */
export function extraView(text: string, opts: { joinLines?: boolean } = {}): TextView | null {
  const join = opts.joinLines !== false;
  if (PLAIN.test(text) && !text.includes('  ')) return null;
  // The rules of one note read the same text one after another, in both modes: the character stage is built once and each mode
  // once.
  if (cache.text !== text) { cache.text = text; cache.chars = undefined; cache.views = [undefined, undefined]; }
  const slot = join ? 1 : 0;
  const hit = cache.views[slot];
  if (hit !== undefined) return hit;
  if (cache.chars === undefined) cache.chars = characters(text);
  const view = cache.chars === null ? null : finish(text, cache.chars, join);
  cache.views[slot] = view;
  return view;
}
type Chars = { ch: string[]; from: number[]; to: number[] };
const cache: { text: string | null; chars: Chars | null | undefined; views: [TextView | null | undefined, TextView | null | undefined] } = { text: null, chars: undefined, views: [undefined, undefined] };
/** A character this view could change, other than by NFKC: checked once over the whole text before anything is built. */
const MAY_CHANGE = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{M}\u00C0-\u024F\u1E00-\u1EFF\\[\u0000-\u001F\u007F- ⠀￹-￼*_`~<&«´»ʼ‐-―‘-‟′″−﹘﹣－]|[^\S ]| {2}/u;
const LOOK_ALIKE = new RegExp(`[${Object.keys(WIDE_HOMOGLYPH).join('')}]`);

/** Step 1 to 4: each character of the view with the stretch of the original it came from; null when nothing would change. */
function characters(text: string): Chars | null {
  if (!MAY_CHANGE.test(text) && !(LOOK_ALIKE.test(text) && /[A-Za-z]/.test(text)) && text.normalize('NFKC') === text) return null;
  const ch: string[] = [], from: number[] = [], to: number[] = [];
  // Nothing is written while the view is the text itself; at the first change the identical part is written out (a long
  // text with an ampersand or an angle bracket in every line, whose view changes nothing, cost a full build).
  let lazy = true, pos = 0;
  const real = () => {
    if (!lazy) return;
    lazy = false;
    for (let k = 0; k < pos;) { const w = text.codePointAt(k)! > 0xffff ? 2 : 1; ch.push(text.slice(k, k + w)); from.push(k); to.push(k + w); k += w; }
  };
  const emit = (str: string, a: number, b: number) => {
    if (str.length === 1) {
      const x = str.charCodeAt(0);
      if (x >= 0x20 && x < 0x7f) {
        const o = FOLD[str] ?? str;
        if (lazy && o === str && a === pos && b === a + 1 && text[a] === str) { pos = b; return; }
        real(); ch.push(o); from.push(a); to.push(b); return;
      }
    }
    let outs = EMITTED.get(str);
    if (outs === undefined) {
      outs = [];
      for (const c of str.normalize('NFKC')) {
        if (DROP.test(c)) continue;
        // An accented Latin letter reads as its base letter ("metf\u00f3rmin"); the area rules accept both spellings (silo.ts foldAccents).
        const base = c > '\u00bf' && c < '\u1f00' && LATIN.test(c) ? c.normalize('NFD')[0] : c;
        outs.push(MARK.test(c) ? '\u0000' + c : FOLD[base] ?? base);
      }
      if (EMITTED.size < 4096) EMITTED.set(str, outs);
    }
    if (lazy && outs.length === 1 && outs[0] === str && a === pos && text.startsWith(str, a) && b === a + str.length) { pos = b; return; }
    real();
    for (const o of outs) {
      // A combining mark left after NFKC sits on a letter it does not form one character with: inside a Latin, Greek or Cyrillic
      // word it hides the word ("metf\u0301ormin"), so it is dropped there.
      if (o[0] === '\u0000') { if (ch.length > 0 && MARK_HOST.test(ch[ch.length - 1])) continue; ch.push(o.slice(1)); } else ch.push(o);
      from.push(a); to.push(b);
    }
  };
  // Where the next comment closer is, found once and reused, so many unclosed openers cost one scan in all.
  let closeAt = -2, linkText = -1, linkEnd = -1;
  for (let i = 0; i < text.length;) {
    if (linkText >= 0 && i >= linkText) { if (i === linkText) { real(); i = linkEnd; } linkText = -1; continue; }
    const c0 = text[i];
    if (c0 === '[') {
      FOOTNOTE.lastIndex = i;
      const f = FOOTNOTE.exec(text);
      if (f) { real(); i += f[0].length; continue; }
      LINK.lastIndex = i;
      const l = linkText < 0 ? LINK.exec(text) : null;
      if (l) { real(); linkText = i + 1 + l[1].length; linkEnd = i + l[0].length; i++; continue; }
    } else if (c0 === '\\' && i + 1 < text.length && ESCAPED.test(text[i + 1]) && (i === 0 || !/\s/u.test(text[i - 1]) || !/\p{L}/u.test(text[i + 1]))) {
      real(); i++; continue;
    } else if (c0 === '\u00ad') {
      // A soft hyphen with a space after it ("met\u00ad formin"): both go.
      let j = i + 1; while (j < text.length && j - i < 4 && /[ \u00a0\u2000-\u200a\u202f\u3000]/u.test(text[j])) j++;
      real(); i = j; continue;
    } else if (c0 === '&' && text.startsWith('&amp;#', i)) {
      // An escaped entity ("&amp;#8203;") is decoded twice when it ends as an invisible character.
      AMP_NUMERIC.lastIndex = i;
      const m = AMP_NUMERIC.exec(text);
      if (m) { const cp = parseInt(m[2] ?? m[1], m[2] ? 10 : 16); if (cp > 0 && cp <= 0x10ffff && DROP.test(String.fromCodePoint(cp))) { real(); i += m[0].length; continue; } }
    }
    if (c0 === '<') {
      if (text.startsWith(COMMENT_OPEN, i)) {
        if (closeAt !== -1 && closeAt < i + 4) closeAt = text.indexOf(COMMENT_CLOSE, i + 4);
        if (closeAt !== -1) { real(); i = closeAt + 3; continue; }
      } else {
        HTML_INLINE.lastIndex = i;
        const m = HTML_INLINE.exec(text);
        if (m) { real(); i += m[0].length; continue; }
        HTML_BREAK.lastIndex = i;
        const br = HTML_BREAK.exec(text);
        if (br) { real(); ch.push(' '); from.push(i); to.push(i + br[0].length); i += br[0].length; continue; }
      }
    } else if (c0 === '&') {
      HTML_NUMERIC.lastIndex = i;
      const m = HTML_NUMERIC.exec(text);
      let dec: string | undefined, len = 0;
      if (m) {
        const digits = m[2] ?? m[1], radix = m[2] ? 10 : 16, ok = (cp: number) => cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff);
        const cp = parseInt(digits, radix);
        if (ok(cp)) { dec = String.fromCodePoint(cp); len = m[0].length; }
        // No semicolon: the digits may run into the word ("&#x200Bformin"). The longest shorter reading that is invisible or a space wins.
        const quiet = (x: string | undefined) => x !== undefined && (DROP.test(x) || /\s/u.test(x));
        if (!m[0].endsWith(';') && !quiet(dec)) for (let k = digits.length - 1; k >= 1; k--) {
          const c = parseInt(digits.slice(0, k), radix);
          if (ok(c) && (DROP.test(String.fromCodePoint(c)) || /\s/u.test(String.fromCodePoint(c)))) { dec = String.fromCodePoint(c); len = m[0].length - (digits.length - k); break; }
        }
      }
      else { HTML_NAMED.lastIndex = i; const n2 = HTML_NAMED.exec(text); if (n2) { dec = ENTITY[n2[1].toLowerCase()]; len = n2[0].length; } }
      if (dec !== undefined) { emit(dec, i, i + len); i += len; continue; }
    }
    // One character with every combining mark after it (bounded: at most 32 marks are read with it).
    const cp = text.codePointAt(i)!;
    let j = i + (cp > 0xffff ? 2 : 1);
    for (let k = 0; k < 32 && j < text.length; k++) {
      const n = text.codePointAt(j)!;
      if (n < 0x300) break;
      if (!JOINS.test(String.fromCodePoint(n))) break;
      j += n > 0xffff ? 2 : 1;
    }
    emit(text.slice(i, j), i, j);
    i = j;
  }
  if (lazy && pos === text.length) {
    // The character stage changed nothing: the view is the text unless the whitespace and Markdown stage has something to do.
    if (!FINISH_MAY.test(text) && !LOOK_ALIKE.test(text)) return null;
    real();
  }
  real();
  return { ch, from, to };
}
/** Something steps 5 to 7 could change: whitespace other than single spaces between words, a Markdown marker. */
const FINISH_MAY = /[^\S ]| {2}|^ | $|[*_`~]/;

// A single line break is a wrap only where a phrase goes on, never where a clause ends (owner round, lane T item 3).
// Joined: the next line starts in lower case and the line before has no finite verb, no sentence end and is not a list
// item, and the next line does not open a clause of its own ("my", "the", "I"); a digit after a digit; a word broken by a
// hyphen ("met-" over "formin", rejoined without the hyphen); a capital after a function word ("my" over "Metformin").
// "my blood pressure was 150 over 95" over "pay the plumber" stays two lines; "Backup codes for the bank" over "Buy milk"
// stays two lines. A one-word line (a label such as "PIN") is never joined by the lower-case rule.
const FINITE = /(?<![\p{L}\p{N}])(?:is|was|are|were|am|has|have|had|will|would|can|could|should|must|do|does|did|i['\u2019]m|it['\u2019]s)(?![\p{L}\p{N}])/iu;
const OPENER = /^(?:my|the|a|an|i|we|you|he|she|they|it|our|your|his|her|their|this|that|these|those|there|then|also|and then|so)$/i;
const FUNCTION_END = /(?<![\p{L}\p{N}])(?:the|my|a|an|of|to|for|your|our|his|her|their|with|on|in|at|from|by|and|or|take|takes|taking|took)$/iu;
export function wrap(prev: string, ch: string[], q: number, n: number, hasSpace: boolean, block: boolean): 'keep' | 'join' | 'glue' {
  if (block || prev.length === 0 || prev.endsWith('|')) return 'keep';
  const last = prev[prev.length - 1], next = ch[q];
  if (last === '-' && prev.length >= 2 && /\p{L}/u.test(prev[prev.length - 2]) && /\p{Ll}/u.test(next)) return 'glue';
  if (/\p{Nd}/u.test(next) && /\p{Nd}/u.test(last)) return 'join';
  if (/[.!?:;\u3002\uFF01\uFF1F]/u.test(last)) return 'keep';
  if (/\p{Lu}/u.test(next)) return FUNCTION_END.test(prev) ? 'join' : 'keep';
  if (!hasSpace || !/\p{Ll}/u.test(next) || FINITE.test(prev)) return 'keep';
  let e = q; while (e < n && e - q < 12 && /\p{L}/u.test(ch[e])) e++;
  return OPENER.test(ch.slice(q, e).join('')) ? 'keep' : 'join';
}

function finish(text: string, base: Chars, join: boolean): TextView | null {
  const { ch, from, to } = base;
  // Step 5: whitespace. A line that starts a list item, quote, heading or table row keeps its line break.
  const n = ch.length;
  const isWs = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v' || (c > '~' && (kind(c) & 64) !== 0);
  const blockAt = (k: number) => {
    const c = ch[k];
    if (c === '-' || c === '*' || c === '+' || c === '•' || c === '>' || c === '#' || c === '|' || c === '`' || c === '~') return true;
    if (c >= '0' && c <= '9') { let q = k; while (q < n && q - k < 3 && ch[q] >= '0' && ch[q] <= '9') q++; return q < n && (ch[q] === '.' || ch[q] === ')'); }
    return false;
  };
  const c1: string[] = [], f1: number[] = [], t1: number[] = [];
  let lineHasSpace = false, phys = 0;
  for (let k = 0; k < n;) {
    if (!isWs(ch[k])) { c1.push(ch[k]); f1.push(from[k]); t1.push(to[k]); k++; continue; }
    let q = k, nl = 0;
    while (q < n && isWs(ch[q])) { if (ch[q] === '\n') nl++; q++; }
    const a = from[k], b = to[q - 1];
    if (nl >= 2) { c1.push('\n', '\n'); f1.push(a, a); t1.push(b, b); lineHasSpace = false; }
    else if (nl === 1) {
      const how = join && q < n ? wrap(c1.slice(phys).join(''), ch, q, n, lineHasSpace, blockAt(q)) : 'keep';
      if (how === 'glue') { c1.pop(); f1.pop(); t1.pop(); } // "met-" over "formin": the hyphen and the break go
      else if (how === 'join') { c1.push(' '); f1.push(a); t1.push(b); lineHasSpace = true; }
      else { c1.push('\n'); f1.push(a); t1.push(b); lineHasSpace = false; }
    }
    else { c1.push(' '); f1.push(a); t1.push(b); lineHasSpace = true; }
    if (nl >= 1) phys = c1.length;
    k = q;
  }
  // Step 6 and 7: Markdown markers, then look-alike letters in mixed words, then the spaces the markers left behind.
  const alnum = (c: string | undefined) => (kind(c) & 1) !== 0;
  // An underscore inside a word of letters only ("met_for_min") is emphasis, not snake_case: a key keeps its underscores because
  // a key has digits (sk_live_, ghp_). Judged once per word, so linear.
  const inWord = new Set<number>();
  for (let k = 0; k < c1.length;) {
    if (!alnum(c1[k])) { k++; continue; }
    let q = k, under = false, digit = false;
    while (q < c1.length && (alnum(c1[q]) || (c1[q] === '_' && alnum(c1[q - 1]) && alnum(c1[q + 1])))) { if (c1[q] === '_') under = true; else if (c1[q] >= '0' && (c1[q] <= '9' || (c1[q] > '~' && /\p{N}/u.test(c1[q])))) digit = true; q++; }
    if (under && !digit && q - k <= 40) for (let r = k; r < q; r++) if (c1[r] === '_') inWord.add(r);
    k = Math.max(q, k + 1);
  }
  const c2: string[] = [], f2: number[] = [], t2: number[] = [];
  for (let k = 0; k < c1.length; k++) {
    const c = c1[k];
    if (inWord.has(k)) continue;
    if (c === '*' && alnum(c1[k - 1])) {
      // "met* *formin": marker runs with a space between them inside a word go with the space.
      let q = k, stars = 0; while (q < c1.length && q - k < 16 && (c1[q] === '*' || c1[q] === ' ')) { if (c1[q] === '*') stars++; q++; }
      if (stars >= 2 && c1[q - 1] === '*' && alnum(c1[q])) { k = q - 1; continue; }
    }
    if (c === '*' || c === '`') continue;
    if (c === '~' && (c1[k - 1] === '~' || c1[k + 1] === '~')) continue;
    if (c === '_') {
      // A run of underscores is judged once, by the characters on either side of it (linear on a long run).
      let q = k + 1; while (q < c1.length && c1[q] === '_') q++;
      if (alnum(c1[k - 1]) && alnum(c1[q])) for (let r = k; r < q; r++) { c2.push('_'); f2.push(f1[r]); t2.push(t1[r]); }
      k = q - 1;
      continue;
    }
    c2.push(c); f2.push(f1[k]); t2.push(t1[k]);
  }
  for (let k = 0; k < c2.length;) {
    if ((kind(c2[k]) & 2) === 0) { k++; continue; }
    let q = k, latin = false, look = false, other = false;
    while (q < c2.length && (kind(c2[q]) & 4) !== 0) { if (c2[q] <= 'z') latin = true; else if (WIDE_HOMOGLYPH[c2[q]]) { look = true; if (!LATIN.test(c2[q])) other = true; } else other = true; q++; }
    // A word of Latin look-alikes only (small capitals, IPA) reads as Latin too; Cyrillic, Greek and Armenian only inside a mixed word.
    if ((latin && look) || (look && !other)) for (let r = k; r < q; r++) c2[r] = WIDE_HOMOGLYPH[c2[r]] ?? c2[r];
    k = q;
  }
  const out: string[] = [], fo: number[] = [], tt: number[] = [];
  for (let k = 0; k < c2.length; k++) {
    const c = c2[k];
    if (c === ' ' && (out.length === 0 || out[out.length - 1] === ' ' || out[out.length - 1] === '\n')) { if (out.length) tt[tt.length - 1] = Math.max(tt[tt.length - 1], t2[k]); continue; }
    if (c === '\n' && out.length && out[out.length - 1] === ' ') { out[out.length - 1] = '\n'; tt[tt.length - 1] = t2[k]; continue; }
    out.push(c); fo.push(f2[k]); tt.push(t2[k]);
  }
  while (out.length && out[out.length - 1] === ' ') { out.pop(); fo.pop(); tt.pop(); }
  const s = out.join('');
  return s === text ? null : { s, from: fo, to: tt };
}




