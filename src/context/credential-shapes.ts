/**
 * Pasted credentials by their SHAPE, not by a word in front of them. The rules in
 * silo.ts found a password only after the word "password" and a colon or "is", so the ways people really paste one reached a
 * connected app, `shrugbit export` and the standby copy:
 *
 * - a login pair: "Patient portal: sasha.m / Calm-River-8" (a user name, a slash or bar, a password-like word);
 * - a password word with other words before the value: "insta pw for my acct 👉 sunflower_22!!", "मेरा बैंक पासवर्ड Kamal@9921 है",
 * "كلمة السر لحساب البنك هي Yasmin@2290";
 * - a wallet recovery phrase: 12 or more words in a row from the standard's 2048-word list (seed-words.ts);
 * - a key or secret written with no colon: "Exchange API key 9f8e... secret Zm9v...";
 * - a settings name in lower or mixed case, bare or quoted: db_password=..., {"db_password": "..."}, dbPassword:...;
 * - a table with a password column (Markdown, or comma- or tab-separated with a header);
 * - an access code said as words: "The alarm code is two nine one four".
 *
 * Every finding is a secret, so these only make a sentence stricter. What keeps ordinary lines open: a password-like word needs a
 * letter, a digit, three kinds of character and six or more of them, and is not a version, a time, a date, a size or an address;
 * a login pair also needs a login word on its line, a user-name shape, or a very strong password. Each part reads the text in one
 * pass with bounded looks (tests/rules-linear-time.test.ts and tests/rules-speed.test.ts hold that).
 */
import { SEED_PREFIXES_EN } from './seed-words.js';
import { CODE_COLON_CUE_SOURCE, CODE_TOKEN, bareSkips, codeCue, cueIsBare, cueIsWeak, isCodeToken } from './code-cues.js';
import type { Detection } from './silo.js';
import { passwordLinesOne } from './password-lines.js';
import { withView } from './text-view.js';
import { labelledSecrets } from './labelled-secrets.js';

const SEED = new Set(SEED_PREFIXES_EN.split(' '));

const at = (start: number, end: number, reason: string): Detection => ({ start, end, silo: 'identity', sub: 'account', reason, secret: true });

/** A word that is a version, a time, a date, a size, a web address or an email address: ordinary even with letters, digits and symbols. */
function everyday(tok: string): boolean {
  return /^v?\d+(?:\.\d+)+(?:[-+._]?[a-z0-9]+)*$/i.test(tok) // a dotted number such as 1.2.3, with an optional leading letter and suffix
    || /^\d{1,2}(?:[:.]\d{2})?\s?(?:am|pm)(?:[-–]\d{1,2}(?:[:.]\d{2})?\s?(?:am|pm)?)?$/i.test(tok) // 9am, 9:30pm, 9am-5pm
    || /^\d{1,2}[-/.\s](?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[-/.\s]\d{2,4}$/i.test(tok) // 12-Mar-2026
    || /^\d+(?:[.,]\d+)?(?:x\d+(?:[.,]\d+)?)*[a-zµ]{1,4}$/i.test(tok) // 250ml, 16GB, 3.5mm, 32x34in
    || /^\d+(?:st|nd|rd|th)$/i.test(tok)
    || /:\/\/|^www\.|^\/|\.(?:com|org|net|io|dev|html?|php|pdf|png|jpe?g|md|txt)\b/i.test(tok)
    || /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(tok)
    || /^#\w+$/.test(tok) // a hashtag
    || /^(?:Q[1-4]|H[12]|FY)[-/ ]?\d{2,4}$/i.test(tok); // Q4-2026, FY2026
}

function kinds(tok: string): { lower: boolean; upper: boolean; digit: boolean; other: boolean; count: number } {
  const lower = /\p{Ll}/u.test(tok), upper = /\p{Lu}/u.test(tok), digit = /\p{Nd}/u.test(tok), other = /[^\p{L}\p{N}]/u.test(tok);
  return { lower, upper, digit, other, count: +lower + +upper + +digit + +other };
}

/** Looks like a password: six or more characters, a letter and a digit, at least three kinds of character, and not an everyday word. */
export function passwordLike(tok: string): boolean {
  // Brackets, quotes and backslashes are code ("Math.max(1,", "/^[0-9a-f]{64}$/"), not a pasted password.
  if (tok.length < 6 || tok.length > 64 || /[()[\]{}<>\\`'"]/.test(tok)) return false;
  const k = kinds(tok);
  return (k.lower || k.upper) && k.digit && k.count >= 3 && !everyday(tok);
}
/** Strong enough to stand alone: eight or more characters with all four kinds, or three kinds where one is a symbol like ! @ # $. */
const veryStrong = (tok: string) => passwordLike(tok) && tok.length >= 8 && (kinds(tok).count === 4 || /[!@#$%^&*+=~?]/.test(tok));
/** A user name's shape: parts joined by a dot, underscore, at sign or hyphen ("priya.k"), or letters then digits ("kev88"). */
const userLike = (tok: string) => /^[\p{L}\p{N}]+[._@+-][\p{L}\p{N}._@+-]*$/u.test(tok) || /^\p{L}{3,}\d+$/u.test(tok);
const LOGIN_CUE = /(?<![\p{L}\p{N}])(?:log-?ins?|logon|sign[- ]?in|accounts?|acct|portal|admin|administrator|root|users?|user ?names?|creds|credentials|wi-?fi|router|email|e-mail|mail|bank|banking|passwords?|pw|pwd|passwd|लॉगिन|खाता|पासवर्ड)(?![\p{L}])/iu;

/** Trailing punctuation and wrapping quotes that are part of the sentence, not of the value. */
function trimToken(tok: string, start: number): [string, number] {
  let s = start, t = tok;
  while (t && /^["'«„“‘(\[]/u.test(t)) { t = t.slice(1); s++; }
  while (t && /["'»”’)\],;:.]$/u.test(t)) t = t.slice(0, -1);
  return [t, s];
}

/** "user / password" and "user | password" (not a Markdown table row, which the table reader handles). */
function loginPairs(text: string, out: Detection[]): void {
  // The line's start is followed forward, never searched back, so a long line is read once (not once per slash).
  let scan = 0, lineStart = 0, tableFor = -1, tableLine = false;
  // The separator starts only at the beginning of a run of spaces or tabs, so a run with no slash after it is read once, not once per position. The FINDINGS are the same; the matches are not quite: where a separator is followed at once by a second one
  // ("admin / / Zebra-Lantern-4410", "| user | | Zebra-Lantern-4410 |"), the old pattern also matched that second separator (it started right after the first one's
  // trailing space), and the new one skips it, because a space or tab sits right before it. That second match has no name before it (the name is read back from the
  // separator to the last space, so it is empty) and never made a finding: tests/login-pairs-run.test.ts pins both lines, and the old and new detector
  // output were compared on 108,870 inputs (a working note kept outside this repository).
  for (const m of text.matchAll(/(?<![ \t])(?:[ \t]+[/|][ \t]*|[ \t]*[/|][ \t]+)/g)) {
    const i = m.index!;
    for (; scan < i; scan++) if (text.charCodeAt(scan) === 10) lineStart = scan + 1;
    if (tableFor !== lineStart) { tableFor = lineStart; tableLine = /^[ \t]{0,40}\|/.test(text.slice(lineStart, lineStart + 41)); }
    if (m[0].includes('|') && tableLine) continue;
    let a = i;
    while (a > lineStart && a > i - 64 && !/\s/.test(text[a - 1])) a--;
    const ident = text.slice(a, i);
    if (!ident || !/^[\p{L}\p{N}._@+-]+$/u.test(ident) || !/[\p{L}\p{N}]/u.test(ident)) continue;
    const b = i + m[0].length;
    let e = b;
    while (e < text.length && e < b + 72 && !/\s/.test(text[e])) e++;
    const [tok, ts] = trimToken(text.slice(b, e), b);
    if (!passwordLike(tok)) continue;
    const before = text.slice(Math.max(lineStart, a - 80), a);
    if (LOGIN_CUE.test(before) || userLike(ident) || veryStrong(tok)) out.push(at(a, ts + tok.length, 'login and password'));
  }
}

// The words for password in every language the rules know, plus Hindi; "pass" alone is a boarding pass or a bus pass.
const PW_CUE_WORDS = ['nenosiri', 'parol[aă]', 'jelsz(?:ó|o|av)\\p{L}*', 'salasan\\p{L}*', 'passwords?', 'passwd', 'passcodes?', 'passphrases?', 'pwd', 'pw', 'passwort', 'kennwort', 'wachtwoord', 'adgangskode', 'kodeord', 'passord', 'lösenord', 'salasana', 'hasł[oaey]', 'hasłem', 'hasl[oa]', 'heslo', 'jelszó', 'jelszo', 'mots? de passe', 'contraseñas?', 'contrasenas?', 'senhas?', 'palavras?-passe', 'şifre(?:ler)?', 'sifre(?:ler)?', 'mật khẩu', 'mat khau', 'kata sandi', 'kata laluan', 'пароль', 'пароля', 'паролем', 'пароли', 'паролі', 'κωδικός', 'συνθηματικό', 'clave'];
/**
 * The word for password in Persian, Urdu, Hindi and Bengali as people also write it: "گذرواژه", "کلمه عبور"
 * (also "کلمه‌ی عبور" and "کلمهٔ عبور", either way of writing its last letter), "رمز ورود", "پسورد" (Persian); "پاسورڈ", "خفیہ لفظ" (Urdu); "कूटशब्द", "गुप्त शब्द" (Hindi);
 * "পাসকোড", "গোপন শব্দ" (Bengali). None was in any list, so "گذرواژه: Purple!Elephant" reached a connected app once the line was filed in an
 * area the app may read. They join the cue words below, and `nativePasswords` reads them with the values people write after them.
 */
const NATIVE_PW = ['گذرواژه', 'کلم(?:ه(?:\u200c?ی|\u200c?\u0654)?|\u06c0)\\s?عبور', 'رمز ورود', 'پسورد', 'پاسورڈ', 'خفیہ لفظ', 'कूटशब्द', 'गुप्त शब्द', 'পাসকোড', 'গোপন শব্দ'];
const PW_CUE_RAW = ['पासवर्ड', 'पासकोड', '密码', '密碼', '비밀번호', '비번', '암호(?!화)', '패스워드', 'パスワード', '暗証番号', 'كلمة المرور', 'كلمة السر', 'كلمة مرور', 'الرقم السري', 'رمز المرور', 'رمز عبور', 'סיסמה', 'סיסמא', 'รหัสผ่าน', 'পাসওয়ার্ড', 'پاس ورڈ', ...NATIVE_PW];
/**
 * More password words, a row per language ("mdp du compte CAF: Liberte#2026", "Şifrem Lale_2005!",
 * "Ang password ko sa remittance app ay Sampaguita-88" and "הסיסמה של החשבון היא Zayit-4411" reached connected apps). For these
 * cues a value with only a hyphen in it also counts when it stands right after the cue word ("Banka şifrem Lale-2007-Gul") or
 * right after the language's "is" (`copulas`); a value still has to look like a password, so "the mdp of the project is due
 * Friday" and "Şifrem değişti" stay open. Stricter only: these rows add findings, they never remove one.
 */
const PW_CUE_LANGS: Array<{ lang: string; words?: string[]; raw?: string[]; copulas: string[] }> = [
  { lang: 'French', words: ['mdp'], copulas: ['est', 'c\'est', ':'] },
  { lang: 'Vietnamese', words: ['mật khẩu', 'mat khau'], copulas: ['là'] },
  { lang: 'Tagalog', words: ['password', 'kontrasenya', 'kontraseña'], copulas: ['ay'] },
  { lang: 'Hebrew', raw: ['סיסמה', 'סיסמא', 'סיסמת'], copulas: ['היא', 'הוא', 'זה', 'זו'] },
  { lang: 'Turkish', words: ['şifre(?:m|n|niz|miz|si|ler|leri|mi|ni|yi)?', 'sifre(?:m|n|niz|miz|si|ler|leri|mi|ni|yi)?'], copulas: [':'] },
];
const LANG_WORDS = PW_CUE_LANGS.flatMap(l => l.words ?? []);
const LANG_RAW = PW_CUE_LANGS.flatMap(l => l.raw ?? []);
const PW_CUE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...LANG_WORDS, ...PW_CUE_WORDS].join('|')})(?![\\p{L}])|${[...LANG_RAW, ...PW_CUE_RAW].join('|')}`, 'giu');
/** A cue from PW_CUE_LANGS (a hyphen-only value may follow it directly or after its "is"). */
const LANG_CUE = new RegExp(`^(?:${[...LANG_WORDS, ...LANG_RAW].join('|')})$`, 'iu');
const COPULAS = new Set(PW_CUE_LANGS.flatMap(l => l.copulas).map(c => c.replace(/\\/g, '').toLowerCase()));

/** A password word, then up to 40 characters of other words on the same line, then a password-like value with a symbol such as ! @ # _ in it. */
function afterPasswordWord(text: string, out: Detection[]): void {
  let resume = 0;
  for (const m of text.matchAll(PW_CUE)) {
    const s = m.index!;
    if (s < resume) continue;
    const from = s + m[0].length;
    const win = text.slice(from, from + 40 + 72);
    const nl = win.indexOf('\n');
    const lenient = LANG_CUE.test(m[0]);
    let prev = '', first = true;
    for (const w of (nl === -1 ? win : win.slice(0, nl)).matchAll(/\S+/g)) {
      const ws = from + w.index!;
      if (ws - from > 40) break;
      // A table cell ends here: the next cell is about something else.
      if (w[0].includes('|')) break;
      const [tok, ts] = trimToken(w[0], ws);
      // With words between, the value needs a symbol people put in passwords; a hyphen or a dot is in names too ("XChaCha20-Poly1305").
      const joined = lenient && (first || COPULAS.has(prev.toLowerCase()));
      if (passwordLike(tok) && (/[!@#$%^&*_+=~?]/.test(tok) || joined)) { out.push(at(s, ts + tok.length, 'password')); resume = ts + tok.length; break; }
      prev = w[0]; first = false;
      // A sentence ends: the value, if any, was in it.
      if (/[.!?。！？]$/u.test(w[0])) break;
    }
  }
}

// The words for password in Arabic, Persian, Urdu, Hindi and Bengali script: the new ones above and the ones the rules already knew.
const NATIVE_STRONG = [...NATIVE_PW, 'पासवर्ड', 'पासकोड', 'كلمة المرور', 'كلمة السر', 'كلمة مرور', 'الرقم السري', 'رمز المرور', 'رمز عبور', 'পাসওয়ার্ড', 'پاس ورڈ'];
// "رمز" alone is also a code, a secret, the key to something: right after it only a value with a digit or a symbol counts; after a colon, any
// word, as for the other words (stricter: "رمز موفقیت: پشتکار", the key to success, is held too). A PIN word only before digits.
const NATIVE_CODE = ['رمز'];
const NATIVE_PIN = ['पिन(?!\\s*कोड)', 'پین', 'পিন'];
const NATIVE_GROUPS: Array<[string, string[]]> = [['strong', NATIVE_STRONG], ['code', NATIVE_CODE], ['pin', NATIVE_PIN]];
// A word may carry a Persian or Urdu ending ("گذرواژه‌ام", my password) or a Bengali article ("পাসকোডটি"), and must not run on into a longer word.
const NATIVE_CUE = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])(?:${NATIVE_GROUPS.map(([g, ws]) => `(?<${g}>${ws.join('|')})`).join('|')})(?:\u200c?(?:ام|ات|اش|مان|تان|شان|م|ت|ش|ی)|টি|টা)?(?![\\p{L}\\p{M}])`, 'gu');
// Four or more digits of any script, alone or in groups apart by one space or hyphen ("٤٨ ٢١", "۴ ۸ ۲ ۱", "४८-२१").
const DIGIT_GROUP = '\\p{Nd}(?:[ -]?\\p{Nd}){3,31}';
const QUOTE = '["\'«„“「『]?';
// A value with a digit or a symbol among its first 64 characters (any script's digits), or a digit group.
const VALUE_MARKED = `(?:${DIGIT_GROUP}(?![\\p{L}\\p{N}])|(?=[^\\s"'»”」』]{0,63}[\\p{Nd}!@#$%^&*_+~?])[^\\s"'»”」』]{4,64})`;
// After a password word and a colon, any word of three or more characters is the value ("گذرواژه: نیلوفرآبی").
const VALUE_ANY = `(?:${DIGIT_GROUP}(?![\\p{L}\\p{N}])|[^\\s"'»”」』]{3,64})`;
const VALUE_PIN = `\\p{Nd}(?:[ -]?\\p{Nd}){3,7}(?![\\p{L}\\p{N}])`;
// Right after the word (a colon or equals sign allowed), or after up to 30 characters of other words and then a colon or equals sign.
const NATIVE_NEAR: Record<string, RegExp> = {
  strong: new RegExp(`[ \\t]{0,8}[:：=＝]?[ \\t]{0,8}${QUOTE}${VALUE_MARKED}|[^\\n.!?:：=＝؟।]{0,30}?[:：=＝][ \\t]{0,8}${QUOTE}${VALUE_ANY}`, 'yu'),
  code: new RegExp(`[ \\t]{0,8}[:：=＝]?[ \\t]{0,8}${QUOTE}${VALUE_MARKED}|[^\\n.!?:：=＝؟।]{0,30}?[:：=＝][ \\t]{0,8}${QUOTE}${VALUE_ANY}`, 'yu'),
  pin: new RegExp(`[ \\t]{0,8}[:：=＝]?[ \\t]{0,8}${QUOTE}${VALUE_PIN}|[^\\n.!?:：=＝؟।]{0,30}?[:：=＝][ \\t]{0,8}${QUOTE}${VALUE_PIN}`, 'yu'),
};

/**
 * A password in Arabic, Persian, Urdu, Hindi or Bengali script. After one of the words for password: a value with a
 * digit (of any script) or a symbol, or four or more digits in groups ("رمز عبور: ٤٨ ٢١"), right after the word or after a colon; after a colon,
 * any word ("گذرواژه: نیلوفرآبی"); with other words between on the same line and sentence (up to 40 characters), a value with a letter and a
 * digit, or a symbol ("پسورد وای‌فای خانه Purple!Elephant است"). "رمز" alone takes the first two kinds, a PIN word only digits.
 * Every finding is a secret, so this only makes a sentence stricter. Each word is read once, with bounded looks.
 */
function nativePasswords(text: string, out: Detection[]): void {
  let resume = 0;
  for (const m of text.matchAll(NATIVE_CUE)) {
    const s = m.index!;
    if (s < resume) continue;
    const group = m.groups!.strong !== undefined ? 'strong' : m.groups!.code !== undefined ? 'code' : 'pin';
    const from = s + m[0].length;
    const near = NATIVE_NEAR[group];
    near.lastIndex = from;
    if (near.exec(text)) { out.push(at(s, near.lastIndex, 'password')); resume = near.lastIndex; continue; }
    if (group !== 'strong') continue;
    const win = text.slice(from, from + 40 + 72);
    const nl = win.indexOf('\n');
    for (const w of (nl === -1 ? win : win.slice(0, nl)).matchAll(/\S+/gu)) {
      const ws = from + w.index!;
      if (ws - from > 40) break;
      const [tok, ts] = trimToken(w[0], ws);
      const letter = /\p{L}/u.test(tok), digit = /\p{Nd}/u.test(tok), symbol = /[!@#$%^&*_+=~?]/.test(tok);
      if (tok.length >= 6 && tok.length <= 64 && !/[()[\]{}<>\\`'"|]/.test(tok) && ((letter && digit) || (symbol && (letter || digit))) && !everyday(tok)) {
        out.push(at(s, ts + tok.length, 'password')); resume = ts + tok.length; break;
      }
      if (/[.!?。！？؟।]$/u.test(w[0])) break;
    }
  }
}

/** Twelve or more words in a row from the recovery phrase word list, apart only by spaces, commas, line breaks or numbering. */
function seedPhrases(text: string, out: Detection[]): void {
  let runStart = -1, runEnd = -1, count = 0, prevEnd = -1;
  const close = () => { if (count >= 12) out.push(at(runStart, runEnd, 'recovery phrase')); count = 0; runStart = -1; };
  for (const m of text.matchAll(/\p{L}+/gu)) {
    const s = m.index!, e = s + m[0].length;
    const gap = prevEnd >= 0 ? text.slice(prevEnd, s) : '';
    const gapOk = prevEnd >= 0 && gap.length <= 12 && /^(?:[\s,;·•|]|-(?!\S)|\d{1,2}[.):]?)*$/u.test(gap) && /[\s,]/.test(gap);
    const word = m[0].toLowerCase();
    const inList = /^[a-z]{3,8}$/.test(word) && SEED.has(word.slice(0, 4));
    if (!inList || (count > 0 && !gapOk)) close();
    if (inList) { if (count === 0) runStart = s; count++; runEnd = e; }
    prevEnd = e;
  }
  close();
}

/** A key, secret or token word, then (with or without a colon) a long random-looking value. */
function keyValues(text: string, out: Detection[]): void {
  const re = /(?<![\p{L}\p{N}])(?:api[ _-]?keys?|apikey|keys?|secrets?|tokens?|bearer|client[ _-]?secret|access[ _-]?keys?|private[ _-]?keys?|signing[ _-]?keys?|passphrase|seed)(?![\p{L}])/giu;
  const valueAt = (b: number): number => {
    const v = /[ \t]*(?:[:=]|is\b|was\b)?[ \t]*["'`]?([A-Za-z0-9+/=_-]{16,200})(?![A-Za-z0-9+/=_-])/y;
    v.lastIndex = b;
    const r = v.exec(text);
    if (!r) return -1;
    const val = r[1];
    const hex = /^[0-9a-f]+$/i.test(val) && val.length >= 24;
    const mixed = val.length >= 20 && /[A-Za-z]/.test(val) && /\d/.test(val) && !/^\d+(?:-\d+)*$/.test(val);
    return hex || mixed ? v.lastIndex : -1;
  };
  for (const m of text.matchAll(re)) {
    const b = m.index! + m[0].length;
    let end = valueAt(b);
    // "API key for the exchange:...": a colon within 30 characters on the same line.
    if (end < 0) { const c = /[^\n:=.!?]{1,30}?[:=]/y; c.lastIndex = b; if (c.exec(text)) end = valueAt(c.lastIndex); }
    if (end >= 0) out.push(at(m.index!, end, 'API key'));
  }
}

/** db_password=..., "db_password": "...", dbPassword:..., client_secret:...: a settings name whose last part names a secret. */
function settingsNames(text: string, out: Detection[]): void {
  for (const m of text.matchAll(/pass(?:word|wd)?|pwd|secret|token|api[_-]?key|apikey|private[_-]?key|access[_-]?key/giu)) {
    const ps = m.index!, pe = ps + m[0].length;
    if (ps === 0) continue;
    const prev = text[ps - 1];
    const camel = /[a-z0-9]/.test(prev) && /[A-Z]/.test(m[0][0]);
    if (!/[_.-]/.test(prev) && !camel) continue;
    let ns = ps;
    while (ns > 0 && ns > ps - 64 && /[A-Za-z0-9_.-]/.test(text[ns - 1])) ns--;
    if (!/[A-Za-z0-9]/.test(text.slice(ns, ps))) continue;
    const tail = /(?:[_-]?(?:key|value|str|string|hash))?(?![A-Za-z0-9_])/y;
    tail.lastIndex = pe;
    if (!tail.exec(text)) continue;
    const assign = /["']?[ \t]*[:=][ \t]*(["']?)/y;
    assign.lastIndex = tail.lastIndex;
    const a = assign.exec(text);
    if (!a) continue;
    const vs = assign.lastIndex;
    const v = (a[1] ? new RegExp(`[^${a[1]}\\n]{1,128}`, 'y') : /[^\s,;}\]"']{1,128}/y);
    v.lastIndex = vs;
    const r = v.exec(text);
    if (!r || r[0].trim().length < 4) continue;
    const val = r[0].trim();
    // Unquoted, a value with no digit and no symbol, or with a call in it, is code ("f.token: f.grant_type", "randomBytes(32)").
    if (!a[1] && (!/[\d!@#$%^&*+=~?]/.test(val) || /[()]/.test(val))) continue;
    if (/^[$%<{*`]|^https?:|^(?:null|none|true|false|undefined|changeme|example|placeholder|x+|\.+)$/i.test(val)) continue;
    out.push(at(ns, vs + r[0].length, 'password'));
  }
}

const COL_WORDS = /^(?:passwords?|passwd|pwd|pw|passcodes?|pin|secrets?|api ?keys?|(?:passwort|kennwort|contraseña|mot de passe|senha|wachtwoord|lösenord|hasło|пароль|पासवर्ड|密码|密碼|비밀번호|パスワード|كلمة (?:المرور|السر)))$/iu;
const PLACEHOLDER = /^(?:-+|\u2014|\u2013|n\/?a|none|null|tbd|tba|same|\?+|\*+|x+|\.+|same as above|see below|unknown|n\.a\.)$/i;

/** Rows of a table whose header has a password column: Markdown ("| Service | User | Password |") or comma- or tab-separated. */
function tables(text: string, out: Detection[]): void {
  const lines: Array<[number, string]> = [];
  let p = 0;
  for (const line of text.split('\n')) { lines.push([p, line]); p += line.length + 1; }
  for (let i = 0; i < lines.length; i++) {
    const [, head] = lines[i];
    const md = /^\s*\|.*\|/.test(head);
    const sep = md ? '|' : head.includes('\t') ? '\t' : head.includes(',') ? ',' : '';
    if (!sep) continue;
    const cellsOf = (l: string) => { const c = l.split(sep).map(x => x.trim()); return md ? c.slice(1, l.trim().endsWith('|') ? -1 : undefined) : c; };
    const head2 = cellsOf(head);
    if (head2.length < 2 || head2.some(c => c.length > 40)) continue;
    const col = head2.findIndex(c => COL_WORDS.test(c.replace(/[*_`]/g, '').trim()));
    if (col < 0) continue;
    let j = i + 1;
    for (; j < lines.length; j++) {
      const [ls, l] = lines[j];
      if (md && !/^\s*\|/.test(l)) break;
      if (md && /^[\s|:\-]+$/.test(l)) continue;
      const cells = cellsOf(l);
      if (!md && cells.length !== head2.length) break;
      const v = (cells[col] ?? '').replace(/^[`*_"']+|[`*_"']+$/g, '');
      if (v.length >= 3 && !PLACEHOLDER.test(v)) out.push(at(ls, ls + l.length, 'password'));
    }
    i = j - 1;
  }
}

const DIGIT_WORD = '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)';
const SPOKEN_CODE = new RegExp(`(?<![\\p{L}])(?:(?:garage|door|gate|alarm|lockbox|lock box|locker|safe|keypad|building|entry|access|wifi|wi-fi|bike lock|padlock|security|atm|card|debit|unlock)\\s+(?:code|pin|passcode|combo|combination|number)|pin|passcode)(?![\\p{L}])[^.!?\\n\\d]{0,25}?(?<![\\p{L}])(?:${DIGIT_WORD}(?![\\p{L}])[\\s,-]{0,3}){4,12}`, 'giu');

/** An access code or PIN said as words: "the alarm code is two nine one four". */
function spokenCodes(text: string, out: Detection[]): void {
  for (const m of text.matchAll(SPOKEN_CODE)) out.push(at(m.index!, m.index! + m[0].replace(/[\s,-]+$/, '').length, 'access code'));
}

/** A one-time-code app's secret (base32, 16 or more characters, often in groups of four) after a TOTP, 2FA or authenticator word. */
function totpSecrets(text: string, out: Detection[]): void {
  const re = /(?<![\p{L}\p{N}])(?:totp|otp|2fa|mfa|two[- ]factor|authenticator|setup key|secret key|backup key)(?![\p{L}])[^\n.!?]{0,30}?(?<![A-Z2-7])((?:[A-Z2-7]{4}[ -]?){3,}[A-Z2-7]{4,}=*)(?![A-Za-z0-9])/giu;
  for (const m of text.matchAll(re)) {
    const v = m[1].replace(/[ -]/g, '');
    if (v.length >= 16 && /[2-7]/.test(v) && /[A-Za-z]/.test(v) && new Set(v.toUpperCase()).size >= 6) out.push(at(m.index!, m.index! + m[0].length, 'one-time code secret'));
  }
}

const USER_LINE = /^[ \t]*(?:user(?: ?name)?|login|e-?mail|account|acct|id)\b[ \t]*[:=-]?[ \t]*\S+[ \t]*$/i;
const PASS_LINE = /^[ \t]*(?:pass(?:word|wd|code)?|pwd|pw)\b[ \t]*[:=-]?[ \t]*(\S+)[ \t]*$/i;

/** A login written over two lines: "user admin" on one, "pass Zebra-Lantern-4410" on the next (either order). */
function twoLineLogins(text: string, out: Detection[]): void {
  let prev = '', prevStart = 0, p = 0;
  for (const line of text.split('\n')) {
    if (line.trim()) {
      const userThenPass = USER_LINE.test(prev) && PASS_LINE.exec(line);
      const passThenUser = USER_LINE.test(line) && PASS_LINE.exec(prev);
      const m = userThenPass || passThenUser;
      if (m) {
        const [tok] = trimToken(m[1], 0);
        if (passwordLike(tok)) out.push(at(prevStart, p + line.length, 'login and password'));
      }
      prev = line; prevStart = p;
    }
    p += line.length + 1;
  }
}

/** A password word written with spaces between its letters ("p a s s w o r d is Blue-Tiger-2291"), then a password-like value. */
function spacedPasswordWords(text: string, out: Detection[]): void {
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:\p{L}[ .]){3,}\p{L}(?![\p{L}\p{N}])/gu)) {
    const word = m[0].replace(/[ .]/g, '').toLowerCase();
    if (!/^(?:password|passwd|passcode|passphrase|pwd|pass|pin|login|secret)$/.test(word)) continue;
    const v = /[ \t]*(?:is|was|[:=]|-)?[ \t]*(\S{1,72})/y;
    v.lastIndex = m.index! + m[0].length;
    const r = v.exec(text);
    if (!r) continue;
    const [tok, ts] = trimToken(r[1], v.lastIndex - r[1].length);
    if (passwordLike(tok)) out.push(at(m.index!, ts + tok.length, 'password'));
  }
}

/** A value that carries a secret but is not an everyday word: six or more characters, a letter, and a digit or a symbol or twelve characters. */
const secretValue = (v: string) => v.length >= 6 && v.length <= 200 && /\p{L}/u.test(v) && (/[\p{Nd}!@#$%^&*_+=~?/-]/u.test(v) || v.length >= 12) && !everyday(v);
const NUMBER_WORD = '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?';
const SPOKEN_NUMBERS = new RegExp(`(?<![\\p{L}])(?:combination|combo|passcode|passphrase|password|pin(?: code)?|code word|(?:safe|lock|locker|door|gate|alarm|garage|vault|bike lock|security|access|unlock) code)(?![\\p{L}])[^\\n.!?]{0,30}?(?:\\bis\\b|\\bare\\b|[:=])[ \\t]{0,3}(${NUMBER_WORD}(?:[ \\t]{0,3}(?:,|and|then|-)?[ \\t]{0,3}${NUMBER_WORD}){2,8})(?![\\p{L}])`, 'giu');
/**
 * A combination or a lock's code written in digits with dashes, dots, spaces or commas
 * between its groups ("The safe combination is 73-91-04.", "Combination: 12-34-56 for the locker.", "locker combo 12.34.56") was read as an
 * ordinary line, while the same combination spelled out was a secret. The cue is a combination word, or a lock's word and a code word; the
 * groups are 1 to 4 digits, with an optional turning letter (R32-L11-R9), two to eight of them, three digits or more in all. A combination word
 * with "is", "are", ":" or "=" also takes one group of 3 to 8 digits ("The combination is 739104."). The number may also come first, with the
 * cue after it on the same line ("73-91-04 is the safe combination."). Without a cue word nothing changes: a time, a date, a score, a phone
 * number, a version or a page range stays as it was. Every gap is bounded: up to 30 characters between cue and number, up to 2 spaces or tabs
 * around a separator.
 */
const COMBO_LOCK = '(?:safe|locker|lock|padlock|bike lock|gate|door|alarm|keypad|garage|vault|lockbox|lock box|strongbox)';
const COMBO_WORD = '(?:code|pin|passcode|combo|combination)';
// Also "the code to the safe", "the code for my gym locker", "the safe opens with", and a lock's
// name as a label ("Padlock:"; not an alarm, gate, door or garage, whose label is often followed by times).
const COMBO_CUE = `(?:combinations?|combos?|${COMBO_LOCK}[ \\t]{1,2}${COMBO_WORD}`
  + `|${COMBO_WORD}s?[ \\t]{1,2}(?:to|for|of|on)[ \\t]{1,2}(?:(?:the|my|our|a|this|that|his|her|their)[ \\t]{1,2})?(?:\\p{L}{1,12}[ \\t]{1,2}){0,2}${COMBO_LOCK}`
  + `|${COMBO_LOCK}[ \\t]{1,2}(?:opens|unlocks|is opened|is unlocked|opens up)`
  + `|(?:safe|locker|lock|padlock|bike lock|keypad|vault|lockbox|lock box|strongbox)[ \\t]{0,2}[:=])`;
// A group may carry a turning word or letter ("right 32", "R32").
const COMBO_GROUP = '(?:(?:right|left|clockwise|anticlockwise|counterclockwise|[LRlr])[ \\t]{0,2})?\\d{1,4}';
const COMBO_SEP = '(?:[ \\t]{0,2}[-\u2013\u2014.,/][ \\t]{0,2}|[ \\t]{1,2})';
const COMBO_GROUPS = `${COMBO_GROUP}(?:${COMBO_SEP}${COMBO_GROUP}){1,7}(?![\\p{L}\\p{N}])`;
// Between the cue and the number: up to 40 characters on the line with no sentence end and no digit, except a short label number
// ("no. 14", "nr 3", "#2") and a dot inside an abbreviation ("the gym locker, no. 14, is 12-34-56").
const COMBO_GAP = '(?:[^\\n.!?\\d]|(?:no|nr|num|number)\\.?[ \\t]{0,2}\\d{1,4}|#\\d{1,4}|\\.(?![ \\t]{1,3}\\p{Lu}|[ \\t]{0,3}$|[ \\t]{0,3}\\n)){0,40}?';
const COMBO_AFTER = new RegExp(`(?<![\\p{L}])${COMBO_CUE}(?![\\p{L}])${COMBO_GAP}(?<![\\p{L}\\p{N}])(${COMBO_GROUPS})`, 'giu');
const COMBO_SINGLE = new RegExp(`(?<![\\p{L}])(?:combinations?|combos?)(?![\\p{L}])[^\\n.!?\\d]{0,30}?(?:\\bis\\b|\\bare\\b|[:=])[ \\t]{0,3}(\\d{3,8})(?![\\p{L}\\p{N}])`, 'giu');
const COMBO_BEFORE = new RegExp(`(?<![\\p{L}\\p{N}])(${COMBO_GROUPS})[^\\n.!?\\d]{0,30}?(?<![\\p{L}])${COMBO_CUE}(?![\\p{L}])`, 'giu');
// A cue on a short line of its own and the number at the start of the next line, a blank line between allowed ("Safe combination:" then
// "61-27-48"): the groups, or one run of 3 to 8 digits.
const COMBO_NEXT_LINE = new RegExp(`(?<![\\p{L}])${COMBO_CUE}(?![\\p{L}])[^\\n\\d]{0,30}\\n(?:[ \\t]{0,8}\\n)?[ \\t]{0,8}(?:[-*\u2022>][ \\t]{1,3})?(${COMBO_GROUPS}|\\d{3,8}(?![\\p{L}\\p{N}]))`, 'giu');
const comboDigits = (g: string) => (g.match(/\d/g) ?? []).length;

/**
 * Not phrase by phrase. Any sequence of combination shape on a line that has, or
 * follows a line that has, a lock word (safe, locker, lock, padlock, bike lock, gate, door, vault, keypad, lockbox, strongbox, combo,
 * combination), whatever the words between, is a secret. Combination shape: 3 to 8 groups of 1 or 2 digits, each with an optional turning
 * letter or word (R32, right 32), joined by a dash, dot, slash, comma or spaces. Kept out by shape: a group of 3 or more digits (years,
 * phone numbers, long numbers, amounts), and three groups written tight with one slash or dot that read as a calendar date. Times written with
 * a colon are not groups. Added to the rules above, so nothing they hold is let go.
 */
const LOCK_WORD = /(?<![\p{L}])(?:safe|lockers?|locks?|padlocks?|bike lock|gates?|doors?|vaults?|keypads?|lockbox(?:es)?|lock box|strongbox|combos?|combinations?)(?![\p{L}])/iu;
const TURN = '(?:(?:right|left|clockwise|anticlockwise|counterclockwise|cw|ccw|[LRlr])[ \\t]{0,2})?';
const SHAPE_GROUP = `${TURN}\\d{1,2}(?!\\d)`;
const SHAPE_SEP = '(?:[ \\t]{0,2}[-\u2013\u2014.,/][ \\t]{0,2}|[ \\t]{1,2})';
const COMBO_SHAPE = new RegExp(`(?<![\\p{L}\\p{N}.,:/-])${SHAPE_GROUP}(?:${SHAPE_SEP}${SHAPE_GROUP}){2,7}(?![\\p{N}]|[:.,/-]\\d)`, 'giu');
/** A calendar date by shape: three groups written tight with the same slash or dot ("03/11/26", "12.04.26"), day and month in either order. */
function looksLikeDate(raw: string, groups: number[]): boolean {
  if (groups.length !== 3 || !/^\d{1,2}([./])\d{1,2}\1\d{1,2}$/.test(raw)) return false;
  const [a, b] = groups;
  return (a >= 1 && a <= 31 && b >= 1 && b <= 12) || (a >= 1 && a <= 12 && b >= 1 && b <= 31);
}
function lockLines(text: string, out: Detection[]): void {
  let start = 0;
  let prevCue = false;
  while (start <= text.length) {
    const nl = text.indexOf('\n', start);
    const end = nl < 0 ? text.length : nl;
    // The whole line: a paragraph is one line, and the pattern is bounded, so the cost stays linear.
    const line = text.slice(start, end);
    const cue = LOCK_WORD.test(line);
    if ((cue || prevCue) && /\d/.test(line)) {
      for (const m of line.matchAll(COMBO_SHAPE)) {
        const turned = /[a-z]/i.test(m[0]);
        const groups = (m[0].match(/\d+/g) ?? []).map(Number);
        if (comboDigits(m[0]) < 3) continue;
        if (!turned && looksLikeDate(m[0], groups)) continue;
        // One kind of separator through the run: "1.2.3 / 1.2.4" is two versions, not one combination; a dotted run after "version" or "v" is a version.
        const seps = new Set((m[0].replace(/(?:right|left|clockwise|anticlockwise|counterclockwise|cw|ccw|[LRlr])/gi, '').match(/[-\u2013\u2014.,/]/g) ?? []).map(c => (/[-\u2013\u2014]/.test(c) ? '-' : c)));
        if (seps.size > 1) continue;
        if (seps.has('.') && /(?:version|ver\.?|v)[ \t]{0,2}$/i.test(line.slice(Math.max(0, m.index! - 12), m.index!))) continue;
        out.push(at(start + m.index!, start + m.index! + m[0].length, 'combination'));
      }
    }
    if (line.trim()) prevCue = cue;
    if (nl < 0) break;
    start = nl + 1;
  }
}

/** A combination or a lock's code written as digit groups. Every finding is a secret. */
function combinations(text: string, out: Detection[]): void {
  for (const m of text.matchAll(COMBO_AFTER)) if (comboDigits(m[1]) >= 3) out.push(at(m.index!, m.index! + m[0].length, 'combination'));
  for (const m of text.matchAll(COMBO_SINGLE)) out.push(at(m.index!, m.index! + m[0].length, 'combination'));
  for (const m of text.matchAll(COMBO_BEFORE)) if (comboDigits(m[1]) >= 3) out.push(at(m.index!, m.index! + m[0].length, 'combination'));
  lockLines(text, out);
  for (const m of text.matchAll(COMBO_NEXT_LINE)) if (comboDigits(m[1]) >= 3) out.push(at(m.index!, m.index! + m[0].length, 'combination'));
}

// A label alone on its line: not "pass" (a ski or bus pass) and not "parola" (the Italian word for a word).
const PW_LINE_CUE = new RegExp(`^(?:${[...LANG_WORDS, ...PW_CUE_WORDS].filter(w => !/^parol/.test(w)).join('|')}|${[...LANG_RAW, ...PW_CUE_RAW].join('|')})$`, 'iu');

/**
 * The general shapes of a pasted secret (9 of 22 shapes reached apps, the third time this class of
 * hole was found one string at a time). Not a list of the strings seen:
 * - a link or setting that carries the secret in a named part: `secret=`, `password=`, `token=`, `api_key=` and the like in a web address
 * or after `?`, `&` or `;`, and the `P:` part of a `WIFI:` string;
 * - a command's password flag: `-p` with the value attached (`mysql -uroot -pValue`), `--password`, `--token`, `--secret` and their value;
 * - a header: `Authorization: Basic|Bearer|Token...`, `X-Api-Key:...`;
 * - the secret part of a webhook address of the common services (Slack, Discord, Telegram, Zapier);
 * - a login word then "pass" or "pwd" and a password-like value on one line ("router admin 10.0.0.1 user root pass N0rthern-Lights-5");
 * - a password word with a colon or equals sign and a short token that has a digit or a symbol ("pw: hunter2");
 * - a password word alone on its line and the value on the next line (a blank line between is allowed);
 * - a code or combination said as three or more number words ("the safe combination is thirty-two, eleven, nine").
 * Every finding is a secret, so each only makes a sentence stricter.
 */
export function generalShapes(text: string, out: Detection[]): void {
  // 1. A secret in a named part of a link or a setting.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:secret|password|passwd|pwd|token|api[_-]?key|apikey|access[_-]?token|client[_-]?secret|auth[_-]?key|private[_-]?key)=([^&;\s"'<>]{6,200})/giu)) {
    const v = m[1];
    if (secretValue(v)) out.push(at(m.index! + m[0].length - v.length, m.index! + m[0].length, 'secret in a link'));
  }
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])WIFI:[^\n]{0,200}?(?<![\p{L}\p{N}])P:([^;\n]{3,100})/gu)) out.push(at(m.index! + m[0].length - m[1].length, m.index! + m[0].length, 'wifi password'));
  // 2. A password flag with the value on it.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}-])-p(\S{5,64})(?![\p{L}\p{N}])/gu)) {
    const v = m[1];
    // Only on a line that reads like a command: a leading "$ " or "# ", or the name of a tool that takes -p with the password on it ("-pizzas!" is not one).
    const before = text.slice(text.lastIndexOf('\n', m.index! - 1) + 1, m.index!).slice(-200);
    if (!/^[ \t]{0,8}[$#][ \t]|(?<![\p{L}\p{N}-])(?:mysql\w{0,8}|mongo\w{0,6}|ssh\w{0,6}|curl|wget|7za?|zip|unzip|rar|unrar|gpg|openssl|psql|redis-cli|s?ftp|smbclient|mariadb)(?![\p{L}\p{N}])/iu.test(before)) continue;
    if (/\p{L}/u.test(v) && /[\p{Nd}!@#$%^&*_+=~?]/u.test(v) && !/^[\p{Nd}.,:]+$/u.test(v) && !/[\/\\]/.test(v)) out.push(at(m.index! + 2, m.index! + m[0].length, 'password flag'));
  }
  for (const m of text.matchAll(/(?<![\p{L}\p{N}-])--(?:password|passwd|pass|pwd|token|secret|api-?key|auth-?token)(?:=|[ \t]{1,12})(["']?)([^\s"']{4,200})\1/giu)) out.push(at(m.index! + m[0].length - m[2].length - m[1].length, m.index! + m[0].length - m[1].length, 'password flag'));
  // 3. A header with a credential.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])Authorization[ \t]{0,4}[:=][ \t]{0,4}["']?(?:Basic|Bearer|Token|Digest|ApiKey|Api-Key)[ \t]{1,12}([A-Za-z0-9+/_=.~-]{8,400})/giu)) out.push(at(m.index! + m[0].length - m[1].length, m.index! + m[0].length, 'authorization header'));
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])X-[A-Za-z-]{0,40}(?:Key|Token|Secret)[ \t]{0,4}:[ \t]{0,4}["']?([A-Za-z0-9+/_=.~-]{8,400})/gu)) out.push(at(m.index! + m[0].length - m[1].length, m.index! + m[0].length, 'api key header'));
  // 4. The secret part of a webhook address.
  for (const re of [/\/services\/T[A-Z0-9]{6,30}\/B[A-Z0-9]{6,30}\/([A-Za-z0-9]{12,200})/g, /\/api\/webhooks\/\d{10,30}\/([A-Za-z0-9._-]{20,200})/g, /\/bot\d{6,30}:([A-Za-z0-9_-]{20,200})/g, /hooks\.zapier\.[a-z.]{2,30}\/hooks\/catch\/\d{1,30}\/([A-Za-z0-9]{6,200})/g]) {
    for (const m of text.matchAll(re)) out.push(at(m.index! + m[0].length - m[1].length, m.index! + m[0].length, 'webhook address'));
  }
  // 5. A login word, then "pass" or "pwd" and a password-like value, on one line.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:user(?:name)?|login|admin|root)(?![\p{L}])[^\n]{0,60}?(?<![\p{L}\p{N}])(?:pass|pwd)[ \t]{0,3}[:=]?[ \t]{1,12}(\S{6,72})/giu)) {
    const [tok, ts] = trimToken(m[1], m.index! + m[0].length - m[1].length);
    if (passwordLike(tok)) out.push(at(m.index!, ts + tok.length, 'login and password'));
  }
  // 6. A password word, a colon or equals sign, and a short token with a digit or a symbol.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:passwords?|passwd|passcode|pwd|pw|pass)[ \t]{0,4}[:=][ \t]{0,12}([^\s"'`,;]{4,64})/giu)) {
    const [tok, ts] = trimToken(m[1], m.index! + m[0].length - m[1].length);
    if (/\p{L}/u.test(tok) && /[\p{Nd}!@#$%^&*_+=~?]/u.test(tok) && !everyday(tok) && !/^[\p{Nd}.,:/-]+$/u.test(tok)) out.push(at(m.index!, ts + tok.length, 'password'));
  }
  // 7. A password word alone on its line, the value on the next (a blank line between is allowed).
  const lines = text.split('\n');
  let pos = 0;
  const starts = lines.map(l => { const s0 = pos; pos += l.length + 1; return s0; });
  for (let i = 0; i < lines.length; i++) {
    const label = lines[i].trim().replace(/[:=：]\s*$/, '').trim();
    const words = label.split(/\s+/);
    // The last word, or the last two ("رمز عبور", "गुप्त शब्द"): a password word of two words alone on its line.
    if (!label || label.length > 40 || words.length > 3 || !(PW_LINE_CUE.test(words[words.length - 1]) || (words.length > 1 && PW_LINE_CUE.test(words.slice(-2).join(' '))))) continue;
    for (let j = i + 1; j <= Math.min(lines.length - 1, i + 3); j++) {
      const v = lines[j].trim();
      if (!v) continue;
      if (!/\s/.test(v) && secretValue(v) && v.length <= 64) out.push(at(starts[i], starts[j] + lines[j].length, 'password'));
      break;
    }
  }
  // 8. A code or combination said as number words.
  for (const m of text.matchAll(SPOKEN_NUMBERS)) out.push(at(m.index!, m.index! + m[0].replace(/[\s,-]+$/, '').length, 'access code'));
}

/**
 * A list of backup, recovery, one-time or 2FA codes. The cue words are in code-cues.ts; here the cue may be followed by
 * anything short ("for the bank", "(Google)", "are", a name) and then the codes, on the same line or one per line below ("Backup codes\n4F7K-92QX
 * \n8D3M-17ZP"). A cue with no code after it ("keep my backup codes somewhere safe") is not held. After a weak cue ("login code sent to
 * 415-555-0134") a telephone number is not a code. A strong English cue and a colon ("2FA backup codes: see the drawer") is held on the words
 * alone, as silo.ts has always held "backup codes:" and "recovery codes:" (that older rule stays in silo.ts, which the Guard reads; this wider
 * one lives here). The finding covers the cue and every code, so a redaction hides them all. Each line's end is found once, however many cues
 * a line holds, and the lines below a line are read once.
 */
export function codeLists(text: string, out: Detection[]): void {
  // GAP_FAR: a strong cue followed by a long clause before its code ("Backup codes for the Google account I set up in 2019, keep
  // them: 4F7K-92QX") holds up to this far, as long as no sentence ends in between; a weak cue keeps the short gap.
  const GAP = 80, GAP_FAR = 240, LINE = 400, MAX_LINES = 40;
  const SENTENCE_END = /[.!?。！？][)"'»”’\]]?\s/u;
  let cacheFrom = 1, cacheTo = 0; // the line found last: positions from cacheFrom to cacheTo are on it
  const lineEndOf = (pos: number): number => {
    if (pos >= cacheFrom && pos <= cacheTo) return cacheTo;
    const nl = text.indexOf('\n', pos);
    cacheFrom = pos; cacheTo = nl < 0 ? text.length : nl;
    return cacheTo;
  };
  const scan = (from: number, to: number, weak: boolean, bare = false): Array<[number, number]> => {
    const found: Array<[number, number]> = [];
    for (const m of text.slice(from, to).matchAll(CODE_TOKEN)) if (isCodeToken(m[0], weak) && !(bare && bareSkips(m[0], text.slice(Math.max(from, from + m.index! - 24), from + m.index!)))) found.push([from + m.index!, from + m.index! + m[0].length]);
    return found;
  };
  // The last code of a column of code lines that starts right below the line ending at lineEnd, or -1. Read once per line, whatever the cues on it.
  const below = new Map<number, number>();
  const columnBelow = (lineEnd: number, weak: boolean, bare = false): number => {
    const key = lineEnd * 4 + (bare ? 2 : weak ? 1 : 0);
    const known = below.get(key);
    if (known !== undefined) return known;
    let end = -1, pos = lineEnd + 1, blank = 0;
    for (let n = 0; n < MAX_LINES && pos < text.length; n++) {
      const le0 = text.indexOf('\n', pos);
      const le = le0 < 0 ? text.length : le0;
      const line = text.slice(pos, Math.min(le, pos + LINE));
      if (!line.trim()) { if (++blank > 1) break; pos = le + 1; continue; }
      blank = 0;
      const toks = scan(pos, pos + line.length, weak, bare);
      const rest = line.replace(CODE_TOKEN, ' ').replace(/[\s,;:.()\[\]{}*#>•·-]+|\b(?:and|or|und|y|et|e|en|och|og|ja|a)\b|\d{1,2}[.)]/giu, '');
      if (!toks.length || rest.length > 0 || le - pos > LINE) break;
      end = Math.max(end, toks[toks.length - 1][1]);
      pos = le + 1;
    }
    below.set(key, end);
    return end;
  };
  // A cue in the header cell of a Markdown table ("| Service | Backup codes |" over a "|---|---|" row): the codes sit in that column of the rows
  // below, each in a cell of its own, so each code cell is a finding (the header and the other columns are left alone). A header is a
  // table row whose next line is a separator row; a row that is too long, or a table past MAX_ROWS rows, is not read.
  const ROW = 2000, MAX_ROWS = 60;
  let tl = { s: 1, e: 0 };
  const tableLineOf = (pos: number) => {
    if (pos < tl.s || pos > tl.e) { const nl = text.indexOf('\n', pos); tl = { s: text.lastIndexOf('\n', pos - 1) + 1, e: nl < 0 ? text.length : nl }; }
    return tl;
  };
  /** The cells of a table row (between its pipes; an empty cell before the first or after the last pipe is no cell), or null when it is no row. */
  const cellsOf = (rs: number, re: number): Array<[number, number]> | null => {
    if (re - rs > ROW) return null;
    const row = text.slice(rs, re); // pipes are looked for in this row only, never in the rest of the text
    const cells: Array<[number, number]> = [];
    let from = 0;
    for (let i = row.indexOf('|'); i >= 0; i = row.indexOf('|', i + 1)) { cells.push([rs + from, rs + i]); from = i + 1; }
    if (!cells.length) return null;
    cells.push([rs + from, re]);
    if (!text.slice(cells[0][0], cells[0][1]).trim()) cells.shift();
    if (cells.length && !text.slice(cells[cells.length - 1][0], cells[cells.length - 1][1]).trim()) cells.pop();
    return cells.length ? cells : null;
  };
  const doneColumns = new Set<string>();
  const tableColumn = (pos: number, weak: boolean, bare: boolean): void => {
    const row = tableLineOf(pos);
    const head = cellsOf(row.s, row.e);
    if (!head) return;
    const k = head.findIndex(([a, b]) => pos >= a && pos < b);
    if (k < 0) return;
    const key = `${row.s}:${k}`;
    if (doneColumns.has(key)) return;
    doneColumns.add(key);
    let rs = row.e + 1;
    const sepEnd0 = rs < text.length ? text.indexOf('\n', rs) : -1;
    const sepEnd = sepEnd0 < 0 ? text.length : sepEnd0;
    const sep = rs < text.length ? cellsOf(rs, sepEnd) : null;
    if (!sep || !sep.every(([a, b]) => /^:?-{2,}:?$/.test(text.slice(a, b).trim()))) return;
    rs = sepEnd + 1;
    for (let n = 0; n < MAX_ROWS && rs < text.length; n++) {
      const re0 = text.indexOf('\n', rs);
      const re = re0 < 0 ? text.length : re0;
      const cells = cellsOf(rs, re);
      if (!cells) break;
      if (k < cells.length) {
        const found = scan(cells[k][0], cells[k][1], weak, bare);
        if (found.length) out.push(at(found[0][0], found[found.length - 1][1], 'backup codes'));
      }
      rs = re + 1;
    }
  };
  for (const m of text.matchAll(codeCue())) {
    const cueEnd = m.index! + m[0].length;
    const lineEnd = lineEndOf(cueEnd);
    const weak = cueIsWeak(m[0]), bare = cueIsBare(m[0]);
    let end = -1;
    // The codes on the cue's own line, the first one soon after the cue.
    const own = scan(cueEnd, Math.min(lineEnd, cueEnd + LINE), weak, bare);
    if (own.length) {
      const d = own[0][0] - cueEnd;
      if (d <= GAP || (!weak && d <= GAP_FAR && !SENTENCE_END.test(text.slice(cueEnd, own[0][0])))) end = own[own.length - 1][1];
    }
    // Codes on the lines below: each line is only codes and separators (one blank line may sit between).
    end = Math.max(end, columnBelow(lineEnd, weak, bare));
    if (end > 0) out.push(at(m.index!, end, 'backup codes'));
    tableColumn(m.index!, weak, bare);
  }
  // A strong English cue and a colon or equals sign, whatever follows on the line.
  cacheFrom = 1; cacheTo = 0;
  for (const m of text.matchAll(new RegExp(`${CODE_COLON_CUE_SOURCE}\\s{0,20}[:=：]`, 'giu'))) {
    const lineEnd = lineEndOf(m.index! + m[0].length);
    out.push(at(m.index!, Math.min(lineEnd, m.index! + m[0].length + LINE), 'backup codes'));
  }
}

/**
 * Every pasted credential found by its shape. All are secrets: in the Iron Chest's sense, never sent to an app. Read on the text
 * and on its normalized view (text-view.ts), joined; offsets are the original's.
 */
export function credentialShapes(text: string): Detection[] {
  // Line breaks kept: several shapes read line by line (tables, two-line logins, code lists).
  return withView(text, credentialShapesOne, { joinLines: false });
}

function credentialShapesOne(text: string): Detection[] {
  const out: Detection[] = [];
  loginPairs(text, out);
  afterPasswordWord(text, out);
  nativePasswords(text, out);
  passwordLinesOne(text, out);
  seedPhrases(text, out);
  keyValues(text, out);
  settingsNames(text, out);
  tables(text, out);
  spokenCodes(text, out);
  totpSecrets(text, out);
  twoLineLogins(text, out);
  spacedPasswordWords(text, out);
  generalShapes(text, out);
  combinations(text, out);
  codeLists(text, out);
  labelledSecrets(text, out);
  return out;
}
