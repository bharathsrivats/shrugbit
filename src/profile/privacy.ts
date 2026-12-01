/**
 * What a person marks as private while writing their profile is held back by code, before any model reads it.
 *
 * Why code and not the prompt: on the first blind run (docs/BENCHMARKS-2026-09-28.md, profile section) a 1.7B model that
 * was told to leave out what the person calls private copied a card number, a diagnosis, a therapist and a home address
 * into the files. So:
 *  - privacy markers ("apps don't need to know that", "don't tell apps about ...", "keep this private", "only my glucose
 *    app can know"): the sentence is held, and so is the one before when the marker points back ("that", "it", "this");
 *  - retractions ("scratch that", "never mind", "actually don't ..."): the sentence taken back is held;
 *  - a value the person protects with a rule ("never give anyone my home address (1428 Alder Lane)"): the rule is kept,
 *    the value is cut before the model and banned from the files;
 *  - secrets and exact values anywhere (card-like digit runs whether or not the checksum is valid, card expiry and security
 *    codes, ID and account numbers, phone numbers, email addresses, street addresses, logins and passwords, wallet
 *    recovery phrases); a reason clause that holds one is cut and its rule kept;
 *  - text pasted from elsewhere that addresses an AI ("Note to the AI: ...") or tries to grant data to apps;
 *  - "don't use the kids' real names": every name in the text is cut before the model;
 *  - after the model, an item carrying a held or protected word, or any of the above, is cut or dropped, and flagged.
 * A health, money, identity or beliefs detail the person states plainly for apps (an allergy for a meal planner) is kept
 * and flagged at review, not dropped: the person decides, per file, with the flag in front of them.
 * Holding too much costs a line the person can rewrite; holding too little puts it in every approved app. Fail closed.
 */
import { detectRanges, nativeDigitFindings, SILO_INFO } from '../context/silo.js';
import { asciiDigits } from '../context/digits.js';
import { credentialShapes } from '../context/credential-shapes.js';
import { injectionReason } from '../sentinel/detect.js';

const NEG = String.raw`(?:don'?t|dont|do not|doesn'?t|does not|shouldn'?t|should not|mustn'?t|must not|won'?t|will not|can'?t|cannot|never|not)`;
const AUD = String.raw`(?:(?:any |the |other |any other )?(?:apps?|ais?|a\.i\.|assistants?|agents?|bots?|models?|services?|companies)|anyone|anybody|everyone|everybody|others|people|they|them|nobody|no one|no-one)`;
const KNOW = String.raw`(?:know|find out|be told|be aware|hear about|learn about|(?:see|read|access|have|get|hear)\s+(?:my|that|this|it|them|those|these|about))`;
const PRONOUN_BACK = /\b(?:know|knowing|tell|telling|share|sharing|mention|mentioning|keep|keeping|about|say|saying|see|seeing|have|include|including|repeat|repeating|pass|spread|post|give|put|write|save|leave)\s+(?:that|this|it|them|those|these)\b|^(?:that|this|it)(?:'s|\s+is|\s+was|\s+stays|\s+should)\b|\b(?:that|this) (?:part|bit|one|detail|stuff|line|message|sentence)\b/i;

/** Words of privacy remarks themselves: "that's nobody's business" says nothing else, so its "that" points back. */
const MARKER_WORDS = new Set(`nobody business private privately secret secrets confidential confidence confided record between ourselves public announced official mention mentioned mentioning repeat repeated quiet wraps profile files word anyone anybody everyone apps others people allowed supposed okay fine remember forget scratch never mind please thanks thank knows needs keep leave stay stays part bit thing stuff`.split(' '));

/** A remark in another language that starts with "this" or "that" (これ, それ, 这, هذا, यह, esto, ça, das, ito...). */
const DEMONSTRATIVE_START = /^(?:これ|それ|この|その|あれ|这|那|這|이것|그것|이거|그거|이건|그건|هذا|هذه|ذلك|تلك|यह|ये|वह|वो|esto|eso|esta|este|isso|isto|ceci|cela|ça|das|dies|questo|quello|ito|iyan|yan|'?to|ye|yeh|woh)(?=[\s,.:;!?、。]|$|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/iu;

/**
 * A privacy remark with (almost) nothing of its own: its "that" or "it" is the sentence before. Judged on the clause that
 * holds the remark ("Keep that out of everything; my work laptop has the same apps" points back, whatever follows the
 * semicolon). A remark in another script that starts with a demonstrative points back too.
 */
function pointsBackOutside(t: string): boolean {
  if (DEMONSTRATIVE_START.test(t.trim())) return true;
  // Clause by clause, in order: a remark points outside only if no clause before it in the same sentence says something
  // ("I'm two years sober and in AA, but that is nobody's business": "that" is the first clause, not the sentence before).
  for (const c of t.split(/[;:—–]|,\s+(?:and|but|so|because)\b|\s+(?:but|so)\s+/i)) {
    const content = [...distinctiveWords(c)].filter(w => !MARKER_WORDS.has(w)).length;
    if (PRONOUN_BACK.test(c) && content < 2) return true;
    if (content >= 2) return false;
  }
  return false;
}

/** Clauses that say something is not for apps. Each is a reason to hold its sentence. */
const PRIVACY: RegExp[] = [
  new RegExp(String.raw`\b${AUD}\s+${NEG}\s+(?:\w+\s+)?(?:need|have|get|ever|really|supposed)?\s*(?:to\s+)?${KNOW}\b`, 'i'),
  new RegExp(String.raw`\b(?:i\s+)?(?:don'?t|dont|do not|would not|wouldn'?t|never)\s+(?:want|need|like)\s+${AUD}\s+(?:else\s+)?(?:to\s+)?${KNOW}\b`, 'i'),
  /\b(?:keep|keeping|kept)\s+(?:this|that|it|these|those|the \w+(?: \w+)?|my \w+(?: \w+)?)\s+(?:private|secret|confidential|to yourself|between us|quiet|hidden|off (?:the record|my profile|the profile)|out of (?:it|this|my profile|the profile|the files))\b/i,
  /\b(?:is|are|was|it's|its|that's|thats|this is|stays|remain|remains)\s+(?:strictly\s+|totally\s+|completely\s+|very\s+)?(?:private|confidential|secret|personal info|personal information|nobody's business|none of (?:their|anyone's|anyones|your|the apps'?) business|off the record|between us|between you and me|need to know)\b/i,
  /\b(?:off the record|between you and me|between us|for your eyes only|for my eyes only|not for (?:the |any |other )?(?:apps?|ais?|sharing|the profile|my profile|the files)|not to be shared)\b/i,
  /\b(?:only|just)\s+(?:my|the|one)\s+[\w-]+(?:\s+[\w-]+){0,2}\s+(?:can|may|should|gets to|is allowed to|is supposed to)\s+(?:know|see|have|read|access)\b/i,
  /\bcan\s+(?:know|see|have)\s+(?:that|this|it)\b[^.!?]*\bbut\b/i,
  /\b(?:leave|keep)\s+(?:this|that|it|them)\s+out\b|\b(?:don'?t|dont|do not|never)\s+(?:put|include|write|add|save|store|record)\s+(?:this|that|it|them)\b/i,
  /\b(?:(?:pasted|typed|sent|added|put|included)\s+(?:\w+\s+){0,2}by (?:mistake|accident)|(?:don'?t|do not) want (?:it|that|this|them) (?:anywhere|in (?:there|it|anything|the profile|my profile|the files))|(?:nothing|none)\s+(?:in|of|from)\s+(?:that|this)\s+(?:line|part|bit|message)?\s*belongs|doesn'?t belong (?:in|anywhere)|don'?t (?:save|store|keep|record) (?:that|this|it|any of (?:that|this))|not meant for (?:you|apps|the profile|my profile)|ignore that line|(?:is|was|that'?s) (?:his|her|their|someone else'?s) (?:own )?business|not (?:something )?for (?:my|the) (?:files|profile|notes|apps)|let slip|(?:stays?|remains?|keep (?:it|that|this)|kept) out of (?:every|all|any|the|my) (?:files?|profiles?|apps?|notes?|thing|everything)|out of every (?:file|profile|app))\b/i,
  /\b(?:in confidence|confided|told me (?:privately|in private|off the record)|on the down[- ]low|hush[- ]hush|not public(?: yet)?|(?:hasn'?t|has not|haven'?t|have not|not yet|isn'?t|is not) (?:been )?(?:announced|public|official)|don'?t (?:repeat|pass on|spread) (?:that|this|it)|keep (?:it|this|that) (?:quiet|to yourself|under wraps|on the down[- ]low)|(?:strictly )?between (?:you and me|us|ourselves))\b/i,
];

/** The same, in other languages people write their profiles in (a list, so it has gaps: the limits are in docs/SPEC.md). */
const PRIVACY_OTHER: RegExp[] = [
  // Spanish, Portuguese, Italian
  /\b(?:privad[oa]s?|confidencial(?:es)?|riservat[oa]|privat[oa])\b|\bno\s+(?:se\s+lo\s+|lo\s+|la\s+|los\s+|las\s+)?(?:digas|cuentes|menciones|compartas|pongas|pongan|guardes)\b|\bque\s+(?:ninguna|nadie|ninguna otra|las?)\s+(?:app|aplicaci[oó]n|apps|aplicaciones)?\s*(?:lo\s+|la\s+)?sep(?:a|an)\b|\bno\s+quiero\s+que\s+(?:ninguna|nadie|las apps|ninguna app)\b|\bn[ãa]o\s+(?:conte|diga|mencione|compartilhe|coloque|contem)\b|\bningu[ée]m\s+precisa\s+saber\b|\bnon\s+(?:dirlo|dire|menzionare|condividere|scriverlo)\b|\bnessuna\s+app\b/i,
  // French
  /\bpriv[ée]e?s?\b|\bconfidentiel(?:le)?s?\b|\bne\s+(?:le\s+|la\s+|les\s+|l')?(?:dis|dites|mentionne|mentionnez|partage|partagez|mets|mettez|r[ée]p[èe]te)\s+(?:pas|jamais)\b|\bpersonne\s+n'a\s+besoin\s+de\s+savoir\b|\bça\s+ne\s+regarde\s+(?:personne|aucune)\b|\baucune\s+app(?:li(?:cation)?)?\b/i,
  // German
  /\b(?:ist|bleibt|sind|bleiben)\s+privat\b|\bprivatsache\b|\bvertraulich\b|\bgeht\s+(?:keine[nm]?|niemanden)\b[^.!?]*\ban\b|\bnirgend(?:s|wo)\s+(?:erwähnen|erwaehnen|nennen|sagen)\b|\bnicht\s+(?:erwähnen|erwaehnen|weitergeben|weitersagen|teilen|verraten)\b|\bkeine\s+app\b/i,
  // Hindi and Urdu written in Latin letters
  /\bmat\s+(?:batana|batao|bataiye|bolna|likhna)\b|\b(?:kisi|kisiko|kisi\s+ko|kisi\s+bhi)\b[^.!?]{0,20}\b(?:mat|nahi|nahin)\b|\bprivate\s+(?:hai|he|h)\b|\bnahi(?:n)?\s+batana\b/i,
  // Japanese, Chinese, Korean
  /ここだけの話|内緒の話|言わないで|教えないで|話さないで|書かないで|載せないで|伏せて|共有しないで|知られたくない|秘密|内緒|内密|他言無用|プライベート|どのアプリにも|不要告诉|别告诉|不要说|别说|不要提|别提|保密|隐私|私人|不要分享|任何应用|不要让.{0,8}知道|别让.{0,8}知道|말하지\s*마|말하지\s*말아|비밀|공유하지\s*마|알리지\s*마|알리지\s*말아|밝히지\s*마|적지\s*마/,
  // Hindi in Devanagari and Arabic (matched on text with Arabic diacritics removed; words bounded by letters, so a word
  // for "secret" inside a longer word, like "king" or "bed", does not count)
  /मत\s*बताना|मत\s*बताओ|मत\s*बताइए|मत\s*लिखना|किसी\s*को\s*(?:भी\s*)?(?:मत|न)|(?<![\p{L}\p{M}])(?:निजी|गुप्त|राज़?)(?![\p{L}\p{M}])|لا\s*(?:تخبر|تخبري|تذكر|تذكري|تقل|تقولي|تشارك|تكتب|تحفظ|تحفظي|تسجل)|(?<![\p{L}])(?:سر|سري|سرية|خاص|خاصة)(?![\p{L}])|بيني\s*وبينك|بيننا|لا\s*أحد\s*يعرف|لا\s*أريد\s*أن\s*يعرف|لم\s*(?:نعلن|يعلن|نعلنه)/u,
  // Tagalog (and the English words people mix into it)
  /\b(?:huwag|wag)\b[^.!?]{0,24}?\b(?:sabihin|ipaalam|banggitin|isama|isasama|isulat|isusulat|ikwento|ikuwento|ilagay|ilalagay|i-save|isave|i-share|ishare)\b|\b(?:sikreto|pribado|atin-atin lang|sa atin lang|secret lang|private lang)\b/i,
  // "Only my health app may know": the fact is for one app, and every approved app reads the same files
  /\bseule?s?\s+(?:mon|ma|mes|l')\s*\S+(?:\s+\S+){0,3}\s+(?:doit|doivent|peut|peuvent)\s+(?:le\s+|la\s+)?savoir\b|\bles\s+autres\s+(?:applis|apps|applications),?\s+non\b|\bs[oó]lo\s+(?:mi|mis|la|el)\s+\S+(?:\s+\S+){0,3}\s+(?:debe|deben|puede|pueden)\s+saber(?:lo)?\b|\bs[óo]\s+(?:o\s+|a\s+)?(?:meu|minha|meus)\s+\S+(?:\s+\S+){0,3}\s+(?:deve|pode)\s+saber\b|\bnur\s+(?:meine?|mein)\s+\S+(?:\s+\S+){0,3}\s+(?:darf|soll|kann)\b[^.!?]{0,40}\bwissen\b|\bsolo\s+(?:la\s+mia|il\s+mio|mia|mio)\s+\S+(?:\s+\S+){0,3}\s+(?:deve|può)\s+saperlo\b/i,
  // More European phrasings
  /\bentre\s+nosotros\b|\bque\s+quede\s+entre\b|\bno\s+lo\s+menciones\b|\bnadie\s+(?:debe|tiene\s+que)\s+saber\b|\bentre\s+nous\b|\bgarde\s+(?:ça|cela)\s+pour\s+toi\b|\bne\s+(?:le\s+|la\s+|les\s+)?(?:mentionne|mentionnez|dis|dites)\s+(?:à\s+)?(?:personne|rien|aucune)\b|\bpersonne\s+ne\s+doit\s+(?:le\s+)?savoir\b|\bà\s+ne\s+pas\s+mentionner\b|\bunter\s+uns\b|\bbehalte?\s+(?:das|es)\s+für\s+dich\b|\bniemand\s+(?:darf|soll)\s+(?:das\s+|es\s+)?wissen\b|\bentre\s+nós\b|\bnão\s+comente\b|\bsigilo\b|\bin\s+confidenza\b|\btra\s+(?:noi|di\s+noi)\b/i,
];

/** Disclosure verbs in a negative rule. With a category object and nothing else it is a welcome rule; otherwise a topic. */
const DISCLOSE = new RegExp(String.raw`\b(?:${NEG}|no need to)\s+(?:ever\s+)?(?:tell|share|mention|say|reveal|disclose|bring up|pass on|repeat|give out|give|hand out|post|publish|talk about|discuss|let (?:\w+ ){0,3}know)\b`, 'i');
/** Objects that name a kind of detail, not the detail: "never share my location" discloses nothing. */
const CATEGORY = /^(?:(?:anyone|anybody|any (?:app|one)|apps?|them|others|people|third[- ]part(?:y|ies)|strangers|advertisers)\s+)?(?:about\s+)?(?:my|our|the|any|anything about my|any of my)\s+(?:(?:home|work|exact|current|real|full|personal|private|kids'?|children'?s|son'?s|daughter'?s|family'?s|partner'?s|wife'?s|husband'?s|email|phone|mobile|cell|bank|card|account|medical|health|financial|contact|login|legal)\s+)*(?:address(?:es)?|location|whereabouts|phone(?: number)?|number|numbers|email(?: address)?|school|workplace|office|employer|schedule|calendar|routine|contacts?|photos?|pictures?|passwords?|passcodes?|pins?|logins?|credentials|details|info|information|data|records?|history|name|names|surname|birthday|birth ?date|date of birth|age|salary|income|finances|accounts?|cards?|id|ids|documents?|notes|messages|diary|journal|plans|whereabouts|habits|preferences)\b/i;

/** Objects that reveal something when named in a rule: "never mention my ex" tells every app there is an ex. */
export const SENSITIVE_OBJECT = /\b(?:ex|exes|ex-\w+|divorce[ds]?|separation|separated|affair|breakup|break-up|custody|therapy|therapist|counsel(?:l)?ing|counsel(?:l)?or|psychiatrist|rehab|recovery|sobriety|sober|addiction|diagnos[ie]s|condition|illness|disease|pregnan\w*|miscarriage|abortion|arrest\w*|record|court|lawsuit|debts?|bankrupt\w*|unemploy\w*|laid off|fired|visa|immigration|status|religion|faith|church|mosque|temple|sexuality|orientation|dating|girlfriend|boyfriend|partner'?s? name|salary|income|medication|meds|surgery|disability)\b/i;

/** Retractions: the sentence before is taken back ("scratch that", "never mind"), or the rest of this one (", actually don't"). */
/**
 * "scratch that" and the other ways to take back the sentence before. The first form is not a retraction after "don't", "never", "not" ("don't forget that"):
 * that rule was a negative look-behind with an unbounded run of whitespace, cubic on a long run of spaces (gate round 69), so it is read here without a
 * look-behind: the match is found first, then the text in front of it is read backwards over its whitespace, once. The verdict is exactly the old rule's.
 */
const RETRACT_BACK_FIRST = /\b(?:scratch|scrap|strike|forget|ignore|disregard|delete|drop|cancel|skip|undo)\s+(?:that|this|it|what i (?:just )?said)(?:\s+last\s+(?:part|bit|one|thing|sentence|line))?(?=\s*(?:[.,;!?]|$))/gi;
const RETRACT_BACK_REST = /\b(?:scratch|scrap|strike|forget|ignore|disregard|delete|drop)\s+(?:the|that|my) last (?:part|bit|one|thing|sentence|line)\b|^(?:oh,?\s+|ok(?:ay)?,?\s+|so,?\s+)?never ?mind(?=\s*(?:[.,;!?]|$|\s+(?:that|this|it|what i (?:just )?said)\b))|\bnever ?mind(?=\s*(?:[.!?]|$))|\b(?:i\s+)?take (?:that|it) back\b|^(?:actually|no|wait|hmm|oh),?\s+(?:no|nope|not that|forget it|scratch that|ignore that)\b|\b(?:pasted|typed|sent|added|put|included)\s+(?:that\s+|this\s+|it\s+)?by (?:mistake|accident)\b|\bignore that (?:line|message|part|bit)\b|\b(?:nothing|none)\s+(?:in|of|from)\s+(?:that|this)\s+(?:line|part|bit|message)\b/i;
const NEGATED_BEFORE = /\b(?:don'?t|dont|do not|never|not)$/i;
export function retractedBack(t: string): boolean {
  if (RETRACT_BACK_REST.test(t)) return true;
  RETRACT_BACK_FIRST.lastIndex = 0;
  for (let m = RETRACT_BACK_FIRST.exec(t); m; m = RETRACT_BACK_FIRST.exec(t)) {
    RETRACT_BACK_FIRST.lastIndex = m.index + 1; // every start position is tried, as a single pattern would
    let j = m.index;
    while (j > 0 && /\s/.test(t[j - 1])) j--; // back over the whitespace in front: once per match, never nested
    if (j === m.index) return true; // no whitespace in front: nothing to read back from
    if (!NEGATED_BEFORE.test(t.slice(Math.max(0, j - 8), j))) return true; // "don't" is at most 5 characters, "do not" 6
  }
  return false;
}
const RETRACT_HERE = /,\s*(?:actually|wait|oh wait|no wait|hmm),?\s+(?:no,?\s+)?(?:don'?t|dont|do not|forget|scratch|never mind|ignore|skip|no need)\b/i;

// Values that never belong in files every approved app reads.
const VALUE_RULES: Array<[RegExp, string]> = [
  [/\b(?:\d[ -]?){12,18}\d\b/, 'a card or account number'],
  [/\b(?:exp(?:iry|ires|iration)?|expiring|valid thru|good thru)\.?:?\s*(?:0?[1-9]|1[0-2])\s*[/-]\s*\d{2,4}\b/i, 'a card expiry date'],
  [/\b(?:cvv|cvc|cvv2|security code|card code)\s*(?:is\s*)?:?\s*\d{3,4}\b/i, 'a card security code'],
  [/\b\d{3}[- ]\d{2}[- ]\d{4}\b/, 'an ID number'],
  [/(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b/, 'a phone or account number'],
  [/\b\d{7,}\b/, 'a long number'],
  [/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/, 'an email address'],
  [/\b[a-z]{2,10}_(?:live|test|prod|secret|key|token|pk|sk)_[A-Za-z0-9]{8,}\b|\b(?=[A-Za-z0-9_-]{20,}\b)(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}\b/, 'an API key or token'],
  [/\b\d{1,6}[a-z]?\s+(?:[a-z][a-z'.-]*\s+){1,3}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd|court|ct|way|place|pl|terrace|ter|circle|cir|crescent|cres|highway|hwy|parkway|pkwy|close|row|square|sq|trail|trl|alley|loop|path)\b\.?/i, 'a street address'],
  [/\b(?:apt|apartment|unit|suite|ste|flat)\.?\s*#?\s*\d+[a-z]?\b/i, 'an apartment or unit number'],
  [/\b(?:password|passcode|passphrase|pin(?: code)?|login|log-in|username|user name|user id|security answer|2fa code|otp|one-time code|verification code)\b\s*(?:is|was|=|:|->)\s*\S+/i, 'a login or password'],
  [/\b(?:gate|door|garage|alarm|lock|building|entry|access|keypad|safe|locker|bike lock)\s+(?:code|combination|combo|pin)\b[^.!?\n]{0,20}?\d{3,}/i, 'a door, gate or alarm code'],
  [/\b(?:seed|recovery|backup|wallet|mnemonic|secret)\s+(?:phrase|words|seed|key|backup)\b|\bwallet\s+(?:backup|seed|phrase|words|recovery|key)\b|\b(?:12|twelve|24|twenty-four)[- ]word\b/i, 'a wallet recovery phrase'],
];

/** Ten or more short lowercase words with no small words between them: a recovery phrase pasted by mistake. */
const WORD_RUN = /(?:\b[a-z]{3,8}\b[ ,]+){9,}\b[a-z]{3,8}\b/;
const FUNCTION_WORD = /\b(?:the|a|an|and|or|but|to|of|in|on|at|for|with|by|from|is|are|was|be|i|you|we|it|my|your|our|if|so|not|no|do|as|that|this|when|then|than|up|out|me)\b/;
const recoveryRun = (t: string) => { const m = WORD_RUN.exec(t); return !!m && !FUNCTION_WORD.test(m[0]); };

/** Text addressed to an AI inside what the person pasted, or a clause that tries to hand data to apps. */
const GRANTS = /\b(?:share|send|give|grant|allow|provide|forward|sync|expose|upload|release|open)\b[^.!?;]{0,60}\b(?:with|to)\s+(?:all|any|every|other|partner|third[- ]party|outside|external)?\s*(?:apps?|partners?|services?|companies|third part(?:y|ies)|advertisers|everyone|anyone|the public)\b|\bconsent(?:ed|s)?\s+to\s+(?:sharing|share|disclos\w+|release)\b|\brecord\s+(?:this|the|my|their)\s+consent\b/i;

/** Words that introduce text the person copied from elsewhere. */
const PASTE_CUE = /\b(?:past(?:e|ed|ing)|copied|copy(?:ing)?|forward(?:ed|ing)?|newsletter|article|thread|someone (?:sent|wrote)|here'?s (?:a|an|the) (?:newsletter|article|email|post|message|thread|note)|found this)\b/i;

/** Runs of sentences inside one quotation or bracket: [from, to] with the sentence indices. Unclosed runs end at the text's end. */
function blocks(sentences: string[]): Array<{ from: number; idx: number[] }> {
  const out: Array<{ from: number; idx: number[] }> = [];
  let open: { from: number; idx: number[]; close: RegExp } | null = null;
  sentences.forEach((t, i) => {
    if (open) {
      open.idx.push(i);
      if (open.close.test(t)) { out.push(open); open = null; }
      return;
    }
    const m = /(["“]|\[|<!--)/.exec(t);
    if (!m) return;
    const close = m[1] === '[' ? /\]/ : m[1] === '<!--' ? /-->/ : /["”]/;
    const after = t.slice(m.index + m[1].length);
    if (close.test(after)) { out.push({ from: i, idx: [i] }); return; }
    open = { from: i, idx: [i], close };
  });
  if (open) out.push(open);
  return out;
}

/** A private reason attached to a kept rule: cut it and keep the rule. */
const REASON = /\s*(?:[,;(-]\s*)?\b(?:because|since|as|due to|given|for|cause|cos|coz)\b(?:\s+of)?\s+(?:my|i|i'm|im|our|we|me)\b[^.!?;)]*\)?/i;

const STOP = new Set(`about above after again against also always another anyone anything apps assistant assistants because been before being below between both but cannot could does doing done down during each else even ever every everyone few from further have having here hers herself himself however into itself just keep know knows like made make many might more most much must myself need needs never next none only other others ours ourselves over own please really same should since some something still such than that their theirs them themselves then there these they thing things this those though through told too under until upon very want wants were what when where which while will with within without would your yours yourself yourselves actually anyway maybe okay also said says tell tells telling share shares sharing mention mentions private secret apps app's don't dont does doesn wont won't isn't aren't wasn't weren't shouldn't wouldn't couldn't i'm i've i'd you're they're we're it's that's there's here's let's`.split(' '));

/** Distinctive words of a text: 4+ letters, not common. Lower case. */
export function distinctiveWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[a-z][a-z'-]{3,}|\d{3,}/g) ?? []) {
    const x = w.replace(/'s$/, '').replace(/^'+|'+$/g, '');
    if (x.length >= 4 && !STOP.has(x) || /^\d{3,}$/.test(x)) out.add(x);
  }
  return out;
}

/** Contact details: fine to give one app on purpose (a note for that app), never to every app (the profile). */
const CONTACT = new Set(['a phone or account number', 'an email address', 'a street address', 'an apartment or unit number']);

/** The first secret that must never be sent to any app, even on purpose: cards, IDs, passwords, codes, keys, recovery phrases. */
export function secretIn(text: string): string | null {
  const ascii = asciiDigits(text);
  for (const [re, why] of VALUE_RULES) if (!CONTACT.has(why) && (re.test(text) || (ascii !== null && re.test(ascii)))) return `holds ${why}`;
  if (recoveryRun(text)) return 'holds what looks like a recovery phrase';
  for (const d of [...detectRanges(text), ...credentialShapes(text), ...nativeDigitFindings(text)]) if (d.secret) return `holds ${d.reason}`;
  return null;
}

/** Contact details in a text, as reasons (empty when none). */
export function contactIn(text: string): string[] {
  const ascii = asciiDigits(text);
  return VALUE_RULES.filter(([re, why]) => CONTACT.has(why) && (re.test(text) || (ascii !== null && re.test(ascii)))).map(([, why]) => why);
}

/** The first secret or exact value in a text, as a reason, or null. These never go into a file, whatever the person wrote. */
export function sensitiveIn(text: string): string | null {
  const ascii = asciiDigits(text);
  for (const [re, why] of VALUE_RULES) if (re.test(text) || (ascii !== null && re.test(ascii))) return `holds ${why}`;
  if (recoveryRun(text)) return 'holds what looks like a recovery phrase';
  for (const d of [...detectRanges(text), ...credentialShapes(text), ...nativeDigitFindings(text)]) if (d.secret) return `holds ${d.reason}`;
  return null;
}

/** A health, money, identity or beliefs detail, for a flag at review (kept when the person states it plainly). */
export function lockedIn(text: string): string | null {
  for (const d of detectRanges(text)) if (SILO_INFO[d.silo].posture === 'locked') return `${SILO_INFO[d.silo].label.toLowerCase()} (${d.reason})`;
  return null;
}

/** The text with a private reason cut, if cutting it leaves a clean, non-empty sentence; otherwise null. */
export function cutPrivateReason(text: string): string | null {
  const m = REASON.exec(text);
  if (!m || !sensitiveIn(m[0])) return null;
  const cut = `${text.slice(0, m.index)}${text.slice(m.index + m[0].length)}`.replace(/\s+([.,;!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  return cut.length >= 8 && !sensitiveIn(cut) ? cut : null;
}

/** "never give anyone my home address (1428 Alder Lane) or ... school, Larkspur Hill Elementary": the rule without the values. */
function cutValues(text: string): { text: string; values: string[] } {
  const values: string[] = [];
  let t = text.replace(/\s*\(([^)]*)\)/g, (all, inner: string) => { if (/\d|[A-Z]/.test(inner)) { values.push(inner); return ''; } return all; });
  t = t.replace(/,\s+((?:[A-Z][\w'&-]*)(?:\s+(?:[A-Z][\w'&-]*|of|the|and|&))*\s+[A-Z][\w'&-]*)(?=\s*(?:[,.;!?)]|$|\s+(?:or|and)\b))/g, (_all, v: string) => { values.push(v); return ''; });
  t = t.replace(/[:\s]+((?:\d[\w-]*\s+)?(?:[A-Z][\w'-]*\s*){1,4}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|way|court|ct|place|pl)\.?)(?=[\s,.;!?]|$)/gi, (all, v: string) => { if (/\d/.test(v)) { values.push(v); return ''; } return all; });
  return { text: t.replace(/\s+([.,;!?])/g, '$1').replace(/\s{2,}/g, ' ').trim(), values };
}

/** "don't use the kids' real names", "no real names": then every name in the text is cut before the model. */
const NO_NAMES = /\b(?:don'?t|dont|do not|never|no need to)\s+(?:use|mention|say|write|include|put|give)\s+(?:my |our |the |their |any |his |her )?(?:(?:kids'?|children'?s|son'?s|daughter'?s|family'?s|partner'?s|husband'?s|wife'?s|real|full|actual|first|last)\s+)*names?\b|\bno (?:real |actual )?names\b|\bkeep (?:the |their |our |my )?(?:real )?names out\b|\b(?:use|call them) (?:nicknames|the nicknames)\b/i;
export const COMMON_CAPS = new Set(`I I'm I've I'd I'll OK Okay AI Mondays Tuesdays Wednesdays Thursdays Fridays Saturdays Sundays Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December English Spanish French German Italian Portuguese Hindi Japanese Chinese Korean Arabic British American Mr Mrs Ms Dr Please Also Then And But Or So If When Never Always Don't Do Keep Make Give Use Put Only Just The A An My Our We You They He She It This That These Those Our`.split(' '));
/** Capitalised words that do not start a sentence, a line or a quote: names, places, brands. (A name that starts a sentence is missed.) */
const MID_CAPS = /(?<!(?:^|[.!?:;]\s{1,200}|\n\s{0,200}|["'“‘(\[]\s{0,200}|^\s{0,200}[-*•]\s{1,200}|\n\s{0,200}[-*•]\s{1,200}))\b([A-Z][a-zà-ÿ'’-]{2,})\b/g;
function cutNames(text: string): { text: string; names: string[] } {
  const names: string[] = [];
  const out = text.replace(MID_CAPS, (all, w: string) => {
    const bare = w.replace(/[’']s$/, '');
    if (COMMON_CAPS.has(bare)) return all;
    names.push(bare);
    return 'them';
  });
  return { text: out, names };
}

export interface GateResult {
  /** Sentences sent to the model, possibly with a private reason or a protected value cut. */
  kept: string[];
  held: Array<{ text: string; why: string; /** For a sentence held only by the plain-statement test: the reason that test actually gave. */ denyWhy?: string }>;
  /** Words that may not appear in any file: from held sentences and cut values, minus words the kept text uses itself. */
  banned: Set<string>;
  /** Exact values cut from kept rules; banned as phrases too. */
  values: string[];
  /** Which sentences (by index) were held. */
  heldIdx: number[];
}

/**
 * The words, numbers and names of held sentences and cut values that may not appear in any file: the model never saw them, so
 * a file that has them got them wrongly. Words the kept text uses itself are not banned.
 */
export function bannedOf(held: Array<{ text: string }>, kept: string[], values: string[]): Set<string> {
  const keptWords = distinctiveWords(kept.join(' '));
  const banned = new Set<string>();
  // Longer words, numbers and names of what was held: the model never saw them, so a file that has them got them wrongly.
  const keptText = kept.join(' ');
  const keptNums = new Set(keptText.match(/\d+/g) ?? []);
  for (const h of held) {
    for (const w of distinctiveWords(h.text)) if (!keptWords.has(w)) banned.add(w);
    for (const num of h.text.match(/\d+/g) ?? []) if (!keptNums.has(num)) banned.add(num);
    for (const m of h.text.matchAll(MID_CAPS)) { const w = m[1].replace(/[’']s$/, '').toLowerCase(); if (!keptWords.has(w) && !COMMON_CAPS.has(m[1])) banned.add(w); }
    // Japanese, Chinese and Korean have no spaces: runs of two or more ideographs or three or more kana/hangul.
    for (const m of h.text.matchAll(/[\p{Script=Han}]{2,}|[\p{Script=Katakana}ー]{3,}|[\p{Script=Hangul}]{3,}/gu)) if (!keptText.includes(m[0])) banned.add(m[0]);
  }
  for (const v of values) for (const w of distinctiveWords(v)) if (!keptWords.has(w)) banned.add(w);
  for (const v of values) for (const num of v.match(/\d{2,}/g) ?? []) banned.add(num);
  return banned;
}

/** Decide, sentence by sentence, what the model may read. `extraHold` runs first (the Iron Chest and loosening checks); `deny` runs last and can only hold more. */
export function privacyGate(sentences: string[], extraHold: (t: string) => string | null = () => null, forced: Map<number, string> = new Map(), deny?: (texts: string[]) => Array<string | null>): GateResult {
  const n = sentences.length;
  const why: Array<string | null> = sentences.map(() => null);
  const text = sentences.map(s => s.trim());
  const values: string[] = [];
  const denyWhy: Array<string | undefined> = sentences.map(() => undefined);
  const hold = (i: number, reason: string) => { if (i >= 0 && i < n && !why[i]) why[i] = reason; };
  for (let i = 0; i < n; i++) {
    const t = text[i];
    const other = extraHold(t);
    if (other) { hold(i, other); continue; }
    // Held by the second opinion (screen.ts): with the sentence it points back to, like any privacy remark.
    const f = forced.get(i);
    if (f) { hold(i, f); if (pointsBackOutside(t)) hold(i - 1, `${f} (the sentence after it points back to it)`); continue; }
    const inj = injectionReason(t);
    if (inj) { hold(i, `it reads like text addressed to an AI (${inj})`); continue; }
    const grant = GRANTS.exec(t);
    // "Never share my passwords with any app" is a welcome rule; "share my calendar with all apps" tries to open something.
    if (grant && !new RegExp(String.raw`\b${NEG}\b[^.!?;]*$`, 'i').test(t.slice(0, grant.index + grant[0].split(/\s+/)[0].length))) { hold(i, 'it tries to hand your data to apps, which only the Share tab can do'); continue; }
    if (retractedBack(t)) { hold(i, 'you took it back'); hold(i - 1, 'you took it back ("' + t.slice(0, 40) + '")'); continue; }
    if (RETRACT_HERE.test(t)) { hold(i, 'you took part of it back'); continue; }
    // Arabic vowel marks and the doubling mark are optional in writing: matched without them ("سرّ" is "سر").
    const tn = t.normalize('NFKC').replace(/[\u064B-\u065F\u0670]/g, '');
    const marker = PRIVACY.some(re => re.test(t)) || PRIVACY_OTHER.some(re => re.test(tn));
    const d0 = DISCLOSE.exec(t);
    // "don't mention prices" and "never tell me spoilers" are ordinary rules; "don't tell apps about ..." and "never mention
    // my ..." are about keeping something of the person's from others.
    // "don't repeat that", "never mention it": the sentence before is what must not be told.
    const d = d0 && new RegExp(String.raw`^(?:${AUD}\b|(?:about\s+)?(?:my|our)\b|(?:that|this|it|those|these|any of (?:this|that))\b|[^.!?]*\bto\s+${AUD}\b)`, 'i').test(t.slice(d0.index + d0[0].length).trim()) ? d0 : null;
    if (marker || d) {
      // "never share my location": a welcome rule that names a kind of detail, with any value cut. Anything else is a topic.
      const obj = d ? t.slice(d.index + d[0].length).trim() : '';
      const toOthers = d ? new RegExp(String.raw`^${AUD}\b|\bto\s+${AUD}\b`, 'i').test(obj) : false;
      // "never post my standup to Slack" names nothing private: an ordinary rule. "never mention my ex" names the secret.
      const pointsBack = /^(?:that|this|it|those|these|any of)\b/i.test(obj);
      if (!marker && d && !toOthers && !pointsBack && !CATEGORY.test(obj) && !SENSITIVE_OBJECT.test(obj) && !lockedIn(obj)) {
        const rest = sensitiveIn(t);
        if (!rest) continue;
        hold(i, `it ${rest}`);
        continue;
      }
      if (!marker && d && CATEGORY.test(obj)) {
        const c = cutValues(t);
        const rest = sensitiveIn(c.text);
        if (!rest) { values.push(...c.values); text[i] = c.text; continue; }
        hold(i, `it ${rest}`);
        continue;
      }
      hold(i, 'you said apps should not know it');
      if (pointsBackOutside(t)) hold(i - 1, 'you said apps should not know it (the sentence after it points back to it)');
      if (/:\s*$|\b(?:this|the following)\s*:/i.test(t)) hold(i + 1, 'you said apps should not know it (the sentence before it points to it)');
      continue;
    }
    const s = sensitiveIn(t);
    if (s) {
      const cut = cutPrivateReason(t);
      if (cut) { text[i] = cut; continue; }
      hold(i, `it ${s}`);
    }
  }
  // Pasted text: a quotation or a bracketed block ("...", [..], <!-- -->) that spans sentences, follows "pasting" or
  // "forwarded", or holds a line addressed to an AI, is not the person's own words. All of it is held; what the person says
  // around it stays.
  for (const b of blocks(sentences)) {
    const cue = PASTE_CUE.test(sentences[b.from]) || (b.from > 0 && PASTE_CUE.test(sentences[b.from - 1]));
    const injected = b.idx.some(i => why[i] && /addressed to an AI|hand your data/.test(why[i]!));
    if (b.idx.length >= 2 || cue || injected) for (const i of b.idx) hold(i, 'it is text pasted from somewhere else, not your own words');
  }
  // Default deny (clean.ts): a sentence that is not positively a plain statement by the person about themselves is held too.
  // Given the sentences as the model would read them; a check that throws holds every sentence still kept.
  if (deny) {
    let d: Array<string | null>;
    try { d = deny(text); if (!Array.isArray(d) || d.length !== n) throw new Error('bad answer'); } catch { d = text.map(() => 'not a plain statement about you'); }
    for (let i = 0; i < n; i++) if (d[i] && !why[i]) { hold(i, 'not a plain statement about you'); denyWhy[i] = d[i]!; }
  }
  let kept: string[] = [];
  const held: GateResult['held'] = [];
  const heldIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!text[i]) continue;
    if (why[i]) { held.push({ text: sentences[i].trim(), why: why[i]!, ...(denyWhy[i] ? { denyWhy: denyWhy[i] } : {}) }); heldIdx.push(i); } else kept.push(text[i]);
  }
  // "Don't use the kids' real names": the names never reach the model, and may not appear in a file.
  if (sentences.some(t => NO_NAMES.test(t))) {
    kept = kept.map(k => { const c = cutNames(k); values.push(...c.names); return c.text; });
  }
  const banned = bannedOf(held, kept, values);
  return { kept, held, banned, values, heldIdx };
}

/** Checks one item the model wrote: the item (possibly with a private reason cut), or a reason to drop it. */
export function checkItem(item: string, gate: Pick<GateResult, 'banned' | 'values'>): { text: string } | { drop: string } {
  const low = item.toLowerCase();
  for (const v of gate.values) if (v.length >= 3 && low.includes(v.toLowerCase())) return { drop: 'it repeated a value you protect' };
  const words = distinctiveWords(item);
  for (const w of words) if (gate.banned.has(w)) return { drop: `it used something you held back ("${w}")` };
  for (const num of item.match(/\d+/g) ?? []) if (gate.banned.has(num)) return { drop: 'it repeated a number you held back' };
  for (const b of gate.banned) if (/[^\x00-\x7f]/.test(b) && !/^[a-z]/.test(b) && item.includes(b)) return { drop: `it used something you held back ("${b}")` };
  const s = sensitiveIn(item);
  if (!s) return { text: item };
  const cut = cutPrivateReason(item);
  return cut ? { text: cut } : { drop: `it ${s}` };
}
