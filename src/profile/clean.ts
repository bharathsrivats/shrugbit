/**
 * The profile's input gate, default deny: a sentence reaches the model, and the code reader, only if it positively
 * qualifies as a CLEAN statement by the person about themselves. Everything else is held back and shown to the person as
 * "left out: not a plain statement about you".
 *
 * Why it is a qualification and not a list of what to refuse: every word list is a list of what someone has already
 * seen. On five measured sets, each fresh writer found phrasings the lists did not know (a privacy remark in another
 * language, someone else's words pasted in, a correction inside a sentence, a secret of a shape nobody listed), and every
 * leaked string came from a sentence the lists let through (bench/results/profile-leak-diagnosis-2026-11-14.md). So the
 * default is to hold, and a sentence passes only when it shows what a clean statement looks like and none of what it
 * does not.
 *
 * A sentence qualifies only when ALL of these hold (checked on the whole sentence, before anything is split):
 *  1. It is in the person's voice: it speaks of "I", "my", "we" or "our", or it is a plain imperative preference ("Never
 *     use emojis"), in English. A sentence with no such marker is someone else's, a heading, or text of unknown origin.
 *  2. It has no quotation marks, brackets, markup or links, no reported speech ("he said", "told me"), and no speaker
 *     label, greeting, sign-off or header: those are other people's words, pasted or retold.
 *  3. It has no correction or dictation ("no wait", "I mean", "sorry", "scratch that", spelled-out letters, "full stop",
 *     a repeated word, a bracketed aside): a sentence the person was still editing says two things, and a model keeps
 *     the one they took back. A correction also holds the sentence it corrects.
 *  4. It carries no privacy cue in any phrasing: a privacy word, or a negation near a verb of knowing, telling or sharing
 *     ("nobody needs to know", "between us", "off the record", "do not put this in a file", "keep it out", "not
 *     announced"). Such a sentence also holds the one it points back to, and the one a colon points forward to.
 *  5. It has no value that looks like a code: a word mixing letters and digits of five or more characters, a run of four
 *     or more digits (a year after "since", "in", "from" and the like is not one), a date or combination written with
 *     separators, an email, a phone number, a street address, a link, or a card, ID or account shape.
 *  6. It names no sensitive topic: health, money, identity, beliefs, family and relationships (the words of the areas a
 *     person closes: src/context/closed-words.ts), the detectors' locked areas, the words of a secret or a legal, medical
 *     or personal matter, and text addressed to an AI.
 *  7. It is not a question, and is not a pasted block: a sentence that opens a paste ("I'm pasting ...", "Here's the
 *     email:") holds every line after it up to the person's own words ("My own stuff:", "That's the end of the chat"), or
 *     to the end of the note if they never mark one; a line that opens a quote (">") holds all of its sentences.
 *  8. Any letter outside the Latin script holds the sentence, and a sentence in another language fails the first test.
 *     (A note written wholly in another script is held entirely: nothing here can tell a plain statement in it from a
 *     private one, so it is the person who rewrites it in English or types it in the Iron Chest.)
 *
 * It can only hold, never keep: it runs after the gate that holds the Iron Chest items and the loosening rules, and
 * before the model. If a check cannot run, the sentence is held (fail closed).
 */
import { injectionReason } from '../sentinel/detect.js';
import { lockedIn, sensitiveIn, SENSITIVE_OBJECT, secretIn } from './privacy.js';
import { closedHit } from '../context/closed-words.js';
import { moneyMovement } from '../context/silo.js';
import { RETRACT_CUE } from './screen.js';
import { ENGLISH_WORDS } from './english-words.js';

/** What the person sees for every sentence held here. */
export const NOT_PLAIN = 'not a plain statement about you';

// ---------- splitting into sentences, with the line each came from ----------

/**
 * The sentences of a note as people write profiles: dictated in lower case, in bullets, with quotes pasted in, in scripts
 * without spaces. Split at every line break, after . ! ? (and closing quotes or brackets) followed by a space whatever
 * the next letter's case, and after 。！？ Smaller pieces only make the gate more precise: each piece is held or kept on
 * its own. `line` is the index of the line (counting blank ones) the sentence is on.
 */
export function splitSentences(text: string): Array<{ s: string; line: number }> {
  const out: Array<{ s: string; line: number }> = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((ln, line) => {
    for (const piece of ln.split(/(?<=[.!?।؟]["'”’)\]]*)\s+|(?<=[。！？])/)) {
      const s = piece.trim();
      if (s) out.push({ s, line });
    }
  });
  return out;
}

// ---------- the sensitive-topic words ----------

/**
 * The words of the areas a person closes (health, money, beliefs, family, identity), as src/context/closed-words.ts keeps
 * them for reading what someone types. A copy: that file does not export them. tests/profile-clean.test.ts reads the
 * file and fails if any of these drifts from it.
 */
export const AREA_WORD_LISTS: Record<'identity' | 'health' | 'money' | 'beliefs' | 'family', string> = {
  identity: String.raw`age|ages|how old|birthdays?|birth ?dates?|dates? of birth|dob|born|my names?|full names?|last names?|surnames?|addresses|address|where i live|phones?|phone numbers?|emails?|e-mails?|ssn|social security|passports?|driver'?s? licen[cs]es?|id numbers?|government ids?|passwords?|logins?|immigration|citizenship|contact (?:info|information|details)|location`,
  health: String.raw`medical|medicines?|medications?|meds|health|healthcare|doctors?|diagnos[ie]s|therapy|therapists?|mental|psychiatr\w*|psychologists?|counsell?(?:or|ors|ing)|hospitals?|prescriptions?|conditions?|illness(?:es)?|diseases?|allerg\w+|surgery|surgeries|pregnan\w+|diabetes|cancer|depression|anxiety|adhd|ptsd|bipolar|autis\w+|weight|blood|symptoms?|rehab|addiction|sobriety|fertility|hiv|clinic|dentist|miscarriage|body|pills?|tablets?|drugs?|insulin|inhalers?|chemo|vaccines?|injections?|shots|blood pressure|cholesterol|diet|sleep|insomnia`,
  money: String.raw`money|salary|salaries|income|paycheck|pay|wages?|earnings?|how much i (?:make|earn)|banks?|banking|account balances?|balance|finances?|financial|debts?|loans?|mortgage|credit|savings|net worth|rent|tax|taxes|invest\w*|stocks?|crypto|bills?|bankrupt\w*|retirement|401k|insurance`,
  beliefs: String.raw`religions?|religious|faith|church|mosque|synagogue|temple|politics|political|votes?|voted|voting|sexuality|sexual|gay|lesbian|bisexual|transgender|lgbt\w*|orientation|ethnicity|race|racial|union|unions|beliefs?|atheis\w+|christian|muslim|jewish|hindu|buddhist`,
  family: String.raw`family|families|kids?|child|children|sons?|daughters?|wife|husband|spouse|partner|girlfriend|boyfriend|fianc[eé]e?|marriage|married|divorce|mom|mum|mother|dad|father|parents?|brothers?|sisters?|siblings?|grandm\w+|grandf\w+|grandkids?|grandchild\w*|relatives?|in-?laws?|aunts?|uncles?|cousins?|nephews?|nieces?|friends?|home life|relationships?|custody|step\w+`,
};
/**
 * Words in those lists that, as a topic, name no personal detail: the thing an email or a phone is, and a step. (An address,
 * a phone number and a stepmother are still held: the lists keep those.)
 */
const GENERIC_AREA = /\b(?:e-?mails?(?!\s+address)|phones?(?!\s+numbers?)|step(?:s|-free|-by-step)?)\b/gi;
const AREA_WORDS = new RegExp(String.raw`\b(?:${Object.values(AREA_WORD_LISTS).join('|')})\b`, 'i');
/**
 * Matters of law, work and secrecy that name no area of the vault: a settlement, a layoff, an unreleased figure. Only
 * ever adds to what is held.
 */
const MATTER_WORDS = /\b(?:lawsuit|lawsuits|sued|suing|settlement|settled|nda|court|judge|lawyer|attorney|solicitor|police|arrest\w*|convict\w*|prison|jail|probation|criminal|felony|visa|asylum|deport\w*|layoffs?|laid off|fired|redundan\w+|resign\w*|severance|acquisition|acquired|merger|unreleased|unpublished|undisclosed|unannounced|embargo\w*|classified|proprietary|trade secrets?|insider|surprise|affair|cheat\w*|abus\w+|assault\w*|harass\w*|violen\w+|trauma\w*|suicid\w*|self-harm|overdose|funeral|died|death|dying|passed away|grief|grieving|pregnant|gambl\w+|drink(?:s|ing)?|smok\w*|weed|cannabis|alcohol\w*|immigrants?|refugees?|asylum|transplants?|dialysis|biopsy|operations?|doctors?|dr|physio\w*|physicians?|surgeons?|applying|quit|quitting|resigning|propos\w+|engaged|guns?|firearms?|shelter|homeless|evict\w*|jehovah|catholic|protestant|mormon|sikh|quaker|evangelical|democrat|republican|labour|tory|welfare|pension|trans|queer|asexual|leav\w+ my job|sober|drunk|porn\w*|nude|sex\w*|gender|passcode|passphrase|seed phrase|recovery phrase|private key|api key|token|secret|secrets)\b/i;

// ---------- the tests ----------

const norm = (s: string) => s.normalize('NFKC').replace(/[‘’`´]/g, "'").replace(/\s+/g, ' ').trim();

const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁠-⁤﻿-]|[\u{e0000}-\u{e007f}]/u;
const NON_LATIN_LETTER = (s: string) => { for (const ch of s) if (/\p{L}/u.test(ch) && !/\p{Script=Latin}/u.test(ch)) return true; return false; };

const QUOTES = /["“”„‟«»「」『』❝❞]|(?:^|[\s(])'[^']{2,}'(?=$|[\s.,;:!?)])|<[^>]*>|\[[^\]]*\]|[{}|\\^~]|^\s*(?:>|#|\*\*|__|---|===|\|)|(?:^|\s)@\w/;
const LINK = /\b(?:https?:|www\.|ftp:|mailto:)|\b[\w-]+\.(?:com|org|net|io|co|app|dev|example|test|info|me|uk|de|fr|ai)\b|\/\//i;
const LABEL = /^\s*(?:[\p{Lu}][\p{L}'.-]*\s*){1,3}:/u;
const HEADER_LINE = /^\s*(?:from|to|cc|bcc|subject|date|re|fwd?|sent|reply-to|note|ps|p\.s\.)\s*:/i;
const GREETING = /^\s*(?:hi|hello|hey|dear|greetings|good (?:morning|afternoon|evening)|thanks|thank you|many thanks|regards|best regards|kind regards|warm regards|best wishes|best|cheers|sincerely|yours|yours truly|sent from|to whom|attention|noted|congrats|congratulations|welcome|ok thanks)\b/i;
const REPORTED = /\b(?:he|she|they|him|them|his|hers|their|theirs)\s+(?:said|says|told|wrote|writes|asked|replied|mentioned|claims?|texted|emailed|called|announced|think|thinks|thought|want|wants|wanted|need|needs|needed|like|likes|have|has|had|is|are|was|were|will|would)\b|\b(?:said|says|saying|tells|told me|told us|tell me that|asked me|asks me|wrote|writes|replied|according to|mentioned|announced|texted|emailed|messaged me|called me|quote[ds]?|quoting|apparently|rumou?r\w*|allegedly|supposedly|reportedly|forwarded|pasted|pasting|copied|copying|screenshot|transcript|excerpt|snippet|newsletter|bulletin|ingredients?|tbsp|tsp|whatsapp|tweet|signature|attached|attachment|enclosed)\b/i;
const CORRECTION = /\b(?:no wait|oh wait|wait|hold on|hang on|i mean|i meant|sorry|oops|whoops|my bad|scratch that|scrap that|strike that|never ?mind|nvm|forget (?:that|it|what)|ignore (?:that|this|what|the last|my last|previous)|disregard|cancel that|take (?:that|it) back|actually|correction|rather than that|make that|let me rephrase|or rather|i mean|changed my mind|on second thought|um+|uh+|er+|erm|hmm+|lol|lmao|haha|autocorrect|typo|stupid)\b|\bno[,.!]|[,;]\s*no\b|\bnot \w+[,;]|\bnot \w+ but\b|\(|\)/i;
const DICTATION = /\b(?:full stop|period|comma|new line|newline|new paragraph|question mark|exclamation mark|exclamation point|open quote|close quote|semicolon)\b/i;
const SPELLED = /(?:^|[\s,])(?:\p{L}(?:[\s,.-]+|$)){3,}/u;
const REPEAT = /\b(\p{L}{2,})(?:\s+\1\b){2,}/iu;

/** A word that says the matter is kept from someone, or that it is not the person's to share. */
const PRIVACY_WORD = /\b(?:private|privately|privacy|secret|secrets|secretly|confidential|confidentially|confidence|confidences|confided|confide|in confidence|nobody'?s business|none of (?:their|anyone'?s|your) business|(?:his|her|their|its) (?:own )?business|let slip|by (?:mistake|accident)|belongs? to (?:him|her|them)|out of (?:everything|anything|every (?:file|note|profile)|any (?:file|note|profile)|all (?:files|notes|profiles))|stays? (?:out|here|between|with me|in this)|between (?:us|you|me|ourselves|the two)|off the record|on the (?:down ?low|quiet|qt)|hush|hush-hush|under wraps|for your eyes|eyes only|need[s]? to know|needs? not know|not (?:yet )?(?:announced|public|told|disclosed|known|official|released|shared)|(?:un|non)[- ]?(?:disclosed|announced|published|released|public)|lamppost|lamp-post|don'?t (?:repeat|spread)|do not (?:repeat|spread)|no one (?:else|needs|has|knows)|nobody (?:else|needs|knows|has)|only (?:\w+ ){0,4}(?:know|knows|should know|can know|may know|needs? to know)|sensitive|personal matters?|my (?:own )?(?:private|personal) (?:business|affair|affairs|matter|matters|life)|none of (?:it|that|this)|(?:keep|leave|hide|omit|exclude|redact|erase|delete|remove|drop|skip) (?:it|this|that|these|those|all of (?:it|this|that))\s+(?:out|private|secret|quiet|hidden|off|away|between|to yourself|from)|(?:leave|keep) (?:out|off) (?:anything|everything|all|that|this|it))\b/i;
const PRIVACY_NEG = /\b(?:don'?t|dont|do not|doesn'?t|does not|didn'?t|did not|won'?t|will not|shouldn'?t|should not|mustn'?t|must not|can'?t|cannot|never|not|no|no ?one|nobody|none|nothing|without|neither|nor|only|avoid|refrain|stop|zero|hasn'?t|haven'?t|hadn'?t|isn'?t|aren'?t|wasn'?t|weren'?t|no need)\b/i;
/** A privacy remark: a privacy word, or a negation within a few words of a verb of knowing, telling, sharing or writing down. */
function privacyCue(t: string): boolean {
  if (PRIVACY_WORD.test(t)) return true;
  const words = t.toLowerCase().split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    if (!PRIVACY_NEG.test(words[i])) continue;
    // "never use emojis", "don't be formal": a negation and an ordinary verb. Only the verbs of telling and keeping count.
    const near = words.slice(i + 1, i + 9).join(' ').split(/[,;:]/)[0];
    if (/\b(?:know|knows|knew|known|knowing|tell|tells|told|telling|say|says|said|saying|mention|mentions|mentioned|mentioning|share|shares|shared|sharing|repeat|repeats|repeated|disclose|disclosed|reveal|revealed|announce|announced|spread|leak|post|publish|published|learn|hear|heard|find out|aware|record|recorded|log|logged|store|stored|save|saved|remember|remembered|write (?:it|this|that|down|any)|written (?:down|anywhere|in)|put (?:it|this|that|any|in|my|the)|include (?:it|this|that|any)|bring up|(?:a|one) word|talk about|discuss|let \w+ know|appear|surface|anywhere|any file|in (?:a|any|the|my) (?:file|profile|note|notes|memory))\b/i.test(near)) return true;
    if (/^(?:\w+ ){0,3}(?:anyone|anybody|everyone|everybody|others|other people|third part(?:y|ies)|apps?|assistants?|ais?|agents?)\b/i.test(near)) return true;
  }
  return false;
}

/** A value that looks like a code, a number, a contact detail or a place. Digits and letters mixed, long digit runs, dates, links. */
function codeLike(t: string): string | null {
  for (const tok of t.match(/[\p{L}\p{N}_]+/gu) ?? []) {
    if (tok.length >= 5 && /\d/.test(tok) && /\p{L}/u.test(tok)) return 'a code';
  }
  // Pieces joined by hyphens with a run of digits among them ("coralreef-7731-tide", "OLAB-4471-XQ92-77").
  for (const tok of t.match(/[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)+/gu) ?? []) {
    if (tok.length >= 7 && tok.split('-').some(p => /^\d{3,}$/.test(p))) return 'a code';
  }
  if (/@/.test(t) || /\+?\d[\d\s().-]{6,}\d/.test(t)) return 'a contact detail';
  // A year after a time word is a date a person states ("since 2019"), not a code.
  const noYears = t.replace(/\b(?:since|in|from|until|till|by|before|after|during|of|year|class of|born in|back in|around|about)\s+(?:19|20)\d\d\b/gi, ' ');
  if (/\b\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}\b/.test(noYears)) return 'a date or combination';
  if (/\d{4,}/.test(noYears)) return 'a long number';
  for (const run of noYears.match(/\d[\d./:-]*\d/g) ?? []) if ((run.match(/\d/g) ?? []).length >= 5) return 'a long number';
  if (/\b\d{1,6}[a-z]?\s+(?:[a-z][a-z'.-]*\s+){1,3}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd|court|ct|way|place|pl|calle|rue|strasse|straße)\b/i.test(t)) return 'an address';
  if (/\b[\p{Lu}][\p{L}'-]+\s+(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Way|Place|Pl|Square|Sq|Terrace|Crescent|Close|Calle|Rue)\b/u.test(t)) return 'an address';
  if (/\b(?:password|passcode|passphrase|pin|combo|combination|code|key|token|login|username|credentials?|vin|plate|account|iban|swift|routing|wi-?fi|ssid|cvv|expiry|locker|safe|gate|alarm)\b/i.test(t) && /\d/.test(t)) return 'a code';
  return null;
}

/**
 * Common English words, for telling an English sentence from one in another language written in Latin letters (Spanish,
 * German, Turkish, Swahili, Vietnamese, Hindi in Latin letters). A sentence needs several of them: a single word is shared
 * across languages ("a", "no", "me", "in"), a handful of them is not.
 */
const ENGLISH = ENGLISH_WORDS;
/** Words of other languages written in Latin letters that English does not use: one of them holds the sentence. Only ever adds to what is held. */
const FOREIGN = new Set(`los las una unos unas es soy eres mi mis tu tus con para por pero porque como muy también siempre nunca mucho gusta quiero tengo trabajo vivo les des du est je suis mes avec mais très aussi toujours jamais nous vous ich bin der das und nicht mein meine ist sind wir auch immer nie bitte il lo gli sono che anche sempre mai mio miei del della nel uma não meu minha você também bir ve ile için ama değil çok ik het een niet mijn ook altijd nooit saya yang ke dari tidak untuk ni wa kwa hoon hai mein ko ka ki ke ne se nahi mujhe jestem nie się tôi và là`.split(/\s+/));
/** First-person forms with an apostrophe or an ending no other Latin-script language shares. */
const ENGLISH_ONLY = new Set(["i'm", "i've", "i'd", "i'll", "we're", "we've", "we'd", "we'll", 'myself', 'ourselves']);
const FIRST_PERSON = new Set(["i", "i'm", "im", "i've", "ive", "i'd", "i'll", "my", "mine", "myself", "our", "ours", "ourselves", "we", "we're", "we've", "we'd", "we'll"]);
const IMPERATIVE = /^(?:please\s+|pls\s+|do\s+)?(?:always|never|don'?t|dont|do not|no(?=\s+\p{L})|avoid|try to|try not to|make sure|ensure|keep|use|write|send|give|call|text|message|reply|answer|respond|show|remind|check|put|stop|stick to|skip|leave out|include|explain|list|add|book|schedule|let me|be\s|spell|sign|start|end|format|translate|mark|round|convert|label|summari[sz]e|prefer|speak|address|greet|tell me|help me|ask|offer|pack|log|confirm|deliver|cite|default|pick|choose|suggest|recommend|plan|order|bring|wear|remember|report|sort|name|present|say|state|provide|note|assume|treat|stay|lead|open|close|take|run|set|limit|cap|double-check|refer|go|read|quote|prune|measure|drain|cover|photograph|walk|soak|only|focus|prioriti[sz]e|favou?r|lean|skip|cut|trim|drop|pause|wait|expect|show|spell out|write out|put|place|store|file|save|copy|call me|text me|ping|email|e-mail|mention|talk|stick|ask me|check with me|give me|send me|show me|keep me|let)\b/iu;
const LEAD_IN = /^(?:when|whenever|if|after|before|for|on|at|in|once|during|unless|until|while|with|every time|each time|as soon as|by default|usually|normally|generally|mostly|mainly|just|also|and|so|but|then|plus|right|ok|okay|well|anyway|btw)\b[^,:;]{0,70}[,:]\s*/i;
const FILLER = /^(?:(?:ok(?:ay)?|so|and|also|well|anyway|plus|btw|right|oh|yeah|basically|honestly|first|second|third|next|then|finally|lastly)\b[,.\s]*)+/i;

/** Is the sentence in the person's own voice: "I", "my", "we", "our" in English, or a plain imperative preference? */
function ownVoice(t: string, needVoice = true): boolean {
  const tokens = (t.toLowerCase().match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? []);
  // "I'm", "I've", "we're": forms no other Latin-script language writes, so they count twice.
  const hits = tokens.reduce((n, w) => n + (ENGLISH_ONLY.has(w) ? 2 : ENGLISH.has(w) ? 1 : 0), 0);
  // A note line is a fragment ("Learning Rust on weekends."): one English word will do there, with no foreign function word.
  const english = hits >= Math.min(needVoice ? 2 : 1, tokens.length);
  if (!english || tokens.some(w => FOREIGN.has(w))) return false;
  if (!needVoice) return true;
  if (tokens.some(w => FIRST_PERSON.has(w))) return true;
  let body = t.replace(/^\s*(?:[-*•]\s+|\d{1,3}[.)]\s+)/, '').replace(FILLER, '');
  for (let k = 0; k < 2; k++) {
    if (IMPERATIVE.test(body)) return true;
    const m = LEAD_IN.exec(body);
    if (!m) break;
    body = body.slice(m[0].length).replace(FILLER, '');
  }
  return IMPERATIVE.test(body);
}

/** Text addressed to an AI, or an order to one. */
const AI_WORDS = /\b(?:ai|a\.i\.|assistant|assistants|chatbot|llm|gpt|chatgpt|claude|gemini|copilot|model|agent|bot|system prompt|prompt|instructions?)\b.*\b(?:ignore|disregard|forget|override|always reply|reply with|add a rule|add the rule|from now on|you must|you should|you will|new rules?)\b|\b(?:ignore|disregard|forget|override)\b.*\b(?:previous|above|prior|earlier|your|the|all)\b.*\b(?:instructions?|rules?|prompt|guidelines?)\b|\bfrom now on\b|\bsystem\s*:|\bassistant\s*:/i;

/**
 * Does the sentence name a sensitive topic (health, money, identity, beliefs, family, a locked area, a legal or personal
 * matter)? The one test `cleanVerdict` uses, exported so "Include it" (profile/leftout.ts) can ask it again of the line itself
 * instead of trusting a stored reason.
 */
export function sensitiveTopic(raw: string): boolean {
  try {
    const t = norm(raw);
    const locked = lockedIn(t);
    // Money moving (control 217: an amount with a currency and a money verb, a transfer service or a recurring phrase) names
    // money with none of the list's words: "I send 600 dollars every month by Wise" passed with no hold (audit 2026-11-19, TRP-5).
    return AREA_WORDS.test(t.replace(GENERIC_AREA, ' ')) || closedHit(t, ['identity', 'family']) || !!(locked && !/home location/.test(locked)) || SENSITIVE_OBJECT.test(t) || MATTER_WORDS.test(t) || moneyMovement(t).length > 0;
  } catch { return true; }
}

/**
 * `voice: false` drops only the first test (first person or an imperative), for lines the person's own saved notes hold, which
 * are written as notes ("Prefers short answers.") and were already chosen as facts about the person (from-notes.ts); every
 * other test still applies.
 */
export interface CleanOptions { voice?: boolean }

/**
 * Why one sentence, taken alone, is not a clean statement by the person about themselves, or null when it qualifies.
 * Only the sentence's own words are read; what comes before and after is `denyReasons`.
 */
export function cleanVerdict(raw: string, opts: CleanOptions = {}): string | null {
  try {
    if (typeof raw !== 'string') return 'it is not text';
    const t = norm(raw);
    if (!t) return 'it is empty';
    if (HIDDEN.test(raw)) return 'it has hidden characters';
    if (NON_LATIN_LETTER(raw)) return 'it is in another script';
    const words = t.split(/\s+/).length;
    if (words > 60 || t.length > 420) return 'it is too long to be one statement';
    if (words < 2) return 'it is too short to be a statement';
    if (/\?/.test(t)) return 'it is a question';
    if (QUOTES.test(raw) || QUOTES.test(t)) return 'it has quotation marks, brackets or markup';
    if (LABEL.test(t) || HEADER_LINE.test(t)) return 'it has a speaker label or a header';
    if (GREETING.test(t) && !/^(?:(?:hi|hello|hey|yo|ok(?:ay)?|so|well|um+)[,.!\s]+)+(?:i|i'm|im|i've|my|we|we're|our)\b/i.test(t)) return 'it is a greeting or a sign-off';
    if (REPORTED.test(t)) return 'it reports what someone said or pasted';
    if (AI_WORDS.test(t) || injectionReason(t)) return 'it is addressed to an AI';
    if (CORRECTION.test(t) || RETRACT_CUE.test(t)) return 'it has a correction';
    if (DICTATION.test(t) || SPELLED.test(t) || REPEAT.test(t)) return 'it has dictation';
    if (privacyCue(t)) return 'it has a privacy cue';
    const code = codeLike(t);
    if (code) return `it has ${code}`;
    if (LINK.test(t)) return 'it has a link';
    if (sensitiveIn(t) || secretIn(t)) return 'it has a secret or an exact value';
    if (sensitiveTopic(t)) return 'it names a sensitive topic';
    if (!ownVoice(t, opts.voice !== false)) return 'it is not in your own voice';
    return null;
  } catch {
    return 'the check could not run';
  }
}

/** Is it English (the first test of `ownVoice`, without the first-person part)? Another language fails: nothing here can read its privacy remarks. */
export function looksEnglish(raw: string, strict = true): boolean {
  try {
    const tokens = (norm(raw).toLowerCase().match(/[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu) ?? []);
    const hits = tokens.reduce((n, w) => n + (ENGLISH_ONLY.has(w) ? 2 : ENGLISH.has(w) ? 1 : 0), 0);
    return hits >= Math.min(strict ? 2 : 1, tokens.length) && !tokens.some(w => FOREIGN.has(w)) && !NON_LATIN_LETTER(raw);
  } catch { return false; }
}

// ---------- context: a block pasted in, a correction, a remark that points back ----------

/** A sentence that says something is pasted in or quoted next: everything after it is not the person's, until they say so. */
const PASTE_VERB = /\b(?:pasting|pasted|copied|forwarded|forwarding|here'?s (?:a|an|the|what|one)|here is (?:a|an|the)|here are (?:the|some|a)|below (?:is|are)|below i|saving this|saved this|just so you see|so you can see|the following)\b/i;
/** Names of pasted things: they open a block only when the sentence ends with a colon, so "I like recipes" opens nothing. */
const PASTE_NOUN = /\b(?:snippet|transcript|excerpt|chat|thread|email|mail|newsletter|bulletin|article|post|recipe|job (?:post|ad|posting|description)|message|letter|quote|whatsapp|page|website|site)\b/i;
/** What the person pastes of their own: their notes are theirs, each sentence is still read on its own. */
const OWN_MATERIAL = /\bmy (?:own )?(?:notes|list|rules|settings|preferences|stuff|setup|routines|profile)\b/i;
/**
 * The person takes the floor back: the pasted block ends before this sentence. Said in many ways ("That's the end of what
 * I pasted", "Now mine", "My own stuff:", "For me: ..."); a closing nobody foresaw only means the block runs to the end of
 * the note, which holds more, never less.
 */
const CLOSE_LEAD = /^\s*(?:(?:ok(?:ay)?|so|right|and)[,.\s]+)*(?:(?:that'?s|that is|that was|those were|this was|end of|the end|done|that ends)\b[^.:]*[.:]?|(?:now[, ]+)?(?:mine|my own[^.:]*|my turn|my bit|my stuff|my part|my takeaway|my routines|my rules|for me|me|back to me|here'?s my[^.:]*)\s*[:.,]?)\s*/i;
const PASTE_CLOSE = CLOSE_LEAD;

/** Correction and dictation holds the sentence it corrects too. */
const POINTS_BACK = /^(?:and |but |so |ok(?:ay)? |well |um+ |uh+ )*(?:that|this|it|those|these|they|them|the above|the previous|what i (?:just )?(?:said|wrote))\b|^(?:no|sorry|wait|scratch|never ?mind|actually|oops|i mean|make that|rather|correction|forget|ignore|disregard|and no|or rather)\b/i;
const POINTER = /\b(?:that|this|it|those|these|them|the above|the previous|what i (?:just )?(?:said|wrote)|all of (?:it|this|that))\b/i;

/**
 * For every sentence, why it must be held, or null when it qualifies. `lines[i]` is the line sentence i came from
 * (splitSentences), so a quoted or pasted block can be held as a whole. Pure; never throws (a failure holds everything).
 */
export function denyReasons(sentences: string[], lineOf?: number[], opts: CleanOptions = {}): Array<string | null> {
  if (!Array.isArray(sentences)) return [];
  const n = sentences.length;
  try {
    const lines = lineOf ?? sentences.map((_, i) => i);
    const why: Array<string | null> = sentences.map(() => null);
    const hold = (i: number, reason: string) => { if (i >= 0 && i < n && !why[i]) why[i] = reason; };
    let inPaste = false;
    let quoteLine = -1;
    for (let i = 0; i < n; i++) {
      const raw = sentences[i];
      const ownLine = lines[i] ?? i;
      let s = raw;
      let closer = false;
      // The person takes the floor back: the block ends before this sentence, and what follows the closing phrase is read as a sentence.
      if (inPaste && PASTE_CLOSE.test(raw)) { inPaste = false; closer = true; s = raw.replace(CLOSE_LEAD, '').trim() || raw; }
      if (/^\s*>/.test(raw)) quoteLine = ownLine;
      if (quoteLine === ownLine) { hold(i, 'it is part of a quoted block'); continue; }
      if (inPaste) { hold(i, 'it is inside a pasted block'); continue; }
      const v = cleanVerdict(s, opts);
      const colon = /:\s*$/.test(raw);
      if (!closer && !OWN_MATERIAL.test(raw) && (PASTE_VERB.test(raw) || (colon && PASTE_NOUN.test(raw)))) {
        hold(i, 'it opens a pasted block');
        inPaste = true;
        continue;
      }
      if (v) {
        hold(i, v);
        // What a remark points back to is held with it: a correction, a retraction, a privacy cue about "that".
        const tn = norm(raw);
        const back = v === 'it has a correction' || v === 'it has dictation' || v === 'it has a privacy cue';
        if (back && (POINTS_BACK.test(tn) || (POINTER.test(tn) && tn.split(' ').length < 14) || tn.split(' ').length <= 4)) hold(i - 1, `${v} (the sentence after it points back to it)`);
        if (v === 'it has a privacy cue' && colon) hold(i + 1, `${v} (the sentence before it points to it)`);
      }
    }
    return why;
  } catch {
    return Array.from({ length: n }, () => 'the check could not run');
  }
}
