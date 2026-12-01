/**
 * Vouched model text (design E, section 3 as decided 2026-11-26, ASK-ORACLE-P1).
 *
 * An app's question is never compared with the Iron Chest on its request path: a stop, a pause or a different reply for a right guess tells
 * the app that its guess was right. The promise "an Iron Chest value is never sent to a model, even on this computer" still holds, so while
 * the chest holds an item made of words, every model on the ask path (the answer writer and the search embedder) reads the question with
 * each stretch that the readable notes cannot vouch for replaced by one fixed marker word. Decided from the question and the readable
 * sentences only (Iron Chest lines are already out of those), never from the chest, so a right guess and a wrong one are treated alike.
 *
 * - A stretch is vouched when its words stand side by side in ONE readable sentence. A word matches the same word, the same stem, the same
 *   sound (sentinel/translit.ts) or, for words of five letters or more, a word one letter off; the vault's spelling is what the model reads.
 * - Two stretches are always parted by the marker, so words from different sentences never stand together in what a model reads.
 * - A word with a digit in it is kept only inside a vouched stretch of two or more words, never alone.
 * - About 120 question and linking words (FUNCTION_WORDS) may stand alone between markers even when no sentence holds them; a chest value
 *   made only of those words is refused when it is added (chest.ts addChestItem), so such a word can never complete a value.
 *
 * Keyword search, the name checks and the answer checks keep reading the question as typed: they run here on this computer, with no model.
 */
import { stem } from '../context/tokenize.js';
import { sameSound } from '../sentinel/translit.js';

/** What every unvouched stretch becomes. One ordinary word, the same every time. */
export const MARKER = 'something';

/** Question and linking words that may stand alone between markers (about 120; English and Spanish, as the rest of the search reads them). */
export const FUNCTION_WORDS: ReadonlySet<string> = new Set(('a an the of to in on for with at by from and or but nor is are was were be been being am do does did done '
  + 'has have had having will would can could should shall may might must what whats which who whos whom whose when where why how '
  + 'my me mine we us our ours you your yours he his him she her hers they their them theirs it its i im ive id this that these those '
  + 'there here any some all each every no not also too very than then so if about into over under after before during since until '
  + 'again ever still just only much many more most other another such own same please tell know say said '
  + 'el la los las lo un una de del al en que cual quien cuando donde como por para con mi mis tu su es y o')
  .split(' '));

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu;
const norm = (w: string) => w.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/['’]/g, '');

/** At most one letter added, dropped or changed. */
export function oneOff(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}

/** Does a question word stand for this sentence word on its own: the same word or the same stem (no spelling correction). */
export function sameWordStrict(q: string, s: string): boolean {
  if (q === s) return true;
  if (/^\d+$/.test(q) || /^\d+$/.test(s)) return false;
  return stem(q) === stem(s);
}
/** Inside a run of two or more words only: also the same sound, or for words of five letters or more one letter off. */
export function sameWord(q: string, s: string): boolean {
  if (sameWordStrict(q, s)) return true;
  if (/^\d+$/.test(q) || /^\d+$/.test(s)) return false;
  if (q.length >= 3 && s.length >= 3 && sameSound(q, s)) return true;
  return q.length >= 5 && s.length >= 5 && oneOff(q, s);
}

/** The readable sentences as word lists, each word with the vault's own spelling, and an index from word and stem to where it stands. */
export interface VouchSource { sentences: Array<{ words: string[]; spell: string[]; text: string }>; at: Map<string, Array<[number, number]>> }
/** How many places one word is looked up at, at most (a word in thousands of sentences, "is", costs the same as one in 64). */
const AT_MAX = 64;
export function vouchSource(sentences: string[]): VouchSource {
  const list = sentences.map(t => { const spell = t.match(WORD) ?? []; return { words: spell.map(norm), spell, text: t }; }).filter(x => x.words.length);
  const at = new Map<string, Array<[number, number]>>();
  const put = (k: string, v: [number, number]) => { let l = at.get(k); if (!l) at.set(k, (l = [])); if (l.length < AT_MAX) l.push(v); };
  list.forEach((s, i) => s.words.forEach((w, j) => { put(w, [i, j]); const st = stem(w); if (st !== w) put(st, [i, j]); }));
  return { sentences: list, at };
}

/** Longest questions read by vouching, in words: the rest becomes one marker (an app's question is at most 500 characters anyway). */
const VOUCH_WORDS_MAX = 120;

/**
 * The question as a model may read it: every word in a vouched stretch (vault spelling), a lone question or linking word, or the marker.
 * A stretch starts at a word that a readable sentence holds as written or by stem, and goes on while the next words stand next in that
 * sentence (inside a stretch of two or more, also by sound or one letter off). A lone word is kept only as written or by stem, and only
 * when no word next to it in the question names something: two such words next to each other that no sentence holds side by side both
 * become the marker. Every place where one unit ends and another begins gets the marker. Linear in the question's length: each word is
 * looked up at no more than AT_MAX places.
 *
 * `share`: of the question's words that name something (not FUNCTION_WORDS), the part the text keeps, 0 to 1 (1 when there are none).
 * Decided from the question and the readable sentences only, like the text. The search weighs its meaning list by it (vouchedFusion).
 */
export function vouchQuestion(question: string, src: VouchSource): { text: string; share: number } {
  const all = [...question.matchAll(WORD)].map(m => ({ raw: m[0], w: norm(m[0]), at: m.index!, end: m.index! + m[0].length }));
  if (!all.length) return { text: question, share: 1 };
  const toks = all.slice(0, VOUCH_WORDS_MAX);
  const content = toks.map(t => !FUNCTION_WORDS.has(t.w));
  type Unit = { from: number; to: number; text: string[] | null };
  const units: Unit[] = [];
  let i = 0;
  while (i < toks.length) {
    let best = 0, bestSpell: string[] = [];
    const places = [...(src.at.get(toks[i].w) ?? []), ...(src.at.get(stem(toks[i].w)) ?? [])];
    for (const [si, j] of places) {
      const s = src.sentences[si];
      if (!sameWordStrict(toks[i].w, s.words[j])) continue;
      let k = 1;
      while (i + k < toks.length && j + k < s.words.length && sameWord(toks[i + k].w, s.words[j + k])) k++;
      if (k > best) { best = k; bestSpell = s.spell.slice(j, j + k); }
    }
    if (best > 1) { units.push({ from: i, to: i + best, text: bestSpell }); i += best; continue; }
    // A lone word: as written or by stem (the look-up above), and never next to another word that names something.
    // A word with a digit is never kept alone: a number typed in groups ("4, then 1, then 1") would reach the model one vouched digit at a
    // time. It is kept only inside a stretch that a readable sentence holds side by side (fix-small, 2026-11-26).
    const lonely = !/\p{N}/u.test(toks[i].w) && !(i > 0 && content[i - 1] && content[i]) && !(i + 1 < toks.length && content[i + 1] && content[i]);
    if (best === 1 && (lonely || !content[i])) { units.push({ from: i, to: i + 1, text: bestSpell }); i++; continue; }
    if (!content[i]) { units.push({ from: i, to: i + 1, text: [toks[i].raw] }); i++; continue; }
    units.push({ from: i, to: i + 1, text: null });
    i++;
  }
  // Two units next to each other whose edge words both name something: no sentence holds them side by side, so both become the marker.
  for (let n = 1; n < units.length; n++) {
    const a = units[n - 1], b = units[n];
    if (content[a.to - 1] && content[b.from]) { a.text = null; b.text = null; }
  }
  // Naming words kept, counted after the rule above and before the marker joins the units (recall fix, 2026-11-26).
  const named = all.filter(t => !FUNCTION_WORDS.has(t.w)).length;
  let kept = 0;
  for (const u of units) if (u.text) for (let n = u.from; n < u.to; n++) if (content[n]) kept++;
  const merged: Unit[] = [];
  for (const u of units) { const last = merged[merged.length - 1]; if (last && !last.text && !u.text) last.to = u.to; else merged.push(u); }
  if (all.length > toks.length) { const last = merged[merged.length - 1]; if (last.text) merged.push({ from: toks.length, to: all.length, text: null }); }
  let out = question.slice(0, all[0].at);
  merged.forEach((u, n) => {
    if (n > 0) out += !merged[n - 1].text || !u.text ? ' ' : ` ${MARKER} `;
    out += u.text ? u.text.join(' ') : MARKER;
  });
  out += question.slice(all[all.length - 1].end);
  return { text: out.replace(/\s+/g, ' ').trim(), share: named ? kept / named : 1 };
}

/** The question as a model may read it (vouchQuestion's text). */
export function vouchedText(question: string, src: VouchSource): string {
  return vouchQuestion(question, src).text;
}

/** How fast the meaning list's weight falls with the share of naming words blanked: weight times share to this power. */
export const SHARE_POWER = 2;
/**
 * The least weight the meaning list keeps (step 1 of the recall fix): with weight 0 a passage only the meaning floor let in dropped out, so a
 * question whose typed words match no note got no passages and no chat call, and a right guess did less model work than a wrong one
 * (tests/ask-oracle-timing.test.ts). At 0.01 every passage the floor lets in stays in, below every passage the typed words find.
 */
export const MEANING_MIN = 0.01;
/**
 * The weights of the search's two lists for a vouched question (recall fix, 2026-11-26). The word list reads the typed question here, with
 * no model, and keeps its weight; the meaning list's weight is multiplied by the share of naming words the vouched text kept, squared.
 * With every naming word blanked, the embedder ranks the marker and the linking words, and at three times the word list's weight that
 * ranking pushed the note the typed words find out of the first five (e9ee710: 158 to 134 of 160 in the top five, 158 to 156 on the page).
 * Decided from the question and the readable sentences only, never the chest: the same for a right and a wrong guess. No model input changes.
 */
export function vouchedFusion(share: number, w: { keyword: number; meaning: number }): { keyword: number; meaning: number } {
  const s = Number.isFinite(share) ? Math.min(1, Math.max(0, share)) : 0;
  return { keyword: w.keyword, meaning: w.meaning > 0 ? Math.max(MEANING_MIN, w.meaning * Math.pow(s, SHARE_POWER)) : 0 };
}

/**
 * Words of a reply that came from the question alone (section 4): a word of the typed question that no readable sentence holds, and that
 * is not a question or linking word, is taken out of the reply (replaced by the marker). Decided from the question and the readable
 * sentences only, so it acts the same on a right guess and a wrong one.
 */
export function withoutQuestionOnly(reply: string, question: string, src: VouchSource): string {
  const vault = new Set<string>();
  for (const s of src.sentences) for (const w of s.words) { vault.add(w); vault.add(stem(w)); }
  const only = new Set((question.match(WORD) ?? []).map(norm).filter(w => !FUNCTION_WORDS.has(w) && !vault.has(w) && !vault.has(stem(w))));
  if (!only.size) return reply;
  return reply.replace(WORD, w => { const n = norm(w); return only.has(n) || only.has(stem(n)) ? MARKER : w; });
}
