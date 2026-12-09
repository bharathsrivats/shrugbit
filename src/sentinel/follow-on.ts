/**
 * A sentence that leans on what came before it. The area sorter reads one sentence with its note's title
 * and headings, never its neighbours, so "It was a bad result." after two sentences about a biopsy can be filed under an everyday
 * area and reach an app while the sentences it refers to are locked. Such a sentence takes the locked areas of the sentences it
 * leans on (analyze.ts, `leanOnBefore`): stricter only, never a way to open anything.
 *
 * The reading is mostly English. A sentence that is not plainly English (another script, or no common English word in it) is read as
 * leaning on what came before, so every other language falls back to the strict side: it costs usefulness, never privacy.
 *
 * Inside a paragraph the rule is structural, not a list of words (followsInParagraph): after a sentence in a locked area, the next
 * sentences of the same paragraph take that area unless one clearly opens a topic of its own. A sentence of six words or fewer always
 * takes it ("I am scared.", "Stage two.", "Ca fait peur."); a longer one keeps its own areas only when it names a topic of its own and
 * the sorter filed it in an everyday area with a confident margin. Anything else takes it: unsure means locked.
 */

/** Words that refer back when a sentence opens with them (after an optional "and", "but", "sadly"...). */
const OPENERS = new Set([
  'it', "it's", 'its', 'that', "that's", 'this', 'these', 'those', 'they', "they're", 'them', 'their', 'he', "he's", 'she', "she's",
  'his', 'her', 'him', 'which', 'so', 'also', 'again', 'same', 'both', 'neither', 'either', 'such', 'there',
]);
/** Words skipped at the start before the opener is read: "But it was bad.", "Sadly, they said no." */
const LEAD_INS = new Set([
  'and', 'but', 'yet', 'still', 'sadly', 'unfortunately', 'apparently', 'anyway', 'well', 'oh', 'now', 'turns', 'out', 'luckily',
  'thankfully', 'hopefully', 'honestly', 'basically', 'obviously', 'clearly', 'though', 'however', 'plus',
]);
/** A reference that a sentence centres on anywhere in it: "Got the results back.", "Same as last time." */
const CENTRES = /\b(?:the|those|these|that|this)\s+(?:results?|tests?|scans?|news|diagnosis|report|numbers?|readings?|letter|call|outcome|findings?|biopsy|appointment|payment|charge|bill|transfer|statement|check|cheque|loan|thing|same)\b|\b(?:the\s+same|same\s+(?:thing|again|as)|as\s+well|once\s+more)\b|\bagain\b|\balso\b/i;
/**
 * The same references that name a thing ("the results", "the biopsy", "the bill"), which point back
 * wherever they stand in a sentence: "The lab called about the results yesterday." has "the results" as its fifth word of seven and
 * reached an everyday app after "They did a biopsy on Tuesday.". Only the lock decision (analyze.ts leanOnBefore) reads them anywhere;
 * the words "again", "also" and "the same" keep the positional rule below. The gap between the two words is bounded.
 */
const NAMED_REF = /\b(?:the|those|these|that|this)\s{1,3}(?:results?|tests?|scans?|news|diagnosis|report|numbers?|readings?|letter|call|outcome|findings?|biopsy|appointment|payment|charge|bill|transfer|statement|check|cheque|loan)\b/i;
/** Common English words. */
const ENGLISH = new Set([
  'the', 'a', 'an', 'i', 'we', 'you', 'to', 'and', 'of', 'is', 'was', 'were', 'are', 'my', 'our', 'in', 'on', 'for', 'with', 'at', 'it',
  'be', 'have', 'has', 'had', 'do', 'did', 'not', 'then', 'this', 'that', 'went', 'got', 'get', 'go', 'me', 'he', 'she', 'they', 'by',
  'from', 'up', 'out', 'about', 'will', 'can', 'need', 'so', 'but', 'or', 'if', 'all', 'some', 'yes', 'too', 'very', 'just',
  'again', 'also', 'after', 'before', 'next', 'today', 'tomorrow', 'yesterday', 'his', 'her', 'their', 'its', 'buy', 'call', 'bad',
  'good', 'new', 'back', 'came', 'said', 'told', 'still', 'same', 'one', 'two', 'more', 'less', 'like', 'into', 'over', 'off', 'last',
  'year', 'week', 'month', 'day', 'time', 'than', 'there', 'when', 'what', 'who', 'how', 'why', 'which', 'would', 'should', 'could',
  'been', 'being', 'am', 'him', 'them', 'your', 'us', 'only', 'now', 'here', 'every', 'each', 'any', 'because', 'while', 'until',
  'thinks', 'think', 'need', 'needs', 'want', 'wants', 'made', 'make', 'take', 'took', 'see', 'saw', 'let', 'per', 'via', 'vs',
]);
/**
 * Common words of the other languages Shrugbit reads (Spanish, Portuguese, French, Italian, German, Dutch, Polish, Danish, Swedish,
 * Norwegian), without those that are English words too. A sentence with more of these than English words is not read as English.
 */
const OTHER = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'que', 'de', 'del', 'y', 'es', 'fue', 'por', 'para', 'con', 'mi', 'muy', 'pero', 'se', 'lo',
  'le', 'les', 'du', 'des', 'et', 'est', 'une', 'je', 'il', 'elle', 'nous', 'pas', 'avec', 'mon', 'ma', 'ce', 'cette', 'mais', 'très',
  'di', 'che', 'il', 'non', 'per', 'sono', 'era', 'ho', 'ha', 'mia', 'mio', 'molto', 'der', 'die', 'das', 'und', 'ist', 'war', 'ein',
  'eine', 'nicht', 'mit', 'ich', 'sehr', 'aber', 'auf', 'zu', 'het', 'een', 'niet', 'ik', 'mijn', 'en', 'van', 'maar', 'erg', 'jest',
  'nie', 'się', 'w', 'z', 'na', 'był', 'była', 'bardzo', 'ale', 'mój', 'moja', 'og', 'er', 'det', 'jeg', 'ikke', 'min', 'meget', 'var',
  'och', 'är', 'inte', 'jag', 'mycket', 'att', 'som', 'ett', 'har', 'af', 'til', 'om', 'não', 'muito', 'foi', 'uma', 'meu', 'minha', 'em',
]);
/** Words with no topic of their own: a short sentence made only of these leans on what came before ("Bad news.", "Still waiting."). */
const VAGUE = new Set([
  ...ENGLISH, 'news', 'positive', 'negative', 'fine', 'ok', 'okay', 'great', 'terrible', 'awful', 'worse', 'worst', 'better', 'best',
  'waiting', 'done', 'finally', 'nothing', 'everything', 'something', 'really', 'not', 'no', 'never', 'always', 'ugh', 'sigh', 'wow',
  'scary', 'rough', 'hard', 'tough', 'sad', 'happy', 'relieved', 'worried', 'clear', 'normal', 'high', 'higher', 'low', 'lower', 'down',
  'same', 'different', 'confirmed', 'denied', 'approved', 'refused', 'rejected', 'declined', 'cancelled', 'canceled', 'gone', 'lost',
  'won', 'failed', 'passed', 'bounced', 'paid', 'late', 'early', 'over', 'worse', 'bigger', 'smaller', 'growing', 'shrinking', 'stable',
  'unchanged', 'came', 'back', 'result', 'results', 'thing', 'things', 'stuff', 'true', 'false', 'right', 'wrong', 'yes', 'maybe', 'well',
]);
/** At most this many words, a sentence made only of words with no topic is a fragment that leans on what came before. */
export const FRAGMENT_WORDS = 5;
/** A reference counts anywhere in a sentence of at most this many words, and among the first CENTRE_LEAD words of a longer one. */
export const CENTRE_WORDS = 6;
export const CENTRE_LEAD = 3;

const words = (text: string): string[] => (text.toLowerCase().normalize('NFKC').replace(/[’‘]/g, "'").match(/[\p{L}\p{N}']+/gu) ?? []).map(w => w.replace(/^'+|'+$/g, '')).filter(Boolean);

/** Read as English: Latin letters only, and no fewer English words than words of another language Shrugbit reads. */
function readAsEnglish(text: string, w: string[]): boolean {
  if (/[^\P{L}\p{Script=Latin}]/u.test(text)) return false; // a letter of another script
  const en = w.filter(x => ENGLISH.has(x)).length;
  const other = w.filter(x => OTHER.has(x) && !ENGLISH.has(x)).length;
  if (other > en) return false;
  // Letters with marks (é, ñ, ą, ø) and not one English word: another language.
  return !(en === 0 && /[^\x00-\x7F]/.test(w.join('')));
}

/** The reason given for a sentence the reading cannot place: it leans by default, not because any word of it points back. */
export const NOT_ENGLISH = 'it is not read as English, so it is taken to follow the sentence before it';

/**
 * Does a word of this sentence point back (an opener, a reference it centres on, a fragment with no topic)? False for a sentence that
 * stands on its own and for one that leans only by default (NOT_ENGLISH). The reading with the sentences before (sweep.ts
 * neighbourText) is for these alone: read with its neighbours, a sentence that has a topic of its own took theirs (measured on a set
 * written in Russian, 136 tagged sentences: right first tag guess 113 alone, 86 with the sentences before).
 */
export function pointsBack(text: string): boolean {
  const r = leansOnBefore(text);
  return r !== null && r !== NOT_ENGLISH;
}

/**
 * Why this sentence leans on what came before it, or null when it stands on its own. Plain reasons, shown to the person.
 * Fails toward leaning: anything this reading cannot place counts as leaning.
 */
export function leansOnBefore(text: string, opts: { anywhere?: boolean } = {}): string | null {
  const w = words(text);
  if (!w.length) return null; // no words at all: nothing to say about anything (a row of dashes is left out elsewhere)
  if (!readAsEnglish(text, w)) return NOT_ENGLISH;
  let i = 0;
  while (i < w.length - 1 && LEAD_INS.has(w[i])) i++;
  if (OPENERS.has(w[i])) return `it opens with "${w[i]}", which points back`;
  if (w.length <= FRAGMENT_WORDS && w.every(x => VAGUE.has(x) || /^\d+$/.test(x))) return 'it is too short to say what it is about';
  // A reference anywhere in a short sentence, or among the first words of a longer one, is what it centres on; far into a long
  // sentence ("Hotel Lakmini called again about the delivery.") it is a detail of a sentence with its own topic.
  const c = CENTRES.exec(text);
  if (c && (w.length <= CENTRE_WORDS || words(text.slice(0, c.index)).length < CENTRE_LEAD)) return `it refers back ("${c[0].toLowerCase()}")`;
  // For the lock decision only: a reference that names a thing counts anywhere in the sentence. Stricter only.
  const n = opts.anywhere ? NAMED_REF.exec(text) : null;
  if (n) return `it refers back ("${n[0].toLowerCase().replace(/\s+/g, ' ')}")`;
  return null;
}

/** At most this many words, a sentence inside a paragraph always takes the locked areas of the sentences before it. */
export const SHORT_WORDS = 6;
/** The sorter's margin (best score minus the runner-up's) at or above which it is confident: the strict setting's (tags.ts). */
export const OWN_TOPIC_MARGIN = 0.05;
/**
 * For the benchmark only (scripts/bench-tags-run.ts --follow): which rule is used inside a paragraph, and its margin. `para` is the
 * product's rule; `word` only the words that point back (control 292 alone); `short` those and the short-sentence rule. Nothing in
 * the product changes these.
 */
export const FOLLOW_RULE: { mode: 'para' | 'word' | 'short'; margin: number } = { mode: 'para', margin: OWN_TOPIC_MARGIN };

/** Words that name no topic: pronouns, helpers, feelings, reporting verbs and time words. */
const NO_TOPIC = new Set([
  ...VAGUE, "i'm", 'im', "i've", "i'd", "i'll", "we're", "we've", "you're", 'myself', 'yourself', 'himself', 'herself', 'ourselves',
  'themselves', 'mine', 'yours', 'ours', 'theirs', 'hers', 'feel', 'feels', 'felt', 'feeling', 'scared', 'afraid', 'frightened', 'upset',
  'angry', 'tired', 'exhausted', 'anxious', 'nervous', 'cannot', 'cry', 'cried', 'crying', 'sleep', 'slept', "can't", 'cant', "don't", 'dont',
  "didn't", 'didnt', "won't", 'wont', "isn't", 'isnt', "wasn't", 'wasnt', "doesn't", 'doesnt', "couldn't", "wouldn't", 'say', 'says',
  'tell', 'tells', 'ask', 'asked', 'asks', 'know', 'knew', 'known', 'sure', 'maybe', 'probably', 'even', 'though', 'since', 'much',
  'many', 'lot', 'lots', 'going', 'gonna', 'keep', 'kept', 'started', 'start', 'stopped', 'stop', 'taking', 'wait', 'waited', 'tried',
  'try', 'trying', 'happened', 'happen', 'happens', 'anyone', 'someone', 'everyone', 'nobody', 'anything', 'other', 'others', 'another',
  'first', 'second', 'third', 'three', 'four', 'five', 'few', 'several', 'most', 'least', 'enough', 'quite', 'rather', 'already', 'yet',
  'soon', 'later', 'ago', 'tonight', 'morning', 'evening', 'night', 'afternoon', 'weeks', 'days', 'months', 'years', 'hours', 'minutes',
  'then', 'where', 'whatever', 'whenever', 'everything', 'without', 'through', 'under', 'around', 'between', 'against', 'during',
]);

/** A topic of its own: a word that names something (not in NO_TOPIC), or a capitalised name after the first word. */
function ownTopic(text: string, w: string[]): boolean {
  if (w.some(x => x.length >= 3 && !NO_TOPIC.has(x) && !/^\d+$/.test(x))) return true;
  return /\s\p{Lu}\p{Ll}/u.test(text.trim());
}

/** How the sorter filed the sentence itself: in an everyday area or not, with its margin and its flag. Null when it has not sorted it. */
export interface OwnSort { everyday: boolean; margin?: number; flag?: string }

/**
 * Why a sentence inside a paragraph takes the locked areas of the sentences before it in that paragraph, or null when it clearly opens
 * an everyday topic of its own. Called only for a sentence with a sentence in a locked area before it in its paragraph (analyze.ts).
 * Every reason of leansOnBefore holds here too; past those, the rule reads the sentence's length and the sorter's own filing of it.
 */
export function followsInParagraph(text: string, sort: OwnSort | null): string | null {
  const back = leansOnBefore(text, { anywhere: true });
  if (back) return back;
  const w = words(text);
  if (!w.length) return null;
  if (FOLLOW_RULE.mode === 'word') return null;
  if (w.length <= SHORT_WORDS) return 'it is a short sentence in a paragraph about a protected subject';
  if (FOLLOW_RULE.mode === 'short') return null;
  if (!ownTopic(text, w)) return 'it names no topic of its own';
  if (!sort?.everyday || sort.flag !== 'ok' || sort.margin === undefined || sort.margin < FOLLOW_RULE.margin) return 'it is not clearly about an everyday topic of its own';
  return null;
}

/**
 * How many paragraphs before a sentence's own the follow-on rule reads, within its section. One
 * sentence per paragraph is a common way to write a note, and it used to break the rule: "It was a bad result." after a biopsy, with a
 * blank line between each sentence, reached an everyday app while the same four sentences in one paragraph were held.
 */
export const FOLLOW_PARAGRAPHS = 3;

/**
 * Why a sentence takes the locked areas of one of the FOLLOW_PARAGRAPHS paragraphs before its own, when its own paragraph has no
 * locked area before it, or null. Every reason of leansOnBefore (a named reference anywhere), and a sentence of SHORT_WORDS words or
 * fewer, as inside a paragraph ("Stage two.", "I am scared."). A longer sentence with nothing that points back keeps its own areas.
 */
export function followsNearParagraph(text: string): string | null {
  const back = leansOnBefore(text, { anywhere: true });
  if (back) return back;
  if (FOLLOW_RULE.mode === 'word') return null;
  const w = words(text);
  if (w.length && w.length <= SHORT_WORDS) return 'it is a short line right after a paragraph about a protected subject';
  return null;
}
