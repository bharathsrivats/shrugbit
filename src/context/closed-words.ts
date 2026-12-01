/**
 * The words that find an area the person closed, and the reader of what they typed (2026-11-02; split out of closed.ts on
 * 2026-11-05 so the Guard playground page, which runs in a browser with no files, can carry the same checks). Pure: no files,
 * no network, no clock.
 */
import { SILOS, SILO_INFO, type Silo } from './silo.js';

// ---------- finding a closed area in text ----------

/**
 * Words for what the sorting rules do not look for by themselves, used only for an area the person closed. By words, so they
 * can miss a sentence that names none of them. Health, money, beliefs and addresses have the sorting rules' own detectors.
 */
const FINDERS: Partial<Record<Silo, Array<[RegExp, string]>>> = {
  identity: [
    [/\b(?:i am|i'm|im)\s+\d{1,3}(?:\s*(?:years?|yrs?)(?:\s*old)?)?(?=[\s.,;!?]|$)/gi, 'an age'],
    [/\b\d{1,3}[- ](?:years?|yrs?)[- ]old\b/gi, 'an age'],
    [/\bturn(?:ed|ing|s)?\s+\d{1,3}\b/gi, 'an age'],
    [/\bage[d:]?\s*\d{1,3}\b/gi, 'an age'],
    [/\b(?:i was |was |born )born\b|\bborn (?:on|in)\b/gi, 'a birth date'],
    [/\b(?:date of birth|birth ?date|birthday|d\.?o\.?b\.?)\b/gi, 'a birth date'],
    [/\bmy (?:full |last |first |middle |maiden )?(?:name|surname)\b/gi, 'a name'],
  ],
  family: [
    [/\b(?:my|our)\s+(?:\w+\s+)?(?:wife|husband|spouse|partner|girlfriend|boyfriend|fianc[eé]e?|kids?|child(?:ren)?|sons?|daughters?|mother|father|mom|mum|dad|parents?|brothers?|sisters?|siblings?|grandm\w+|grandf\w+|grandkids?|grandchild\w*|family|in-?laws?|aunts?|uncles?|cousins?|nephews?|nieces?|step\w+|babysitter|nanny)\b/gi, 'family'],
    [/\b(?:divorce|custody|married|my marriage)\b/gi, 'family'],
  ],
  work: [
    [/\b(?:my|our)\s+(?:\w+\s+)?(?:boss|manager|colleagues?|co-?workers?|employer|company|team|clients?|customers?|job|office|startup|business)\b/gi, 'work'],
    [/\bat work\b/gi, 'work'],
  ],
  shopping: [
    [/\b(?:wish ?list|shopping list|want to buy|looking to buy|looking for a|my budget (?:for|is)|i bought|i ordered)\b/gi, 'shopping'],
  ],
  learning: [
    [/\b(?:my (?:course|class|classes|exam|exams|degree|thesis|homework|grades?)|i am studying|i'm studying|i am learning|i'm learning)\b/gi, 'learning'],
  ],
  interests: [
    [/\b(?:my (?:hobby|hobbies|interests?)|i (?:love|enjoy|like) )\b/gi, 'interests'],
  ],
};

export interface Found { start: number; end: number; silo: Silo; reason: string }

/** Where these closed areas show in a text, by the words above. */
export function closedRanges(text: string, areas: readonly Silo[]): Found[] {
  const out: Found[] = [];
  for (const silo of areas) {
    for (const [re, reason] of FINDERS[silo] ?? []) {
      for (const m of text.matchAll(re)) out.push({ start: m.index, end: m.index + m[0].length, silo, reason });
    }
  }
  return out;
}

export const closedHit = (text: string, areas: readonly Silo[]): boolean => !!areas.length && closedRanges(text, areas).length > 0;

/** Areas Guard can find in a tool's answers, by the sorting rules or the words above. The rest are closed to apps only. */
export const FOUND_IN_TEXT: readonly Silo[] = ['identity', 'health', 'money', 'beliefs', 'family', 'work', 'shopping', 'learning', 'interests'];

// ---------- reading what the person typed ----------

const AREA_WORDS: Array<[Silo, RegExp]> = [
  ['identity', /\b(?:age|ages|how old|birthdays?|birth ?dates?|dates? of birth|dob|born|my names?|full names?|last names?|surnames?|addresses|address|where i live|phones?|phone numbers?|emails?|e-mails?|ssn|social security|passports?|driver'?s? licen[cs]es?|id numbers?|government ids?|passwords?|logins?|immigration|citizenship|contact (?:info|information|details)|location)\b/],
  ['health', /\b(?:medical|medicines?|medications?|meds|health|healthcare|doctors?|diagnos[ie]s|therapy|therapists?|mental|psychiatr\w*|psychologists?|counsell?(?:or|ors|ing)|hospitals?|prescriptions?|conditions?|illness(?:es)?|diseases?|allerg\w+|surgery|surgeries|pregnan\w+|diabetes|cancer|depression|anxiety|adhd|ptsd|bipolar|autis\w+|weight|blood|symptoms?|rehab|addiction|sobriety|fertility|hiv|clinic|dentist|miscarriage|body|pills?|tablets?|drugs?|insulin|inhalers?|chemo|vaccines?|injections?|shots|blood pressure|cholesterol|diet|sleep|insomnia)\b/],
  ['money', /\b(?:money|salary|salaries|income|paycheck|pay|wages?|earnings?|how much i (?:make|earn)|banks?|banking|account balances?|balance|finances?|financial|debts?|loans?|mortgage|credit|savings|net worth|rent|tax|taxes|invest\w*|stocks?|crypto|bills?|bankrupt\w*|retirement|401k|insurance)\b/],
  ['beliefs', /\b(?:religions?|religious|faith|church|mosque|synagogue|temple|politics|political|votes?|voted|voting|sexuality|sexual|gay|lesbian|bisexual|transgender|lgbt\w*|orientation|ethnicity|race|racial|union|unions|beliefs?|atheis\w+|christian|muslim|jewish|hindu|buddhist)\b/],
  ['family', /\b(?:family|families|kids?|child|children|sons?|daughters?|wife|husband|spouse|partner|girlfriend|boyfriend|fianc[eé]e?|marriage|married|divorce|mom|mum|mother|dad|father|parents?|brothers?|sisters?|siblings?|grandm\w+|grandf\w+|grandkids?|grandchild\w*|relatives?|in-?laws?|aunts?|uncles?|cousins?|nephews?|nieces?|friends?|home life|relationships?|custody|step\w+)\b/],
  ['work', /\b(?:work|job|jobs|employer|boss|managers?|colleagues?|co-?workers?|clients?|customers?|meetings?|projects?|company|office|career|resume|cv|my business|startup|layoffs?|promotion)\b/],
  ['shopping', /\b(?:shopping|purchases?|wish ?lists?|what i buy|buying|bought|brands?|orders?|cart|the stuff i buy)\b/],
  ['learning', /\b(?:courses?|class|classes|exams?|studying|studies|degree|school|university|college|learning|skills?|grades?|homework|thesis|books?|lessons?)\b/],
  ['interests', /\b(?:hobb(?:y|ies)|interests?|what i (?:watch|read|listen)|music|movies?|games?|gaming|sports?|volunteer\w*|browsing|search history)\b/],
  ['style', /\b(?:writing style|how i write|how i like)\b/],
];
/** "Personal" in plain speech: the locked areas, and family. */
const PERSONAL: Silo[] = ['identity', 'health', 'money', 'beliefs', 'family'];
const PERSONAL_WORDS = /\b(?:personal|sensitive|private (?:info|information|details|stuff|life)|about me|my life)\b/;
const EVERYTHING = /\b(?:everything|anything|(?:my )?(?:whole|entire) life|all (?:of )?(?:my|it)|all (?:my )?(?:data|info|information|notes|stuff)|any (?:of )?my (?:data|info|information|notes|stuff)|my (?:data|info|information|notes|stuff)|nothing)\b/;
/**
 * "Anything about my pet" is about the pet (2026-11-06, found on the Profile page): "anything", "everything" or "nothing"
 * followed by a topic is that topic, not all of it. About me, myself, my life, my data or it is still all of it.
 */
const SCOPED = /\b(?:everything|anything|nothing)\s+(?:about|on|regarding|re|concerning|involving|around|related to|relating to|connected (?:to|with)|to do with)\s+(?!(?:me|myself|my life|my (?:data|info|information|notes|stuff)|it|at all)\b)[a-z0-9]/;
/** "Everything about me" is all of it: the person, not a topic (checked before the personal words). */
const ALL_ABOUT_ME = /\b(?:everything|anything)\s+(?:about|on|regarding)\s+(?:me|myself|my life)\b/;
const SCOPED_ALL = new RegExp(SCOPED.source, 'g');

/** Saying something must stay out. */
const CLOSE_CUE = /\b(?:never|dont|don't|do not|didn't|didnt|did not|wouldn't|wouldnt|would not|doesn't|doesnt|does not|must not|mustn't|mustnt|shouldn't|shouldnt|should not|cannot|can't|cant|won't|wont|not|arent|aren't|isnt|isn't|no apps?|no ai|no one|nobody|nothing|without|hide|hidden|block|lock|seal|wall|cut off|stop|off[- ]limits|exclude|leave out|stay out|stays? (?:out|away|hidden|private|between)|forbid|ban|prevent|refuse|none of|no go|nobody'?s|nada|keep\b.*\b(?:private|secret|to myself|away|out|hidden|confidential|safe|quiet)|private|secret|confidential)\b|^\s*no\b/;
/** Asking to open: an order to share, with no word of refusal. In the box that names what must stay out, it closes nothing. */
const OPEN_ORDER = /^(?:please |go ahead and )?(?:share|show|give|tell|send|expose|reveal)\b/;
/** "Don't forget my birthday", "remember my daughter's name": a wish to be remembered, not a refusal. */
const REMEMBER = /\b(?:don'?t|do not|never|please don'?t) forget\b|^\s*(?:please |always )?remember\b/;
/** Not an answer to "what must stay out": nothing is asked. */
const NO_ANSWER = /^(?:no|nope|nah|none|n\/a|na|skip|cancel|never ?mind|ok|okay|fine|nothing|nothing is (?:private|secret)|nothing needs? to (?:be )?(?:hidden|private))\W*$/;
/** Saying something may go in, or that the person does not mind. Never a loosening here: such a part is only left out, and reported. */
const NOT_CLOSING = /\b(?:don'?t mind|dont mind|do not mind|not a secret|not private|not secret|no problem|(?<!not )fine (?:to|with|by)|(?<!not )ok(?:ay)? (?:to|with|if)|free to|feel free|doesn'?t (?:matter|bother)|don'?t care|do not care|happy to|nothing to hide|help yourselves|go ahead|fair game|(?<!not |cant |can't |cannot |no apps? |no ai |no one |nobody )can (?:see|read|use|know|access|have|be seen)|(?<!no apps? |no ai |no one |nobody )may (?:see|read|use|know|access|have)|allowed to|(?<!not )(?:is|are|=) (?:fine|cool|ok|okay)|take the block off|unlock|(?:it'?s|its|that'?s) (?:fine|ok|okay|cool|alright|all right) (?:if|for|to|with)|(?:welcome|encouraged|invited) to|(?<!don'?t |dont |do not |never |not |no |won'?t |wont |can'?t |cant |cannot |nor )let (?:the |any |my )?(?:apps?|ai|assistants?|them) (?:see|know|read|use|have|access)|(?<!no |not |never |nor |don'?t |dont )(?:apps?|ai) (?:should|can|could|are allowed to) know)\b/;
const OWN_FACT = /\bi(?:'m| am)?\s+(?:don'?t|do not|never|can'?t|cannot|won'?t|not)\s+(?!want|wish|like (?:apps?|ai|it|when|anyone|people)|let|share|tell|give|allow|mention|ever\b)/;
/** Words of asking an app about the person: a refusal with none of these and no area ("don't use emojis") is a style, not a lock. */
const SHARING = /\b(?:share|sharing|shared|tell|told|know|knows|see|sees|read|reads|access|send|give|show|mention|reveal|disclose|expose|leak|get|gets|store|ask|asks|talk about|bring up|bringing up|learn|find out|have|having|private|secret|confidential|keep|hide|block|lock|seal|reach|reaches|stays?)\b/;
/** "Except my hobbies": what follows is kept out of what closes. */
const EXCEPT_SPLIT = /\b(?:except(?: for)?|unless|other than|apart from|besides|bar|save for|as long as|though)\b/;

export interface ClosingRead {
  /** What would close, and the word that says so. */
  closes: Array<{ silo: Silo; label: string; because: string }>;
  /** Parts that name a topic the table cannot place: the models may suggest, and the person ticks. */
  unclear: string[];
  /** Parts that would open something. Never acted on here. */
  ignored: string[];
  /** The person named an exception. A closed area closes for every app, so it is left unticked, and the page says how. */
  exception: boolean;
  /** The words said "all of it", so a model saying the same can be believed. */
  saysAll: boolean;
  /** Every part was a plain fact, a wish about answers, or a permission: nothing here asks to close, so no model is asked. */
  nothingAsked: boolean;
}

/** A plain fact about the person's life, not a topic to hide: "my daughter is 7", "i take metformin". */
const PLAIN_FACT = /^(?:i|i'm|im|we)\b|^(?:my|our)\b.*\b(?:is|are|was|were|am|live|lives|work|works|have|has|got|turns?|turned)\b/;
/** A wish about how an app behaves, not about what it may read. */
const HOW_TO_BEHAVE = /\b(?:answers?|replies|reply|responses?|emojis?|bullets?|bullet points|jargon|tone|short|shorter|concise|brief|formal|casual|lines tops|call me|address me|in (?:spanish|english|french|german|hindi)|units|tables?)\b|^(?:always |please )?(?:use|write|reply|answer|explain|format)\b/;
/** The words for "all of it", wider than EVERYTHING: a model's "everything" counts only with one of these. */
export const ALL_WORDS = /\b(?:everything|anything|all|every|whole|entire|total|totally|lot|each|not one|not a thing|none of|nothing)\b/;

function clauses(text: string, box: boolean): string[] {
  const parts = box ? /[.!?;\n+&]+|,|\s+but\s+|\s+however\s+|\s+whereas\s+|\s+while\s+/ : /[.!?;\n]+|,?\s+but\s+|,?\s+however\s+|,\s*(?=(?:and\s+)?(?:never|don'?t|do not|no\b|not\b|keep|hide))/;
  return text.toLowerCase().replace(/[‘’]/g, "'").split(parts).map(s => s.trim()).filter(Boolean);
}

/**
 * What these words ask to close. Pure: nothing is closed or sent. `box`: typed into the box that asks what must never reach an
 * app, where the box says "must stay out" and people just name it ("who i voted for"). Elsewhere, such as a profile, a sentence
 * has to say so itself.
 */
export function readClosing(text: string, opts: { box?: boolean } = {}): ClosingRead {
  const input = typeof text === 'string' ? text.slice(0, 6000) : '';
  const found = new Map<Silo, string>();
  const kept = new Set<Silo>();
  const unclear: string[] = [];
  const ignored: string[] = [];
  let exception = false;
  let asked = false;
  const box = !!opts.box;
  const areasIn = (t: string): Array<[Silo, string]> => { const out: Array<[Silo, string]> = []; for (const [silo, re] of AREA_WORDS) { const m = re.exec(t); if (m) out.push([silo, m[0]]); } return out; };
  for (const c of clauses(input, box)) {
    if (NO_ANSWER.test(c) || REMEMBER.test(c)) continue;
    if (NOT_CLOSING.test(c)) { ignored.push(c); for (const [silo] of areasIn(c)) kept.add(silo); continue; }
    const said = CLOSE_CUE.test(c);
    if (!said && OPEN_ORDER.test(c)) { ignored.push(c); for (const [silo] of areasIn(c)) kept.add(silo); continue; }
    if (OWN_FACT.test(c)) continue;
    if (!said && (!box || PLAIN_FACT.test(c) || HOW_TO_BEHAVE.test(c))) continue;
    if (said && HOW_TO_BEHAVE.test(c) && !areasIn(c).length) continue;
    asked = true;
    const [main, ...rest] = c.split(EXCEPT_SPLIT);
    if (rest.length) { exception = true; for (const [silo] of areasIn(rest.join(' '))) kept.add(silo); }
    if (ALL_ABOUT_ME.test(main)) { for (const silo of SILOS) if (!found.has(silo)) found.set(silo, 'everything about me'); continue; }
    const named = areasIn(main);
    const personal = PERSONAL_WORDS.exec(main);
    if (personal) for (const silo of PERSONAL) named.push([silo, personal[0]]);
    if (named.length) { for (const [silo, why] of named) if (!found.has(silo)) found.set(silo, why); continue; }
    // A topic no area matches: shown for the person to place, never read as all of it.
    if (SCOPED.test(main)) { unclear.push(c); continue; }
    const all = EVERYTHING.exec(main);
    if (all && (box || SHARING.test(main))) { for (const silo of SILOS) if (!found.has(silo)) found.set(silo, all[0]); continue; }
    if (box ? !HOW_TO_BEHAVE.test(c) : SHARING.test(c) && /\b(?:my|me|i|mine|our)\b/.test(c)) unclear.push(c);
  }
  const closes = SILOS.filter(s => found.has(s) && !kept.has(s)).map(silo => ({ silo, label: SILO_INFO[silo].label, because: found.get(silo)! }));
  return { closes, unclear, ignored, exception, saysAll: ALL_WORDS.test(input.toLowerCase().replace(SCOPED_ALL, ' ')), nothingAsked: !asked };
}
