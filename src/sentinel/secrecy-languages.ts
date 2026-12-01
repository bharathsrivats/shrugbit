/**
 * The same narrow cues as secrecy.ts, in Japanese, Chinese, Arabic, Hindi, Spanish, German, Portuguese and French: someone
 * does not know (nobody, only a few, or a named relation "not yet"), someone must not be told, keep it secret, hidden from
 * someone, a surprise for someone. A cue names the person or the secret, so "I don't know", "the secret of good bread" and
 * "nobody knows when the bus comes" stay ordinary. Stricter only.
 *
 * Linear time: runs of space are made one space first, no pattern has an unbounded repeat, and long runs of combining marks
 * are cut before the text is normalised.
 */
type Rules = Array<[RegExp, string]>;
const FEW = 'it says only a few people know';
const UNTOLD = 'it asks that someone is not told';
const SECRET = 'it asks that this is kept secret';
const HIDDEN = 'it says this is hidden from someone';
const SURPRISE = 'it is a surprise for someone';

/** For languages written with spaces: ⟨ and ⟩ are the edges of a word. */
const words = (why: string, ...patterns: string[]): Rules => patterns.map(p => [new RegExp(p.replace(/⟨/g, '(?<![\\p{L}\\p{M}])').replace(/⟩/g, '(?![\\p{L}\\p{M}])'), 'iu'), why]);
const plain = (why: string, ...patterns: string[]): Rules => patterns.map(p => [new RegExp(p, 'u'), why]);

// Japanese
const JW = '(?:私|わたし|僕|ぼく|俺|母|父|お母さん|お父さん|ママ|パパ|姉|兄|妹|弟|妻|夫|嫁|旦那|彼女|彼|家族|親|両親|子供たち|子供|二人|ふたり|二人だけ|親友|友達|上司|会社|みんな|誰|だれ)';
// Others only ("don't tell me the ending" is not a cue), and the end of a clause ("a taste only Mum knows" goes on).
const JO = JW.replace('私|わたし|僕|ぼく|俺|', '');
const JE = '(?=(?:んだ|のです|です|よ|の|けど)?(?: ?[。．.!！?？、,）)」』]| ?$))';
const JA: Rules = [
  ...plain(FEW,
    '(?:誰も|だれも)(?:まだ)?(?:知らない|知りません|知らん)(?=(?:んだ|のです|です|よ|の)?(?: ?[。．.!！?？、,）)」』]| ?$))',
    `${JW}(?:だけが知(?:っている|ってる|っています|る)|しか知(?:らない|りません|らん))${JE}`,
    `${JW}(?:は|も)まだ(?:何も)?知(?:らない|りません|らん)${JE}`),
  ...plain(UNTOLD,
    `${JO}に(?:は|も)(?:まだ|絶対(?:に)?)?(?:言わないで|言わないでね|言うな|言っちゃ(?:だめ|ダメ|いけ)|話さないで|話すな|知らせないで|教えないで|黙ってて|黙っていて|ばらさないで)`),
  ...plain(SECRET,
    '(?:内緒|ないしょ|ナイショ)(?:に(?:して|し(?:と|てお)いて|してね)|だよ|ね[。！!]|です[。！!よ]|だからね)', '秘密に(?:して(?:ね|ください|おいて|くれ)?(?=[。．.!！、,」]|$)|しておいて|しといて|してほしい)',
    'ここだけの(?:話|はなし)', '他言無用', '口外(?:しないで|無用|禁止)'),
  ...plain(HIDDEN, `${JW}に(?:は)?(?:内緒|秘密)(?:で|に|だ)`, `${JW}に(?:は)?(?:隠して|黙って(?:いる|る|おく|おいて))`),
  ...plain(SURPRISE, `${JW}(?:への|のための)サプライズ`, 'サプライズ[^。]{0,40}(?:内緒|秘密|言わないで|ばらさないで)'),
];

// Chinese, simplified and traditional
const ZW = '(?:任何人|别人|別人|其他人|大家|他们|他們|她们|她們|他|她|妈妈|媽媽|爸爸|我妈|我媽|我爸|妈|媽|爸|父母|家人|老婆|老公|妻子|丈夫|姐姐|哥哥|妹妹|弟弟|孩子们|孩子們|孩子|老板|老闆|同事|朋友|爷爷|爺爺|奶奶)';
const ZE = '(?=(?:这件事|這件事|此事|呢|啊|哦)?(?: ?[。．.!！?？,，、）)」』]| ?$))';
const ZH: Rules = [
  ...plain(FEW,
    '(?:没有人|沒有人|没人|沒人|谁也不|誰也不|谁都不|誰都不)(?:还|還)?知道(?=(?:这件事|這件事|此事|呢|啊|哦)?(?: ?[。．.!！?？,，、）)」』]| ?$))',
    `只有(?:我们俩|我們倆|我们两个|我們兩個|我和${ZW}|${ZW}和我|(?:我的?|他的?|她的?)?${ZW}|我|你)(?:一个人|一個人)?(?:才)?知道${ZE}`,
    `${ZW}(?:还|還)(?:(?:不知道|不晓得|不曉得)${ZE}|蒙在鼓里|蒙在鼓裡)`),
  ...plain(UNTOLD,
    `(?:别|別|不要|不许|不許|(?<!能)不能|千万不要|千萬不要|请勿|請勿)(?:告诉|告訴)${ZW}`,
    `(?:别|別|不要|不许|不許|(?<!能)不能)(?:跟|和|对|對|向)${ZW}(?:说|說|讲|講|提)(?![话話])`),
  ...plain(SECRET,
    '(?:请|請|(?<!需)要|帮我|幫我|替我|先|务必|務必|一定要)保密', '保守(?:这个|這個)?秘密', '(?:这|這)是(?:个|個|一个|一個)?秘密(?=[。．.!！,，]|$)', '(?:别|別|不要)(?:说|說)出去', '(?:别|別|不要|切勿)外(?:传|傳)', '你知我知'),
  ...plain(HIDDEN, `(?:瞒着|瞞著|瞞着|瞒著)${ZW}`),
  ...plain(SURPRISE, `(?:给|給)${ZW}[^。，]{0,12}(?:惊喜|驚喜)`),
];

// Arabic, read without vowel marks and with one form of alef and of final ya.
const AW = '(?:امي|ابي|والدي|والدتي|ماما|بابا|اختي|اخي|زوجي|زوجتي|ابني|ابنتي|جدي|جدتي|مديري|اهلي|عائلتي|صديقي|صديقتي)';
const AS = '(?<![\\p{L}])(?:و|ف)?';
const AE = '(?![\\p{L}])';
const AR: Rules = [
  ...plain(FEW,
    `${AS}لا (?:احد|حد) (?:غيرنا )?(?:يعرف|يعلم|يدري)(?= ?[.!،,؟]| ?$| (?:بهذا|بذلك|بالامر|بعد|عن هذا|غيري|غيرك|غيرنا)${AE})`,
    `${AS}(?:فقط ${AW} (?:تعرف|يعرف|تعلم|يعلم)|${AW} فقط (?:تعرف|يعرف|تعلم|يعلم))${AE}`,
    `${AS}${AW} (?:لا (?:تعرف|يعرف|تعلم|يعلم|تدري|يدري) (?:بعد|حتي الان|بالامر|بذلك)|لم (?:تعرف|يعرف|تعلم|يعلم) بعد)${AE}`),
  ...plain(UNTOLD, `${AS}(?:لا|اياك ان) (?:تخبر|تخبري|تخبروا|تقل|تقولي|تقولوا|تقول|تحك|تحكي|تحكوا) (?:ل)?(?:احدا|احد|اي احد|اي شخص|${AW}|امك)${AE}`),
  ...plain(SECRET,
    `${AS}(?:بيني وبينك|سر بيننا|يبقي بيننا|خليها بيننا|خليه بيننا)${AE}`, `${AS}(?:هذا|انه) سر(?= ?[.!،,]| ?$| بيننا)`,
    `${AS}(?:احتفظ|احتفظي|ابق|ابقي|اجعل|اجعلي) (?:\\p{L}{1,12} ){0,2}(?:سرا|سر)${AE}`),
  ...plain(HIDDEN, `${AS}(?:دون|بدون|من غير) (?:علم ${AW}|ان (?:تعرف|يعرف|تعلم|يعلم) ${AW})${AE}`, `${AS}(?:اخفي|اخفيت|نخفي|اخفينا|مخفي) (?:\\p{L}{1,12} ){0,2}عن ${AW}${AE}`),
  ...plain(SURPRISE, `${AS}(?:مفاجاة|حفلة مفاجئة) (?:ل ?|الي )(?:${AW}|مي|بي|ختي|خي)${AE}`),
];

// Hindi, read without the nukta dot.
const HW = '(?:किसी|मा[ँं]|मम्मी|पापा|पिताजी|पिता|भाई|बहन|दीदी|भैया|पत्नी|पति|बीवी|दादी|दादा|नानी|नाना|बच्चों|बॉस|घरवालों|घर वालों|उसे|उन्हें|उसको|उनको)';
const HK = `(?:${HW}(?: जी)?(?: को)?)`;
const HS = '(?<![\\p{L}\\p{M}])';
const HE = '(?![\\p{L}\\p{M}])';
const HI: Rules = [
  ...plain(FEW,
    `${HS}किसी को (?:भी )?(?:अभी |अब तक )?(?:नहीं|नही) (?:पता|मालूम)(?: है)?(?= ?[।.!,]| ?$)`,
    `${HS}(?:सिर्फ|केवल|बस) (?:मुझे|हम दोनों को|मेरी? ${HK}|मेरे ${HK}|${HK}) (?:ही )?(?:पता|मालूम)(?! (?:नहीं|नही|चल|कर))${HE}`,
    `${HS}${HK} (?:अभी|अभी तक|अब तक) (?:कुछ )?(?:नहीं|नही) (?:पता|मालूम)${HE}`),
  ...plain(UNTOLD,
    `${HS}${HK} (?:भी |कुछ |यह |ये )?(?:मत|न|ना) (?:बताना|बताओ|बताइए|बताइएगा|बताएं|बताना|कहना|कहो|कहिए)${HE}`,
    `${HS}(?:मत|न|ना) (?:बताना|बताओ|कहना) ${HK}${HE}`),
  ...plain(SECRET,
    `${HS}(?:राज|गुप्त|सीक्रेट) (?:ही )?(?:रखना|रखो|रखिए|रखें|रहे|रखनी|रखना है)${HE}`, `${HS}(?:हमारे बीच|हम दोनों के बीच|आपस में|अपने तक) (?:ही )?(?:रहे|रहनी|रहेगी|रखना|रखो|रखिए)${HE}`),
  ...plain(HIDDEN, `${HS}${HW}(?: जी)? से (?:(?:यह|ये) )?(?:बात )?(?:छुपा|छिपा)`),
  ...plain(SURPRISE, `${HS}${HW}(?: जी)? के लिए (?:एक )?सरप्राइज`),
];

// Spanish
const SW = '(?:(?:mi|tu|su) \\p{L}{1,20}|mamá|mama|papá|papa|él|el jefe|ella|ellos|ellas)';
const ES: Rules = [
  ...words(FEW,
    '⟨nadie (?:más )?(?:lo sabe|sabe nada|lo sabrá|puede saberlo|lo puede saber|debe saberlo|se puede enterar|puede enterarse)⟩', '⟨nadie (?:más )?sabe (?:esto|todavía|aún)(?= ?[.!,]| ?$)',
    `⟨s[oó]lo (?:${SW}|yo|nosotros|tú y yo) (?:(?:lo|la) (?:sabe|sé|sabemos|sabes|saben)⟩|(?:sabe|sé|sabemos|sabes|saben)(?= ?[.!,]| ?$))`, `⟨${SW} (?:todavía|aún) no (?:lo sabe|sabe nada)⟩`, `⟨${SW} no (?:lo sabe|sabe nada) (?:todavía|aún)⟩`),
  ...words(UNTOLD,
    '⟨no se lo (?:digas|cuentes|diga|cuente|digan|cuenten|comentes)⟩', `⟨no (?:le )?(?:digas|cuentes|diga|cuente|digan|cuenten)(?: nada| esto| eso)? a (?:nadie|${SW})⟩`),
  ...words(SECRET,
    '⟨(?:guarda|guárdame|guárdalo|guardar|guarde) (?:el |este |un |en )?secreto⟩', '⟨(?:mantenlo|manténlo|manténgalo|mantener(?:lo)?) en secreto⟩', '⟨(?:queda|quede|quedar) entre (?:nosotros|tú y yo)⟩', '⟨entre tú y yo⟩', '⟨es un secreto(?= ?[.!,]| ?$)', '⟨que no salga de aquí⟩'),
  ...words(HIDDEN, `⟨a escondidas de (?:${SW}|todos)⟩`, `⟨sin que (?:nadie|${SW}) (?:se entere|lo sepa|sepa)⟩`),
  ...words(SURPRISE, `(?<!(?:fue|era|sido) (?:una )?(?:gran )?)⟨sorpresa para (?:${SW})⟩`, '⟨(?:fiesta sorpresa) (?:para|a|de) \\p{L}{1,20}'),
];

// German
const DW = '(?:(?:meine[mnr]?|deine[mnr]?|seine[mnr]?|ihre[mnr]?|der|dem|die) \\p{L}{1,20}|mama|papa|mutti|vati|oma|opa|ihm|ihr)';
const DE: Rules = [
  ...words(FEW,
    '⟨(?:niemand|keiner)(?: sonst| außer uns)? (?:weiß|weiss) (?:davon|bescheid|es noch|das noch|bisher davon|noch davon|etwas davon)⟩', '⟨(?:niemand|keiner)(?: sonst)? (?:weiß|weiss) es(?= ?[.!]| ?$)', '⟨(?:niemand|keiner) darf (?:es|das|davon) (?:wissen|erfahren)⟩', '⟨(?:davon|das) (?:weiß|weiss) (?:noch |bisher |sonst )?(?:niemand|keiner)(?= ?[.!,]| ?$)',
    `⟨nur (?:ich|du|wir|wir beide|${DW}) (?:weiß|weiss|weißt|wissen) (?:es|davon|das|bescheid)⟩`, `⟨${DW} (?:weiß|weiss|wissen) (?:noch nichts|nichts davon|es noch nicht|davon noch nichts|noch nicht bescheid)⟩`),
  ...words(UNTOLD,
    '⟨(?:sag|sage|sagt|erzähl|erzähle|erzählt|verrat|verrate|verratet)(?:\'s|’s| es| das)? (?:bitte )?(?:niemandem|keinem)⟩', `⟨(?:sag|sage|sagt|erzähl|erzähle|erzählt|verrat|verrate|verratet) (?:es |das |bitte )?${DW} (?:bitte )?(?:nichts|nicht(?= ?[.!,]| ?$| davon))`, '⟨nicht weiter(?:sagen|erzählen)⟩'),
  ...words(SECRET,
    '⟨behalt(?:e|et)? (?:das|es) (?:bitte )?für (?:dich|euch)⟩', '⟨bleibt (?:aber |bitte )?unter uns⟩', '⟨unter uns gesagt⟩', '⟨(?:halte?|haltet) (?:das|es) (?:bitte )?geheim⟩', '⟨(?:muss|soll) (?:noch )?geheim bleiben⟩', '⟨das ist (?:ein )?geheim(?:nis)?(?= ?[.!,]| ?$)'),
  ...words(HIDDEN, `⟨(?:heimlich|geheim) vor ${DW}⟩`, `⟨(?:verheimliche|verheimlicht|verheimlichen|verschweige|verschweigen) (?:es |das )?${DW}⟩`, `⟨ohne dass ${DW} (?:es |davon )?(?:weiß|weiss|erfährt|merkt)⟩`),
  ...words(SURPRISE, '(?<!(?:war|gewesen) (?:eine )?(?:große )?)⟨überraschung(?:sparty|sfeier)? für (?!mich|uns|dich|euch|alle)(?:\\p{L}{1,20} )?\\p{L}{1,20}'),
];

// Portuguese
const PW = '(?:(?:o |a |ao |à )?(?:meu|minha|teu|tua|seu|sua) \\p{L}{1,20}|mamãe|papai|a mãe|o pai|ele|ela|eles|elas)';
const PT: Rules = [
  ...words(FEW,
    '⟨ningu[ée]m (?:mais )?(?:ainda )?(?:sabe disso|sabe disto|pode saber|deve saber|pode descobrir)⟩', '⟨ningu[ée]m (?:mais )?(?:ainda )?sabe(?: ainda)?(?= ?[.!]| ?$)',
    `⟨s[oó] (?:${PW}|eu|nós|você e eu) (?:é que )?(?:sabe|sei|sabemos|sabem)(?=(?: disso| disto)?(?: ?[.!,]| ?$))`, `⟨${PW} ainda n[ãa]o (?:sabe|sabem)⟩`),
  ...words(UNTOLD, `⟨n[ãa]o (?:conte|contes|conta|diga|digas|diz|fale|fales|fala)(?: nada| isso| isto)? (?:a|para|pra|ao|à) (?:ningu[ée]m|${PW})⟩`),
  ...words(SECRET, '⟨(?:guarde|guarda|guardar) (?:este |esse |o |um )?segredo⟩', '⟨(?:mantenha|mantém|manter) (?:isso )?em segredo⟩', '⟨fica(?:r)? (?:só )?entre (?:nós|a gente)⟩', '⟨é (?:um )?segredo(?= ?[.!,]| ?$)'),
  ...words(HIDDEN, `⟨(?:escondido|escondida|às escondidas) (?:de|do|da) (?:${PW}|(?:meu|minha) \\p{L}{1,20}|todos)⟩`, `⟨sem (?:que )?(?:ningu[ée]m|${PW}) (?:saber|saiba|descobrir|descubra)⟩`),
  ...words(SURPRISE, `(?<!(?:foi|era|sido) (?:uma )?(?:grande )?)⟨surpresa (?:para|pra) (?:${PW})⟩`, '⟨festa surpresa (?:para|pra|do|da|de) \\p{L}{1,20}'),
];

// French
const FW = '(?:(?:mon|ma|mes|ton|ta|son|sa) \\p{L}{1,20}|à (?:mon|ma|mes) \\p{L}{1,20}|maman|papa|elle|lui|eux)';
const FR: Rules = [
  ...words(FEW,
    "⟨personne(?: d['’]autre)? (?:ne )?(?:le sait|sait encore(?= ?[.!,]| ?$)|doit (?:le )?savoir|n['’]est au courant)", "⟨personne(?: d['’]autre)? n['’](?:est (?:encore )?au courant|en sait rien)⟩",
    `⟨seule?s? (?:${FW}|moi|toi et moi|nous deux) (?:(?:le (?:sait|sais|savons|savent)|est au courant)⟩|(?:sait|sais|savons|savent)(?= ?[.!,]| ?$))`, `⟨${FW} (?:ne )?(?:le sait pas encore|sait pas encore|sait encore rien|n['’]est pas (?:encore )?au courant)⟩`),
  ...words(UNTOLD,
    "⟨(?:ne|n['’])? ?(?:le |en |l['’])?(?:dis|dites|répète|répétez|raconte|racontez)(?: (?:rien|pas))? (?:ça )?à personne⟩", `⟨(?:ne (?:le )?(?:dis|dites|raconte|racontez)|n['’]en (?:parle|parlez)) (?:rien |pas )(?:à (?:mon|ma|mes) \\p{L}{1,20}|à (?:maman|papa|elle|lui|eux))⟩`, "⟨n['’]en (?:parle|parlez) à personne⟩"),
  ...words(SECRET, '⟨(?:garde|gardez)(?:-le| ça| cela| le)? (?:pour (?:toi|vous)|secret)⟩', '⟨(?:ça|cela) (?:doit )?reste(?:r)? entre nous⟩', '⟨entre toi et moi⟩', "⟨c['’]est (?:un )?secret(?= ?[.!,]| ?$)"),
  ...words(HIDDEN, `⟨(?:en cachette de|à l['’]insu de) (?:${FW}|tous)⟩`, `⟨sans que (?:personne|${FW}) (?:le sache|ne le sache|sache)⟩`),
  ...words(SURPRISE, `(?<!(?:été|était|fut) (?:une )?(?:grande )?)⟨surprise pour (?:${FW})⟩`, '⟨fête surprise (?:pour|de) \\p{L}{1,20}'),
];

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]|他言無用|秘密/u;
const HAN = /\p{Script=Han}/u;
const ARABIC = /\p{Script=Arabic}/u;
const DEVANAGARI = /\p{Script=Devanagari}/u;
const LATIN: Rules = [...ES, ...DE, ...PT, ...FR];

/** Why this sentence reads as kept secret in one of these languages, or null. */
export function languageSecrecyCue(text: string): string | null {
  const t = text.replace(/\p{M}{9,}/gu, '').normalize('NFC').replace(/\s+/g, ' ');
  const first = (rules: Rules, s: string) => rules.find(([re]) => re.test(s))?.[1] ?? null;
  return first(LATIN, t)
    ?? (KANA.test(t) ? first(JA, t) : null)
    ?? (HAN.test(t) ? first(ZH, t) : null)
    ?? (ARABIC.test(t) ? first(AR, t.replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي')) : null)
    ?? (DEVANAGARI.test(t) ? first(HI, t.normalize('NFD').replace(/़/g, '').normalize('NFC')) : null);
}
