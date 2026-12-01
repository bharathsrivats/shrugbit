/**
 * The list of words that name a one-time or backup code (2026-11-23, PER-12: the fifth defect of this family, found one wording at a
 * time: "Backup codes for the bank: ...", "2FA backup codes (Google): ...", "My backup codes are X and Y and Z" reached apps while
 * "Recovery codes:" and "backup code:" were held, because the older rule in silo.ts spelled out two words and a colon and the new shapes
 * in credential-shapes.ts did not know the words at all).
 *
 * credential-shapes.ts reads this file for every cue (a list of codes with other words between, and a "<strong cue>:" with no code after it).
 * silo.ts keeps its own older spelling of two of them ("backup codes:" and "recovery codes:"; the Guard's frozen copy reads that file, so the
 * widened colon rule lives here, where the Guard does not look). Two other rules keep their own cue words, as before: silo.ts "one-time code"
 * with digits and `totpSecrets` in credential-shapes.ts. A new cue word is added HERE, with a sample, and tests/backup-code-cues-2026-11-23.test.ts
 * then tries it against every connector, separator and code shape. Every finding is a secret, so this only makes a sentence stricter.
 * Every repetition is bounded and no two quantifiers sit next to each other, so a hostile line reads in one pass.
 */

/** One kind of code (backup, recovery, ...): the pattern that matches it and the plain words that stand for it in the tests. */
export interface CueWord { src: string; samples: string[]; /** Written with no space around it (Chinese, Japanese, Korean, Thai): a letter before or after is no reason to skip it. */ cjk?: boolean; /** The script of a phrase that is not Latin ("Cyrillic", "Greek", "Hebrew", "Arabic", "Devanagari", "Bengali"): only a letter of that script before or after it means it sits inside a longer word. A phrase with no script is Latin: only an ASCII letter or digit before or after it does (PER-12: a Japanese, Chinese, Korean or Cyrillic letter glued to the cue must not hide it). */ script?: string; /** Ordinary prose uses it without a code after it (a verification code, a security key): held only when a code follows. */ weak?: boolean }

/** English kinds. Up to three may stand together ("2FA backup codes", "one-time recovery codes"). */
export const CODE_KINDS: CueWord[] = [
  { src: 'back-?up', samples: ['backup', 'back-up', 'Backup'] },
  { src: 'recovery', samples: ['recovery', 'RECOVERY'] },
  { src: 'rescue', weak: true, samples: ['rescue'] },
  { src: 'emergency', weak: true, samples: ['emergency'] },
  { src: 'reset', weak: true, samples: ['reset'] },
  { src: 'security', weak: true, samples: ['security'] },
  { src: 'one[- ]?time', samples: ['one-time', 'one time', 'onetime'] },
  { src: 'single[- ]?use', samples: ['single-use'] },
  { src: 'bypass', samples: ['bypass'] },
  { src: 'scratch', samples: ['scratch'] },
  { src: 'disposable|one[- ]?off', samples: ['disposable', 'one-off'] },
  { src: 'second[- ]?factor|multi[- ]?factor', samples: ['second-factor', 'multi-factor'] },
  { src: 'restor(?:e|ation)', weak: true, samples: ['restore'] },
  { src: 'temp(?:orary)?', weak: true, samples: ['temporary', 'temp'] },
  { src: 'authenticat(?:ion|or)', weak: true, samples: ['authentication', 'authenticator'] },
  { src: 'verification', weak: true, samples: ['verification'] },
  { src: 'log-?in', weak: true, samples: ['login', 'log-in'] },
  { src: 'sign[- ]?in', weak: true, samples: ['sign-in', 'sign in'] },
  { src: '2fa|mfa|tfa|2-?step|two[- ]?(?:factor|step)', samples: ['2FA', 'MFA', 'two-factor', '2-step'] },
  { src: '[ht]?otp', samples: ['OTP', 'TOTP'] },
];

/** English nouns that follow the kind. */
export const CODE_NOUNS: CueWord[] = [
  { src: 'codes?', samples: ['code', 'codes'] },
  { src: 'keys?', samples: ['key', 'keys'] },
  { src: 'tokens?', samples: ['token', 'tokens'] },
  { src: 'passcodes?', samples: ['passcode'] },
  { src: 'passwords?', samples: ['password', 'passwords'] },
  { src: 'pins?', samples: ['pin', 'PIN'] },
];

/**
 * A cue with no noun (2026-11-23, PER-15: "OTP for Google is 482913", "2FA: 4F7K-92QX"): the acronym alone names the code. Weak: held only
 * when a code-shaped value follows, and not for a telephone number ("OTP sent to 415-555-0134").
 */
export const CODE_STANDALONE: CueWord[] = [
  { src: '[ht]?otp', weak: true, samples: ['OTP', 'TOTP', 'HOTP'] },
  { src: '2fa', weak: true, samples: ['2FA'] },
];
// Not "MFA" or "TFA" alone: "MFA 2024-2026" is a degree and "TFA" is a chemical, and a bare acronym has no noun to say it is a code.

/**
 * Other languages: whole phrases (each one a cue by itself), with samples. A sample must be found by the cue; the tests check it. A language
 * group is added here, never in another file (PER-15, 2026-11-23: German "Sicherungscodes" and Japanese "バックアップ コード" with a space
 * reached apps because the old German list had no "Sicherungs-" and the Japanese pattern allowed no space). Latin-script and Cyrillic phrases
 * are not matched after a letter of any script; Chinese, Japanese, Korean and Thai (written without spaces) are matched anywhere.
 * Not covered (no phrase here): Tamil, Telugu, Marathi, Gujarati, Punjabi, Urdu, Amharic, Hausa, Yoruba, Zulu, Georgian, Armenian, Welsh, Irish, Basque.
 */
export const CODE_PHRASES: CueWord[] = [
  // Romance
  { src: 'c[oó]digos? de (?:respaldo|recuperaci[oó]n|seguridad|verificaci[oó]n|un solo uso|emergencia|copia de seguridad|reserva|autenticaci[oó]n|dos pasos|uso [uú]nico|rescate|restauraci[oó]n)|c[oó]digos? (?:[uú]nicos?|temporales|desechables)|claves? de (?:respaldo|recuperaci[oó]n|reserva|emergencia)', samples: ['Códigos de respaldo', 'códigos de recuperación', 'código de seguridad', 'Códigos de reserva', 'códigos de autenticación', 'clave de recuperación', 'códigos únicos'] },
  { src: 'c[oó]digos? (?:de )?(?:backup|recupera[cç][aã]o|seguran[cç]a|verifica[cç][aã]o|emerg[eê]ncia|uso [uú]nico|reserva|autentica[cç][aã]o|restaura[cç][aã]o|dois fatores|duas etapas)|c[oó]digos? (?:[uú]nicos?|descart[aá]veis|tempor[aá]rios)|chaves? de (?:recupera[cç][aã]o|backup|reserva|emerg[eê]ncia)', samples: ['Códigos de backup', 'códigos de recuperação', 'códigos de segurança', 'Códigos de reserva', 'códigos de autenticação', 'chave de recuperação', 'códigos descartáveis'] },
  { src: 'codes? (?:de |d[\\u0027\\u2019]|à )?(?:secours|r[ée]cup[ée]ration|s[ée]curit[ée]|v[ée]rification|(?:à )?usage unique|sauvegarde|r[ée]serve|d[ée]pannage|restauration|authentification|urgence|jetables?|temporaires?)|cl[ée]s? de (?:r[ée]cup[ée]ration|secours|sauvegarde)', samples: ['Codes de secours', 'codes de récupération', 'code de sécurité', 'codes à usage unique', "codes d'urgence", 'codes jetables', 'clé de récupération'] },
  { src: 'codic[ei] (?:di |per il |per la )?(?:backup|recupero|sicurezza|verifica|emergenza|ripristino|monouso|riserva|autenticazione|due fattori|una tantum|usa e getta)|chiav[ei] di (?:recupero|backup|ripristino|emergenza)', samples: ['Codici di backup', 'codici di recupero', 'codice di sicurezza', 'Codici di riserva', 'codici una tantum', 'chiave di recupero'] },
  { src: 'cod(?:uri)? de (?:rezerv[aă]|recuperare|siguran[tț][aă]|unic[aă] folosin[tț][aă]|autentificare|urgen[tț][aă]|verificare)|(?:rezerv[aă]|recuper[aă]rii|unic[aă]) cod(?:uri|ul)?', samples: ['Coduri de rezervă', 'coduri de recuperare', 'cod de siguranță', 'coduri de autentificare'] },
  { src: 'codis? de (?:seguretat|recuperaci[oó]|c[oò]pia de seguretat|reserva|verificaci[oó]|un sol [uú]s|rescat|emerg[eè]ncia)', samples: ['Codis de seguretat', 'codis de recuperació', 'codis de reserva'] },
  // Germanic
  { src: '(?:backup|wiederherstellungs|notfall|sicherheits|einmal|reset|bestätigungs|verifizierungs|recovery|ersatz|sicherungs|authentifizierungs|rettungs|reserve|zugangs|zwei-?faktor|2fa|mfa)-? ?(?:codes?|schl[üu]ssel|passw[öo]rt(?:er)?|kennw[öo]rt(?:er)?|pins?)', samples: ['Backup-Codes', 'Wiederherstellungscodes', 'Notfallcodes', 'Sicherheitscode', 'Einmalcodes', 'Sicherungscodes', 'Sicherungs-Codes', 'Authentifizierungscodes', 'Rettungscodes', 'Reservecodes', 'Zwei-Faktor-Codes', 'Einmalpasswörter'] },
  { src: '(?:back-?up|herstel|noodherstel|beveiligings|eenmalige|noodcodes?|reserve|verificatie|authenticatie|tweestaps)-? ?(?:codes?|sleutels?)', samples: ['Herstelcodes', 'Back-upcodes', 'reservecodes', 'beveiligingscode', 'Verificatiecodes', 'Tweestapscodes', 'Herstelsleutel'] },
  { src: '(?:reserv|återställnings|engångs|säkerhets|backup|nöd|verifierings|bekräftelse|autentiserings|räddnings)-? ?kod(?:er)?', samples: ['Reservkoder', 'Återställningskoder', 'säkerhetskod', 'Verifieringskoder', 'Räddningskoder'] },
  { src: '(?:reserve|gendannelses|engangs|sikkerheds|backup|nød|verifikations|bekræftelses|godkendelses)-? ?koder?', samples: ['Reservekoder', 'Gendannelseskoder', 'sikkerhedskode', 'Verifikationskoder'] },
  { src: '(?:reserve|gjenopprettings|engangs|sikkerhets|backup|nød|verifiserings|bekreftelses|autentiserings)-? ?koder?', samples: ['Gjenopprettingskoder', 'sikkerhetskode', 'Verifiseringskoder'] },
  // Slavic and Baltic
  { src: 'kod(?:y|ów|u)? (?:zapasow\\p{L}*|odzyskiwania|jednorazow\\p{L}*|bezpiecze\\p{L}*|awaryjn\\p{L}*|weryfikacyjn\\p{L}*|uwierzytelniaj\\p{L}*|dwuskładnikow\\p{L}*|kopii zapasowej)|(?:zapasow|jednorazow|awaryjn|odzyskiw)\\p{L}* kod(?:y|ów)', samples: ['Kody zapasowe', 'kody odzyskiwania', 'kod jednorazowy', 'zapasowe kody', 'kody uwierzytelniające'] },
  { src: '(?:z[aá]lo[zž]n[ií]|z[aá]lo[zž]n[eé]|obnovovac[ií]e?|jednor[aá]zov[eé]|bezpe[cč]nostn[ií]|ověřovac[ií]|overovac[ií]e) k[oó]d(?:y|[uů])?', samples: ['Záložní kódy', 'obnovovací kódy', 'záložné kódy', 'obnovovacie kódy'] },
  { src: '(?:rezervn\\p{L}*|sigurnosn\\p{L}*|jednokratn\\p{L}*|varnostn\\p{L}*|enkratn\\p{L}*) kod(?:ovi|ove|ova|e|a|i)?|kod(?:ovi|e|a)? za (?:oporavak|oporavka|obnovu|obnovitev|prijavu)', samples: ['rezervni kodovi', 'kodovi za oporavak', 'enkratne kode', 'varnostne kode', 'jednokratni kodovi'] },
  { script: 'Cyrillic', src: '(?:резервн|запасн|одноразов|аварийн|аварійн|экстренн|еднократн)\\p{L}* (?:код\\p{L}*|парол\\p{L}*)|код\\p{L}* (?:за )?(?:восстановлени\\p{L}*|відновлення|възстановяване|доступа|доступу|безопасности|безпеки|подтверждения|підтвердження)|(?:бэкап|бекап)[- ]?код\\p{L}*', samples: ['резервные коды', 'коды восстановления', 'одноразовые пароли', 'резервных кодов', 'резервні коди', 'коди відновлення', 'резервни кодове', 'кодове за възстановяване', 'бэкап-коды'] },
  { src: '(?:atsargin\\p{L}*|atk[uū]rimo|vienkartin\\p{L}*|saugos|avarini\\p{L}*) kod\\p{L}*|(?:rezerves|atg[ūu]šanas|atkop\\p{L}*|vienreiz\\p{L}*|drošības) kod\\p{L}*|(?:varu|taaste|[üu]hekordsed?|turva)-?koodid?', samples: ['atsarginiai kodai', 'atkūrimo kodai', 'vienkartiniai kodai', 'rezerves kodi', 'vienreizējie kodi', 'Varukoodid', 'taastekoodid'] },
  // Finno-Ugric and Turkic
  { src: '(?:varmuuskoodit?|palautuskoodit?|kertakäyttökoodit?|turvakoodit?|varakoodit?|kertakoodit?|varmennuskoodit?|tunnistautumiskoodit?|todennuskoodit?)', samples: ['Varmuuskoodit', 'palautuskoodit', 'varakoodit', 'varmennuskoodit'] },
  { src: '(?:biztons[aá]gi|helyre[aá]ll[ií]t[oó]|tartal[eé]k|egyszer haszn[aá]latos|v[eé]sz|visszaáll[ií]t[aá]si|hiteles[ií]t[oő]|egyszeri) ?k[oó]d(?:ok)?', samples: ['tartalék kódok', 'helyreállító kódok', 'vészkódok', 'egyszeri kódok'] },
  { src: '(?:yedek|yedekleme|kurtarma|geri yükleme|tek kullanımlık|tek seferlik|güvenlik|doğrulama|kimlik doğrulama|acil durum) (?:kod(?:lar[ıi]?|u)?|şifre(?:ler[ıi]?)?)', samples: ['Yedek kodlar', 'kurtarma kodları', 'tek seferlik kod', 'yedekleme kodları', 'tek kullanımlık şifre'] },
  // South-East Asian, African
  { src: 'kode (?:cadangan|pemulihan|keamanan|verifikasi|sekali pakai|darurat|otp|backup|autentikasi)|kod (?:sandaran|pemulihan|keselamatan|pengesahan|sekali guna|kecemasan)', samples: ['Kode cadangan', 'kode pemulihan', 'kode darurat', 'Kod sandaran'] },
  { src: 'm[ãa] (?:dự phòng|khôi phục|sao lưu|một lần|xác minh|xác thực|bảo mật|khẩn cấp)', samples: ['mã dự phòng', 'Mã khôi phục', 'mã một lần', 'mã sao lưu'] },
  { cjk: true, src: 'รหัส(?:สำรอง|กู้คืน|กู้ข้อมูล|ใช้ครั้งเดียว|ยืนยัน|ความปลอดภัย|ฉุกเฉิน)', samples: ['รหัสสำรอง', 'รหัสกู้คืน', 'รหัสใช้ครั้งเดียว'] },
  { src: '(?:msimbo wa|misimbo ya) (?:akiba|kurejesha|usalama|siri|dharura|mara moja)', samples: ['Msimbo wa akiba', 'misimbo ya kurejesha', 'msimbo wa usalama'] },
  // Cyrillic and Greek above; Hebrew, Arabic and Persian below
  { script: 'Greek', src: '(?:αντίγραφ\\p{L}*|ανάκτησης|εφεδρικοί) κωδικοί|κωδικ(?:οί|ός) (?:ανάκτησης|ασφαλείας|μίας χρήσης|μιας χρήσης|επαλήθευσης|εφεδρικοί|έκτακτης ανάγκης|αντιγράφου ασφαλείας)', samples: ['εφεδρικοί κωδικοί', 'κωδικοί ανάκτησης', 'κωδικοί μιας χρήσης', 'κωδικός ασφαλείας'] },
  { script: 'Hebrew', src: 'קוד(?:י|ים) (?:גיבוי|שחזור|חירום|אבטחה|אימות)|קודים חד[- ]?פעמיים', samples: ['קודי גיבוי', 'קודי שחזור', 'קודים חד פעמיים'] },
  { script: 'Arabic', src: '(?:رموز|أكواد|اكواد|رمز|كود) (?:ال)?(?:نسخ(?: ?ال)?احتياطي[ةه]?|احتياطي[ةه]?|استرداد|استعادة|طوارئ|أمان|أمن|مصادقة|تحقق|لمرة واحدة|للاستخدام الواحد|استخدام واحد)', samples: ['رموز الاسترداد', 'أكواد النسخ الاحتياطي', 'رمز النسخ الاحتياطية', 'رموز احتياطية', 'كود لمرة واحدة', 'رموز التحقق'] },
  { script: 'Arabic', src: '(?:کد|کدها|کدهای)[\\u200c ]?(?:پشتیبان|بازیابی|اضطراری|یکبار ?مصرف|امنیتی|تایید)', samples: ['کدهای پشتیبان', 'کدهای بازیابی', 'کد یکبار مصرف'] },
  // Indic
  { script: 'Devanagari', src: '(?:बैकअप|बैक-अप|रिकवरी|वन[- ]?टाइम|सुरक्षा|रिस्टोर) ?(?:कोड्स|कोडों|कोड|कुंजी|पासवर्ड)|ओटीपी', samples: ['बैकअप कोड', 'रिकवरी कोड', 'बैकअप कोड्स', 'वन-टाइम पासवर्ड', 'ओटीपी'] },
  { script: 'Bengali', src: '(?:ব্যাকআপ|রিকভারি|ওয়ান[- ]?টাইম|নিরাপত্তা) কোড', samples: ['ব্যাকআপ কোড', 'রিকভারি কোড', 'ওয়ান-টাইম কোড'] },
  // Chinese, Japanese, Korean
  { cjk: true, src: '(?:バックアップ用?|リカバリー|リカバリ|復旧|復元|予備|ワンタイム|二?段階認証|二要素認証|認証|セキュリティー?|緊急|使い捨て|再発行)[ \\u3000・]?(?:コード|キー|パスワード|PIN)', samples: ['バックアップコード', 'リカバリーコード', '予備コード', 'バックアップ コード', 'バックアップ・コード', 'バックアップ　コード', 'ワンタイムパスワード', '2段階認証コード'] },
  { cjk: true, src: '(?:(?:备用|備用|备份|備份|恢复|恢復|復原|一次性|验证|驗證|安全|紧急|緊急|应急|應急|救援|动态|動態|两步验证|兩步驗證|二次验证|二次驗證|多重驗證){1,2})(?:码|碼|代码|代碼|密钥|密鑰|口令)', samples: ['备用码', '恢复码', '一次性验证码', '备份码', '应急码', '恢复密钥', '兩步驗證碼'] },
  { cjk: true, src: '(?:백업용?|복구|일회용|인증|보안|비상|임시|예비|2단계 ?인증|이중 ?인증) ?(?:코드|키|비밀번호)', samples: ['백업 코드', '복구 코드', '일회용코드', '백업코드', '일회용 비밀번호'] },
];

const NOUN_SRC = `(?:${CODE_NOUNS.map(n => n.src).join('|')})`;
const KIND_SRC = `(?:${CODE_KINDS.map(k => k.src).join('|')})`;
const STANDALONE_SRC = `(?:${CODE_STANDALONE.map(k => k.src).join('|')})`;
/** "(kind )(kind )kind noun": at most three kinds, each with at most one space or hyphen after it. */
const ENGLISH_SRC = `(?:${KIND_SRC}[- ]?){1,3}${NOUN_SRC}`;

/**
 * The cue as a pattern source (needs the `iu` flags). English: not after a letter or digit of the Latin alphabet (the older rule's boundary was
 * ASCII-only, so a Chinese, Japanese, Korean or Cyrillic letter right before "backup codes" does not hide it: "我的backup codes: ..."); other
 * Latin-script and Cyrillic phrases: not after a letter of any script; Chinese, Japanese and Korean phrases: anywhere, they have no spaces.
 */
/** The phrases of one script (Latin when `script` is undefined), as one alternation. */
const phraseSrc = (script: string | undefined): string => CODE_PHRASES.filter(p => !p.cjk && p.script === script).map(p => p.src).join('|');
const SCRIPTS = [...new Set(CODE_PHRASES.filter(p => !p.cjk && p.script).map(p => p.script!))];
const CJK_SRC = CODE_PHRASES.filter(p => p.cjk).map(p => p.src).join('|');
export const CODE_CUE_SOURCE = [
  // English and the other Latin-script phrases: an ASCII letter or digit before or after means a longer word; any other script does not.
  `(?<![A-Za-z0-9])(?:${ENGLISH_SRC}|${STANDALONE_SRC}|${phraseSrc(undefined)})(?![A-Za-z])`,
  // Cyrillic, Greek, Hebrew, Arabic, Devanagari, Bengali: a letter of the same script before or after means a longer word.
  ...SCRIPTS.map(sc => `(?<![\\p{Script=${sc}}\\p{N}])(?:${phraseSrc(sc)})(?![\\p{Script=${sc}}])`),
  // Chinese, Japanese, Korean, Thai: no spaces, so anywhere.
  `(?:${CJK_SRC})`,
].map(x => `(?:${x})`).join('|');

/**
 * The cue for a rule that holds a line on the words and a colon or equals sign alone, whatever follows ("2FA backup codes: see the drawer"):
 * only the English strong kinds and only "code(s)", because "Verification code: it comes by text", "Reset code: hold the button" and
 * "Emergency code: call 911" are ordinary lines. A weak kind, another noun or another language is held when a code-shaped value follows.
 */
export const CODE_COLON_CUE_SOURCE = `(?<![A-Za-z0-9])(?:(?:${CODE_KINDS.filter(k => !k.weak).map(k => k.src).join('|')})[- ]?){1,3}codes?(?![A-Za-z])`;

const STRONG_KIND = new RegExp(`(?<![A-Za-z0-9])(?:${CODE_KINDS.filter(k => !k.weak).map(k => k.src).join('|')})`, 'iu');
const ENGLISH_CUE = new RegExp(`^${ENGLISH_SRC}$`, 'iu');
const STANDALONE_CUE = new RegExp(`^${STANDALONE_SRC}$`, 'iu');
/** An English cue made only of weak kinds ("login code", "emergency key"), or an acronym alone ("OTP", "2FA"): held only when a code follows, and not for a phone number. */
export const cueIsWeak = (cue: string): boolean => (ENGLISH_CUE.test(cue) && !STRONG_KIND.test(cue)) || STANDALONE_CUE.test(cue);
/** The bare acronym cues ("OTP", "2FA"): the only cues that were no cue at all before PER-15, so the only ones allowed to skip more (below) without loosening anything held before. */
export const cueIsBare = (cue: string): boolean => STANDALONE_CUE.test(cue);
/**
 * After a bare cue, a telephone number is not a code (PER-15 referee: "OTP sent to +91 9876543210", "OTP sent to 9876543210" and "Your OTP was sent to
 * +1 4155550134" were open before the bare cue and must stay open): a value of exactly ten digits (a mobile number) or one that follows a country code
 * ("+91 9876543210", "(+1) 4155550134", "+44 7911 123456": a plus and a country code, then nothing but digits and marks, before the value) is skipped.
 * A real code after OTP or 2FA is 4 to 8 digits or letters and digits with a hyphen, and is still held.
 * `before` is up to 24 characters of the text right before the value, not going back past the cue.
 */
export const bareSkips = (tok: string, before: string): boolean => /^\d{10}$/.test(tok) || /\+\d{1,3}[^A-Za-z]*$/.test(before);

/** The cue words anywhere in a text, with the flags it needs. A fresh object each call: a global pattern keeps its position. */
export const codeCue = (): RegExp => new RegExp(CODE_CUE_SOURCE, 'giu');

/** Every plain phrase the cue is supposed to find (English: each kind with each noun, and two kinds together; other languages: their samples). For the tests. */
export function codeCueSamples(): string[] {
  const out: string[] = [];
  for (const k of CODE_KINDS) for (const n of CODE_NOUNS) for (const ks of k.samples) for (const ns of n.samples) out.push(`${ks} ${ns}`);
  for (const a of CODE_KINDS.slice(0, 4)) for (const b of CODE_KINDS.slice(4, 8)) out.push(`${a.samples[0]} ${b.samples[0]} codes`);
  out.push('2FA backup codes', 'one-time recovery codes');
  for (const w of CODE_STANDALONE) out.push(...w.samples);
  for (const p of CODE_PHRASES) out.push(...p.samples);
  return out;
}

/**
 * One code as it is written in a list: groups joined by hyphens ("4F7K-92QX", "a1b2c-d3e4f"), eight to twelve letters and digits with
 * both, six to ten digits, or two groups of four digits ("1234 5678"). The value needs a digit: a word is not a code.
 */
export const CODE_TOKEN = /(?<![A-Za-z0-9-])(?:[A-Za-z0-9]{3,6}(?:-[A-Za-z0-9]{3,6}){1,3}|[A-Za-z0-9]{8,12}|\d{4} \d{4}|\d{6,10})(?![A-Za-z0-9-])/g;

/** Is this found token a code (a digit in it, and not a word that happens to be long)? */
export function isCodeToken(tok: string, weak = false): boolean {
  if (!/\d/.test(tok)) return false;
  // After a weak cue ("login code sent to 415-555-0134"), a telephone number is not a code.
  if (weak && /^(?:\d{3}-\d{3}-\d{4}|\d{3}-\d{4}|\d{2,3}-\d{4}-\d{4})$/.test(tok)) return false;
  // Eight to twelve letters and digits with no hyphen: random, not a word with a number on it ("1Password", "Password12").
  if (!/[-\s]/.test(tok) && /[A-Za-z]/.test(tok) && ((tok.match(/\d/g) ?? []).length < 2 || /[A-Za-z]{6,}/.test(tok))) return false;
  return true;
}
