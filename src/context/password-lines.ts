/**
 * Password lines, held whole (44 of 80 password lines in Persian, Urdu, Hindi, Bengali and Arabic still
 * reached apps, each a spelling or an order the word-and-value patterns did not list). Two parts, both for matching only:
 *
 * 1. `fold` makes one reading of the text in which the same word always looks the same: each character is decomposed (Unicode NFD, so "ো" typed as
 * one code point or as two is the same), combining accents, Arabic vowel marks, the Indic nukta, the kashida (ـ), joiners and soft hyphens are
 * dropped, Arabic letter variants are folded (ك to ک, ي and ى to ی, ة, ہ, ھ and ۀ to ه, أ, إ and آ to ا), every decimal digit becomes its ASCII
 * digit, and letters are lower-cased. Each character of the reading remembers where it was in the text, so a finding marks the original text.
 * The stored text is never changed.
 * 2. `passwordLines` fails closed at the level of a line: a line that holds a password word (in Arabic, Persian, Urdu, Hindi, Marathi, Bengali,
 * Gujarati, Punjabi, Tamil, Telugu, Kannada, Malayalam, Odia, Sinhala, Cyrillic, Greek or Hebrew; the Latin, Chinese, Japanese, Korean and Thai words keep their own patterns) is held whole when that line, or the next line that is not blank, holds anything
 * shaped like a credential: four or more digits in any grouping, a word with a letter and a digit, a word with a symbol, or any word right after
 * the password word and a separator (colon, equals, dash, arrow, tab, a table cell, a quote). Either word order counts ("<value> گذرواژه
 * جدید من است"). In a Markdown table, a header cell with a password word holds every value in its column, and a row with a password-word cell
 * and another filled cell is held. "پین" also means pen in Urdu and Persian, and "पिन" and "পিন" a sewing pin, so a PIN word counts only on a line about a card, a bank or a code, or right before a colon and four to eight digits; "पिन कोड"
 * and "pin code" are postal codes and do not count.
 *
 * Over-holding is limited to lines that mention a password word ("رمز عبور از سال ۱۴۰۲ عوض نشده" is held). Every finding is a secret, so this only
 * makes a sentence stricter. Each part reads the text once.
 */
import { withView } from './text-view.js';
import type { Detection } from './silo.js';

const DROP = /[\u0300-\u036f\u064b-\u065f\u0670\u0640\u06d6-\u06ed\u093c\u09bc\u0a3c\u0abc\u0b3c\u0cbc\u200b-\u200f\u2060\ufeff\u00ad]/;
const MAP: Record<string, string> = { 'ς': 'σ', 'ڪ': 'ک', 'ك': 'ک', 'ي': 'ی', 'ى': 'ی', 'ئ': 'ی', 'ة': 'ه', 'ہ': 'ه', 'ھ': 'ه', 'ۀ': 'ه', 'ە': 'ه', 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ؤ': 'و' };
const DIGIT = new Map<number, number>();
{
  let run = 0;
  for (let cp = 0x80; cp <= 0xffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) { run = 0; continue; }
    if (/\p{Nd}/u.test(String.fromCharCode(cp))) { DIGIT.set(cp, run % 10); run++; } else run = 0;
  }
}

/** The matching reading of a text and, for each of its characters, the offset in the text it came from (one more entry: the text's length). */
export function fold(text: string): { s: string; at: number[] } {
  let s = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) { s += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : text[i]; at.push(i); continue; }
    // A surrogate pair is kept as it is, both halves pointing at the pair's start.
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) { s += text[i] + text[i + 1]; at.push(i, i); i++; continue; }
    const d = DIGIT.get(c);
    if (d !== undefined) { s += String.fromCharCode(48 + d); at.push(i); continue; }
    // Hangul syllables are kept whole (decomposed, one syllable would count as three characters).
    for (const u of c >= 0xac00 && c <= 0xd7a3 ? text[i] : text[i].normalize('NFKC').normalize('NFD')) {
      if (DROP.test(u)) continue;
      const m = MAP[u] ?? u;
      const lower = m.toLowerCase();
      const out = lower.length === m.length ? lower : m;
      for (let j = 0; j < out.length; j++) { s += out[j]; at.push(i); }
    }
  }
  at.push(text.length);
  return { s, at };
}
const f = (w: string) => fold(w).s;

// The password words in non-Latin scripts, as people write them, split and misspelled forms included. Each is folded like the text.
const WORDS_ANY_END = [
  // Persian
  'گذرواژه', 'گذر واژه', 'کلمه عبور', 'کلمهی عبور', 'رمز عبور', 'رمز ورود', 'رمز دخول', 'پسورد', 'پسوورد', 'پاسورد', 'رمزعبور',
  // Arabic
  'کلمه المرور', 'کلمه السر', 'کلمه مرور', 'کلمه سر', 'الرقم السری', 'الرقم السري', 'رمز المرور', 'رمز الدخول', 'رمز السر', 'باسورد', 'الباسورد', 'باسوورد',
  // Urdu
  'پاسورڈ', 'پاس ورڈ', 'خفیه لفظ', 'خفیہ لفظ', 'خفیه کوڈ', 'پن کوڈ',
  // Hindi and Marathi
  'पासवर्ड', 'पासवर्ड', 'पासकोड', 'कूटशब्द', 'कूट शब्द', 'कुटशब्द', 'कुट शब्द', 'गुप्त शब्द', 'गुप्तशब्द', 'संकेतशब्द', 'संकेत शब्द',
  // Gujarati, Punjabi (Gurmukhi), Tamil, Telugu, Kannada, Malayalam, Odia and Sinhala: the borrowed word and, where one is common, the native one
  'પાસવર્ડ', 'ਪਾਸਵਰਡ', 'பாஸ்வேர்ட்', 'கடவுச்சொல்', 'పాస్\u200cవర్డ్', 'సంకేతపదం', 'ಪಾಸ್\u200cವರ್ಡ್', 'ಗುಪ್ತಪದ', 'പാസ്\u200cവേഡ്', 'പാസ്\u200cവേർഡ്', 'ପାସୱାର୍ଡ', 'මුරපදය',
  // Common spellings the review found unlisted: Tamil ending in a vowel sign, Telugu "secret word", Odia, Sinhala borrowed, Marathi.
  'பாஸ்வேர்டு', 'రహస్య పదం', 'రహస్యపదం', 'ପାସୱର୍ଡ', 'පාස්වර්ඩ්', 'संकेतांक', 'पासवड', 'পাসওআর্ড',
  // Native forms: Malayalam "secret word", and the "secret word" calque in Gujarati, Punjabi and Odia (as Hindi "गुप्त शब्द").
  'രഹസ്യവാക്ക്', 'രഹസ്യ വാക്ക്', 'ગુપ્ત શબ્દ', 'ગુપ્તશબ્દ', 'ਗੁਪਤ ਸ਼ਬਦ', 'ਗੁਪਤ ਸਬਦ', 'ଗୁପ୍ତ ଶବ୍ଦ',
  // Bengali
  'পাসওয়ার্ড', 'পাসওয়াড', 'পাসকোড', 'গোপন শব্দ', 'গোপনশব্দ', 'গোপন কোড',
  // Cyrillic, Greek and Hebrew, written with spaces between words. Chinese, Japanese, Korean and Thai are written without them, so a "word with a
  // letter and a digit" would be most of a sentence there ("パスワードは英数字8文字以上" is a rule about passwords): their own patterns stay.
  'пароль', 'пароля', 'паролем', 'пароли', 'паролі', 'κωδικός', 'συνθηματικό', 'סיסמה', 'סיסמא', 'סיסמת',
];
// "رمز" alone (also a code or a secret) only with the Persian endings; a PIN word only where it is not a postal code, "پین" only on a card line.
// Chinese, Japanese, Korean and Thai: matched inside a run of letters (no spaces between words), and judged by a stricter value test (cjkCredentialIn). Not "암호" alone: it is also a cipher ("암호화폐", cryptocurrency).
const WORDS_CJK = ['密码', '密碼', '口令', 'パスワード', 'ぱすわーど', '暗証番号', '비밀번호', '비번', '패스워드', 'รหัสผ่าน', 'รหัสผาน', 'รหัส ผ่าน', 'พาสเวิร์ด', 'พาสเวิด', 'พาสเวิร์ค'];
const WORDS_EXACT = ['رمز', 'پین', 'पिन', 'পিন', 'पिन नंबर', 'پن'];
const PIN_CONTEXT = new RegExp(f('کارت|بانک|عابر|حساب|رمز|کد|atm|card|bank|debit|credit|upi|pin|اے ٹی ایم|بینک|ڈیبٹ|کریڈٹ|कार्ड|बैंक|एटीएम|खाता|डेबिट|क्रेडिट|কার্ড|ব্যাংক|ব্যাঙ্ক|এটিএম|অ্যাকাউন্ট|ডেবিট'), 'u');
// "پین" and "پن" are also a pen, "पिन" and "পিন" also a sewing pin: these count only with a card or bank word on the line, or before a colon and digits.
const PIN_WORDS = new Set(['پین', 'پن', 'पिन', 'পিন'].map(f));
const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s?');
// The Latin word, as it is disguised: look-alike Cyrillic and Greek letters ("раssword", "passwοrd"), symbols for letters ("p@ssword", "pa$$w0rd"),
// a space, hyphen or dot inside ("pass word", "pass-word"), "passwd", fullwidth letters (folded by NFKC); romanised Persian ("gozarvazhe", "ramz-e
// obur"). Judged only by the value right after it (latinValue), as the Latin patterns elsewhere judge the plain word.
const LATIN_WORD = '[pрρ][aа@4α][sѕ$5][sѕ$5][ \\-_.]?phrase|[pрρ][aа@4α][sѕ$5][sѕ$5][ \\-_.]?[wѡԝ][oо0οσ]?[rг][dԁ]?|g[oо0]zar[ \\-]?v[aа]zh?[eе]h?|g[oо0]zar[ \\-]?v[aа]je|ramz[ \\-]?(?:e[ \\-]?)?(?:obur|oboor|vorud|vorood)|kalam[eh]?[ \\-]?(?:ye[ \\-]?)?obur|p[aа]sv[oа]rd|p[aа]sw[oа]rd|p[aа]sswrd|pwd';
const WORD_RE = new RegExp(
  `(?<latin>(?<![\\p{L}\\p{N}@$])(?:${LATIN_WORD})(?![\\p{L}]))|(?<latinpass>(?<![\\p{L}\\p{N}@$])pass(?![\\p{L}]))|(?<latinpin>(?<![\\p{L}])pin(?:[ \\-]?(?:code|no|number|nr))?(?=[ \\t]*[:：=#]?[ \\t]*\\d(?:[ -]?\\d){3,7}(?!\\d)))|(?<cjk>${[...new Set(WORDS_CJK.map(f))].sort((a, b) => b.length - a.length).map(esc).join('|')})|(?<![\\p{L}\\p{M}])(?:(?<any>${[...new Set(WORDS_ANY_END.map(f))].sort((a, b) => b.length - a.length).map(esc).join('|')})[\\p{L}\\p{M}]{0,5}|(?<exact>${WORDS_EXACT.map(f).map(esc).join('|')})(?:ها|های|م|ت|ش|مان|تان|شان|ی|ے|ٹی)?(?![\\p{L}\\p{M}])|(?<thai>รหัส)(?=[ \\t]*\\d(?:[ -]?\\d){3}))`,
  'gu');
const POSTAL = /(?:[ \t]?(?:कोड|code|کوڈ|কোড))/uy;
// What may stand between the word and a value: up to 24 letters or spaces on the same line, then a separator; the value has a letter or digit.
const SEP_THEN_VALUE = /[\p{L}\p{M} \t]{0,24}?[ \t]*(?:[:：=＝\-–—←→⇐⇒|\t«»"'“”„‘’「『【])[ \t]*["'«“”„‘’「『]?[ \t]*(?=[^\s|"'»“”„‘’」』】]{0,63}[\p{L}\d])[^\s|"'»“”„‘’」』】]{3,}/uy;
const COLON_DIGITS = /[ \t]*[:：=][ \t]*\d(?:[ -]?\d){3,7}(?!\d)/y;
const sticky = (re: RegExp, s: string, pos: number) => { re.lastIndex = pos; return re.test(s); };

/**
 * The stricter test for a line whose password word is Chinese, Japanese, Korean or Thai: four or more digits, or a credential-shaped word once the
 * letters of those scripts are read as spaces ("パスワードは英数字8文字以上" stays open; "密码 Tavi!Romo", "パスワードはabc123" are held).
 */
const CJK_LETTERS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}ー々、。，．！？；（）「」『』【】]/gu;
const cjkCredentialIn = (seg: string): boolean => credentialIn(seg.replace(CJK_LETTERS, ' '));
// "密碼是 蓝柳竹峰岚": the word, at most two letters (a copula or particle), a space, then one short run that ends the line. Ordinary sentences in these
// scripts have no space there; "密码是必需的" (no space) stays open, so a value written straight after the copula is not held (control 238).
const CJK_SPACED_VALUE = /\p{L}{0,2}[ \t]+[^\s]{2,24}[ \t]*(?=\n|$)/uy;
// After the Latin word: a separator or a copula ("is", "hai", "ast"), then a credential-shaped word; or digits of any script right after it.
const LATIN_VALUE = /[ \t]*(?:[:：=＝\-–—>|]+[ \t]*|(?:is|was|hai|hain|he|h|ha|tha|ast|hast|=)[ \t]+)?["'«“「]?([^\s"'»”」|]{1,64})/uy;
// A card or bank word on the line ("pin" itself does not count): "card pin ૫૪૬૬૦૮" is held, "pin code 560001" (an Indian postal code) is not.
const LATIN_PIN_CONTEXT = new RegExp(f('card|bank|atm|debit|credit|upi|visa|mastercard|کارت|بانک|عابر|اے ٹی ایم|بینک|ڈیبٹ|کریڈٹ|कार्ड|बैंक|एटीएम|डेबिट|क्रेडिट|কার্ড|ব্যাংক|ব্যাঙ্ক|এটিএম|ডেবিট|કાર્ડ|બેંક|ਕਾਰਡ|ਬੈਂਕ'), 'u');
// After a password or passphrase label and a separator, two or more plain words ("passphrase: correct horse battery staple"): a passphrase.
const LATIN_WORDS_VALUE = /[ \t]*[:：=＝][ \t]*["'«“「]?\p{L}[\p{L}'’\-]{0,40}(?:[ \t]+\p{L}[\p{L}'’\-]{0,40}){1,11}/uy;
// "pass" alone counts only on a line about signing in ("login admin / pass Zq8!vT2m"), and only with a credential-shaped value right after it.
const LOGIN_CONTEXT = /(?<![\p{L}])(?:log ?in|log-in|user(?:name)?|usr|user id|sign ?in|account|acct|e-?mail|uid)(?![\p{L}])/u;
/** True when the text, read like the rule reads it, holds something shaped like a credential (four or more digits, a letter and a digit, a symbol). */
export const credentialShaped = (text: string): boolean => credentialIn(fold(text).s);
/** True when the text mentions a password word (in any script this file knows), whether or not a value goes with it. */
export const mentionsPasswordWord = (text: string): boolean => WORD_IN_CELL.test(fold(text).s);
// The name of a cipher, hash or key-derivation scheme, read right after the word with no separator or copula between ("Backups are sealed under a
// passphrase (Argon2id, XChaCha20-Poly1305)."): documentation, not a value. After a separator ("password: AES256") it is
// still a value and held.
const SCHEME = /^(?:argon2(?:id|i|d)?|x?chacha20(?:-?poly1305)?|x?salsa20(?:-?poly1305)?|poly1305|aes-?(?:128|192|256)(?:-?(?:gcm|cbc|ctr|xts|siv|ocb))?|aes-?(?:gcm|cbc|ctr|siv)|sha-?(?:1|224|256|384|512)|sha3-?(?:224|256|384|512)|pbkdf2(?:-?(?:hmac-?)?sha-?(?:1|256|512))?|hmac-?sha-?(?:1|256|384|512)|bcrypt|scrypt|yescrypt|blake2[bs]?|blake3|ed25519|ed448|x25519|x448|curve25519|secp256k1|p-?(?:256|384|521)|rsa-?(?:2048|3072|4096)|md5)$/;
function latinValue(s: string, at: number): boolean {
  LATIN_VALUE.lastIndex = at;
  const m = LATIN_VALUE.exec(s);
  if (!m || !credentialIn(m[1])) return false;
  const plain = /^[ \t]*["'«“「]?$/.test(m[0].slice(0, m[0].length - m[1].length));
  return !(plain && SCHEME.test(m[1].replace(/^[(\[]+|[)\].,;!?]+$/g, '')));
}

/** Something shaped like a credential in a folded stretch of text (the password words have neither digits nor symbols). */
function credentialIn(seg: string): boolean {
  if (/\d(?:[ \-.]?\d){3,}/.test(seg)) return true;
  for (const m of seg.matchAll(/[^\s|,،؛:：=]+/gu)) {
    if (m[0].length > 80) continue;
    const t = m[0].replace(/^["'«“”„‘’(\[]+|["'»“”„‘’)\].!?؟।]+$/gu, '');
    if (t.length < 4 || t.length > 64) continue;
    const letter = /\p{L}/u.test(t), digit = /\d/.test(t), symbol = /[!@#$%^&*_+=~?]/.test(t);
    if ((letter && digit) || (symbol && (letter || digit))) return true;
  }
  return false;
}

const at = (start: number, end: number): Detection => ({ start, end, silo: 'identity', sub: 'account', reason: 'password', secret: true });
const WORD_IN_CELL = new RegExp(WORD_RE.source, 'u');

/**
 * A value written before its password word: "483920 is the passcode", "Kestrel!Moor is the wifi
 * password", "hunter2x is my password". The word must end the clause (or be followed by for, to, of, on, at, here), so "1234 is
 * the year I changed my password" and "This is my password manager" stay open. The value must look like one: 4 to 12 digits, or
 * six or more characters mixing letters with digits or symbols that are not a version, size or address. Part of the line rule, so
 * Shrugbit Guard's outgoing and answer checks (guard/line-rule.ts) hold it too.
 */
const PW_NOUN = String.raw`(?:pass ?words?|passcodes?|passphrases?|pwd|pins?|pin codes?|pin numbers?|(?:door|gate|garage|alarm|access|entry|lockbox|keypad|security|unlock|wi-?fi|safe|locker)[ \t]codes?|passwort|kennwort|contraseñas?|senhas?|mot de passe|mots de passe|wachtwoord|пароль)`;
const PW_QUAL = String.raw`(?:new|old|current|temporary|temp|default|admin|guest|master|main|home|work|wi-?fi|router|door|garage|gate|alarm|phone|laptop|bank|banking|email|e-mail|account|atm|card|debit|credit|safe|lock|locker|building|front|back|entry|network|computer|login|netflix|icloud|apple|google|instagram|facebook|bike|lock|real|actual|only|usual|one-time)`;
const VALUE_FIRST = new RegExp(String.raw`(?<![^\s:(\[{"'|>])([^\s"'()\[\]{}<>|]{4,64})[ \t]{1,4}(?:is|was|=|are|is still|was always|ist|es|est|é)[ \t]{1,4}(?:(?:my|the|our|his|her|their|your|mein|meine|das|mi|el|la|mon|le|o|a)[ \t]{1,4})?(?:${PW_QUAL}[ \t]{1,4}){0,2}${PW_NOUN}(?=[ \t]{0,4}(?:[.!,;:)\]]|$|\n|[ \t](?:for|to|of|on|at|here|now|again)\b))`, 'giu');
/** A version, an address, a size or an ordinal: not a password even with letters and digits. */
const EVERYDAY_VALUE = /^v?\d+(?:\.\d+)+|:\/\/|^www\.|@.+\.|^\d+(?:[.,]\d+)?[a-zµ]{1,4}$|^\d+(?:st|nd|rd|th)$/i;
function valueBeforeWord(text: string, out: Detection[]): void {
  if (!/pass|pwd|pin|code|kennwort|contrase|senha|mot de|wachtwoord|пароль/i.test(text)) return;
  for (const m of text.matchAll(VALUE_FIRST)) {
    if (m.index === undefined) continue;
    const tok = m[1].replace(/[.,;:!?]+$/, '');
    const digits = /^\d{4,12}$/.test(tok);
    const letter = /\p{L}/u.test(tok), digit = /\p{Nd}/u.test(tok), symbol = /[!@#$%^&*_+=~?.\-]/.test(tok);
    const mixed = tok.length >= 6 && letter && (digit || symbol) && !EVERYDAY_VALUE.test(tok) && !/^\p{L}+[.\-]\p{L}+$/u.test(tok);
    if (digits || mixed) out.push(at(m.index, m.index + m[0].length));
  }
}

/** The password-line rule on the text and on its normalized view (text-view.ts), joined; offsets are the original's. */
export function passwordLines(text: string, out: Detection[]): void {
  // Line breaks kept: the rule holds whole lines, so a joined view would hold the ordinary lines around a password.
  out.push(...withView(text, t => { const o: Detection[] = []; passwordLinesOne(t, o); return o; }, { joinLines: false }));
}

export function passwordLinesOne(text: string, out: Detection[]): void {
  valueBeforeWord(text, out);
  const { s, at: map } = fold(text);
  const lines: Array<[number, number]> = [];
  for (let p = 0; p <= s.length;) { const n = s.indexOf('\n', p); const e = n < 0 ? s.length : n; lines.push([p, e]); p = e + 1; if (n < 0) break; }
  const held = new Set<number>();
  const hold = (a: number, b: number) => { for (let i = a; i <= b; i++) held.add(i); };
  const lineText = (i: number) => s.slice(lines[i][0], lines[i][1]);
  // A Markdown table row, with outer pipes or without them ("سرویس | گذرواژه" over "--- | ---" is a valid table too).
  const isTableRow = (i: number) => { const t = lineText(i); return /^\s{0,8}\|.*\|/.test(t) || (t.length <= 2000 && /[^\s|]\s*\|\s*[^\s|]/.test(t) && (/^[\s|:\-]+$/.test(lineText(i + 1 < lines.length ? i + 1 : i)) || (i > 0 && /^[\s|:\-]+$/.test(lineText(i - 1)) && lineText(i - 1).includes('-')) || (i > 1 && /^[\s|:\-]+$/.test(lineText(i - 2))))); };
  // A row with text before its first pipe ("note: | a | b |", a log line's prefix) is read from that pipe, so its columns line up with the rows below.
  const cellsOf = (i: number) => { const t = lineText(i).trim(); const u = !t.startsWith('|') && /\|\s*$/.test(t) ? t.slice(t.indexOf('|')) : t; return u.replace(/^\||\|$/g, '').split('|').map(c => c.trim()); };
  // Each line is judged once, at its first counting word; later words on it are only asked whether a separator and a value follow them.
  let li = 0, judged = -1, pinContext = -1, pinFor = -1;
  let loginFor = -1, loginContext = false;
  for (const m of s.matchAll(WORD_RE)) {
    const ws = m.index!, we = ws + m[0].length;
    while (lines[li][1] < ws) li++;
    if (m.groups!.latin !== undefined || m.groups!.latinpin !== undefined || m.groups!.latinpass !== undefined) {
      // The Latin word: held when a credential-shaped value follows it on its line, or, alone on a short line, on the next line.
      if (m.groups!.latinpin !== undefined) { if (LATIN_PIN_CONTEXT.test(lineText(li))) hold(li, li); continue; }
      if (m.groups!.latinpass !== undefined) { if (held.has(li)) continue; if (loginFor !== li) { loginFor = li; loginContext = LOGIN_CONTEXT.test(lineText(li)); } if (loginContext && latinValue(s, we)) hold(li, li); continue; }
      if (latinValue(s, we) || sticky(LATIN_WORDS_VALUE, s, we)) { hold(li, li); continue; }
      const rest = s.slice(we, lines[li][1]);
      if (!/[\p{L}\d]/u.test(rest.replace(/^[\s:：=]+/, '')) && lineText(li).trim().length <= 40) {
        let j = li + 1;
        while (j < lines.length && j <= li + 2 && !lineText(j).trim()) j++;
        if (j < lines.length && j <= li + 3 && credentialIn(lineText(j).trim())) hold(li, j);
      }
      continue;
    }
    const cjk = m.groups!.cjk !== undefined || m.groups!.thai !== undefined;
    const cred = cjk ? cjkCredentialIn : credentialIn;
    const exact = m.groups!.exact;
    if (exact !== undefined) {
      if (sticky(POSTAL, s, we)) continue;
      if (PIN_WORDS.has(exact)) {
        if (pinFor !== li) { pinFor = li; pinContext = PIN_CONTEXT.test(lineText(li)) ? 1 : 0; }
        if (!pinContext && !sticky(COLON_DIGITS, s, we)) continue;
      }
    }
    if (held.has(li)) continue;
    if (sticky(SEP_THEN_VALUE, s, we)) { hold(li, li); continue; }
    if (judged === li) continue;
    judged = li;
    const line = lineText(li);
    // 1. Anything credential-shaped anywhere on the line (either word order).
    if (cred(line)) { hold(li, li); continue; }
    // Chinese and Japanese only: Korean and Thai put spaces between words ("비밀번호를 잊어버렸어요", "I forgot my password", stays open).
    if (cjk && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(m[0]) && sticky(CJK_SPACED_VALUE, s, we)) { hold(li, li); continue; }
    // 2. The next line that is not blank (one blank line allowed): a credential, or a single word under a label alone on its line.
    let j = li + 1;
    while (j < lines.length && j <= li + 2 && !lineText(j).trim()) j++;
    if (j < lines.length && j <= li + 3) {
      // A bullet ("- word") is read without its mark. After a label that ends in a separator ("رمز عبور:"), a short next line is the value whatever it holds.
      const next = lineText(j).trim().replace(/^(?:[-*•+]|\d{1,2}[.)])\s+/u, '');
      const label = /[:：=＝]\s*$/.test(line) && line.trim().length <= 80;
      if (next && next.length <= 200 && !isTableRow(j) && (cred(next) || (!/\s/.test(next) && next.length >= 3 && line.trim().length <= 80) || (label && next.length <= 80 && /[\p{L}\d]/u.test(next)))) hold(li, j);
    }
    // 3. A table: a row with a password-word cell and another filled cell; a header whose column holds values in the rows below.
    if (line.length <= 2000 && isTableRow(li)) {
      const cells = cellsOf(li);
      const k = cells.findIndex(c => WORD_IN_CELL.test(c));
      if (k >= 0) {
        const sepLine = li + 1 < lines.length ? lineText(li + 1) : '';
        const header = /^[\s|:\-]+$/.test(sepLine) && sepLine.includes('-');
        if (!header) { if (cells.some((c, i) => i !== k && c.length >= 3 && /[\p{L}\d]/u.test(c))) hold(li, li); }
        else {
          for (let r = li + 2; r < lines.length && r < li + 62 && lineText(r).includes('|') && lineText(r).length <= 2000; r++) {
            const v = (cellsOf(r)[k] ?? '').replace(/^[`*_"']+|[`*_"']+$/g, '');
            if (v.length >= 3 && !/^(?:-+|n\/?a|none|null|tbd|\?+|\*+|x+|\.+)$/i.test(v)) hold(li, r);
          }
        }
      }
    }
  }
  // Join held lines into ranges of the original text.
  const sorted = [...held].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    const a = map[lines[sorted[i]][0]], b = map[lines[sorted[j]][1]];
    if (b > a) out.push(at(a, b));
    i = j + 1;
  }
}
