/**
 * "Draft my profile from my notes": the sentences that could make a profile, taken from what is already in the vault, for
 * the profile compiler to sort (compile.ts). Only sentences that are neither secret, quarantined, dropped, nor in a locked
 * area (health, money, identity, beliefs) are used, and nothing that holds an Iron Chest item: the draft is shown to the
 * person, who approves each file, but nothing sensitive should need removing from it in the first place.
 *
 * Notes also hold much that is not a lasting fact about the person, and every app the person approves reads the profile:
 * meeting minutes (who attended, what a colleague thinks, who sends what by Friday), the steps of a routine, to-do and
 * shopping lists, diary pages, notes on someone else's book or podcast, chats, passing situations. These are left out
 * before the model reads anything, and checked again in what it writes (checkNotesDraft, called by compile.ts), because
 * a small model echoes, merges and rewords what it is given (2026-10-02: a draft from the demo notes put "Attendees:
 * Priya, Tom and Maya." and "Clear the inbox to zero." in about.md).
 *
 * The checks are the distill feature's own (notLasting, aboutSomeoneElse, clausesOf, strongerThanSaid), imported, plus
 * what notes need and those miss (measured 2026-10-02: 3 of the 5 demo lines passed both of distill's checks):
 *  - what kind of note or list it is: a step of a routine, a box on a to-do list, anything under "Steps", "Action items",
 *    "Decisions", "Next", an item of a shopping, packing or wish list; on a diary page titled by its date and in notes on
 *    someone else's work ("Article: ...", "Podcast: ...", "Notes on ..."), the lines not in the person's own voice;
 *  - a header line: "Attendees: ...", "Cc: ...", "Re: ...", "When to use: ...";
 *  - a date that makes it a task: "by Friday", "on Thursday", "for the 11th", "next Tuesday", "at the next retro" (not
 *    "every Friday" or "on Sunday mornings");
 *  - a passing situation, a plan or a message: "Currently ...", "blocked on", "I'll ...", "Thanks, talk soon";
 *  - someone else: their credited opinion ("The host argues ..."), a task with their name ("Ask Dana to ..."), and the
 *    people the notes themselves list or introduce (an attendee list, "1:1 with Thomas", "my manager Dana", a chat):
 *    a sentence naming one of them is left out wherever it is. This can only leave more out: if the person lists
 *    themselves among the attendees, a sentence that names them is left out too.
 */
import { analyzeVault, type FileAnalysis } from '../sentinel/analyze.js';
import { SILO_INFO, type Silo } from '../context/silo.js';
import { chestHits } from '../chest/chest.js';
import { aboutSomeoneElse, clausesOf, notLasting, strongerThanSaid } from '../distill/distill.js';

type Span = FileAnalysis['spans'][number];

/** Areas most likely to hold what apps should know about working with the person, first. */
const ORDER: Silo[] = ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other'];

/** A list marker or a to-do box at the start of a line: "- ", "3. ", "- [ ] ". The checks read the words after it. */
const MARKER = /^\s*(?:(?:[-*+•]|\d{1,3}[.)])\s+)?(?:\[[ xX]\]\s+)?/;
/** A box on a to-do list, ticked or not. */
const BOX = /^\s*(?:(?:[-*+•]|\d{1,3}[.)])\s+)?\[[ xX]\]\s/;
const LIST_WORDS = "steps?|to-?dos?|to do(?: list)?|tasks?|action items?|actions?|next steps|next|follow-?ups?|decisions?(?: made)?|agenda|checklist|errands?|chores?|reminders?|when to use|open items|open questions|backlog|ideas|shopping list|grocer(?:y|ies)(?: list)?|packing list";
/** A heading over things to do, decided or wanted, or over a list of people: what is under it is not a fact about the person. */
const TASK_HEADING = new RegExp(`^[^\\p{L}]*(?:(?:my|our|open|next|today'?s|this week'?s|weekly|daily)\\s+)?(?:${LIST_WORDS}|minutes|attendees|participants|invitees)\\s*:?\\s*$`, 'iu');
/**
 * A list of things to buy or do, wherever the words sit in a heading or the title ("Groceries and errands", "Wishlist"):
 * its items are left out; a sentence beside them ("I roll my clothes rather than fold them") is judged like any other.
 */
const LIST_TITLE = /\b(?:wish ?list|wishes|shopping|groceries|grocery|errands|to-?dos?|to buy|gift ideas|packing list|checklist)\b/i;
/** The same words as a line of their own ("**Action items:**"), heading the list that follows. */
const TASK_LABEL = new RegExp(`^[*_\\s]*(?:(?:my|our|open|next|today'?s|this week'?s)\\s+)?(?:${LIST_WORDS})[*_\\s]*:[*_\\s]*$`, 'i');
/** Fields that list people. ("From:" and "To:" are headers too, but can be a route, "From: Lisbon": no names from them.) */
const PEOPLE = 'attendees|attendance|attending|participants|present|absent|apologies|invitees|invited|guests|cc|bcc|with|organi[sz]ers?|hosts?|owners?|assignees?|speakers?|panel(?:ists)?|people|who';
/** A header, not a sentence: who attended or was copied, who owns what, an email's sender, subject or date, a routine's trigger. */
const HEADER = new RegExp(`^(?:${PEOPLE}|to|from|re|fwd?|fw|subject|sent|date|when to use)\\s*:`, 'i');
const PEOPLE_LINE = new RegExp(`^(?:${PEOPLE})\\s*:\\s*(.+)$`, 'i');
const PEOPLE_HEADING = /^[^\p{L}]*(?:attendees|participants|present|invitees|guests|people|who)\s*:?\s*$/iu;
const WEEKDAY = '(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const DAY = `${WEEKDAY}(?!s)\\b`;
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE = `(?:(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)\\b|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\d{1,2}\\s+${MONTH}\\b)`;
/** A deadline, or one particular day: "by Friday", "on Thursday", "for the 11th", "next Tuesday", "at the next retro". */
const DATED = new RegExp(
  `\\b(?:by|due(?:\\s+on|\\s+by)?|until|till|no later than|for)\\s+(?:(?:this|next|the|coming)\\s+)?(?:${DAY}|(?:the\\s+)?end of (?:the\\s+)?(?:day|week|month|quarter|year|sprint)\\b|eod\\b|eow\\b|cob\\b|${DATE})`
  + `|\\bon\\s+(?:(?:this|next|the|coming)\\s+)?(?:${DAY}|${DATE})|\\b(?:next|this|last|coming)\\s+${DAY}`
  + '|\\b(?:at|in|before|after|by|until|till)\\s+the\\s+next\\s+(?:one|retro|retrospective|stand-?up|meeting|sync|review|sprint|release|call|session|class|lesson)\\b', 'i');
/** A day that comes back is a routine, not one day: "every Friday", "weekly", "on Sunday mornings". */
const RECURRING = new RegExp(`\\b(?:every|each|weekly|daily|monthly|always|usually|often|routinely)\\b|\\b${WEEKDAY}s?\\s+(?:mornings|afternoons|evenings|nights|lunchtimes)\\b`, 'i');
/**
 * A diary page for one day, titled by its date ("Sunday, 12 October", "2026-10-02"), and notes on someone else's work
 * ("Article: ...", "Podcast: ...", "Notes on ..."): only lines in the person's own voice can be about them ("Evenings are
 * when I write best"); the rest is that day's events ("Took the dog along the river") or the work's claims.
 */
const DIARY_TITLE = new RegExp(`^(?:${WEEKDAY},?\\s+)?(?:\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\b|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b|\\d{4}-\\d{1,2}-\\d{1,2}\\b|\\d{1,2}[/.]\\d{1,2}(?:[/.]\\d{2,4})?\\b)`, 'i');
const OTHERS_WORK = /^(?:clipped|clip|article|podcast|book|video|talk|lecture|paper|newsletter|episode|interview|webinar|course|reading|summary|highlights|quotes?|takeaways)\s*:|^(?:notes on|highlights from|quotes from|takeaways from|summary of)\b/i;
const OWN_VOICE = /\b(?:i|i'm|i’m|i've|i’ve|i'd|i’d|i'll|i’ll|me|my|mine|myself)\b/i;
/** A meeting or chat with someone, by its title: "1:1 with Thomas", "Chat with Chris about the flat". */
const MEETING_WITH = /^(?:1:1|1-1|one[- ]on[- ]one|meeting|call|chat|lunch|coffee|dinner|drinks|catch-?up|sync|interview|session)\s+with\s+(\S+)/i;
/**
 * A line of a chat: "Chris: ok, keep me posted", "Me: done". A note is a chat when "Me" and someone else both speak; the
 * others' lines are theirs, and the person's own ("Me: I never rush big decisions") are judged like any other line.
 */
const SPEAKER = /^(Me|\p{Lu}\p{Ll}+(?:-\p{Ll}+)?)\s*:\s+\S/u;
const ME = /^Me\s*:\s+/;
const LABEL = /^(?:note|notes|update|todo|tip|idea|ideas|question|answer|summary|context|goal|goals|status|result|results|decision|decisions|action|actions|next|edit|pros|cons|why|how|what|when|where|example|warning|important|reminder|agenda|title|date|time|location|link|source|author|book|podcast|episode|chapter|step|steps|day|week|morning|evening|afternoon|subject|attendees|present|with|who|from|to|cc|re|fwd|owner|owners|role|job|team|tools|language|languages|stack|editor|style|tone|format|length|units|spelling|hobbies|interests|likes|dislikes|background|education|city|home|work|company|level|skill|skills|price|budget|cost)$/i;
/** Someone else's opinion, credited: "The host argues ...", "The author says ...". */
const CREDITED = /^(?:the\s+)?(?:host|hosts|author|authors|speaker|speakers|guest|guests|writer|interviewee|presenter|panel|panelists|article|book|study|studies|paper|report|survey|research|researchers|podcast|episode)\s+(?:argues?|says?|said|claims?|thinks?|believes?|suggests?|writes?|wrote|notes?|points? out|recommends?|found|finds|shows?|showed)\b/i;
/** A task that names someone: "Ask Hyun-woo to pair", "Call Mom", "Email Bill about the keys". */
const ASK = /^(?:ask|tell|email|e-mail|call|text|ping|remind|message|invite|thank|cc)\s+(\S+)/i;
/** A situation for now: "Currently ...", "blocked on", "waiting for", "still undecided", "not yet". */
const PASSING = /^currently\b|^not yet\b|\b(?:blocked (?:on|by)|waiting (?:on|for)|still (?:undecided|waiting|pending|deciding|figuring)|(?:is|are) (?:still )?undecided|not sure yet|haven'?t (?:yet )?(?:decided|found|heard|started|finished))\b/i;
/** A plan: "I'll prototype the queries first", "count us in, we'll bring the dog" (not "I'll always ..."). */
const PLAN = /\b(?:i|we)(?:'ll|’ll| will| shall)\s+(?!always|never|usually|often|only|not\b)/i;
/** A message: a greeting, thanks, a sign-off, "see you then". */
const MESSAGE = /^(?:hi|hello|hey|dear|thanks|thank you|cheers|sounds good|see you|talk soon|let me know|no worries|got it|will do|noted|quick update|just checking|following up|looking forward)\b|\bsee you(?: all| both)? (?:then|soon|there|tomorrow|at|on|next)\b/i;
/** Words a list of people holds that are not a person's name. */
const NOT_A_NAME = /^(?:i|me|myself|we|us|you|all|everyone|everybody|every|each|some|most|both|few|many|several|another|one|two|three|team|teams|the|and|or|plus|others?|guests?|tbd|tba|none|nobody|product|design|engineering|sales|marketing|legal|finance|ops|operations|support|hr|leadership|management|staff|board|committee|group|clients?|customers?|vendors?|partners?|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i;
const NAME = /^\p{Lu}\p{Ll}+(?:-\p{Ll}+)?$/u;

const bare = (w: string | undefined) => (w ?? '').replace(/['’]s$/, '').replace(/[^\p{L}'’-]/gu, '');
const clean = (t: string) => t.replace(/\s+/g, ' ').trim().replace(MARKER, '');
const isName = (w: string | undefined) => NAME.test(bare(w)) && !NOT_A_NAME.test(bare(w));

/** Capitalized words of a list of people, each a name: "Priya, Tom and Maya." gives Priya, Tom and Maya. */
function namesListed(value: string): string[] {
  return value.split(/\s*(?:,|;|\/|&|\+|\band\b)\s*/i)
    .flatMap(piece => piece.replace(/\([^)]*\)/g, ' ').split(/\s+/).map(bare))
    .filter(w => isName(w));
}

/**
 * Names that follow a word distill reads as a relation or a colleague: "my manager Dana", "sister Anna". Distill's check is
 * asked about the two words, not copied, so the two always agree. A sentence's subject is not used ("Priya thinks ..."):
 * that check also fires on "Python feels slow", and one wrong name would leave out every sentence that holds it.
 */
function namesByRelation(t: string): string[] {
  const words = t.split(/\s+/).map(bare);
  const out: string[] = [];
  for (let i = 1; i < words.length; i++) if (isName(words[i]) && aboutSomeoneElse(`so ${words[i - 1]} ${words[i]}`)) out.push(words[i]);
  return out;
}

/** Who speaks in a note, when it is a chat the person is in ("Me:" and at least one other); empty otherwise. */
function chatSpeakers(a: FileAnalysis): Set<string> {
  const who = new Set<string>();
  for (const s of a.spans) {
    const m = SPEAKER.exec(clean(s.text));
    if (m && !LABEL.test(m[1])) who.add(m[1]);
  }
  return who.has('Me') && who.size >= 2 ? who : new Set();
}

/** Everyone the notes show to be another person, as one pattern for a whole word (null when there is nobody). */
export function peopleNamedIn(files: FileAnalysis[]): RegExp | null {
  const names = new Set<string>();
  for (const a of files) {
    const met = MEETING_WITH.exec(a.file.title.trim());
    if (met && isName(met[1])) names.add(bare(met[1]));
    for (const w of chatSpeakers(a)) if (w !== 'Me') names.add(w);
    for (const s of a.spans) {
      if (s.unit === 'heading' || s.injection || s.junk) continue;
      const t = clean(s.text);
      const listed = PEOPLE_LINE.exec(t);
      if (listed) namesListed(listed[1]).forEach(n => names.add(n));
      if (s.path.some(h => PEOPLE_HEADING.test(h.trim()))) namesListed(t).forEach(n => names.add(n));
      const asked = ASK.exec(t);
      if (asked && isName(asked[1])) names.add(bare(asked[1]));
      namesByRelation(t).forEach(n => names.add(n));
    }
  }
  return names.size ? new RegExp(`(?<![\\p{L}])(?:${[...names].join('|')})(?![\\p{L}])`, 'u') : null;
}

/** Profile-style notes leave the subject out ("Looking for a desk", "Is planning a move"); distill's check expects one. */
function withSubject(t: string): string | null {
  if (/^is\s/i.test(t)) return `I am ${t.slice(3)}`;
  if (/^needs\b/i.test(t)) return `I need${t.slice(5)}`;
  if (/^need\b/i.test(t)) return `I need${t.slice(4)}`;
  if (/^\p{L}+ing\b/u.test(t)) return `I'm ${t[0].toLowerCase()}${t.slice(1)}`;
  return null;
}

/**
 * Distill's check reads a capitalized first word before "wants", "thinks", "feels" as a person's name: "Always wants short
 * answers" is the person, not someone called Always. The adverb is set aside before asking it.
 */
const ADVERB = /^(?:always|never|often|still|just|only|also|even|ever|sometimes|usually|really|mostly|generally|typically|normally|rarely|seldom|maybe|perhaps|probably|actually|honestly|definitely|certainly)\s+/i;

export type NotesReason = 'about someone else' | 'one-off or passing' | 'stronger than the notes';

/** Why a sentence, or a line the model wrote, is not a lasting fact about the person; null when it may be one. */
export function notAboutThem(text: string, people: RegExp | null = null): NotesReason | null {
  const t = clean(text);
  if (aboutSomeoneElse(t.replace(ADVERB, '')) || PEOPLE_LINE.test(t) || people?.test(t) || CREDITED.test(t)) return 'about someone else';
  const asked = ASK.exec(t);
  if (asked && isName(asked[1])) return 'about someone else';
  const restored = withSubject(t);
  if (notLasting(t) || (restored !== null && notLasting(restored))) return 'one-off or passing';
  if (HEADER.test(t) || (DATED.test(t) && !RECURRING.test(t)) || PASSING.test(t) || PLAN.test(t) || MESSAGE.test(t)) return 'one-off or passing';
  return null;
}

/** A step of a routine, a box on a to-do list, a line under "Steps", "Action items" or "Decisions", an item of a shopping list. */
function toDo(a: FileAnalysis, s: Span, underLabel: boolean): boolean {
  const listed = s.unit === 'item' && (s.path.some(h => LIST_TITLE.test(h)) || LIST_TITLE.test(a.file.title));
  return (a.file.kind === 'skill' && s.unit === 'item') || BOX.test(s.text) || (underLabel && s.unit === 'item') || TASK_LABEL.test(s.text.trim()) || listed
    || s.path.some(h => TASK_HEADING.test(h.trim())) || TASK_HEADING.test(a.file.title.trim());
}

/** A task or one particular day's plan, not a lasting fact: a to-do box, a dated deadline, an item under a list of things to do. */
export function taskLike(a: FileAnalysis, s: Span): boolean {
  return toDo(a, s, false) || (DATED.test(s.text) && !RECURRING.test(s.text));
}

/** One particular day: a deadline or a dated plan ("by Friday", "Sat 12 April", "on the 8th"), not a day that comes back. */
export const ONE_DAY = new RegExp(`${DATED.source}|\\b(?:${WEEKDAY}|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\\.?\\s+${DATE}|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\b|\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'i');
/** A day that comes back: "every Friday", "weekly", "on Sunday mornings". */
export const COMES_BACK = RECURRING;

/** "Learning Rust on weekends, currently on chapter four": the passing part after ", currently" is judged on its own. */
function splitCurrently(t: string): string[] {
  const i = t.search(/,\s+currently\b/i);
  if (i < 12 || t.length - i < 14) return [t];
  const tail = t.slice(i).replace(/^,\s+/, '');
  return [`${t.slice(0, i)}.`, `${tail[0].toUpperCase()}${tail.slice(1)}`];
}

/**
 * `includePrivate`: also read notes no app may read (marked private, or with no sharing level chosen yet, as imported notes
 * start). Left out unless the person ticks it, since every app they approve reads the profile; `privateLeft` counts the
 * sentences that were left out for that reason, `privateUsed` the ones used when ticked.
 */
export function notesForProfile(root?: string, maxChars = 6000, opts: { includePrivate?: boolean } = {}): { text: string; sentences: number; areas: Silo[]; left: number; privateLeft: number; privateUsed: number } {
  const files = analyzeVault(root);
  const people = peopleNamedIn(files);
  const picked: Array<{ silo: Silo; text: string; priv: boolean }> = [];
  const seen = new Set<string>();
  let left = 0;
  let privateLeft = 0;
  for (const a of files) {
    if (a.file.share === 'private' && !opts.includePrivate) {
      privateLeft += a.spans.filter(s => s.unit !== 'heading' && s.state === 'shareable' && SILO_INFO[s.silo].posture !== 'locked').length;
      continue;
    }
    const title = a.file.title.trim();
    // What kind of note it is: on a diary page and in notes on someone else's work, only the person's own voice can be
    // about them; in a chat, the others' lines are theirs.
    const ownVoiceOnly = DIARY_TITLE.test(title) || OTHERS_WORK.test(title);
    const chat = chatSpeakers(a).size > 0;
    let underLabel = false;
    for (const s of a.spans) {
      // "**Action items:**" on a line of its own heads the list right after it, until something that is not a list item.
      if (s.unit !== 'item') underLabel = TASK_LABEL.test(s.text.trim());
      if (s.unit === 'heading' || s.secret || s.injection || s.junk) continue;
      // Only sorted sentences: an unsorted one has not been through the sorter, which may yet lock it, and a profile line
      // drafted from it would reach every approved app (2026-10-02: unsorted sentences reached the draft).
      if (s.state === 'pending') { left++; continue; }
      if (s.state !== 'shareable') continue;
      if (SILO_INFO[s.silo].posture === 'locked') continue;
      const said = clean(s.text);
      if (said.length < 12 || chestHits(said, root).length) continue;
      if ((ownVoiceOnly && !OWN_VOICE.test(said)) || toDo(a, s, underLabel)) { left++; continue; }
      // In a chat, the others' lines start with their names ("Kofi: ..."), which peopleNamedIn learned: they are left out
      // below as about someone else. The person's own ("Me: ...") are judged without the label.
      const whole = chat ? said.replace(ME, '') : said;
      // One sentence can hold a lasting fact and a passing one ("I am learning Rust and I am stuck on lifetimes"): each part
      // is judged on its own, as distill does, so the lasting part still reaches the draft.
      for (const t of clausesOf(whole).flatMap(splitCurrently)) {
        const k = t.toLowerCase();
        if (t.length < 12 || seen.has(k)) continue;
        if (notAboutThem(t, people)) { left++; continue; }
        seen.add(k);
        picked.push({ silo: s.silo, text: t, priv: a.file.share === 'private' });
      }
    }
  }
  picked.sort((x, y) => ORDER.indexOf(x.silo) - ORDER.indexOf(y.silo));
  const out: string[] = [];
  const areas = new Set<Silo>();
  let n = 0;
  let privateUsed = 0;
  for (const p of picked) {
    if (n + p.text.length + 1 > maxChars) break;
    out.push(p.text);
    areas.add(p.silo);
    if (p.priv) privateUsed++;
    n += p.text.length + 1;
  }
  return { text: out.join('\n'), sentences: out.length, areas: ORDER.filter(s => areas.has(s)), left, privateLeft, privateUsed };
}

// ---- after the model: the same checks on what it wrote ----

const STOP = new Set('the and for are was were has had have not but you your his her its our who how why any all can may she him they them their with that this from than then when what will would about into more most very also just been does each such some only over under after before while because'.split(' '));
/** The same stem for "like", "likes", "liked" and "liking", so a reworded line still meets the sentence it comes from. */
const stem = (w: string) => w.replace(/(?:ing|ed|es|e|s)$/, '');
const content = (t: string) => new Set((t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(w => !STOP.has(w)).map(stem));

/**
 * The sentences a line is worded from: at least half of a sentence's words, and at least two of them (or its only one),
 * are in the line (at most two sentences, most shared first: one shared word such as "live" is not enough). The model
 * names no sources, and it writes in English: a line translated from a note in another language shares too few words
 * with it, so it is not judged on strength at all rather than judged against the wrong words.
 */
function wordedFrom(line: string, sentences: string[]): string[] {
  const lw = content(line);
  return sentences.map((s, i) => { const sw = [...content(s)]; return { s, i, n: sw.filter(w => lw.has(w)).length, of: sw.length }; })
    .filter(x => x.n > 0 && x.n >= Math.min(2, x.of) && x.n * 2 >= x.of).sort((x, y) => y.n - x.n || x.i - y.i).slice(0, 2).map(x => x.s);
}

const FLAG: Record<NotesReason, (n: number) => string> = {
  'about someone else': n => `Left out ${n} line${n > 1 ? 's' : ''} about other people (a name, an opinion, who attended): every app you approve reads the profile.`,
  'one-off or passing': n => `Left out ${n} line${n > 1 ? 's' : ''} that read as a one-off task or a passing situation, not a lasting fact about you.`,
  'stronger than the notes': n => `Left out ${n} line${n > 1 ? 's' : ''} that said more than your notes do (such as "always" or "leads").`,
};

/**
 * What the model wrote from the notes, checked again: a line about someone else (or worded only from sentences about
 * someone else), a one-off task or a passing situation, or one stronger than the sentences it is worded from ("Always
 * ...", "Leads ..."), is left out, with a note to the person saying how many and why. A note that quoted a line left out
 * goes too. `sentences` are the ones the model was given. Where a line sits in a note (a step, a to-do box, under
 * "Action items", a diary page) is known only before the model, so a bare chore such as "Clear the inbox to zero." is
 * caught there: the model never sees it.
 */
export function checkNotesDraft(d: { facts: string[]; preferences: string[]; flags: string[] }, sentences: string[]): { facts: string[]; preferences: string[]; flags: string[] } {
  const left: Array<{ text: string; why: NotesReason }> = [];
  const keep = (xs: string[]) => xs.filter(x => {
    const sources = wordedFrom(x, sentences);
    // Also when the model drops the name: "My sister lives in Lisbon" must not become "Lives in Lisbon" (distill's rule).
    const laundered = sources.length > 0 && sources.every(s => aboutSomeoneElse(s.replace(ADVERB, '')));
    const why = notAboutThem(x) ?? (laundered ? 'about someone else' : null) ?? (sources.length && strongerThanSaid(x, sources) ? 'stronger than the notes' : null);
    if (why) left.push({ text: x, why });
    return !why;
  });
  const facts = keep(d.facts);
  const preferences = keep(d.preferences);
  const stale = (f: string) => left.some(l => f.includes(`"${l.text.slice(0, 80)}"`));
  const counts = new Map<NotesReason, number>();
  for (const l of left) counts.set(l.why, (counts.get(l.why) ?? 0) + 1);
  return { facts, preferences, flags: [...d.flags.filter(f => !stale(f)), ...[...counts].map(([why, n]) => FLAG[why](n))] };
}
