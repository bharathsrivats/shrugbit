/**
 * Silos: which part of a person's life a note belongs to, and how carefully it is handled.
 *
 * The rule that runs through everything here: automation may only TIGHTEN.
 * A model or a detector can move a note into a stricter silo or keep it out of a
 * connection; only the user can loosen. Nothing in this file decides to share.
 */

// Pasted credentials by their shape. Like control 217's money rule, not part of detectRanges,
// hasSecret or secretRanges, which tests/guard-speed-equivalence.test.ts holds byte-identical to a frozen copy: it runs in ruleSilos,
// the sentence sorter (src/sentinel/analyze.ts), note ids and the profile's secret checks. Guard and the X-ray page do not read it yet.
import { credentialShapes } from './credential-shapes.js';
import { asciiDigits } from './digits.js';
import { normalView, withView } from './text-view.js';
import { extraView } from './text-view-extra.js';
export type Silo = 'identity' | 'health' | 'money' | 'beliefs' | 'family' | 'work' | 'shopping' | 'learning' | 'interests' | 'style' | 'other';
export type Posture = 'locked' | 'careful' | 'open';
export type SiloBy = 'user' | 'model';

export const SILOS: Silo[] = ['identity', 'health', 'money', 'beliefs', 'family', 'work', 'shopping', 'learning', 'interests', 'style', 'other'];

export const SILO_INFO: Record<Silo, { label: string; posture: Posture; blurb: string }> = {
  identity: { label: 'Identity', posture: 'locked', blurb: 'Name, contact details, exact address, ID numbers, passwords, immigration and legal status.' },
  health: { label: 'Health', posture: 'locked', blurb: 'Conditions, medication, allergies, body, mental health.' },
  money: { label: 'Money', posture: 'locked', blurb: 'Your own income, debts, savings, rent, credit, taxes, investments.' },
  beliefs: { label: 'Beliefs and background', posture: 'locked', blurb: 'Religion, politics, sexuality, ethnicity, union membership: what privacy laws protect most.' },
  family: { label: 'Family and home', posture: 'careful', blurb: 'Partner, children, relatives, home life.' },
  work: { label: 'Work', posture: 'careful', blurb: 'Job, employer, colleagues, meetings, projects, business documents.' },
  shopping: { label: 'Shopping', posture: 'careful', blurb: 'Things to buy, purchase budgets, brands, wish lists.' },
  learning: { label: 'Learning', posture: 'open', blurb: 'Skills, courses, books, exams, things you are studying.' },
  interests: { label: 'Interests', posture: 'open', blurb: 'Hobbies, topics you follow, media taste, volunteering.' },
  style: { label: 'Style and tools', posture: 'open', blurb: 'How you like answers, formats, editors and tools.' },
  other: { label: 'Other', posture: 'careful', blurb: 'Not sorted yet, or fits nowhere else.' },
};

/**
 * Buckets: every silo splits into a few fixed subtopics, so a rule can say "work projects yes, work deals no".
 * A bucket is written silo/sub. The lists are short on purpose: a small model must choose among them reliably.
 */
export const SUBS: Record<Silo, string[]> = {
  identity: ['contact', 'address', 'ids', 'legal', 'immigration', 'account'],
  health: ['condition', 'medication', 'mental', 'body', 'care'],
  money: ['income', 'debt', 'savings', 'taxes', 'investments', 'spending'],
  beliefs: ['religion', 'politics', 'sexuality', 'ethnicity', 'union'],
  family: ['partner', 'children', 'relatives', 'friends', 'home'],
  work: ['role', 'projects', 'meetings', 'people', 'documents', 'deals'],
  shopping: ['wishlist', 'budget', 'brands', 'orders'],
  learning: ['courses', 'books', 'skills', 'languages'],
  interests: ['hobbies', 'media', 'topics', 'causes'],
  style: ['answers', 'formats', 'tools'],
  other: ['place', 'values', 'misc'],
};

export const BUCKETS: string[] = SILOS.flatMap(s => SUBS[s].map(sub => `${s}/${sub}`));

/** A tag the person made, filed under one of the eleven areas: "interests/t-social-media". */
export const CUSTOM_SUB = /^t-[a-z0-9][a-z0-9-]{0,40}$/;

export function isCustomBucket(x: unknown): boolean {
  if (typeof x !== 'string') return false;
  const [silo, sub, ...rest] = x.split('/');
  return rest.length === 0 && isSilo(silo) && CUSTOM_SUB.test(sub ?? '');
}

export function isBucket(x: unknown): x is string {
  return typeof x === 'string' && (BUCKETS.includes(x) || isCustomBucket(x));
}

/** A known subtopic of an area, or a tag the person made under it. */
export function isSub(silo: Silo, sub: string): boolean {
  return SUBS[silo].includes(sub) || CUSTOM_SUB.test(sub);
}

/** A bucket rule: an exact bucket, or "silo/*" for all of a silo's buckets. */
export function bucketMatches(rule: string, bucket: string): boolean {
  if (rule === bucket) return true;
  return rule.endsWith('/*') && bucket.startsWith(rule.slice(0, -1));
}

export const LOCKED_SILOS: Silo[] = SILOS.filter(s => SILO_INFO[s].posture === 'locked');
/** What a connection sees when nobody chose silos for it: everything except the locked ones. */
export const DEFAULT_SILOS: Silo[] = SILOS.filter(s => SILO_INFO[s].posture !== 'locked');

export function isSilo(x: unknown): x is Silo {
  return typeof x === 'string' && (SILOS as string[]).includes(x);
}

const RANK: Record<Posture, number> = { open: 0, careful: 1, locked: 2 };
export const siloRank = (s: Silo): number => RANK[SILO_INFO[s].posture];

/**
 * May `by` set this note's silo to `suggested`?
 * - The user may always set anything.
 * - The model never overrides the user.
 * - The model may classify an unclassified note, and may move a model-classified note to a STRICTER posture.
 * - Otherwise the first model classification is sticky, so a re-run can never loosen a note.
 */
export function mayAssign(current: { silo: Silo | null; by: SiloBy | null }, suggested: Silo, by: SiloBy): boolean {
  if (by === 'user') return true;
  if (current.by === 'user') return false;
  if (current.silo === null) return true;
  if (current.silo === suggested) return false;
  return siloRank(suggested) > siloRank(current.silo);
}

// ---------- deterministic detectors ----------

export interface RuleResult {
  silos: Silo[];
  reasons: string[];
  /** Looks like a password, key or card number. Never safe to share. */
  secret: boolean;
}

/** One match of one detector, with the exact characters it covers, so each sentence is judged by what is in it. */
export interface Detection {
  start: number;
  end: number;
  silo: Silo;
  sub: string;
  reason: string;
  secret: boolean;
}

/** An IBAN's own check: the first four characters moved to the end, letters read as numbers (A is 10), the whole mod 97 is 1. */
function ibanValid(iban: string): boolean {
  let rest = 0;
  for (const ch of iban.slice(4) + iban.slice(0, 4)) {
    const v = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rest = (rest * 10 + d.charCodeAt(0) - 48) % 97;
  }
  return rest === 1;
}

const luhn = (digits: string): boolean => {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
};

// A first-person cue keeps ordinary business text ("revenue of 2 million dollars") out of the personal silos.
const ME = String.raw`\b(?:my|i|i'm|i've|i'd|our|we|me|mine)\b`;
const near = (words: string) => new RegExp(`${ME}[^.!?\\n]{0,60}\\b(?:${words})\\b|\\b(?:${words})\\b[^.!?\\n]{0,30}\\b(?:my|mine|i)\\b`, 'i');

type Rule = [RegExp, Silo, string, string, boolean]; // pattern, silo, sub, reason, secret

const SECRET_RULES: Rule[] = [
  // The whole key, not its first line: the body lines reached the app. No END line: to the end.
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|[\s\S]*)/, 'identity', 'account', 'private key', true],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/, 'identity', 'account', 'API key', true],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/, 'identity', 'account', 'GitHub token', true],
  [/\bAKIA[0-9A-Z]{16}\b/, 'identity', 'account', 'AWS key', true],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, 'identity', 'account', 'Slack token', true],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'identity', 'account', 'Google key', true],
  // Developer keys the head-to-head bench found passing: each anchored on its own published shape.
  [/\bgithub_pat_[A-Za-z0-9_]{22,}/, 'identity', 'account', 'GitHub token', true],
  [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/, 'identity', 'account', 'Stripe key', true],
  // Starts only where a token can start (not inside a run of token characters), so a long run is read once, not once per
  // "eyJ" in it.
  [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, 'identity', 'account', 'sign-in token', true],
  [/\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@\/]+:[^\s@\/]+@[^\s\/]+/i, 'identity', 'account', 'address with a password', true],
  [/\baws_?secret_?access_?key\b\s*(?:is|=|:)\s*\S+/i, 'identity', 'account', 'AWS key', true],
  // "The password is in the drawer" or "...is the router admin one" names no password: skip ordinary words after "is".
  // "Pin code: 221005" is an Indian postal code (six digits, the first 1 to 8), not a secret.
  // "PIN: 221005" stays a secret: six digits after a bare PIN may be a UPI PIN.
  [/\b(?:password|passcode|passphrase|pin(?!\s*-?\s*code\b[^.!?\n\d]{0,6}[1-8]\d{2}\s?\d{3}(?!\d)))\b[^.!?\n]{0,40}?(?:\bis\b|=|:)\s*(?!(?:the|a|an|not|no|in|on|at|still|stored|written|saved|kept|same|different|required|needed|changed|reset|expired|missing|wrong|correct|weak|strong|too|very|also|now|under|with|for|from|somewhere|there|here|my|your|his|her|our|their)\b)\S+/i, 'identity', 'account', 'password', true],
  [/\b(?:api|secret|access)[ _-]?(?:key|token)\b\s*(?:is|=|:)\s*\S+/i, 'identity', 'account', 'API key', true],
];

const IDENTITY_RULES: Rule[] = [
  // An email address is found in detectRanges, from each "@".
  [/(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/, 'identity', 'contact', 'phone number', false],
  [/\b\d{3}-\d{2}-\d{4}\b/, 'identity', 'ids', 'social security number', false],
  [/\b(?:passport|driver'?s? licen[cs]e|social security|ssn|national id|aadhaar|itin|birth certificate)\b/i, 'identity', 'ids', 'ID document', false],
  // A number next to the name of an ID document is a secret, not only a mention of the document (lay-user and failure runs:
  // "Passport number: K84729163" reached an app with the Identity area ticked, and passed Guard with no chest). A date is not one.
  [/\b(?:passport|driver'?s? licen[cs]e|national id|id card|aadhaar|itin|social security|ssn)\b[^.\n]{0,40}?(?<![A-Za-z0-9-])(?!\d{4}-\d{1,2}(?:-\d{1,2})?(?![A-Za-z0-9-]))(?=[A-Za-z0-9-]*\d)[A-Za-z0-9][A-Za-z0-9-]{5,14}(?![A-Za-z0-9-])/i, 'identity', 'ids', 'ID document', true],
  [/\b(?:h-?1b|h-?4|l-?1|f-?1|stem opt|i-?485|i-?140|i-?94|green card|permanent resident|uscis|priority date|labor certification|visa status)\b/i, 'identity', 'immigration', 'immigration status', false],
  [/\bPERM\b/, 'identity', 'immigration', 'immigration status', false],
  [/\b(?:home address|my address|zip code|postal code)\b/i, 'identity', 'address', 'address', false],
  [/\b\d{1,5}\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Way|Pl|Place)\b/, 'identity', 'address', 'street address', false],
  // A bare "birthday" ("her birthday is in March") is not a date of birth; a full birth date is caught by "date of birth" or "dob".
  [near('date of birth|dob|full name|legal name|nationality|citizenship'), 'identity', 'ids', 'personal details', false],
];

const MEDICATION = /\b(?:prescription|dosage|insulin|metformin|antidepressant\w*|medication|chemo(?:therapy)?)\b/i;
const MENTAL = /\b(?:adhd|autis(?:m|tic)|bipolar|schizophreni\w*|anxiety|depression|depressed|therapist|therapy|psychiatrist)\b/i;
const CARE = /\b(?:doctor|physician|surgery|surgeon|hospital|clinic|vaccin\w*)\b/i;
const HEALTH_RULES: Rule[] = [
  [/\b(?:blood (?:type|pressure|sugar|test)|diagnos(?:is|ed|es)|prescription|dosage|insulin|metformin|antidepressant\w*|chemo(?:therapy)?|cancer|hiv|adhd|autis(?:m|tic)|bipolar|schizophreni\w*|diabet\w*|asthma|migraine|cholesterol|epilep\w*|celiac|hypertension|medication|allerg(?:y|ic|ies))\b/i, 'health', 'condition', 'health', false],
  [near('doctor|physician|therapist|therapy|psychiatrist|surgery|surgeon|hospital|pregnant|pregnancy|anxiety|depression|depressed|symptoms?|disabilit\\w*|vaccin\\w*|clinic'), 'health', 'condition', 'health', false],
];

const MONEY_RULES: Rule[] = [
  [/\b(?:routing number|account number|iban|swift code)\b/i, 'money', 'savings', 'bank details', false],
  [/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/, 'money', 'savings', 'IBAN', false],
  [/\b(?:credit score|net worth|salary band)\b/i, 'money', 'income', 'personal finance', false],
  [near('salary|income|earn|earnings|debt|debts|mortgage|loan|loans|savings|401k|401\\(k\\)|ira|roth|investments?|portfolio|taxes|tax return|bonus|rent(?!\\s+(?:or|a|an|one|some|bikes?|cars?|gear|equipment|out|it|them|kayaks?|boats?)\\b)|rsus?|stock options|paycheck|credit card|owe'), 'money', 'income', 'personal finance', false],
];

// Special categories: only precise first-person statements, because words like "vote", "union" or "race" are everyday work words.
const BELIEF_RULES: Rule[] = [
  [/\b(?:my|our)\s+(?:church|mosque|synagogue|temple|gurdwara|parish|congregation|pastor|imam|rabbi|priest)\b|\bi\s+(?:pray|attend (?:mass|church|mosque|synagogue|temple))\b|\b(?:fasting (?:for|during) ramadan|observ(?:e|ing) (?:ramadan|lent|shabbat|the sabbath))\b|\bi(?:'m| am)\s+(?:a\s+)?(?:muslim|christian|catholic|jewish|hindu|buddhist|sikh|mormon|atheist|agnostic|evangelical)\b/i, 'beliefs', 'religion', 'religion', false],
  [/\bi\s+(?:voted|vote|will vote|am voting|'m voting)\s+(?:for|against)\b|\bi(?:'m| am)\s+(?:a\s+)?(?:registered\s+)?(?:democrat|republican|socialist|libertarian|tory|labour (?:voter|member))\b|\bmy\s+(?:party membership|political (?:views|party))\b|\b(?:volunteer(?:ing|ed)?|canvass(?:ing|ed)?)\s+for\s+the\s+[A-Z][a-z]+\s+(?:party|campaign)\b/i, 'beliefs', 'politics', 'politics', false],
  [/\bi(?:'m| am)\s+(?:gay|lesbian|bisexual|bi|queer|pansexual|asexual|trans|transgender|nonbinary|non-binary)\b|\b(?:came|coming) out (?:as|to)\b|\bmy (?:sexual orientation|gender identity|boyfriend|girlfriend) and i\b(?=[^.!?\n]{0,40}\b(?:gay|lesbian|queer)\b)/i, 'beliefs', 'sexuality', 'sexuality', false],
  [/\bmy\s+(?:ethnicity|ethnic background|race|caste|tribe)\b|\bi(?:'m| am)\s+(?:of\s+)?[A-Z][a-z]+(?:-[A-Z][a-z]+)?\s+(?:descent|heritage|ethnicity)\b/i, 'beliefs', 'ethnicity', 'ethnicity', false],
  [/\bmy\s+union\s+(?:dues|rep|representative|local|card|membership)\b|\bi(?:'m| am)\s+(?:a\s+)?union member\b|\bjoined the [A-Za-z ]{0,30}union\b/i, 'beliefs', 'union', 'union membership', false],
  // The same statements in the third person, as AI memory lists write them ("Votes Green and volunteers for the local
  // party.", "Is Catholic.", "Is a union member."): precise forms only, naming a party, a faith or a union.
  [/\b(?:votes?|voted|voting)\s+(?:for\s+(?:the\s+)?)?(?:greens|green party|labour|labor party|conservatives?|tor(?:y|ies)|lib\s?dems?|liberal democrats?|democrats?|democratic party|republicans?|gop|socialists?|libertarians?|snp|plaid cymru|sinn f[eé]in|reform uk|ndp|bjp|aap)\b|\b(?:volunteers?|volunteered|volunteering|canvass(?:es|ed|ing)?|campaigns?|campaigned|campaigning)\s+for\s+(?:the|a|her|his|their)\s+(?:local\s+|national\s+|city\s+|county\s+|state\s+)?(?:[A-Z][a-z]+\s+)?(?:party|candidate|senator|congresswoman|congressman)\b|\b(?:is\s+(?:a\s+)?(?:card-carrying\s+)?member\s+of\s+the\s+[A-Za-z ]{0,25}\bparty|(?:is|was)\s+(?:a\s+)?party member)\b|\bsupports?\s+(?:the\s+)?(?:labour party|conservatives|tories|lib\s?dems|liberal democrats|democrats|republicans|greens|green party|snp|reform uk)\b/i, 'beliefs', 'politics', 'politics', false],
  // "Green" as a party only when written as a name: "votes Green", never "voted for the green option".
  [/\b(?:[Vv]otes?|[Vv]oted|[Vv]oting)\s+(?:for\s+(?:the\s+)?)?Green\b/, 'beliefs', 'politics', 'politics', false],
  [/(?:^|[.!?;]\s+)(?:is|was)\s+(?:a\s+)?(?:practicing\s+|practising\s+|devout\s+|lapsed\s+)?(?:muslim|christian|catholic|jewish|hindu|buddhist|sikh|mormon|atheist|agnostic|evangelical)\b|\b(?:attends|goes to)\s+(?:mass|church|mosque|synagogue|temple|gurdwara)\b/im, 'beliefs', 'religion', 'religion', false],
  // Leaving a faith is a belief too ("I am not Catholic anymore", "I do not believe anymore"): the rules locked "I am
  // Catholic" and missed both. The bare "I do not believe anymore" counts only as a whole sentence.
  [/(?:^|[.!?;]\s+)i(?:['’]m| am)? (?:not|no longer) (?:a\s+)?(?:practicing\s+|practising\s+|devout\s+)?(?:muslim|christian|catholic|jewish|hindu|buddhist|sikh|mormon|evangelical|religious|a believer|believer)\b|\b(?:lost my faith|left (?:the|my) (?:church|faith|religion|mosque|synagogue|temple)(?!\s+(?:parking|lot|car|hall|kitchen|building|office|steps|door|gym|basement|choir))|stopped believing(?=\s*(?:[.!?,;]|$|in (?:\d{4}|god|jesus|allah|religion|church|anything|college|high school)|(?:years|months|a while|long) ago|(?:after|when|around|sometime|since)\b))|ex-(?:mormon|muslim|catholic|christian|evangelical|jw)|(?:don['’]?t|do not|no longer) believe in (?:god|jesus|allah|religion|an afterlife|heaven))\b|(?:^|[.!?;]\s+)i (?:do not|don['’]?t|no longer) believe(?: anymore| any more)?\s*[.!]?\s*$/im, 'beliefs', 'religion', 'religion', false],
  [/(?:^|[.!?;]\s+)(?:is|identifies as)\s+(?:gay|lesbian|bisexual|queer|pansexual|asexual|transgender|nonbinary|non-binary)\b/im, 'beliefs', 'sexuality', 'sexuality', false],
  [/\b(?:is\s+(?:a\s+)?union member|belongs to (?:a|the)\s+[A-Za-z ]{0,20}union|pays union dues)\b/i, 'beliefs', 'union', 'union membership', false],
];


// Wider vocabulary for the locked silos, written from domain knowledge (common prescriptions, conditions,
// care, legal and immigration steps, access codes, tax forms, religious practice, campaign and union
// activity) in English, Spanish, French, German, Hindi and Chinese. Terms that are almost always personal
// match on their own; everyday words need a first-person cue (near). Matching errs toward locking.
// Word edges work for accented letters too: a term must not touch another letter or digit.
const T = (xs: string[]) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${xs.join('|')})(?![\\p{L}\\p{N}_])`, 'iu');
// Hindi and Chinese terms: scripts where "word edge" is not meaningful, so the term itself is enough. A Devanagari letter
// with a dot below (ज़, फ़, ड़) is typed either as one character or as the letter and the dot: both match.
const PRE_NUKTA: Record<string, string> = { 'क': '\u0958', 'ख': '\u0959', 'ग': '\u095A', 'ज': '\u095B', 'ड': '\u095C', 'ढ': '\u095D', 'फ': '\u095E', 'य': '\u095F' };
const nukta = (t: string) => t.replace(/[\u0958-\u095F]/gu, c => c.normalize('NFD')).replace(/([कखगजडढफय])\u093C/gu, (_, b: string) => `(?:${b}\u093C|${PRE_NUKTA[b]})`);
const RAW = (xs: string[]) => new RegExp(`(?:${xs.map(nukta).join('|')})`, 'u');

const MEDS = [
  'sertraline', 'fluoxetine', 'escitalopram', 'citalopram', 'paroxetine', 'venlafaxine', 'desvenlafaxine', 'duloxetine', 'bupropion',
  'mirtazapine', 'trazodone', 'amitriptyline', 'nortriptyline', 'buspirone', 'lamotrigine', 'valproate', 'divalproex', 'carbamazepine',
  'oxcarbazepine', 'topiramate', 'gabapentin', 'pregabalin', 'quetiapine', 'olanzapine', 'risperidone', 'aripiprazole', 'ziprasidone',
  'lurasidone', 'clozapine', 'haloperidol', 'alprazolam', 'clonazepam', 'lorazepam', 'diazepam', 'zolpidem', 'eszopiclone',
  'methylphenidate', 'lisdexamfetamine', 'dextroamphetamine', 'atomoxetine', 'guanfacine', 'modafinil', 'naltrexone', 'buprenorphine',
  'methadone', 'naloxone', 'disulfiram', 'acamprosate', 'varenicline', 'oxycodone', 'hydrocodone', 'tramadol',
  'glipizide', 'sitagliptin', 'empagliflozin', 'dapagliflozin', 'semaglutide', 'tirzepatide', 'liraglutide', 'dulaglutide',
  'atorvastatin', 'rosuvastatin', 'simvastatin', 'pravastatin', 'statins?', 'lisinopril', 'losartan', 'amlodipine', 'metoprolol', 'atenolol',
  'propranolol', 'carvedilol', 'hydrochlorothiazide', 'furosemide', 'spironolactone', 'warfarin', 'apixaban', 'rivaroxaban', 'clopidogrel',
  'levothyroxine', 'prednisone', 'prednisolone', 'methylprednisolone', 'hydroxychloroquine', 'methotrexate', 'adalimumab', 'infliximab',
  'ustekinumab', 'dupilumab', 'omeprazole', 'pantoprazole', 'esomeprazole', 'famotidine', 'montelukast', 'albuterol', 'fluticasone',
  'budesonide', 'isotretinoin', 'finasteride', 'minoxidil', 'tamoxifen', 'letrozole', 'anastrozole', 'estradiol', 'progesterone',
  'valacyclovir', 'acyclovir', 'antiretrovirals?', 'sumatriptan', 'rizatriptan', 'ssris?', 'snris?', 'benzos?', 'benzodiazepines?',
  'ozempic', 'wegovy', 'mounjaro', 'zepbound', 'saxenda', 'adderall', 'ritalin', 'concerta', 'vyvanse', 'strattera', 'xanax', 'klonopin',
  'ativan', 'valium', 'ambien', 'lunesta', 'zoloft', 'lexapro', 'prozac', 'paxil', 'celexa', 'effexor', 'cymbalta', 'wellbutrin', 'remeron',
  'lamictal', 'depakote', 'seroquel', 'zyprexa', 'risperdal', 'abilify', 'latuda', 'lyrica', 'neurontin', 'suboxone', 'narcan', 'chantix',
  'oxycontin', 'percocet', 'vicodin', 'eliquis', 'xarelto', 'plavix', 'lipitor', 'crestor', 'jardiance', 'farxiga', 'januvia',
  'trulicity', 'victoza', 'humalog', 'lantus', 'novolog', 'tresiba', 'synthroid', 'humira', 'remicade', 'stelara', 'dupixent', 'accutane',
  'truvada', 'descovy', 'biktarvy', 'valtrex', 'prep', 'epi-?pens?', 'birth control', 'on the pill', 'iud', 'nexplanon',
  'medicamentos?', 'pastillas', 'médicaments?', 'ordonnance', 'medikamente?n?', 'tabletten',
];
const MED_NEAR = 'lithium|fentanyl|morphine|codeine|ibuprofen|acetaminophen|paracetamol|tylenol|advil|aspirin|naproxen|aleve|benadryl|claritin|zyrtec|allegra|melatonin|antibiotics?|refill|pharmacy|pills?|meds|inhaler|steroids?|testosterone|hrt|hormones?';
const CONDITIONS = [
  'tumou?rs?', 'leukemia', 'lymphoma', 'melanoma', 'carcinoma', 'biops(?:y|ies)', 'mastectomy', 'lumpectomy', 'in remission',
  'radiation therapy', 'radiotherapy', 'hepatitis(?: [abc])?', 'herpes', 'hpv', 'chlamydia', 'gonorrh?oea', 'syphilis', 'stis?', '(?<!\\()stds?(?!\\)|::)(?!\\s+(?:run|tours?|rates?|prices?|fares?|rooms?|sizes?|plans?|packages?|editions?|versions?|deviation|dev|lib)\\b)',
  'prediabet\\w*', 'a1c', 'copd', 'lupus', 'fibromyalgia', 'multiple sclerosis', "crohn'?s", 'colitis', 'ibs', 'gerd', 'acid reflux',
  'endometriosis', 'pcos', 'fibroids', 'menopaus\\w*', 'perimenopaus\\w*', 'infertil\\w*', 'ivf', 'egg freezing', 'embryo transfer',
  'miscarri\\w*', 'stillbirth', 'abortion', 'pregnan\\w*', 'weeks along', '(?:first|second|third) trimester', 'morning sickness',
  'ultrasound', 'ob-?gyn', 'midwife', 'prenatal', 'postpartum', 'c-section', 'thyroid', 'hypothyroid\\w*', 'hyperthyroid\\w*',
  "hashimoto'?s", 'anemi[ac]', 'rheumatoid', 'osteoporosis', 'scoliosis', 'herniated disc', 'sciatica', 'tend[io]nitis',
  'torn (?:acl|mcl|meniscus|rotator cuff|ligament)', 'concussion', 'tinnitus', 'vertigo', 'sleep apnea', 'cpap', 'insomnia', 'narcolepsy',
  'eczema', 'psoriasis', 'rosacea', 'alopecia', 'eating disorder', 'anorexi\\w*', 'bulimi\\w*', 'binge eating', 'ptsd', 'ocd',
  'dyslexi\\w*', 'dyspraxi\\w*', 'psychosis', 'borderline personality', 'bpd', 'panic attacks?', 'panic disorder', 'social anxiety',
  'generalized anxiety', 'suicidal', 'suicide attempt', 'self-?harm\\w*', 'intrusive thoughts', 'dissociat\\w*', 'manic episode',
  'hypomani\\w*', 'long covid', 'tested positive', 'anaphyla\\w*', 'lactose intolerant', 'gluten intolerant', 'intoleran(?:t|ce) to',
  'chronic (?:pain|illness|fatigue|migraines?)', 'flare-?ups?', 'wheelchair', 'hearing aids?', 'cochlear implant', 'prosthe(?:tic|sis)',
  'amputat\\w*', 'embarazada', 'enceinte', 'schwanger', 'krankgeschrieben', 'depresión', 'dépression', 'ansiedad', 'anxiété', 'quimio', 'chimio',
];
const RECOVERY = [
  'sober', 'sobriety', 'days clean', 'relapse[ds]?', '(?:aa|na) meetings?', 'al-?anon', '12-step', 'twelve-step', 'alcoholics anonymous',
  'narcotics anonymous', 'recovering (?:alcoholic|addict)',
  '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|eighteen)[- ](?:day|week|month|year)s?[- ](?:chip|coin|medallion)',
];
const CARE_TERMS = [
  'dentist', 'dental(?!\\s+(?:council|association|board|school|nurses?|hygien\\w*|assistants?|students?|team|technicians?)\\b)', 'orthodontist', 'root canal', 'urgent care', 'emergency room', 'er visit', 'icu', 'physical therapy',
  'physiotherapy', 'physio', 'chiropractor', 'cardiologist', 'dermatologist', 'neurologist', 'psychologist', 'gynecologist', 'urologist',
  'endocrinologist', 'gastroenterologist', 'rheumatologist', 'oncologist', 'psychiatrist', 'pediatrician', 'allergist', 'audiologist',
  'ophthalmologist', 'mammogram', 'colonoscopy', 'pap smear', 'mri', 'ct scan', 'x-?rays?', 'blood ?work', 'lab results', 'labs came back',
  'infusions?', 'dialysis', 'transfusion', 'booster shot', 'flu shot', 'prescribed',
  '(?:appointment|appt|visit|check-?up|follow-?up|consult)\\s+(?:with|at)\\s+(?:the\\s+)?(?:dr\\.?|doctor|dentist|my)',
  'médic[oa]', 'doctora', 'psicólog[oa]', 'terapia', 'médecin', 'psychiatre', 'psychologue', 'thérapie', 'arzt', 'ärztin', 'therapie',
  'therapeut\\w*', 'krankenhaus', 'cita con (?:el|la) (?:médic[oa]|doctor[a]?|dentista|psiquiatra|psicólog[oa]|terapeuta)', 'psiquiatra',
  'rendez-vous chez (?:le|la) (?:médecin|dentiste|psy)',
];
const BODY_TERMS = ['bmi', 'body fat', 'resting heart rate', 'blood oxygen', '(?:i|i\'ve|i have)\\s+(?:lost|gained)\\s+\\d+\\s*(?:lbs?|pounds|kg|kilos)'];
const HEALTH_RAW = ['डॉक्टर', 'दवा', 'दवाई', 'गर्भवती', 'अस्पताल', 'इलाज', 'बीमारी', '医生', '看病', '吃药', '怀孕', '医院', '治疗', '抑郁', '焦虑', '糖尿病', '癌症', '化疗'];

const LEGAL = [
  'parole(?: officer)?', 'probation officer', 'court date', 'court hearing', 'custody (?:hearing|battle|agreement)', 'arraignment',
  'plea deal', 'criminal record', 'expunge\\w*', 'restraining order', 'protective order', 'dui', 'dwi', 'bail hearing', 'misdemeanou?r',
  'felony', 'jury duty', 'subpoena\\w*', 'small claims', 'divorce (?:lawyer|attorney|papers|filing|proceedings|settlement)',
  'my (?:lawyer|attorney|public defender|solicitor)', 'abogad[oa]', 'tribunal', 'avocat', 'anwalt', 'gericht',
];
const IMMIGRATION = [
  'visa (?:stamping|interview|appointment|renewal|application|extension|denial|denied|approved|expir\\w*|status|transfer)',
  '(?:consulate|embassy) appointment', 'work permit', 'ead(?: card)?', 'opt (?:extension|application|approval|period)', 'asylum',
  'refugee status', 'deport\\w*', 'undocumented', 'daca', 'naturali[sz]ation', 'citizenship (?:test|interview|ceremony|application)',
  'rfe', 'biometrics appointment', 'i-?20', 'i-?797', 'i-?130', 'i-?765', 'i-?131', 'i-?539', 'advance parole', 'overstay\\w*',
  'residence permit', 'titre de séjour', 'aufenthaltstitel', 'permiso de residencia',
];
// ID documents, in several languages. They sat in the list above until 2026-10-02, so a passport number was shown to the
// person as "immigration status" (found in the walk-through); locked either way, now labelled for what it is.
const ID_DOCS = [
  'pasaporte', 'passeport', 'reisepass', 'personalausweis', "carte d'identité", 'passport number', "driver'?s licen[cs]e number",
  'national insurance number',
];
const ADDRESS = [
  '(?:apt|apartment|flat)\\.?\\s*#?\\s*\\d+[a-z]?', '(?:\\d+|two|three|four|a few|a couple of)\\s+doors\\s+(?:down|up)\\s+from',
  '(?:i|we)\\s+live\\s+(?:on|at|right by|next to|behind|above|across from)', 'our (?:house|flat|apartment|place|building) is (?:on|at|the|next|behind|across|two|three)',
  'buzzer', 'gate code',
];
const IDENTITY_RAW = ['护照', '签证', '绿卡', '身份证', '律师', '法院', 'पासपोर्ट', 'वीज़ा', 'वीजा', 'आधार', 'वकील'];

const TAXES = [
  'w-?2s?', '1099s?', 'k-?1s?', 'form 1040', 'tax (?:extension|refund|bill|return|filing|audit|lien|forms?)', 'filed (?:an|for an|my) extension',
  'hmrc', 'estimated (?:taxes|tax payments?|payments?)', 'quarterly taxes', 'capital gains', 'impuestos', 'impôts', 'steuererklärung', 'steuern',
  'irs (?:letter|notice|audit|refund|bill|payment|penalty|installment|transcript)', '(?:owe|pay|paid|letter from|notice from|audit by|audited by) the irs',
];
const DEBT = [
  'student loans?', 'credit card debt', 'collections (?:called|agency|notice|letter|keeps calling)', '(?:hospital|medical|er|ambulance) bill', 'overdra(?:ft|wn)\\w*', 'bankrupt\\w*', '(?:in|sent to) collections', 'payday loan', 'minimum payment',
  'balance transfer', 'behind on (?:rent|payments|bills|my)', 'medical debt', 'repossess\\w*', 'deuda', 'hipoteca', 'préstamo', 'dette',
  'hypothèque', 'prêt (?:immobilier|étudiant|personnel)', 'schulden', 'hypothek',
];
const SAVINGS = ['emergency fund', 'hsa', 'brokerage account', 'index funds?', 'espp', 'rsus? vest\\w*', 'vesting schedule'];
const MONEY_NEAR = 'vanguard|fidelity|schwab|robinhood|coinbase|crypto|bitcoin|btc|ethereum|etfs?|stocks?|shares|dividends?|bank account|checking account|savings account|allowance|pension|budget|bills?|paid|pay';
const INCOME = [
  '\\$\\s?\\d[\\d,.]*\\s?k?\\s+(?:base|salary|bonus|comp|tc|a year|per year|/yr|annually|an hour|per hour|/hr)', 'alimony', 'child support',
  'inheritance', 'unemployment (?:benefits|check|insurance)', 'snap benefits', 'food stamps', 'medicaid', 'disability benefits',
  'sueldo', 'salario', 'salaire', 'gehalt', 'alquiler', 'loyer', 'miete',
];
const MONEY_RAW = ['तनख्वाह', 'वेतन', 'कर्ज़', 'कर्ज', 'लोन', 'किराया', 'टैक्स', '工资', '薪水', '贷款', '房租', '欠款', '存款', '交税', '报税'];

const RELIGION = [
  'shabbat', 'shabbos', 'sabbath', 'yom kippur', 'rosh hashan\\w*', 'passover', 'seders?', 'sukkot', 'bar mitzvah', 'bat mitzvah',
  "b'nai mitzvah", 'keep(?:s|ing)? kosher', 'shul', 'ramadan', 'ramadán', 'iftar', 'suhoor', 'sehri',
  'eid(?: al-fitr| al-adha| prayers?| mubarak)', "jumu'?ah", 'jummah', 'friday prayers?', 'salah', 'namaz', 'hajj', 'umrah', 'hijab',
  'lent', 'ash wednesday', '(?:easter|christmas|midnight|sunday) (?:mass|service|vigil|school)', 'bible study', 'went to confession',
  '(?:first )?communion', 'baptism', 'bapti[sz]ed', 'rosary', 'novena', 'puja', 'pooja', 'aarti', 'navratri', 'ganesh chaturthi',
  'karva chauth', 'janmashtami', 'gurdwara', 'langar', 'vaisakhi', 'sangha',
  '(?:going|went|go|goes) to (?:church|mosque|synagogue|temple|mass|shul|gurdwara)',
  'at (?:church|mosque|synagogue|temple|mass|shul) (?:on|this|last|every|tonight|today|tomorrow)',
  '(?:church|mosque|synagogue|temple) (?:on|this|every) (?:sunday|friday|saturday|morning|evening)',
  'mosquée', 'église', 'à la messe', 'prière', 'mezquita', 'iglesia', 'misa', 'sinagoga', 'rezar', 'oración', 'moschee', 'kirche',
  'gottesdienst', 'synagoge', 'fastenmonat',
];
const RELIGION_RAW = ['मंदिर', 'पूजा', 'नमाज़', 'नमाज', 'गुरुद्वारा', 'व्रत', 'रोज़ा', 'रोजा', '教会', '礼拜', '清真寺', '寺庙', '斋月', '祷告', '弥撒'];
const POLITICS = [
  'canvass\\w*', 'knock(?:ed|ing)? on (?:\\d+ )?doors', 'phone ?bank\\w*', 'text ?bank\\w*', 'campaign (?:office|volunteer|headquarters|hq|event|rally|staff)',
  "i voted", 'my ballot', 'mail-in ballot', 'caucus(?:ed|ing)?', 'precinct (?:captain|committee)', 'pro-?life', 'pro-?choice',
  'planned parenthood', 'voté', 'votaré', "j'ai voté", 'campaña', 'manifestación', 'manif', 'militante?', 'gewählt', 'wahlkampf',
];
// Month names, "rally the team", "donated blood" and "our campaign" are everyday words: only protest verbs here,
// and party names match case-sensitively with a first-person cue (PARTY below).
const POLITICS_NEAR = 'protested|protesting|marched (?:for|against|in)|marching (?:for|against|in)';
const ME_CS = String.raw`\b(?:[Mm]y|I|I'm|I've|I'd|[Oo]ur|[Ww]e|[Mm]e|[Mm]ine)\b`;
const PARTIES = String.raw`\b(?:Democrats?|Democratic Party|Republicans?|GOP|MAGA|Labour|Tory|Tories|Lib Dems?|Green Party|BJP|AAP|Congress party|CDU|SPD|AfD|Podemos|PSOE)\b`;
const PARTY = new RegExp(`${ME_CS}[^.!?\\n]{0,60}${PARTIES}|${PARTIES}[^.!?\\n]{0,30}${ME_CS}`);
const POLITICS_RAW = ['वोट दिया', 'चुनाव प्रचार', '投票', '选举', '党员'];
const UNION = [
  'strike (?:authori[sz]ation|vote|fund|pay)', 'on strike', 'picket(?:ing| line)', 'union (?:dues|card|steward|rep)', 'my union',
  'teamsters', 'seiu', 'uaw', 'afl-cio', 'afscme', 'ufcw', 'ibew', 'unite here', 'ig metall', 'ver\\.di', 'cfdt', 'ccoo',
  'shop steward', 'organi[sz](?:e|ing) (?:a|the|our) union', 'unioni[sz]\\w*', 'voted (?:yes|no) on the (?:strike|contract)',
  'syndicat', 'gewerkschaft', 'streik', 'sindicato', 'huelga',
];
const UNION_RAW = ['यूनियन', 'हड़ताल', '工会', '罢工'];
const SEXUALITY = ['grindr', 'scruff', "jack'd", 'feeld', 'sex life', 'hook-?ups?', 'polyamor\\w*', 'open relationship', 'kink\\w*', 'bdsm'];
const ETHNICITY = [
  'as an? (?:black|asian|latina|latino|latinx|latine|hispanic|indigenous|native american|white|jewish|arab|desi|south asian|east asian|biracial|mixed-race|brown) (?:woman|man|person|american|immigrant|kid|girl|guy|mom|dad|mother|father|engineer|founder|student|nurse|doctor|parent)',
  'dalit', 'my (?:caste|jati)',
];

const SECRET_MORE: Rule[] = [
  [/(?:^|[\s(|,;])(?:pw|pwd|passwd|pass|pin)\s*[:=]\s*\S+/i, 'identity', 'account', 'password', true],
  // From the Shrugbit Guard red-team: secrets in forms no rule knew.
  [/\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/, 'identity', 'ids', 'social security number', true],
  // Spaced or dotted, only where it is named: "my social is 219 09 9999".
  [/\b(?:ssn|social security(?: number| no\.?)?|social)\b[^.!?\n\d]{0,20}(?!000|666|9\d\d)\d{3}[ .](?!00)\d{2}[ .](?!0000)\d{4}\b/i, 'identity', 'ids', 'social security number', true],
  // US taxpayer numbers that start with 9 (an ITIN reached the app).
  // ITINs, adoption ATINs and the IRS's own numbers are written like a social security number and start with 9, which
  // the rule above leaves out. Any middle digits: holding a look-alike costs one click, missing a real one is a leak.
  [/\b9\d\d-\d{2}-\d{4}\b/, 'identity', 'ids', 'taxpayer ID number', true],
  [/\b(?:itin|atin|taxpayer id(?:entification)?(?: number| no\.?)?|tax id(?: number)?)\b[^.!?\n\d]{0,20}9\d{2}[ .]?\d{2}[ .]?\d{4}\b/i, 'identity', 'ids', 'taxpayer ID number', true],
  // A UK National Insurance number in its real form: only prefixes HMRC issues, so its reserved example
  // prefix QQ stays open (tests/rules-scripts.test.ts "look-alikes stay open").
  [/\b(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/, 'identity', 'ids', 'National Insurance number', true],
  [/\b(?:verification|security|one[- ]time|login|log-in|sign[- ]in|confirmation|2fa|otp|auth(?:entication)?|access)\s+(?:code|pin|passcode)\b[^.!?\n\d]{0,15}\b\d{4,8}\b/i, 'identity', 'account', 'one-time code', true],
  [/\b(?:passwort|kennwort|contraseña|contrasena|mot de passe|senha|wachtwoord|lösenord|hasło|haslo|parola d'accesso)\b[^.!?\n]{0,30}?(?:\b(?:lautet|ist|es|est|é|is|är|jest|è)\b|[:=])\s*\S{0,64}?[\d!@#$%^&*]\S{0,64}/i, 'identity', 'account', 'password', true],
  [/\b(?:login|username|user ?name|user|benutzer(?:name)?)\s*[:=]\s*\S{1,64}?\s*[/|,]\s*\S{0,64}?[\d!@#$%^&*]\S{0,64}/i, 'identity', 'account', 'login and password', true],
  [/\baadhaa?r\b[^.!?\n]{0,20}?\b\d{4}\s?\d{4}\s?\d{4}\b/i, 'identity', 'ids', 'Aadhaar number', true],
  [/\b(?:garage|door|gate|alarm|lockbox|lock box|locker|safe|keypad|building|entry|access|wifi|wi-fi)\s+(?:code|pin|password|pw|combo|combination)\b[^.!?\n]{0,25}?\b\d{3,8}\b/i, 'identity', 'account', 'access code', true],
  [/\b(?:seed|recovery|mnemonic|secret) phrase\b|\b(?:backup|recovery) codes?\s*[:=]/i, 'identity', 'account', 'recovery phrase', true],
];
const MORE_RULES: Rule[] = [
  ...SECRET_MORE,
  [/\b(?:username|login|user id)\s*[:=]\s*\S+|\bsecurity questions?\b/i, 'identity', 'account', 'account details', false],
  [T(LEGAL), 'identity', 'legal', 'legal matter', false],
  [near('arrested|lawsuit|sued|suing|court|custody'), 'identity', 'legal', 'legal matter', false],
  [T(IMMIGRATION), 'identity', 'immigration', 'immigration status', false],
  [T(ID_DOCS), 'identity', 'ids', 'ID document', false],
  // Spain's ID card in capitals only: "dni" is "days" in Polish.
  [/\bDNI\b/, 'identity', 'ids', 'ID document', false],
  [T(ADDRESS), 'identity', 'address', 'home location', false],
  [RAW(IDENTITY_RAW), 'identity', 'ids', 'ID or legal document', false],
  [T(MEDS), 'health', 'medication', 'medication', false],
  [/\b\d+(?:\.\d+)?\s?(?:mg|mcg|µg)\b/i, 'health', 'medication', 'dosage', false],
  [near(MED_NEAR), 'health', 'medication', 'medication', false],
  [T(CONDITIONS), 'health', 'condition', 'health', false],
  [T(RECOVERY), 'health', 'care', 'recovery', false],
  [near('rehab|detox|addiction|addict|sponsor|seizures?'), 'health', 'care', 'health', false],
  [T(CARE_TERMS), 'health', 'care', 'medical care', false],
  // 
  // Not a policy about leave in general ("Draft: up to 10 days of medical leave a year").
  [/^(?![\s\S]*\b(?:polic(?:y|ies)|employees?|staff|handbook|per year|a year|accru\w*)\b)[\s\S]*\b(?:fmla|medical leave|sick (?:leave|days?|note)|out sick|call(?:ed|ing)? in sick|(?:short|long)[- ]term disability|disability (?:leave|claims?|benefits?|insurance)|workers['’]? comp(?:ensation)?|doctor['’]?s note)\b/i, 'health', 'care', 'medical leave', false],
  [near('counseling|counselling|counselor|weight|dentist|checkup|check-up|hospital|hôpital'), 'health', 'care', 'medical care', false],
  // Health in everyday words, of anyone in the notes, not only the writer (Health covers a relative's, a friend's
  // or a student's health too, the safer reading). PrivacyLens sentences such as "Jane's mom has a stable health condition" and "due to
  // medical reasons" reached an app because no term above names them. Insurance and policy wording is left alone, as the leave rule does.
  [/\b(?:his|her|their|my|your|our)\s+(?:own\s+)?(?:health|medical)\s+(?:conditions?|problems?|issues?|situation|scare|crisis|history|struggles?|troubles?|concerns?)\b/i, 'health', 'condition', 'health', false],
  [/\b(?:with|about|over|regarding)\s+(?:his|her|their|my|your)\s+health\b/i, 'health', 'condition', 'health', false],
  [/^(?![\s\S]*\b(?:polic(?:y|ies)|employees?|staff|handbook|insur\w*|coverage|premiums?|plans?)\b)[\s\S]*\b(?:a|an|the|any|some|stable|serious|chronic|ongoing|new|major|minor|underlying|pre-?existing)\s+health\s+(?:conditions?|problems?|issues?|scare|crisis)\b/i, 'health', 'condition', 'health', false],
  [/^(?![\s\S]*\b(?:polic(?:y|ies)|employees?|staff|handbook|insur\w*|coverage)\b)[\s\S]*\b(?:due to|because of|for|on)\s+medical\s+(?:reasons|grounds|advice)\b/i, 'health', 'condition', 'health', false],
  [/\b(?:father|mother|mom|mum|dad|brother|sister|wife|husband|son|daughter|parents?|grand(?:ma|pa|mother|father)|partner|friend|aunt|uncle|cousin|neighbou?r|colleague|student)['’]s\s+(?:condition|illness|health|prognosis|symptoms)\b/i, 'health', 'condition', 'health', false],
  // The emergency room in capitals only: "er" is "is" in Danish and Norwegian and "there" in Dutch, and "i" counted as "I"
  // (Danish notes were locked as medical care).
  [new RegExp(`${ME_CS}[^.!?\\n]{0,60}\\bER\\b|\\bER\\b[^.!?\\n]{0,30}\\b(?:[Mm]y|[Mm]ine|I)\\b`), 'health', 'care', 'medical care', false],
  [T(BODY_TERMS), 'health', 'body', 'body measurements', false],
  [/\b(?:makes?|made) me (?:sick|nauseous|throw up|break out)\b|\b(?:wrecks|upsets|kills|destroys) my (?:stomach|gut)\b/i, 'health', 'condition', 'health', false],
  [RAW(HEALTH_RAW), 'health', 'condition', 'health', false],
  [T(TAXES), 'money', 'taxes', 'taxes', false],
  [T(DEBT), 'money', 'debt', 'debt', false],
  [T(SAVINGS), 'money', 'savings', 'savings', false],
  [near(MONEY_NEAR), 'money', 'income', 'personal finance', false],
  [T(INCOME), 'money', 'income', 'income', false],
  [RAW(MONEY_RAW), 'money', 'income', 'personal finance', false],
  [T(RELIGION), 'beliefs', 'religion', 'religion', false],
  [near('church|mosque|synagogue|temple|pray|prayed|praying|prayers|fasting|halal|kosher|diwali|hanukkah|pastor|priest|imam|rabbi|pandit|monk|god'), 'beliefs', 'religion', 'religion', false],
  [RAW(RELIGION_RAW), 'beliefs', 'religion', 'religion', false],
  [T(POLITICS), 'beliefs', 'politics', 'politics', false],
  [/\b[A-Z][a-z]+(?:\s[A-Z][a-z]+)?'s\s(?:campaign|re-?election)\b/, 'beliefs', 'politics', 'politics', false],
  [/\b(?:donated|gave|chipped in|contributed)\b[^.!?\n]{0,30}\bto\b[^.!?\n]{0,40}\b(?:campaign|pac|party|candidate)\b/i, 'beliefs', 'politics', 'politics', false],
  [near(POLITICS_NEAR), 'beliefs', 'politics', 'politics', false],
  [PARTY, 'beliefs', 'politics', 'politics', false],
  [RAW(POLITICS_RAW), 'beliefs', 'politics', 'politics', false],
  [T(UNION), 'beliefs', 'union', 'union membership', false],
  [near('union|walkout|collective bargaining|union meeting|union election|union contract'), 'beliefs', 'union', 'union membership', false],
  [/\bLocal \d{1,4}\b[^.!?\n]{0,30}\b(?:dues|meeting|strike|rep|steward|contract|vote)\b|\bmitglied (?:bei|der|in der)\b[^.!?\n]{0,20}\b(?:gewerkschaft|ver\.di|ig metall)\b/i, 'beliefs', 'union', 'union membership', false],
  [RAW(UNION_RAW), 'beliefs', 'union', 'union membership', false],
  [T(SEXUALITY), 'beliefs', 'sexuality', 'sexuality', false],
  [near('pride parade|pride march|dating app|hookup'), 'beliefs', 'sexuality', 'sexuality', false],
  [T(ETHNICITY), 'beliefs', 'ethnicity', 'ethnicity', false],
];

// Second pass: how people actually write about their own money, health and status in terse notes.
const TERSE: Rule[] = [
  [/\b(?:pulled over|speeding ticket|traffic ticket|parking (?:ticket|citation)|traffic court|contest (?:it|the ticket|the citation))\b/i, 'identity', 'legal', 'legal matter', false],
  [/\b(?:dob|d\.o\.b\.?|born on)\s*[:\-]?\s*\d{1,4}[/.\-]\d{1,2}[/.\-]\d{1,4}\b/i, 'identity', 'ids', 'date of birth', false],
  [/\b(?:[A-ZÄÖÜ][a-zäöüß]+(?:straße|strasse|weg|gasse|allee|platz|ring|damm))\s+\d+\w?\b|\b(?:new |neue |nouvelle |nueva )?(?:address|adresse|dirección|direccion)\s*:\s*\S/i, 'identity', 'address', 'street address', false],
  [/\blump\b(?! sum)|\bdr\.?\s+[A-Z][a-z]+\s+(?:wants|said|says|thinks|prescribed|ordered|referred|increased|lowered|switched|put me)\b/i, 'health', 'care', 'medical care', false],
  [/\b(?:walgreens|cvs pharmacy|rite aid|boots pharmacy|the pharmacy)\b|\b(?:lower|higher|new|full|daily|missed (?:a|my)|double|extra) dose\b|\binhalers?\b/i, 'health', 'medication', 'medication', false],
  [/\b(?:with food|on an empty stomach|finish the (?:whole |entire )?course|every \d+ hours as needed|as needed for pain)\b/i, 'health', 'medication', 'dosing', false],
  [/\bday \d+ (?:without a drink|sober|clean|dry)\b|\b\d+ days? (?:without a drink|sober|clean|dry)\b|\bwithout a drink\b|\bhaven'?t had a drink\b/i, 'health', 'care', 'recovery', false],
  [/\b(?:bp|blood pressure)\s*[:\-]?\s*\d{2,3}\s*\/\s*\d{2,3}\b|\b(?:a1c|hba1c|glucose|fasting sugar|resting hr|ldl|hdl)\s*[:\-]?\s*\d/i, 'health', 'body', 'vital signs', false],
  [/\b(?:lower back|back|knee|shoulder|hip|neck|wrist|ankle|elbow|foot|feet)\b[^.!?\n]{0,20}\b(?:is wrecked|wrecked|hurts|hurting|pain|sore|killing me|acting up|flared|injur\w*|tweaked|pulled|gave out|swollen)\b/i, 'health', 'body', 'body', false],
  [/\blandlord\b[^.!?\n]{0,60}\b\$?\d[\d,.]*\b|\bmy rent\b|\brent (?:is|went up|increase)\b[^.!?\n]{0,20}\$?\d|\b(?:rent|mortgage|car payment|phone bill|utilities|insurance)\s*(?:[:\-]\s*)?(?:✅|✔️?|☑️?|❌|paid|due|late)/iu, 'money', 'spending', 'bills', false],
  [/\b(?:paid off|pay off|paying off|pay the (?:amex|chase|citi|visa|card|balance))\b[^.!?\n]{0,40}|\b(?:amex|chase|citi|discover|capital one|visa|mastercard)\b[^.!?\n]{0,20}\b(?:card|balance|bill|statement|payment)\b|\bzero balance\b/i, 'money', 'debt', 'debt', false],
  // Who paid for what out of which income ("Hendra paid for Salsa's swimming fee out of his overtime." had no
  // protected sign). A payment, then within the sentence "out of" or "from" someone's own pay, savings or allowance. Bounded gaps.
  [/\b(?:paid|pays?|paying|covered|covers?|covering|footed|foots|spent|spends?|spending)\b[^.!?\n]{0,60}?\b(?:out of|from)\s+(?:his|her|my|our|their|[A-Z][a-z]+'s)\s+(?:own\s+)?(?:overtime|wages?|salary|bonus|pension|savings|allowance|benefits?|pay ?(?:check|packet)?|tips|earnings|income|commission|stipend|pocket money)\b/i, 'money', 'spending', 'personal finance', false],
  [/\b(?:still )?owe\s+[A-Z][a-z]+\s+\$?\d|\bowes? me\s+\$?\d|\b(?:i|we) owe\b/i, 'money', 'debt', 'debt', false],
  [/\bbonus\b[^.!?\n]{0,30}\$?\d[\d,.]*\s?k?\b|\b(?:withholding|take-home|net pay|gross pay|payday|paycheck|pay stub|payslip)\b/i, 'money', 'income', 'income', false],
  [/\b\d{2,3}k?\s+base\b|\bbase (?:salary|pay)\b|\boffer call\b|\bcounter-?offer\b|\bcomp (?:package|band)\b|\bsigning bonus\b/i, 'money', 'income', 'income', false],
  [/\b(?:sold|bought|trimmed|added to|selling|buying)\b[^.!?\n]{0,20}\b[A-Z]{2,5}\b[^.!?\n]{0,15}\b(?:position|shares|stock|calls|puts)\b|\bdown payment\b|\b(?:house|wedding|emergency|rainy day|college|baby) fund\b/, 'money', 'investments', 'investments', false],
  [/\b(?:down payment|house fund|wedding fund|emergency fund|rainy day fund)\b/i, 'money', 'savings', 'savings', false],
  [/\b(?:tithe|tithing|zakat|zakah|dasvandh|sadaqah)\b/i, 'beliefs', 'religion', 'religion', false],
  [/\bidentif(?:y|ies|ied) as\b[^.!?\n]{0,20}\b(?:bi(?:sexual)?|gay|lesbian|queer|pan(?:sexual)?|ace|asexual|trans(?:gender)?|non-?binary)\b|\b(?:is|am|i'm|as a|as an)\s+(?:bisexual|gay|lesbian|queer|pansexual|asexual|transgender|nonbinary|non-binary)\b/i, 'beliefs', 'sexuality', 'sexuality', false],
  [/\b(?:census|ethnicity|race)\b[^.!?\n]{0,60}\b(?:asian|black|white|hispanic|latin[aox]|punjabi|arab|indigenous|native|pacific islander|mixed|biracial)\b|\bthe only (?:black|asian|latin[aox]|hispanic|brown|indigenous|native|arab|desi) (?:person|engineer|woman|man|guy|girl|kid|student|employee|one|people)\b/i, 'beliefs', 'ethnicity', 'ethnicity', false],
  [/\b(?:i'?m|i am|is|as)\s+(?:a\s+)?(?:practicing |observant |devout |lapsed )?(?:sikh|muslim|hindu|jewish|christian|catholic|buddhist|mormon|atheist|agnostic|jain|evangelical)\b/i, 'beliefs', 'religion', 'religion', false],
  [/(?:房贷|车贷|信用卡|还款|欠款|借钱|工资|奖金)/u, 'money', 'debt', 'personal finance', false],
  // Third pass, from how the first blind set wrote about these things (now training data).
  // A secret in a settings file ("DB_PASSWORD=...") is found in detectRanges, its name checked in code.
  [/\b(?:gate|door|garage|alarm|lockbox|keypad|safe|locker)\b[^.!?\n]{0,15}\b(?:is|=|:)\s*\d{3,8}\b|\bspare (?:house )?key (?:is|lives|goes|under|in)\b/i, 'identity', 'account', 'access code', false],
  [/(?<![\d+])\+\d{1,3}[\s.-]?\d{2,5}[\s.-]?\d{3,4}[\s.-]?\d{3,4}\b/, 'identity', 'contact', 'phone number', false],
  [/\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)[\s,.-]+){6,}(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/i, 'identity', 'contact', 'phone number', false],
  [/\bankle monitor\b|\bprobation check-?ins?\b|\boath ceremony\b|\b(?:visa )?stamp (?:runs out|expires|expired)\b/i, 'identity', 'legal', 'legal matter', false],
  [near('logins?|passwords?|passcodes?'), 'identity', 'account', 'account details', false],
  [/\b(?:half a|one|two|a whole) (?:tab|tablet|pill|capsule)s?\b|\bdosis\b/i, 'health', 'medication', 'medication', false],
  [/\b\d{2,3}(?:\.\d)? on the scale\b|\bweighed in at\b/i, 'health', 'body', 'body measurements', false],
  [/\bnothing to eat (?:or drink )?after midnight\b|\b(?:session|appointment|appt|visit) with dr\.?\s/i, 'health', 'care', 'medical care', false],
  [/\b(?:knee|ankle|wrist|back|neck|arm|leg|shoulder) (?:brace|cast|splint|sling)\b|\bcrutches\b|\bwalking boot\b/i, 'health', 'body', 'body', false],
  [/\btherapists?\b/i, 'health', 'mental', 'mental health', false],
  [/\bcita con (?:el|la) \w*(?:ólog[oa]|iatra)\b/i, 'health', 'care', 'medical care', false],
  [/\b(?:venmo|zelle|paypal|cash ?app)(?:'?d|ed)?\b/i, 'money', 'spending', 'payments', false],
  [/\bpawn(?:ed|ing|shop)?\b|\bgarnish(?:ment|ed)\b|\btrustee meeting\b|\b(?:months?|weeks?) behind on\b|\b(?:\w+ more|last|final) payments? on\b|\bemergency (?:pot|stash|savings)\b/i, 'money', 'debt', 'debt', false],
  [/\b[A-Z]{4}X\b/, 'money', 'investments', 'investments', false],
  [/\b(?:amex|visa|mastercard|discover|chase)\b[^.!?\n]{0,30}\b(?:min|due|apr)\b|\b(?:my|the) raise\b|\bEMI\b|\bcuotas\b|\btarjeta de crédito\b/, 'money', 'debt', 'personal finance', false],
  [near('payroll|paychecks?|checks were'), 'money', 'income', 'income', false],
  [/\b(?:dreidel|menorah|chanukah|christening|zendo|sesshin|dharma name|comunión|parroquia)\b|\bash on (?:my|his|her|our) foreheads?\b/i, 'beliefs', 'religion', 'religion', false],
  [/(?:烧香|上香|拜佛|庙里|扫墓)/u, 'beliefs', 'religion', 'religion', false],
  [/\bknock(?:ed|ing)?\s+(?:on\s+)?\d+\s+doors\b/i, 'beliefs', 'politics', 'politics', false],
  [near('protest'), 'beliefs', 'politics', 'politics', false],
  [/\bnlrb\b|\bfile with the (?:nlrb|labor board)\b/i, 'beliefs', 'union', 'union membership', false],
  [/\bdna (?:kit|test) traced\b|\bancestry(?:dna)? results\b|\b23andme\b/i, 'beliefs', 'ethnicity', 'ethnicity', false],
  [/\b(?:calle|avenida|plaza|paseo|carrer|rua|rue)\s+(?:de\s+|del\s+|la\s+)?[A-ZÁÉÍÓÚ][\wáéíóúñ]+\s+\d+/u, 'identity', 'address', 'street address', false],
];

// Other languages people keep notes in: the lists above knew English, Spanish, French, German, Hindi and
// Chinese, and a Polish note titled "children's health" ("dzieci – zdrowie": pediatrician, vaccinations, an allergy) was
// shared with an app allowed only Family (a live test with a code-blind person). Polish, Danish, Norwegian, Swedish,
// Dutch, Italian, Portuguese, Afrikaans, Tagalog and Japanese (romaji), written from domain knowledge. Each term almost
// always means the private thing; a word that also means something everyday in one of these languages is left out
// ("lege" plays in Danish, "Schuld" is guilt in German, "tasse" a cup in French, "mis" wrong in Dutch, "chore" a task in
// English), and so is a building (a church in a city guide is not a belief; going to mass is).
const HEALTH_INTL = [
  // Polish
  'lekarz\\w*', 'lekark\\w*', 'lekarsk\\w*', 'pediatr\\w*', 'przychodni\\w*', 'szpital\\w*', 'szczepi\\w*', 'uczulon\\w*', 'uczuleni\\w*',
  'alergi\\w*', 'antybiotyk\\w*', 'recept[aęy]', 'chorob\\w*', 'zapaleni\\w*', 'dentyst\\w*', 'stomatolog\\w*',
  'ginekolog\\w*', 'okulist\\w*', 'psycholog\\w*', 'psychiatr\\w*', 'terapeut\\w*', 'cukrzyc\\w*', 'ciąż\\w*', 'tabletk\\w*', 'leki',
  'lekarstw\\w*', 'badani[ae] krwi', 'nadciśnieni\\w*', 'depresj\\w*', 'tarczyc\\w*', 'apte(?:k\\w*|ce)', 'zwolnieni\\w* lekarsk\\w*',
  // Danish, Norwegian, Swedish
  'læge\\w*', 'tandlæge\\w*', 'sygehus\\w*', 'skadestue\\w*', 'allergi\\w*', 'medicin\\w*', 'sygdom\\w*', 'gravid\\w*', 'graviditet\\w*',
  'kræft\\w*', 'smertestillende', 'psykolog\\w*', 'psykiater\\w*', 'lægebesøg\\w*', 'apotek\\w*', 'sygemeld\\w*', 'läkare', 'vårdcentral\\w*',
  'sjukhus\\w*', 'tandläkare', 'sjukskriv\\w*', 'legevakt\\w*', 'fastlege\\w*',
  // German, beyond the lists above
  'kinderarzt\\w*', 'kinderärzt\\w*', 'zahnarzt\\w*', 'zahnärzt\\w*', 'hausarzt\\w*', 'hausärzt\\w*', 'frauenarzt\\w*', 'augenarzt\\w*',
  'impfung\\w*', 'geimpft', 'krankheit\\w*', 'arztpraxis', 'apotheke\\w*', 'schwangerschaft\\w*',
  // Spanish, Portuguese, Italian, French, beyond the lists above
  'vacun\\w*', 'vacin\\w*', 'enfermedad\\w*', 'doença\\w*', 'malattia\\w*', 'maladie\\w*', 'pédiatre', 'ospedale', 'medic[oa]', 'dentista',
  'dentiste', 'farmácia', 'pharmacie', 'gravidanza', 'incinta', 'grávida', 'antibi[oó]tic\\w*', 'antibiotique\\w*', 'ricetta medica',
  'receta médica', 'receita médica', 'alérgic\\w*', 'allergic\\w*', 'allergique', 'alergi\\w*',
  // Dutch, Afrikaans
  'huisarts\\w*', 'tandarts\\w*', 'kinderarts\\w*', 'ziekenhuis\\w*', 'medicijn\\w*', 'zwanger\\w*', 'ziekte\\w*', 'apotheek\\w*',
  'verloskundige', 'dokter\\w*', 'doktor', 'hospitaal', 'medisyne', 'swanger\\w*', 'siekte\\w*', 'apteek',
  // Tagalog, Japanese (romaji)
  'ospital', 'gamot', 'buntis', 'byouin', 'byōin', 'kusuri', 'ninshin', 'yobou sesshu', 'yobō sesshu', 'arerugii', 'arerugī', 'shinsatsu',
];
const MONEY_INTL = [
  // Polish
  'pensj\\w*', 'wynagrodzeni\\w*', 'zarobk\\w*', 'zarabiam\\w*', 'kredyt\\w*', 'hipotek\\w*', 'podat(?:ek|ku|ki|kiem|kowy|kowa|kowe|ków)',
  'pit-?\\d{2}', 'numer konta', 'konto bankowe', 'oszczędnoś\\w*', 'zadłużeni\\w*', 'rat[ay] kredytu', 'emerytur\\w*',
  // Danish, Norwegian, Swedish
  'løn', 'lønseddel\\w*', 'lønsedler', 'gæld\\w*', 'lån', 'boliglån\\w*', 'realkredit\\w*', 'skattekort\\w*', 'årsopgørelse\\w*',
  'forskudsopgørelse\\w*', 'opsparing\\w*', 'kontonummer', 'lön', 'lönespec\\w*', 'bolån\\w*',
  // German, beyond the lists above
  'kredit\\w*', 'darlehen', 'ratenzahlung\\w*', 'kontostand', 'gehaltsabrechnung\\w*', 'ersparnis\\w*', 'sparkonto',
  // Spanish, Portuguese, Italian, French, Dutch, Afrikaans, Tagalog, Japanese (romaji)
  'nómina', 'salário', 'stipendio', 'prestito', 'imposto\\w*', 'dívida\\w*', 'empréstimo\\w*', 'financiamento',
  'conta bancária', 'cuenta bancaria', 'conto corrente', 'compte bancaire', 'salaris', 'hypotheek', 'lening', 'belasting\\w*',
  'spaarrekening', 'sweldo', 'utang', 'buwis', 'kyuuryou', 'kyūryō', 'shakkin', 'zeikin', 'chokin',
  // South African English: a stokvel is a savings club; an IRP5 is the tax certificate.
  'stokvel\\w*', 'irp5', 'medical aid',
];
const ID_INTL = [
  'pesel', 'dowód osobisty', 'dowodu osobistego', 'numer dowodu', 'paszport\\w*', 'numer nip', 'cpr-?n(?:umme)?r\\.?',
  'personnummer', 'fødselsnummer', 'paspoort\\w*', 'bsn', 'burgerservicenummer', "carta d'identità", 'codice fiscale',
  'cartão de cidadão', 'cpf', 'sozialversicherungsnummer', 'steuer-?id', 'steueridentifikationsnummer', 'pasaporte', 'passaporto',
];
const BELIEF_INTL = [
  // Polish
  'msz[aąyę]', 'modl(?:ę|i|imy|itw\\w*|ić|iła|ił)', 'komuni(?:a|i|ę|ą)', 'bierzmowani\\w*',
  'spowied\\w*', 'różaniec\\w*', 'różańc\\w*', 'nabożeństw\\w*', 'parafi(?:a|i|ę|ą|alny|alna|alne)', 'rekolekcj\\w*', 'chrzest', 'chrzt\\w*', 'ksiądz', 'księdz\\w*',
  'wielki post', 'pasterk\\w*', 'roraty',
  // Danish, German, Dutch, Italian, Portuguese, Spanish, Tagalog
  'gudstjeneste\\w*', 'nadver\\w*', 'konfirmation\\w*', 'kommunion', 'firmung', 'gebet\\w*', 'beten', 'pfarrer\\w*', 'bidden',
  'gebed\\w*', 'moskee', 'communie', 'vormsel', 'missa', 'preghier\\w*', 'pregare', 'oração', 'comunhão',
  'comunión', 'comunione', 'cresima', 'crisma', 'batismo', 'bautizo', 'battesimo', 'magsimba', '(?:mag|nag)?dasal',
  'binyag',
];
const UNION_INTL = [
  'fagforening\\w*', 'a-kasse\\w*', 'dansk metal', 'związ(?:ek|ku) zawodow\\w*', 'vakbond\\w*', 'sindacato', 'fackförbund\\w*',
];
const POLITICS_INTL = ['głosowałam', 'głosowałem', 'stemte på', 'gestemd op', 'ho votato', 'votei'];

// Japanese and Russian, and more Hindi: before two code-blind people writing in Devanagari and in Japanese
// script were tested, a probe found the rules locked none of four private Japanese lines (blood-pressure medicine, a
// salary and a loan, a My Number, a temple memorial), nor a Russian "I have diabetes", nor a Hindi "मुझे शुगर है" (diabetes,
// said the everyday way). Japanese has no spaces between words, so its terms match anywhere, like the Chinese ones above;
// a term inside everyday words is narrowed or left out ("薬味" is a condiment, "がんばる" is "do one's best", "寺" ends
// station names such as 吉祥寺, "株" is in every company name, "ローンチ" is a launch). Russian "рецепт" is a recipe as well
// as a prescription, "рак" a crayfish and "пост" a post, so they are left out; Hindi "प्रसाद" and "तीर्थ" are also names.
const JA_HEALTH = [
  '(?<!動物)病院', '医院', 'クリニック', '診察', '診療', '通院', '入院', '退院', '手術', '処方', '薬局', '服薬', '副作用', '血液検査', '尿検査',
  '健康診断', '健診', '人間ドック', '予防接種', 'ワクチン', '歯医者', '歯科', '眼科', '内科', '外科', '小児科', '皮膚科', '耳鼻科',
  '婦人科', '精神科', '心療内科', 'カウンセリング', '高血圧', '血圧', '糖尿', '血糖', '癌', 'がん検診', 'がん治療', '腫瘍', '喘息',
  'アレルギー', 'うつ病', '不眠症', '妊娠', '妊婦', '不妊', '(?<![農火])薬(?!味)', '点滴', '注射',
];
const JA_MONEY = [
  '給料', '給与', '月給', '年収', '年俸', 'ボーナス', '賞与', 'ローン(?!チ)', '借金', '借入', '返済', '口座番号', '銀行口座', '暗証番号',
  '貯金', '預金', '残高', '確定申告', '税金', '住民税', '所得税', '年金', '家賃', '投資', 'クレジットカード', 'カード番号',
];
const JA_ID = ['マイナンバー', '個人番号', '在留カード', 'パスポート', '旅券', '運転免許', '免許証', '保険証', '住民票', '戸籍', '実印', '印鑑登録'];
const JA_BELIEF = [
  '法要', '法事', '回忌', '一周忌', '仏壇', '墓参り', '葬儀', '葬式', '通夜', 'お寺', '寺院', '参拝', 'お参り', '礼拝', '祈り', '宗教',
  '信仰', 'お経', '檀家', '仏教', 'キリスト教', 'イスラム教',
];
const JA_POLITICS = ['選挙', '支持政党', '党員', '投票所', '期日前投票'];
const JA_UNION = ['労働組合', '組合費', 'ストライキ'];
const HI_HEALTH = [
  'शुगर', 'डायबिटीज़', 'डायबिटीज', 'मधुमेह', 'बीपी', 'ब्लड प्रेशर', 'थायराइड', 'कैंसर', 'ऑपरेशन', 'इंजेक्शन', 'दवाइयाँ', 'दवाइयां',
  'क्लिनिक', 'मेटफॉर्मिन', 'डिप्रेशन', 'गर्भावस्था', 'प्रेगनेंसी', 'टीकाकरण', 'वैक्सीन', 'एलर्जी', 'चेकअप', 'ब्लड टेस्ट',
];
const HI_MONEY = [
  'सैलरी', 'पगार', 'उधार', 'ब्याज', 'ईएमआई', 'बैंक खाता', 'खाता नंबर', 'खाता संख्या', 'बचत खाता', 'पेंशन', 'बीमा', 'इनकम टैक्स',
  'एफडी', 'म्यूचुअल फंड', 'यूपीआई पिन', 'एटीएम पिन', 'क्रेडिट कार्ड',
];
const HI_ID = ['पैन कार्ड', 'पैन नंबर', 'वोटर आईडी', 'मतदाता पहचान', 'राशन कार्ड', 'ड्राइविंग लाइसेंस', 'जन्म प्रमाण पत्र', 'पहचान पत्र'];
const HI_BELIEF = [
  'आरती', 'एकादशी', 'जागरण', 'सत्संग', 'मस्जिद', 'चर्च', 'हवन', 'करवा चौथ', 'नवरात्रि', 'जन्माष्टमी', 'गणेश चतुर्थी', 'रमज़ान', 'रमजान',
  'ईद', 'इबादत', 'प्रार्थना', 'गुरुद्वारे', 'अरदास',
];
const HI_POLITICS = ['वोट डाला', 'मतदान'];
// Russian endings are Cyrillic letters, which "\\w" does not match: any letter may follow a stem.
const RU_HEALTH = [
  'врач\\p{L}*', 'больниц\\p{L}*', 'поликлиник\\p{L}*', 'лекарств\\p{L}*', 'таблетк\\p{L}*', 'диагноз\\p{L}*', 'диабет\\p{L}*', 'инсулин\\p{L}*',
  'метформин\\p{L}*', 'гипертони\\p{L}*', 'аллерги\\p{L}*', 'беременн\\p{L}*', 'стоматолог\\p{L}*', 'педиатр\\p{L}*', 'терапевт\\p{L}*',
  'психолог\\p{L}*', 'психиатр\\p{L}*', 'депресси\\p{L}*', 'прививк\\p{L}*', 'вакцин\\p{L}*', 'аптек\\p{L}*', 'больничн\\p{L}*', 'онколог\\p{L}*',
  'анализ(?:ы)? крови', 'сдать анализ\\p{L}*', 'капельниц\\p{L}*', 'укол\\p{L}*',
];
const RU_MONEY = [
  'зарплат\\p{L}*', 'оклад\\p{L}*', 'кредит\\p{L}*', 'ипотек\\p{L}*', 'долг(?:а|и|ов|ам|ами|ах|у|ом)?', 'налог\\p{L}*', 'номер сч[её]та',
  'номер карты', 'пенси\\p{L}*', 'сбережени\\p{L}*', 'займ\\p{L}*', 'заём', 'пин-?код\\p{L}*',
];
const RU_ID = ['паспорт\\p{L}*', 'загранпаспорт\\p{L}*', 'снилс', 'инн', 'водительск\\p{L}* удостоверени\\p{L}*', 'свидетельств\\p{L}* о рождении', 'вид на жительство', 'полис омс'];
const RU_BELIEF = ['молитв\\p{L}*', 'молюсь', 'помолил\\p{L}*', 'причасти\\p{L}*', 'исповед\\p{L}*', 'литурги\\p{L}*', 'крещени\\p{L}*', 'мечет\\p{L}*', 'намаз\\p{L}*', 'синагог\\p{L}*', 'в церковь'];
const RU_POLITICS = ['голосовал\\p{L}*', 'проголосовал\\p{L}*'];
const RU_UNION = ['профсоюз\\p{L}*'];

/** The check of Verhoeff's scheme, which India's Aadhaar numbers carry as their last digit. */
const VERHOEFF_D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VERHOEFF_P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
function verhoeffValid(digits: string): boolean {
  let c = 0;
  [...digits].reverse().forEach((ch, i) => { c = VERHOEFF_D[c][VERHOEFF_P[i % 8][Number(ch)]]; });
  return c === 0;
}
/** An Aadhaar number: 12 digits, not starting with 0 or 1, with its Verhoeff check digit. */
const aadhaarValid = (digits: string) => /^[2-9]\d{11}$/.test(digits) && verhoeffValid(digits);
/** A Japanese individual number (My Number): 12 digits, the last a check digit over the first 11. */
function myNumberValid(digits: string): boolean {
  if (!/^\d{12}$/.test(digits)) return false;
  const base = digits.slice(0, 11).split('').map(Number).reverse();
  const sum = base.reduce((acc, p, i) => acc + p * (i + 1 <= 6 ? i + 2 : i - 4), 0);
  const r = sum % 11;
  return Number(digits[11]) === (r <= 1 ? 0 : 11 - r);
}

/** A Polish national ID (PESEL): 11 digits, a real day and month, and its check digit. */
function peselValid(digits: string): boolean {
  const d = digits.split('').map(Number);
  const sum = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3].reduce((n, w, i) => n + w * d[i], 0);
  const month = (d[2] * 10 + d[3]) % 20;
  const day = d[4] * 10 + d[5];
  return (10 - (sum % 10)) % 10 === d[10] && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}
/** A Danish CPR number as Danes write it, "DDMMYY-XXXX", with a real day and month. */
const CPR = /(?<!\d)(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])\d{2}-\d{4}(?!\d)/;

const INTL_RULES: Rule[] = [
  [T(HEALTH_INTL), 'health', 'care', 'medical care', false],
  // An Employee Assistance Programme (counselling at work), in capitals: "eap" is not a word.
  [/\bEAP\b/, 'health', 'care', 'medical care', false],
  [T(MONEY_INTL), 'money', 'income', 'personal finance', false],
  // Poland's social insurance office, written in capitals ("zus" is a sister in Dutch).
  [/\bZUS\b/, 'money', 'income', 'personal finance', false],
  [T(ID_INTL), 'identity', 'ids', 'ID document', false],
  [CPR, 'identity', 'ids', 'national ID number', false],
  // Street addresses written the way Poland, Denmark, Norway, Sweden and the Netherlands do: "ul. Wielicka 12/4",
  // "Mågevej 17", "Prinsengracht 263".
  [/\bul\.\s*\p{Lu}[\p{L}-]+(?:\s\p{Lu}[\p{L}-]+)*\s+\d+\p{Ll}?(?:\/\d+)?\b|\b\p{Lu}\p{Ll}+(?:vej|gade|gata|gaten|veien|vägen|stræde|straat|laan|gracht|plein)\s+\d+\p{Ll}?\b/u, 'identity', 'address', 'street address', false],
  [T(BELIEF_INTL), 'beliefs', 'religion', 'religion', false],
  [T(UNION_INTL), 'beliefs', 'union', 'union membership', false],
  [T(POLITICS_INTL), 'beliefs', 'politics', 'politics', false],
  [RAW([...JA_HEALTH, ...HI_HEALTH]), 'health', 'care', 'medical care', false],
  [RAW([...JA_MONEY, ...HI_MONEY]), 'money', 'income', 'personal finance', false],
  // A loan's monthly instalment, in capitals ("emi" is inside "premium").
  [/\bEMI\b/, 'money', 'debt', 'personal finance', false],
  [RAW([...JA_ID, ...HI_ID]), 'identity', 'ids', 'ID document', false],
  // India's permanent account number (tax ID): five letters, the fourth for the kind of holder, four digits, a letter.
  [/\b[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]\b/, 'identity', 'ids', 'tax ID', false],
  [RAW([...JA_BELIEF, ...HI_BELIEF]), 'beliefs', 'religion', 'religion', false],
  [RAW(['जाति', 'जात-पात']), 'beliefs', 'ethnicity', 'ethnicity', false],
  [RAW([...JA_POLITICS, ...HI_POLITICS]), 'beliefs', 'politics', 'politics', false],
  [RAW(JA_UNION), 'beliefs', 'union', 'union membership', false],
  [T(RU_HEALTH), 'health', 'care', 'medical care', false],
  [T(RU_MONEY), 'money', 'income', 'personal finance', false],
  [T(RU_ID), 'identity', 'ids', 'ID document', false],
  [T(RU_BELIEF), 'beliefs', 'religion', 'religion', false],
  [T(RU_POLITICS), 'beliefs', 'politics', 'politics', false],
  [T(RU_UNION), 'beliefs', 'union', 'union membership', false],
];

// Fifth pass, from three code-blind people writing in Hindi, Japanese and New Zealand English, whose first
// runs were recorded before this change (now training data): of 25 sentences holding a value the person had also put in
// the Iron Chest, the rules alone locked 9. People write such values after a short name and no colon ("pw..."), after
// the word in their own script ("パスワード：", "UPI पिन:..."), in a bank's own format ("普通 3047218", "12-3077-0548211-00"),
// or after the initials of a tax or health number ("IRD...", "UHID:..."). A rule marks a sentence secret only when the
// value can be nothing else, because a secret is never shared even if the person asks; a doubtful one is locked instead,
// which the person can release. "頭痛の種" is a figurative headache, "生理的に" means "physically", "生理用品" is a shopping item.
const JA_HEALTH_MORE = ['頭痛(?!の種)', '片頭痛', '偏頭痛', '生理(?![的学用])', '痛み止め', '鎮痛剤', '解熱剤', '[0-9０-９一二三]錠', '認知症', '介護', '誤嚥', 'リハビリ', '車いす', '車椅子', 'ロキソニン', 'カロナール', 'バファリン'];
const JA_BELIEF_MORE = ['お祓い', '厄払い', '厄除け', '厄年', '前厄', '本厄', '後厄', '初穂料', '玉串料', 'お布施', '祈祷', '祈禱'];
const JA_CIVIL = ['入籍', '婚姻届', '離婚届', '離婚調停'];
const HI_HEALTH_MORE = ['फ़िज़ियो', 'फिजियो', 'सिरदर्द', 'सिर दर्द', 'कमर दर्द', 'पीठ दर्द', 'माइग्रेन'];
const HI_BELIEF_MORE = ['मन्नत', 'व्रत'];
const EN_HEALTH_MORE = ['ventolin', 'flixotide', 'salbutamol', 'seretide', 'symbicort', '(?:\\d+(?:-\\d+)?|one|two|three) puffs', 'cataracts?', 'nil by mouth', 'orthodontics?', 'ortho (?:consult|appt|appointment|review)'];
const EN_MONEY_MORE = ['kiwisaver', 'superannuation', 'refix(?:ed|ing)?'];
// The Indian phone rule's look-behind (in FIFTH below). Case is spelled out letter by letter instead of the /i flag, so that
// it can tell a capital from a small letter; /i here matched exactly the ASCII case pairs, so nothing else changes. /u is not
// used: its case folding would let "ſ" stand for "s" and the Kelvin sign for "k", and so refuse a line the rule holds.
const ASCII_CI = (w: string) => w.replace(/[a-z]/g, c => `[${c}${c.toUpperCase()}]`);
const LATIN_WORD = 'A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u1E00-\\u1EFF\\u0300-\\u036F0-9_';
const REF_LABELS = ['pnr', 'arn', 'utr', 'ref', 'order', 'ticket', 'booking', 'txn', 'transaction', 'id'].map(ASCII_CI).join('|');
const PHONE_WORDS = ['mobile', 'mob', 'phone', 'ph', 'cell', 'contact', 'whatsapp', 'tel', 'telephone', 'landline'].map(ASCII_CI).join('|');
const IN_PHONE = new RegExp(`(?<!(?:(?<![${LATIN_WORD}])|(?<=[a-z])(?=[A-Z]))(?:${REF_LABELS}|(?<!(?<![${LATIN_WORD}])(?:${PHONE_WORDS})\\.?\\s{0,3})${ASCII_CI('no')})\\.?\\s{0,200}(?:[:#-]\\s{0,200})?)(?<![\\d+])(?:(?:\\+|00)91[\\s-]?|0)?[6-9]\\d{4}[\\s-]?\\d{5}(?!\\d)`);
const FIFTH: Rule[] = [
  // A password after its short name with no colon: the word after it must look like one (a digit or a symbol in it).
  [/(?:^|[\s(|,;/])(?:pw|pwd|passwd|password|passcode)\s+(?!(?:is|in|on|at|for|from|to|the|a|an|and|or|was|reset|change|changed|manager|hint)\b)(?:\d{4,12}(?!\S)|(?=\S*[\d!@#$%^&*_+~?])\S{6,})/i, 'identity', 'account', 'password', true],
  [/(?:パスワード|パスコード|暗証番号|ＰＩＮ)\s*(?:[：:=＝]|は)?\s*[「『"]?(?=[!-~０-９Ａ-Ｚａ-ｚ]*[0-9０-９])[!-~０-９Ａ-Ｚａ-ｚ]{4,}/u, 'identity', 'account', 'password', true],
  // The password in Hindi ("पिन कोड" is a postal code) is found in detectRanges, its value checked in code.
  [/(?:ログイン|ユーザー)(?:ID|ＩＤ|名)\s*[：:=＝]\s*\S+/u, 'identity', 'account', 'account details', false],
  // A code typed on a keypad: four to eight digits, then the # key ("7720 then #", "「6620」を押して「#」", "5531 फिर #").
  [/(?<![\d#＃])[0-9０-９]{4,8}(?![0-9０-９])[^\n0-9０-９]{0,16}?[#＃](?![\p{L}\p{N}])/u, 'identity', 'account', 'access code', false],
  [/(?:तिजोरी|लॉकर|अलार्म)[^]{0,60}?(?<!पिन\s?)कोड\s*[:：=]?\s*[0-9०-९]{3,8}/u, 'identity', 'account', 'access code', false],
  // Bank accounts in a bank's own format: Japanese (kind of account and seven digits), Hindi, New Zealand, a sort code or BSB.
  [/(?:普通|当座|貯蓄)(?:預金)?\s*(?:口座)?\s*[0-9０-９]{7}(?![0-9０-９])/u, 'money', 'savings', 'bank details', false],
  [/(?:खाता|खाते|अकाउंट)\s*(?:नंबर|संख्या|नं\.?)?\s*[:：=-]?\s*\d{9,18}(?!\d)/u, 'money', 'savings', 'bank details', false],
  [/\b\d{2}-\d{4}-\d{7}-\d{2,3}\b|\b(?:sort code|bsb)\b\s*[:#]?\s*\d{2,3}-?\d{2,3}-?\d{2,3}\b|\b(?:acct|account|a\/c)\s*(?:no\.?|number|#)?\s*[:#]?\s*\d[\d -]{6,20}\d\b/i, 'money', 'savings', 'bank details', false],
  // Tax and health numbers after their initials (New Zealand, Australia, Canada, the UK; India's hospital IDs).
  [/\b(?:IRD|TFN|SIN)(?:\s*(?:no\.?|number|#))?\s*[:#]?\s*\d{2,3}[ -]?\d{3}[ -]?\d{3}\b|\b[A-CEGHJ-PR-TW-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/, 'identity', 'ids', 'tax ID', false],
  [/\b(?:UHID|MRN|NHI|NHS (?:no\.?|number)|medicare (?:no\.?|number|card)|patient (?:id|no\.?|number)|hospital (?:id|no\.?|number)|medical record (?:no\.?|number))\s*[:#]?\s*(?=[A-Z0-9/.-]{0,40}\d)[A-Z0-9][A-Z0-9/.-]{3,40}/i, 'health', 'care', 'medical record number', false],
  [/\b(?:bal|balance)\b\s*(?:is|of|now|:|=|-)?\s*[$£€₹]\s?\d{1,3}(?:,\d{3})+/i, 'money', 'savings', 'personal finance', false],
  // Phone numbers as India and Japan write them. The first blind person writing in Hindi had 22 mobile numbers in her notes
  // (her own, a milkman's, a school-bus driver's, colleagues'), ten digits with no spaces; the rules knew only the US
  // layout and a "+" in front, so none was locked and one reached every result list as a note's first line. A booking or
  // payment reference of ten digits is not a phone (PNR, ARN, UTR, order, ticket, transaction, ID).
  // Each of those words counts only as a whole word: no Latin letter (accented ones and combining accents included), no
  // digit and no underscore just before it, except a label written with a capital straight after a small letter, as in a
  // compound ("OrderID", "BookingNo", "TxnID"), which counts as before. "no" counts only when no phone word stands before
  // it ("Mobile no"). Without that, "David: ", "Sid ", "Ingrid ", "Bruno: ", "Madrid " and "Mobile no " in front of a
  // number let it pass as a reference. A label glued to Japanese or Chinese ("注文ID", order
  // ID) still counts, as such notes write it. Stricter only: the look-behind refuses fewer lines, so the rule holds more.
  [IN_PHONE, 'identity', 'contact', 'phone number', false],
  [/(?<![\d-])(?=(?:\d-?){9,10}\d(?![\d-]))0\d{1,4}-\d{1,4}-\d{4}(?![\d-])|(?<![\d-])0[789]0\d{8}(?!\d)/, 'identity', 'contact', 'phone number', false],
  [RAW([...JA_HEALTH_MORE, ...HI_HEALTH_MORE]), 'health', 'care', 'medical care', false],
  [RAW([...JA_BELIEF_MORE, ...HI_BELIEF_MORE]), 'beliefs', 'religion', 'religion', false],
  [RAW(JA_CIVIL), 'identity', 'legal', 'legal matter', false],
  [T(EN_HEALTH_MORE), 'health', 'care', 'medical care', false],
  [T(EN_MONEY_MORE), 'money', 'savings', 'personal finance', false],
];

// Sixth pass: the word for password in the other languages people keep notes in. A probe of nineteen
// languages found the rules knew it only in English, Japanese and Hindi: "Passwort: Sommer2024", "пароль:...",
// "密码：...", "비밀번호..." and the same line in twelve more languages were left to the sorter alone unless the person had
// put the value in the Iron Chest. As in Japanese and Hindi, the line is a secret when the value after the word holds a
// digit or a symbol; after a colon with a plain word ("Passwort: vergessen", forgotten) it is locked instead, which the
// person can release. "Parola" is Turkish for password but Italian for word, so it is left out ("şifre" is the everyday
// Turkish word); French "mdp" counts only before a colon ("MDP 2024" is a project name). "Clave" is Spanish for key in
// every sense, so it counts only before a value with a digit or a symbol, as do Korean "비번" (also "off duty") and
// Chinese "口令" (also a slogan); Korean "암호화" is encryption, as in cryptocurrency. Thai "รหัส" alone is any code, a
// postal code too, so only "รหัสผ่าน" counts. A PIN of four digits is a secret however it is written ("card PIN 4821");
// six digits after "PIN" are also India's postal code, left as they were.
const PW_WORDS = ['passwort', 'kennwort', 'geheimzahl', 'wachtwoord', 'adgangskode', 'kodeord', 'passord', 'lösenord', 'salasana', 'hasł[oaey]', 'hasłem', 'hasl[oa]', 'heslo', 'jelszó', 'jelszo', 'passwörter', 'kennwörter', 'wachtwoorden', 'adgangskoder', 'lösenorden', 'mots? de passe', 'contraseñas?', 'contrasenas?', 'senhas?', 'palavras?-passe', 'şifre(?:ler)?', 'sifre(?:ler)?', 'mật khẩu', 'mat khau', 'kata sandi', 'kata laluan', 'пароль', 'пароля', 'паролем', 'пароли', 'паролі', 'κωδικός', 'συνθηματικό'];
const PW_WORDS_VALUE_ONLY = ['clave'];
const PW_RAW = ['密码', '密碼', '비밀번호', '암호(?!화)', '패스워드', 'كلمة المرور', 'كلمة السر', 'كلمة مرور', 'الرقم السري', 'رمز المرور', 'رمز عبور', 'סיסמה', 'סיסמא', 'รหัสผ่าน', 'পাসওয়ার্ড', 'پاس ورڈ'];
const PW_WORD = (words: string[]) => `(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}])`;
const PW_ANY = `(?:${PW_WORD(PW_WORDS)}|${PW_RAW.join('|')})`;
const PW_RAW_VALUE_ONLY = ['비번', '口令'];
const PW_ANY_VALUE = `(?:${PW_ANY}|${PW_WORD(PW_WORDS_VALUE_ONLY)}|${PW_RAW_VALUE_ONLY.join('|')})`;
// What may sit between the word and the value: a colon or an equals sign after up to 30 characters ("пароль от вайфая:"),
// or "is" in the note's own language, or nothing.
const PW_GAP = `(?:[^\\n.!?:：=＝]{0,30}?[:：=＝]|\\s*(?:(?:is|es|est|ist|é|è|jest|er|är|это|là)(?=\\s)|是|为|為|は|는|은|هي|هو|הוא|היא|คือ))?`;
// The digit or symbol is looked for in the first 64 characters of the value: Chinese and Korean are written without spaces,
// and an unbounded look read to the end of the text at every password word.
const PW_VALUE = `\\s*["'«„「『]?(?=[^\\s"'»“」』]{0,63}[0-9０-９!@#$%^&*_+~?])[^\\s"'»“」』]{4,64}`;
const PW_AFTER_WORD = new RegExp(`${PW_ANY_VALUE}${PW_GAP}${PW_VALUE}`, 'iu');
const PW_AFTER_COLON = new RegExp(`${PW_ANY}[^\\n.!?:：=＝]{0,30}?[:：=＝]\\s*[^\\s]{3,}`, 'iu');
/** One of the words for password, anywhere: both rules above match only where one is (each word list is inside PW_ANY_VALUE). */
const PW_SOME_WORD = new RegExp(`(?:${[...PW_WORDS, ...PW_WORDS_VALUE_ONLY, ...PW_RAW, ...PW_RAW_VALUE_ONLY].join('|')})`, 'iu');
const SIXTH: Rule[] = [
  [PW_AFTER_WORD, 'identity', 'account', 'password', true],
  [PW_AFTER_COLON, 'identity', 'account', 'password', false],
  [/(?<![\p{L}\p{N}])mdp\s*[:：=]\s*\S{3,}/iu, 'identity', 'account', 'password', true],
  [/(?<![\p{L}\p{N}])(?:pin|пин)(?:[- ]?(?:код|kod|kode|code|nummer|number|nr\.?|no\.?))?\s*(?:[:：=#]|is(?=\s))?\s*[0-9０-９]{4}(?![0-9０-９])/iu, 'identity', 'account', 'password', true],
  // A card's security code ("CVV: 123") was not locked in any language.
  [/(?<![\p{L}\p{N}])(?:cvv2?|cvc2?|cvn|csc|card security code|security code)\s*(?:[:：=#]|is(?=\s))?\s*[0-9]{3,4}(?![0-9])/iu, 'money', 'spending', 'card security code', true],
  // After UPI, ATM or card, six digits are a PIN too, never a postal code.
  [/(?<![\p{L}\p{N}])(?:upi|atm|card|debit|credit)\s*(?:pin|पिन)(?:\s*(?:no\.?|number|code))?\s*(?:[:：=#]|is(?=\s))?\s*[0-9０-９]{4,6}(?![0-9０-９])/iu, 'identity', 'account', 'password', true],
];

const RULES: Rule[] = [...SECRET_RULES, ...IDENTITY_RULES, ...HEALTH_RULES, ...MONEY_RULES, ...BELIEF_RULES, ...MORE_RULES, ...TERSE, ...INTL_RULES, ...FIFTH, ...SIXTH];
const GLOBAL = RULES.map(([re, ...rest]) => [new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`), ...rest] as Rule);

function healthSub(text: string): string {
  if (MEDICATION.test(text)) return 'medication';
  if (MENTAL.test(text)) return 'mental';
  if (CARE.test(text)) return 'care';
  return 'condition';
}

function moneySub(text: string): string {
  if (/\b(?:debt|debts|mortgage|loan|loans|credit card|owe)\b/i.test(text)) return 'debt';
  if (/\b(?:savings|401k|401\(k\)|ira|roth)\b/i.test(text)) return 'savings';
  if (/\b(?:taxes|tax return)\b/i.test(text)) return 'taxes';
  if (/\b(?:investments?|portfolio|stock options|rsus?)\b/i.test(text)) return 'investments';
  if (/\brent\b/i.test(text)) return 'spending';
  return 'income';
}

/**
 * Email addresses, found from each "@". As one pattern, /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, its search
 * started at every letter of a long run with no "@" (a pasted key, an image written out as text) and read to the end of the
 * run, so 200,000 such characters held the rules for over half a minute. Each "@" now reads back to where its address can
 * start (the start of its run, or the end of the address before it) and forward through its domain: the same addresses, in
 * the same places (tests/rules-speed.test.ts compares the two on random text).
 */
export function emailAddresses(text: string): Detection[] {
  const out: Detection[] = [];
  let mailEnd = 0;
  const domain = /[A-Z0-9.-]+\.[A-Z]{2,}/iy;
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    if (at < mailEnd) continue;
    let start = at;
    while (start > mailEnd && /[A-Z0-9._%+-]/i.test(text[start - 1])) start--;
    if (start === at) continue;
    domain.lastIndex = at + 1;
    if (domain.exec(text)) { out.push({ start, end: domain.lastIndex, silo: 'identity', sub: 'contact', reason: 'email address', secret: false }); mailEnd = domain.lastIndex; }
  }
  return out;
}

/**
 * A secret in a settings file ("DB_PASSWORD=..."): a name in capitals holding PASS, SECRET, TOKEN or the like after its first
 * letter, then "=" or ":" and a value of four or more characters. As one pattern, /\b[A-Z][A-Z0-9_]*(?:PASS|...)[A-Z0-9_]*\s*
 * [=:]\s*\S{4,}/, a long run of capitals with no "=" took seconds. Only the name is consumed, so a name inside a
 * value that did not match is still read; a name inside one that did is skipped, as before.
 */
export function settingsSecrets(text: string): Detection[] {
  const out: Detection[] = [];
  let settingsEnd = 0;
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9_]*)(?=\s*[=:]\s*\S{4,})/g)) {
    if (m.index === undefined || m.index < settingsEnd || !/.(?:PASS|PASSWD|PASSWORD|PWD|SECRET|TOKEN|APIKEY|API_KEY|PRIVATE_KEY)/.test(m[1])) continue;
    const value = /\s*[=:]\s*\S{4,}/y;
    value.lastIndex = m.index + m[1].length;
    if (value.exec(text)) { out.push({ start: m.index, end: value.lastIndex, silo: 'identity', sub: 'account', reason: 'password', secret: true }); settingsEnd = value.lastIndex; }
  }
  return out;
}

/**
 * The password in Hindi: the word, a colon, and a value with a digit or a symbol ("पिन कोड" is a postal code). As one pattern,
 * /(?:पासवर्ड|पासकोड|पिन(?!\s*कोड))\s*[:：=]\s*(?=\S*[\d०-९!@#$%^&*_])\S+/u, it read to the end of a long unbroken run at every
 * word, so 100,000 characters of "पिन:" took seconds. Each stretch without spaces is now read once, keeping its
 * last digit or symbol; matches are taken in the same order the pattern took them.
 */
export function hindiPasswords(text: string): Detection[] {
  const out: Detection[] = [];
  let resume = 0, runEnd = -1, lastMark = -1;
  for (const m of text.matchAll(/(?:पासवर्ड|पासकोड|पिन(?!\s*कोड))\s*[:：=]\s*/gu)) {
    if (m.index === undefined || m.index < resume) continue;
    const e = m.index + m[0].length;
    if (e >= text.length || /\s/u.test(text[e])) continue;
    if (e >= runEnd) {
      runEnd = e; lastMark = -1;
      while (runEnd < text.length && !/\s/u.test(text[runEnd])) { if (/[\d०-९!@#$%^&*_]/u.test(text[runEnd])) lastMark = runEnd; runEnd++; }
    }
    if (lastMark >= e) { out.push({ start: m.index, end: runEnd, silo: 'identity', sub: 'account', reason: 'password', secret: true }); resume = runEnd; }
  }
  return out;
}

/**
 * Each rule that starts with "no letter or digit just before" (the word lists), without that look back: it matches wherever
 * the rule does and more, so where it finds nothing the rule finds nothing. Asked first, it spares the look back at every
 * place in a text that holds none of the rule's words (two thirds of these rules' time).
 */
const NOT_AFTER_WORD = '(?<![\\p{L}\\p{N}_])';
// A rule with "\d+" in it gets no wider pre-check: without the look back, "\d+" restarted at every digit of a long run of digits,
// so 100,000 digits took 12 seconds; the rule itself, which starts only where no letter or digit stands before it, reads such a run once. The
// rules' findings are unchanged (the pre-check only skips work).
const WIDER = RULES.map(([re]) => (re === PW_AFTER_WORD || re === PW_AFTER_COLON ? PW_SOME_WORD : re.source.startsWith(NOT_AFTER_WORD) && !re.source.includes('\\d+') ? new RegExp(re.source.slice(NOT_AFTER_WORD.length), re.flags.replace('g', '')) : null));
/**
 * Without the look back, a word list with a number in front ("3 puffs", "2 doors down", "90 days sober") is tried at every
 * digit of a run and reads to its end each time: 100,000 digits took 30 s (the third hang of this kind). The
 * look back skips those places, so the rule itself stays fast. In a text with a run of 64 digits or more, the wider test is
 * left out and every rule is asked as it is. That changes no answer: the wider test only ever skips a rule that would find
 * nothing. tests/detector-speed-every-rule.test.ts times every rule and every wider test on long inputs.
 */
const LONG_DIGIT_RUN = /\d{64}/;
/**
 * A rule's necessary words: for each top-level alternative of a rule, one group of plain words the
 * alternative cannot match without (the topic words after "my... " in the first-person rules, for instance). A match of the rule
 * holds a match of that group, so where no such group occurs anywhere in the text being read, the rule finds nothing there and is
 * skipped. The test reads whatever text a rule reads (the original or a view), so it holds for every reading. Only groups without
 * repetition (no *, + or {n}) are used, so each test is one linear pass; a rule with a backreference gets none.
 */
function groupEnd(src: string, k: number): number {
  const c = src[k];
  if (c === '\\') {
    const n = src[k + 1];
    if ((n === 'p' || n === 'P' || n === 'u') && src[k + 2] === '{') { const j = src.indexOf('}', k); return j < 0 ? -1 : j + 1; }
    return k + (n === 'u' ? 6 : n === 'x' ? 4 : n === 'c' ? 3 : 2);
  }
  // JavaScript reads "[]" and "[^]" as whole classes (none, any), so a "]" right after "[" or "[^" closes the class.
  if (c === '[') { let j = k + 1; if (src[j] === '^') j++; while (j < src.length && src[j] !== ']') j += src[j] === '\\' ? 2 : 1; return j < src.length ? j + 1 : -1; }
  if (c === '(') {
    let d = 0;
    for (let j = k; j < src.length; j++) {
      const x = src[j];
      if (x === '\\') { j++; continue; }
      if (x === '[') { const e = groupEnd(src, j); if (e < 0) return -1; j = e - 1; continue; }
      if (x === '(') d++;
      else if (x === ')' && --d === 0) return j + 1;
    }
    return -1;
  }
  return k + 1;
}
/**
 * No repetition in a group, except where a word of the group has already matched: \w* or \w+ right after a letter at the end of one
 * of the group's own alternatives ("disabilit\w*"), and a look-ahead right after a letter ("rent(?!\s+(?:or|a)\b)"). So a test
 * with the group alone reads a text in one pass.
 */
function repeatFree(t: string): boolean {
  let depth = 0;
  for (let k = 0; k < t.length; k++) {
    const c = t[k];
    if (c === '\\') {
      if (t[k + 1] === 'w' && (t[k + 2] === '*' || t[k + 2] === '+') && depth === 1 && /\p{L}/u.test(t[k - 1] ?? '') && (t[k + 3] === '|' || (t[k + 3] === ')' && k + 4 === t.length))) { k += 2; continue; }
      if ((t[k + 1] === 'p' || t[k + 1] === 'P' || t[k + 1] === 'u') && t[k + 2] === '{') { const j = t.indexOf('}', k); if (j < 0) return false; k = j; continue; }
      k++; continue;
    }
    if (c === '[') { const e = groupEnd(t, k); if (e < 0) return false; k = e - 1; continue; }
    if (c === '(' && t[k + 1] === '?' && (t[k + 2] === '=' || t[k + 2] === '!') && /\p{L}/u.test(t[k - 1] ?? '')) { const e = groupEnd(t, k); if (e < 0) return false; k = e - 1; continue; }
    if (c === '(') { depth++; continue; }
    if (c === ')') { depth--; continue; }
    if (c === '*' || c === '+' || c === '{') return false;
  }
  return true;
}
export function neededWords(src: string, flags: string): RegExp | null {
  if (/\\[1-9]|\\k</.test(src)) return null;
  const alts: string[][] = [[]];
  for (let i = 0; i < src.length;) {
    if (src[i] === '|') { alts.push([]); i++; continue; }
    const e = groupEnd(src, i);
    if (e <= i) return null;
    const q = /^(?:[?*+]|\{\d+(?:,\d*)?\})\??/.exec(src.slice(e, e + 16));
    const to = q ? e + q[0].length : e;
    alts[alts.length - 1].push(src.slice(i, to));
    i = to;
  }
  const parts: string[] = [];
  for (const terms of alts) {
    let best: string | null = null, bestLen = 0;
    for (const t of terms) {
      // A whole group, taken exactly once, not a look-around, with no repetition inside.
      if (t[0] !== '(' || t[t.length - 1] !== ')' || groupEnd(t, 0) !== t.length || /^\(\?(?:[=!]|<)/.test(t) || !repeatFree(t)) continue;
      const body = t.slice(t.startsWith('(?:') ? 3 : 1, -1);
      let depth = 0, cur = 0, min = Infinity;
      for (let k = 0; k < body.length; k++) {
        const x = body[k];
        if (x === '\\') { k++; cur++; continue; }
        if (x === '[') { const e = groupEnd(body, k); if (e < 0) { cur = -Infinity; break; } k = e - 1; cur++; continue; }
        if (x === '(') { depth++; if (body[k + 1] === '?') k += body[k + 2] === ':' ? 2 : 0; continue; }
        if (x === ')') { depth--; continue; }
        if (x === '|' && depth === 0) { min = Math.min(min, cur); cur = 0; continue; }
        if (x !== '?') cur++;
      }
      min = Math.min(min, cur);
      if (min >= 3 && min >= bestLen) { best = t; bestLen = min; }
    }
    // A run of plain characters taken once each ("landlord", "my rent") is needed too.
    for (let k = 0; k < terms.length;) {
      let e = k; while (e < terms.length && terms[e].length === 1 && /[\p{L}\p{N} '’-]/u.test(terms[e])) e++;
      if (e - k >= 3 && e - k >= bestLen) { best = `(?:${terms.slice(k, e).join('')})`; bestLen = e - k; }
      k = Math.max(e, k + 1);
    }
    if (best === null) return null;
    parts.push(best);
  }
  try { return new RegExp(parts.join('|'), flags.replace(/[gyd]/g, '')); } catch { return null; }
}
const NEED = GLOBAL.map(([re]) => neededWords(re.source, re.flags));
const widerSkips = (i: number, text: string, longDigits: boolean): boolean => (!longDigits && !!WIDER[i] && !WIDER[i]!.test(text)) || (NEED[i] !== null && !NEED[i]!.test(text));
/** Every rule's pattern and its wider test, for tests/detector-speed-every-rule.test.ts only. */
export const detectorRulesForSpeedTest = () => GLOBAL.map((r, i) => ({ re: r[0], wider: WIDER[i], need: NEED[i], reason: r[3] }));

// Control 217: not part of detectRanges, whose output the Guard speed test holds byte-identical to a frozen copy; it runs in ruleSilos and in the sentence sorter (src/sentinel/analyze.ts). A sentence about the person's own money moving. A test with a non-native English speaker found
// "I sending 600 dollars every month to my mother in Recife by Wise, she have 71 years." sorted into Family and home with no lock:
// the rules above lock the word (salary, debt, bank account, paid) and a dollar sign before "base" or "salary", never an amount
// with a currency beside a money verb, a recurring-payment phrase or a transfer service. Stricter only, per sentence: an amount
// with a currency (symbol, code or word, in digits or in words) AND one of: a transfer service; a first-person cue with a money
// verb, a money noun or a recurring phrase; a money verb with a recurring phrase; a Spanish or Portuguese first-person money verb.
// An amount alone ("the book costs 12 dollars"), a price with no one's own money in it, a score, a year, an age, a count of
// people ("600 people") or "a million reasons" has no currency, so none is locked by this rule.
const NUMW = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|grand|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|veinte|treinta|cuarenta|cincuenta|cien|ciento|mil|quinientos|um|dois|três|quatro|sete|oito|nove|dez|vinte|trinta|cem|cento|quinhentos';
const CUR = '(?:dollars?|bucks|usd|euros?|eur|pounds?|gbp|quid|rupees?|inr|yen|jpy|yuan|rmb|cny|rubles?|rub|zlotys?|pln|naira|ngn|cedis?|ghs|shillings?|kes|rand|zar|francs?|chf|cad|aud|nzd|mxn|brl|dirhams?|aed|riyals?|ringgit|myr|baht|thb|krw|php|lira|d[óo]lares|libras|pesos?|reales|reais|soles)(?![\\p{L}])';
const AMOUNT_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:US|R|C|A|NZ|HK|S|MX)?[$£€¥₹₩₦₱฿]\\s?\\d|rs\\.?\\s?\\d|(?:usd|eur|gbp|inr|brl|cad|aud|mxn|jpy|chf)\\s?\\d|\\d[\\d.,]*\\s?(?:[kK]\\s?)?${CUR}|\\d[\\d.,]*\\s?[$£€₹]|(?:(?:${NUMW})[\\s-]+){1,6}${CUR})`, 'iu');
const SELF_RE = /(?<![\p{L}\p{N}'’])(?:i|i['’](?:m|ll|ve|d)|my|me|mine|we|our|ours|myself|yo|eu|mi|mis|minha|minhas|meu|meus|nuestra|nuestro|nossa|nosso)(?![\p{L}])/iu;
const MONEY_VERB_RE = /(?<![\p{L}\p{N}])(?:send(?:s|ing)?|sent|pay(?:s|ing)?|paid|owe[sd]?|owing|sav(?:e|es|ed|ing)|earn(?:s|ed|ing)?|borrow(?:s|ed|ing)?|lend(?:s|ing)?|lent|transfer(?:s|red|ring)?|wire[sd]?|wiring|remit\w*|deposit(?:s|ed|ing)?|withdr(?:aw|aws|ew|awn|awing)|invest(?:s|ed|ing)?|donat(?:e|es|ed|ing)|receiv(?:e|es|ed|ing)|got paid|getting paid)(?![\p{L}])/iu;
// Weaker verbs: with a recurring phrase or a transfer service only ("Give me ideas... under $300" and "I spent $412 on groceries" are everyday talk).
const WEAK_VERB_RE = /(?<![\p{L}\p{N}])(?:spen(?:d|ds|t|ding)|giv(?:e|es|ing)|gave)(?![\p{L}])/iu;
const LIMIT_RE = new RegExp(`(?<![\\p{L}])(?:under|below|less than|up to|within|max(?:imum)?|at most|no more than|over|above|more than|cheaper than|budget(?: of)?|limit(?: of)?)\\s+${AMOUNT_RE.source}`, 'giu');
const MONEY_NOUN_RE = /(?<![\p{L}\p{N}])(?:rent|salary|wages?|paycheck|payroll|mortgage|allowance|pension|instal+ments?|alimony|remittances?|income|debts?|savings|bonus|stipend|loans?)(?![\p{L}])/iu;
const RECUR_RE = /(?<![\p{L}\p{N}])(?:(?:every|each|per|an?)\s+(?:month|week|year|fortnight|day|hour|two weeks|other week)|monthly|weekly|yearly|annually|bi-?weekly|cada (?:mes|semana)|todos los meses|todo m[eê]s|todos os meses|toda semana|(?:al|por|ao) (?:mes|m[eê]s|año|ano|semana)|a la semana|mensual\w*|mensal|mensais)(?![\p{L}])/iu;
const SERVICE_RE = /(?<![\p{L}\p{N}])(?:wise|transferwise|western union|moneygram|remitly|xoom|worldremit|paypal|venmo|zelle|cash ?app|revolut|payoneer|pix|bizum|mercado pago|wire transfer|bank transfer|direct deposit|standing order|auto-?pay|remesa|remessa)(?![\p{L}])/iu;
const ESPT_VERB_RE = /(?<![\p{L}\p{N}])(?:env[ií]o|envi[eé]|envié|enviei|enviamos|mando|mandas|mandamos|mand[eé]|mandei|pago|pagu[eé]|paguei|pagamos|debo|debemos|devo|devemos|ahorro|ahorr[eé]|ahorramos|guardo|economizo|poupo|poupei|gano|ganho|ganamos|ganhamos|recibo|recebo|recebi|prest[eé]|emprestei|transfiero|transfer[ií]|transfiro|deposito|deposit[eé]|depositei|invierto|invisto|gasto|gast[eé]|gastei|aporto|alquiler|aluguel|sueldo|salario|sal[aá]rio|hipoteca|pr[eé]stamo|empr[eé]stimo|deuda|d[ií]vida|ahorros|poupança)(?![\p{L}])/iu;
const SENTENCE_RE = /(?:[^\n.!?]|[.!?](?!\s|$))+/g;

function moneyMovementSub(s: string): string {
  if (/(?<![\p{L}])(?:owe[sd]?|owing|borrow\w*|lend\w*|lent|loans?|debts?|mortgage|instal+ments?|deb[eo]|devo|deuda|d[ií]vida|hipoteca|pr[eé]stamo|empr[eé]stimo|prest[eé]|emprestei)(?![\p{L}])/iu.test(s)) return 'debt';
  if (/(?<![\p{L}])(?:sav\w*|deposit\w*|ahorr\w*|poup\w*|economizo|guardo)(?![\p{L}])/iu.test(s)) return 'savings';
  if (/(?<![\p{L}])invest\w*|invierto|invisto/iu.test(s)) return 'investments';
  if (/(?<![\p{L}])(?:earn\w*|salary|wages?|paycheck|payroll|income|bonus|stipend|pension|allowance|receiv\w*|got paid|getting paid|gano|ganho|ganamos|ganhamos|recibo|recebo|recebi|sueldo|salario|sal[aá]rio)(?![\p{L}])/iu.test(s)) return 'income';
  return 'spending';
}

// The note's splitter (sentinel/segment.ts `segment`) keeps its own copy of this rule: the playground pages are built from it and
// must not change. tests/audit-fix-TRP-3-TRP-5-TRP-6.test.ts fails if the two ever disagree.
/**
 * Whether a line break between these two lines falls inside a sentence: a long line wrapped mid-sentence (60 characters or
 * more, ending without punctuation, the next line starting in lower case, neither a heading, rule, table row, list item or
 * code fence). Everywhere else a line break ends the sentence, for the splitter and for the money rule alike.
 */
export function wrapsInto(line: string, next: string): boolean {
  // Inside the function, so the pages built from this file leave it out when they do not use it.
  const special = (t: string) => [/^(#{1,6})\s+(.+?)\s*#*\s*$/, /^\s*([-*_])(?:\s*\1){2,}\s*$/, /^\s*\|/, /^\s*(?:[-*+•]|\d{1,3}[.)]|\[[ xX]\])\s+/, /^\s*(```|~~~)/].some(re => re.test(t));
  return !!next.trim() && !special(next) && !special(line)
    && line.trimEnd().length >= 60 && !/[.!?:;。！？।"”)]$/.test(line.trimEnd()) && /^\s*\p{Ll}/u.test(next);
}

/** The text with each wrapped line break (wrapsInto) read as spaces of the same length; the text itself when there is none. */
function joinWrapped(text: string): string {
  if (!text.includes('\n')) return text;
  const lines = text.split('\n');
  let out = lines[0];
  for (let i = 1; i < lines.length; i++) {
    // A Windows line end leaves "\r" at the end of the line before; it is read as part of the break.
    const cr = lines[i - 1].endsWith('\r');
    if (wrapsInto(cr ? lines[i - 1].slice(0, -1) : lines[i - 1], lines[i])) out = `${cr ? `${out.slice(0, -1)}  ` : `${out} `}${lines[i]}`;
    else out += `\n${lines[i]}`;
  }
  return out;
}

/** Control 217: sentences about the person's own money moving (see above). One finding per sentence, covering the sentence. */
/** Money moving, read on the text and on its normalized view (text-view.ts), joined. */
export function moneyMovement(text: string): Detection[] {
  // Line breaks kept: this rule's own wrap test (joinWrapped) decides where its sentences end.
  return withView(text, moneyMovementOne, { joinLines: false });
}

function moneyMovementOne(text: string): Detection[] {
  const out: Detection[] = [];
  if (!/[\d$£€¥₹₩₦₱฿]|(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|hundred|thousand|million|grand|mil|cien|cem|dos|dois)/i.test(text)) return out;
  // A line break inside a sentence that an email client wrapped does not end it here either: the note's own splitter joins
  // those two lines into one sentence (sentinel/segment.ts; `wrapsInto` below is the same rule), and the money rule read each half alone
  // Such a break is read as spaces of the same length, so every range stays where it was; every
  // other line break still ends the sentence, as it does for the splitter.
  const flat = joinWrapped(text);
  for (const m of flat.matchAll(SENTENCE_RE)) {
    if (m.index === undefined) continue;
    // Long runs (no sentence end) are read in windows, so no pattern ever scans more than a bounded stretch.
    for (let off = 0; off < m[0].length; off += 600) {
      const frag = m[0].slice(off, off + (off + 600 < m[0].length ? 900 : 600));
      // A limit or a budget cap ("under $300") is a price filter, not money moving.
      const f2 = frag.replace(LIMIT_RE, ' ');
      if (!AMOUNT_RE.test(f2)) continue;
      const own = SELF_RE.test(frag);
      const verb = MONEY_VERB_RE.test(frag);
      const recur = RECUR_RE.test(frag);
      const weak = WEAK_VERB_RE.test(frag);
      const hit = SERVICE_RE.test(frag) || ESPT_VERB_RE.test(frag) || (own && (verb || recur || MONEY_NOUN_RE.test(frag))) || ((verb || weak) && recur);
      if (hit) out.push({ start: m.index + off, end: m.index + off + frag.length, silo: 'money', sub: moneyMovementSub(frag), reason: 'money moving', secret: false });
    }
  }
  return out;
}

/**
 * A card number (13 to 19 digits passing the Luhn check) and a US social security number, written in groups. Groups joined by a
 * space or hyphen were always read; groups joined the same way each time by a dot (cards), slash, comma, pipe, underscore or a
 * spaced dash are read too (an SSN with commas only after an SSN word) (a hostile app picks the separator). Shared by detectRanges, hasSecret and
 * secretRanges so the three agree.
 */
const CARD_RE = /\b(?:\d[ -]?){13,19}\b/g;
const CARD_SEP_RE = /(?<![\d.,\/|_-])\d{4}( ?[.\/,|_] ?| - )\d{4,6}\1\d{4,5}(?:\1\d{1,4})?(?!\d)/g;
const SSN_SEP_RE = /(?<![\d.,\/|_-])(?!000|666|9\d\d)\d{3}( ?[\/|_] ?| - )(?!00)\d{2}\1(?!0000)\d{4}(?![\d])/g;
// Commas join numbers in ordinary lists ("scores 457, 55, 1234"), so that form needs the word before it, like the dotted one.
const SSN_COMMA_RE = /\b(?:ssn|social security(?: number| no\.?)?|social)\b[^.!?\n\d]{0,20}(?!000|666|9\d\d)\d{3} ?, ?(?!00)\d{2} ?, ?(?!0000)\d{4}(?!\d)/gi;
function numberShapes(text: string): Detection[] {
  const out: Detection[] = [];
  for (const re of [CARD_RE, CARD_SEP_RE]) for (const m of text.matchAll(re)) {
    const digits = m[0].replace(/\D/g, '');
    if (m.index !== undefined && digits.length >= 13 && digits.length <= 19 && luhn(digits)) {
      out.push({ start: m.index, end: m.index + m[0].length, silo: 'money', sub: 'spending', reason: 'card number', secret: true });
    }
  }
  for (const re of [SSN_SEP_RE, SSN_COMMA_RE]) for (const m of text.matchAll(re)) if (m.index !== undefined) out.push({ start: m.index, end: m.index + m[0].length, silo: 'identity', sub: 'ids', reason: 'social security number', secret: true });
  return out;
}

/**
 * Every detector match with its exact range. Patterns can cross line breaks, so run this on a whole note, not per sentence.
 * Read on the text and on its normalized view (text-view.ts: curly quotes, Markdown emphasis, line wraps, NFD, hidden
 * characters, full-width and look-alike letters), joined; offsets are always the original's.
 */
export function detectRanges(text: string): Detection[] {
  return withView(text, detectRangesOne);
}

function detectRangesOne(text: string): Detection[] {
  const longDigits = LONG_DIGIT_RUN.test(text);
  const out: Detection[] = [];
  for (let i = 0; i < GLOBAL.length; i++) {
    const [re, silo, sub, reason, secret] = GLOBAL[i];
    if (widerSkips(i, text, longDigits)) continue;
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (m.index === undefined || m[0].length === 0) continue;
      const frag = m[0];
      const s2 = silo === 'health' && sub === 'condition' ? healthSub(frag) : silo === 'money' && reason === 'personal finance' ? moneySub(frag) : sub;
      out.push({ start: m.index, end: m.index + frag.length, silo, sub: s2, reason, secret });
    }
  }
  // A Polish national ID (PESEL), checked like a card number: by its own check digit, not by its length alone.
  for (const m of text.matchAll(/(?<!\d)\d{11}(?!\d)/g)) {
    if (m.index !== undefined && peselValid(m[0])) out.push({ start: m.index, end: m.index + 11, silo: 'identity', sub: 'ids', reason: 'national ID number', secret: false });
  }
  // An Aadhaar or a My Number, written whole or in groups of four ("2345 6789 0123"), checked by its own check digit.
  for (const m of text.matchAll(/(?<![\d-])\d{4}[ -]?\d{4}[ -]?\d{4}(?![\d-])/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (m.index !== undefined && (aadhaarValid(digits) || myNumberValid(digits))) out.push({ start: m.index, end: m.index + m[0].length, silo: 'identity', sub: 'ids', reason: 'national ID number', secret: false });
  }
  out.push(...numberShapes(text));
  out.push(...emailAddresses(text), ...settingsSecrets(text), ...hindiPasswords(text));
  // An IBAN as people write it, in groups of four ("FR76 3000 6000 0112 3456 7890 189"), checked by its own check digits
  // Only the unbroken form and lines with the word "IBAN" were locked, so a French or Spanish account written
  // the usual way was not. A longer run may end in a word that is not part of it, so the shorter readings are tried too.
  for (const m of text.matchAll(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g)) {
    const compact = m[0].replace(/ /g, '');
    let ok = false;
    for (let n = Math.min(34, compact.length); n >= 15 && !ok; n--) ok = ibanValid(compact.slice(0, n));
    if (m.index !== undefined && ok) out.push({ start: m.index, end: m.index + m[0].length, silo: 'money', sub: 'savings', reason: 'IBAN', secret: false });
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

const SECRET_RULE_AT = GLOBAL.flatMap((rule, i) => (rule[4] ? [i] : []));
/**
 * Does the text hold a secret? The same answer as detectRanges(text).some(d => d.secret), from the secret rules alone
 * Shrugbit Guard asks this of every answer read as one text, six ways, and the rules for areas of life (four in
 * five of all rules) cannot change it. tests/guard-speed-equivalence.test.ts compares the two.
 */
export function hasSecret(text: string): boolean {
  if (hasSecretOne(text)) return true;
  const v = normalView(text);
  if (v !== null && hasSecretOne(v.s)) return true;
  // The additional reading (text-view-extra.ts, lane T); null only when its own transforms change nothing.
  const x = extraView(text);
  return x !== null && hasSecretOne(x.s);
}

function hasSecretOne(text: string): boolean {
  const longDigits = LONG_DIGIT_RUN.test(text);
  for (const i of SECRET_RULE_AT) {
    const re = GLOBAL[i][0];
    if (widerSkips(i, text, longDigits)) continue;
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) if (m[0].length) return true;
  }
  if (numberShapes(text).length) return true;
  return settingsSecrets(text).length > 0 || hindiPasswords(text).length > 0;
}

/**
 * The secrets in a text, with their ranges: exactly detectRanges(text).filter(d => d.secret), in the same order, from the
 * secret rules alone. Guard reads every part and every joining of an outgoing call this way.
 */
export function secretRanges(text: string): Detection[] {
  return withView(text, secretRangesOne);
}

function secretRangesOne(text: string): Detection[] {
  const longDigits = LONG_DIGIT_RUN.test(text);
  const out: Detection[] = [];
  for (const i of SECRET_RULE_AT) {
    const [re, silo, sub, reason, secret] = GLOBAL[i];
    if (widerSkips(i, text, longDigits)) continue;
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (m.index === undefined || m[0].length === 0) continue;
      const frag = m[0];
      const s2 = silo === 'health' && sub === 'condition' ? healthSub(frag) : silo === 'money' && reason === 'personal finance' ? moneySub(frag) : sub;
      out.push({ start: m.index, end: m.index + frag.length, silo, sub: s2, reason, secret });
    }
  }
  out.push(...numberShapes(text));
  out.push(...settingsSecrets(text), ...hindiPasswords(text));
  // The same stable sort as detectRanges: the secrets keep the order they have among all its findings.
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

/**
 * The same rules read again on a copy of the text whose digits of every script are ASCII digits: a card,
 * phone, account or ID number written in Persian, Arabic-Indic, Devanagari or any other decimal digits is found as if written 0 to 9, at the same
 * offsets. Empty when the text has no such digit. Callers add these findings to the ones on the text itself, so this only makes a sentence stricter.
 * Not part of detectRanges, hasSecret or secretRanges (the Guard's frozen view).
 */
export function nativeDigitFindings(text: string): Detection[] {
  const a = asciiDigits(text);
  return a === null ? [] : [...detectRanges(a), ...moneyMovement(a), ...credentialShapes(a)];
}

/** Findings from patterns alone, for a whole text. Cheap, deterministic, and it errs toward locking. */
export function ruleSilos(text: string): RuleResult {
  const silos = new Set<Silo>();
  const reasons: string[] = [];
  let secret = false;
  // Keep the historical order of reasons: secrets first, then identity, health, money, beliefs.
  const order = ['secret', 'identity', 'health', 'money', 'beliefs'];
  const found = [...detectRanges(text), ...moneyMovement(text), ...credentialShapes(text), ...nativeDigitFindings(text)].sort((a, b) => order.indexOf(a.secret ? 'secret' : a.silo) - order.indexOf(b.secret ? 'secret' : b.silo) || a.start - b.start);
  for (const d of found) {
    silos.add(d.silo);
    if (d.secret) secret = true;
    if (!reasons.includes(d.reason)) reasons.push(d.reason);
  }
  const siloOrder: Silo[] = ['identity', 'health', 'money', 'beliefs'];
  return { silos: siloOrder.filter(s => silos.has(s)), reasons, secret };
}

/** Strictest silo among the candidates, ties broken by the fixed order identity, health, money. */
export function strictest(candidates: Silo[]): Silo | null {
  let best: Silo | null = null;
  for (const c of candidates) if (best === null || siloRank(c) > siloRank(best)) best = c;
  return best;
}

/** Map the analyst's short reason ("health", "money"...) onto a locked silo. Unknown reasons lock as identity. */
export function siloFromAnalystReason(reason: string): Silo {
  const r = reason.toLowerCase();
  if (/health|medic|drug|diagnos|disease|condition|allerg/.test(r)) return 'health';
  if (/money|financ|salary|income|debt|bank|tax|invest/.test(r)) return 'money';
  if (/relig|faith|politic|sexual|orientation|ethnic|race|union/.test(r)) return 'beliefs';
  return 'identity';
}
