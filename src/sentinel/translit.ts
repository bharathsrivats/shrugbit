/**
 * Names across scripts, for the answer check: an answer says "Dadi", "Natasha" or "Ken-chan" where the notes say "दादी",
 * "Наташа" or "ケンちゃん". Devanagari, Cyrillic, Greek and the two Japanese syllabaries are written in Latin letters, and two
 * spellings are compared by a rough skeleton (double letters and long vowels folded), so "Priya" and "प्रिया" match while
 * "Priya" and "Piya" do not. Kanji and Arabic are not transliterated: a name written in them is still not found, and the
 * answer is held, as before (2026-10-03, before two code-blind people writing in Devanagari and Japanese were tested).
 */

const DEV_VOWEL: Record<string, string> = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ii', 'उ': 'u', 'ऊ': 'uu', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o' };
const DEV_SIGN: Record<string, string> = { 'ा': 'aa', 'ि': 'i', 'ी': 'ii', 'ु': 'u', 'ू': 'uu', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' };
const DEV_CONS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh',
  'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l',
  'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h', 'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f',
};
// ड़ and ढ़ are written d and dh in Latin letters ("Gudiya", "ladki"), not r.
const NUKTA: Record<string, string> = { 'क': 'q', 'ख': 'kh', 'ग': 'g', 'ज': 'z', 'ड': 'd', 'ढ': 'dh', 'फ': 'f' };

function devanagari(word: string): string {
  const cs = [...word.normalize('NFC')];
  let out = '';
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    if (DEV_VOWEL[c]) { out += DEV_VOWEL[c]; continue; }
    if (DEV_CONS[c]) {
      let base = DEV_CONS[c];
      if (cs[i + 1] === '़') { base = NUKTA[c] ?? base; i++; }
      const next = cs[i + 1];
      if (next === '्') { out += base; i++; continue; }
      if (next && DEV_SIGN[next]) { out += base + DEV_SIGN[next]; i++; continue; }
      // The vowel every consonant carries, dropped at the end of a word ("राहुल" is Rahul, not Rahula).
      out += base + (i === cs.length - 1 ? '' : 'a');
      continue;
    }
    if (c === 'ं' || c === 'ँ') { out += 'n'; continue; }
    if (c === 'ः') { out += 'h'; continue; }
  }
  return out;
}

const CYRILLIC: Record<string, string> = {
  'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'yo', 'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
  'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u', 'ф': 'f', 'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch',
  'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya', 'і': 'i', 'ї': 'yi', 'є': 'ye', 'ґ': 'g',
};
const GREEK: Record<string, string> = {
  'α': 'a', 'β': 'v', 'γ': 'g', 'δ': 'd', 'ε': 'e', 'ζ': 'z', 'η': 'i', 'θ': 'th', 'ι': 'i', 'κ': 'k', 'λ': 'l', 'μ': 'm', 'ν': 'n', 'ξ': 'x',
  'ο': 'o', 'π': 'p', 'ρ': 'r', 'σ': 's', 'ς': 's', 'τ': 't', 'υ': 'i', 'φ': 'f', 'χ': 'ch', 'ψ': 'ps', 'ω': 'o',
};

// Hiragana and katakana: the katakana block is the hiragana block moved by 0x60.
const KANA = 'あa い i う u え e お o か ka き ki く ku け ke こ ko が ga ぎ gi ぐ gu げ ge ご go さ sa し shi す su せ se そ so ざ za じ ji ず zu ぜ ze ぞ zo '
  + 'た ta ち chi つ tsu て te と to だ da ぢ ji づ zu で de ど do な na に ni ぬ nu ね ne の no は ha ひ hi ふ fu へ he ほ ho ば ba び bi ぶ bu べ be ぼ bo '
  + 'ぱ pa ぴ pi ぷ pu ぺ pe ぽ po ま ma み mi む mu め me も mo や ya ゆ yu よ yo ら ra り ri る ru れ re ろ ro わ wa を o ん n ゔ vu';
const KANA_MAP = new Map<string, string>();
{
  const parts = KANA.replace('あa', 'あ a').split(/\s+/);
  for (let i = 0; i + 1 < parts.length; i += 2) KANA_MAP.set(parts[i], parts[i + 1]);
}
const SMALL: Record<string, string> = { 'ゃ': 'ya', 'ゅ': 'yu', 'ょ': 'yo', 'ぁ': 'a', 'ぃ': 'i', 'ぅ': 'u', 'ぇ': 'e', 'ぉ': 'o' };

function kana(word: string): string {
  const cs = [...word.normalize('NFC')].map(c => { const n = c.codePointAt(0)!; return n >= 0x30a1 && n <= 0x30f6 ? String.fromCodePoint(n - 0x60) : c; });
  let out = '';
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    if (c === 'っ') { const next = KANA_MAP.get(cs[i + 1] ?? ''); if (next) out += next[0]; continue; }
    if (c === 'ー') { out += out.slice(-1); continue; }
    const r = KANA_MAP.get(c);
    if (!r) continue;
    const small = SMALL[cs[i + 1] ?? ''];
    if (small && /^[ぁぃぅぇぉゃゅょ]$/.test(cs[i + 1])) {
      // "きゃ" is kya, "しゃ" sha, "ちゃ" cha, "じゃ" ja.
      out += /^(?:sh|ch|j)i$/.test(r) ? r.slice(0, -1) + small.slice(-1) : r.slice(0, -1) + small;
      i++;
      continue;
    }
    out += r;
  }
  return out;
}

/** A word written in Latin letters, when its script is one transliterated here; otherwise as it is. */
export function latinOf(word: string): string {
  if (/\p{Script=Devanagari}/u.test(word)) return devanagari(word);
  if (/\p{Script=Cyrillic}/u.test(word)) return [...word.toLowerCase()].map(c => CYRILLIC[c] ?? c).join('');
  if (/\p{Script=Greek}/u.test(word)) return [...word.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')].map(c => GREEK[c] ?? c).join('');
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word) && !/\p{Script=Han}/u.test(word)) return kana(word);
  return word;
}

/** How a name sounds, roughly: Latin letters only, long vowels and doubled letters folded ("Dadi" and "daadii"). */
export function skeleton(s: string): string {
  let t = s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z]/g, '');
  t = t.replace(/(?:iy|yi)$/, 'i').replace(/y/g, 'i').replace(/w/g, 'v').replace(/ph/g, 'f').replace(/ou|oo/g, 'u').replace(/ee/g, 'i');
  return t.replace(/(.)\1+/g, '$1');
}

/** Two spellings of one name: the same skeleton, or one with the final "a" the other script leaves unwritten ("Rajendra"). */
export function sameSound(a: string, b: string): boolean {
  const x = skeleton(a);
  const y = skeleton(b);
  if (x.length >= 2 && (x === y || x === `${y}a` || `${x}a` === y)) return true;
  // Hindi drops the vowel in the middle of a word that Latin letters often keep ("Kanpur" for कानपुर, which reads kaanapur, or "Kamla"
  // for कमला): the same letters once every "a" after the first letter is set aside.
  const bare = (t: string) => t.charAt(0) + t.slice(1).replace(/a/g, '');
  return x.length >= 4 && y.length >= 4 && bare(x) === bare(y);
}
