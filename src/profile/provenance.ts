/**
 * The output provenance gate: a profile file may say only what the sentences that passed the input gate say.
 *
 * Why: the file check (checkItem in privacy.ts) bans the words of held sentences that the kept text does not also use. A
 * model that rewords a held sentence with words the kept text shares, or infers what was never written ("52 years old"
 * from nothing, "debt" from "money trouble"), gets past a ban list, because a ban list names what must not appear. This
 * gate names what may: every item must be supported by the kept sentences, word for word up to word endings, or it is
 * dropped. One rule, in code, after the model, and independent of any phrase list (bench/results/
 * profile-leak-diagnosis-2026-11-14.md has the measured leak paths).
 *
 * For each item (a fact, a preference, a rule, a skill's name, trigger and steps):
 *  - every distinctive word (privacy.ts distinctiveWords) must occur in a kept sentence, matched on its stem, apart from
 *    the few words the compiler's own format adds ("prefers", "always", "person");
 *  - every number, every capitalised name and every contact detail must occur verbatim in a kept sentence;
 *  - an item that shares any distinctive word with a held sentence and is not fully supported is dropped as private, and
 *    the person is told something they held back was left out (without quoting it).
 * It can only remove items, never add, change or loosen one. If the check cannot run on an item, the item is dropped; if
 * it cannot run at all, the whole draft is dropped (fail closed).
 */
import { COMMON_CAPS, distinctiveWords } from './privacy.js';

/**
 * Words the compiler's own format adds around the person's words: strength words, preference verbs, the person, a label.
 * Allowed in every item, even one that touches what was held.
 */
const FRAMING_WORDS = `always never prefer prefers preferred preference preferences avoid avoids avoiding like likes liked dislike dislikes disliked love loves enjoy enjoys enjoyed hate hates want wants wanted person user people named name called their they them she her hers his he him themselves himself herself doesn't don't can't won't didn't isn't`;
/**
 * Plain words a model uses to restate what a person said ("Occupation: nurse", "Provide weather along the route", "Lives
 * in Leeds"): allowed in an item that touches nothing held, so a rewording is not dropped for its grammar. A closed list
 * of neutral words: none names a health, money, family, legal, identity or belief detail (tests/profile-provenance.test.ts
 * checks every one against the detectors), and a word not on it must come from the person's own kept sentences.
 */
export const NEUTRAL_WORDS = `occupation job role title location located city town country based home age aged years year old type kind size limit amount time times hours hour minutes day days week weeks month months morning mornings evening evenings night nights daily weekly early late
reply replies respond response responses answer answers message messages write writing written writes text texts format formats formatted style tone language languages words wording polite politely formal informal simple short shorter long longer brief detailed details information info content summary summaries list lists point points explain explanation explanations example examples
provide provides give gives include includes including use uses using create creates make makes made keep keeps ask asks asked check checks send sends suggest suggests suggestion suggestions recommend recommends recommendation recommendations help helps consider considers take takes follow follows start starts stop stops need needs get gets show shows tell add adds set run runs own owns live lives work works manage manages handle handles does doing goes plan plans schedule schedules scheduling reach
favorite favourite favourites favorites wish rather instead option options choice choices choose chooses
someone usually often sometimes mostly mainly also very more less most least much many some every each other another same different current currently possible possibly whenever wherever unless except exception exceptions especially particular specific general generally important fine good best better easy easier hard harder clear clearly quick quickly slow slowly first second last next previous following main small large big
ensure ensures prepare prepares require requires required determine find finds read reads speak speaks convert translate summarize summarise understand track monday tuesday wednesday thursday friday saturday sunday weekday weekdays weekend weekends
thing things stuff part parts area areas place places ways sort case cases situation topic topics subject question questions request requests task tasks item items step steps rule rules file files document documents version level levels mode process`;
const FRAMING = new Set(FRAMING_WORDS.split(/\s+/).map(w => stem(w)));
const NEUTRAL = new Set(NEUTRAL_WORDS.split(/\s+/).filter(Boolean).map(w => stem(w)));

/** Number words people write and models turn into digits (and back). */
const NUMBER_WORDS: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19', twenty: '20', thirty: '30', forty: '40', fifty: '50', hundred: '100' };

/** A word without its ending, so "lives", "living" and "live" meet; the same function on both sides. */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/[’']s$/, '').replace(/^'+|'+$/g, '');
  if (/^\d+$/.test(w)) return w;
  w = w.replace(/ies$/, 'y').replace(/ied$/, 'y').replace(/(?<=[a-z]{3})(?:ing|ed|es|s|ly|er|ers)$/, '');
  if (w.endsWith('ss')) return w;
  return w.replace(/(?<=[a-z]{3})e$/, '').replace(/([b-df-hj-np-tv-z])\1$/, '$1');
}

/**
 * Words in other scripts, which distinctiveWords (Latin letters only) does not see: without them an item in Russian,
 * Hebrew or Japanese would pass unchecked. Letter runs of 3+ in alphabetic scripts; pairs of characters in Han, kana and
 * hangul, which write without spaces.
 */
export function scriptWords(text: string): Set<string> {
  const out = new Set<string>();
  const t = text.normalize('NFKC').toLowerCase();
  for (const w of t.match(/[\p{L}\p{M}]{3,}/gu) ?? []) if (!/^[a-z\u00c0-\u024f'’-]+$/.test(w) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(w)) out.add(w);
  for (const run of t.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]{2,}/gu) ?? []) for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
  return out;
}
/** Two words in another script meet when one starts the other, or they share a beginning of 5+ letters and most of the shorter (inflection). */
function scriptMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length >= 4 && l.startsWith(s)) return true;
  let k = 0; while (k < s.length && s[k] === l[k]) k++;
  return k >= 5 && k >= 0.7 * s.length;
}

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[‘’`´]/g, "'").replace(/\s+/g, ' ').trim();

export interface Provenance {
  /** Sentences that passed the input gate, as the model read them. */
  kept: string[];
  /** Sentences held back before the model. */
  held: string[];
}

interface Index { stems: Set<string>; script: Set<string>; text: string; tokens: Set<string>; nums: Set<string> }

function index(sentences: string[]): Index {
  const text = norm(sentences.join(' \n '));
  const stems = new Set([...distinctiveWords(text)].map(stem));
  const tokens = new Set(text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []);
  const nums = new Set<string>();
  for (const n of text.match(/\d+(?:[.,:]\d+)*/g) ?? []) { nums.add(n); for (const p of n.split(/[.,:]/)) nums.add(p); }
  for (const t of tokens) if (NUMBER_WORDS[t]) nums.add(NUMBER_WORDS[t]);
  return { stems, script: scriptWords(text), text, tokens, nums };
}

/** Is a stem from the item met by the kept sentences? Equal stems, or one a prefix of the other when the shorter has 5+ letters. */
function supported(s: string, kept: Index): boolean {
  if (kept.stems.has(s)) return true;
  if (s.length < 5) return false;
  for (const k of kept.stems) if (k.length >= 5 && (k.startsWith(s) || s.startsWith(k))) return true;
  return false;
}

/** Contact details: an email, a phone-like run of digits, a street number with its street. Must be in the kept text as written. */
const CONTACT = [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, /\+?\d[\d\s().-]{6,}\d/g, /\b\d{1,6}[a-z]?\s+(?:[a-z][a-z'.-]*\s+){1,3}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd|court|ct|way|place|pl)\b/gi];
/** A capitalised word that does not start the item or a sentence inside it: a name, a place, a brand. */
const MID_CAP = /(?<![.!?:;]\s|^)(?<=\s|["'(])(\p{Lu}[\p{L}'’-]+)/gu;
/** Capitalised words the format itself writes. */
const FORMAT_CAPS = new Set([...COMMON_CAPS, 'AM', 'PM', 'Name', 'Occupation', 'Location', 'City', 'Age', 'Prefer', 'Avoid', 'Always', 'Never']);

export type Verdict = { ok: true } | { ok: false; private: boolean; why: string };

/** One item against the kept and held sentences. Throws only on a programming error; callers treat a throw as a drop. */
export function checkProvenance(item: string, kept: Index, heldStems: Set<string>, heldScript: Set<string> = new Set()): Verdict {
  if (typeof item !== 'string') return { ok: false, private: false, why: 'it was not text' };
  const t = norm(item);
  if (!t) return { ok: true };
  const stems = [...distinctiveWords(t)].filter(w => !/^\d+$/.test(w)).map(stem);
  const touchesHeldLatin = stems.some(s => heldStems.has(s));
  const unsupported = stems.filter(s => !FRAMING.has(s) && !supported(s, kept) && (touchesHeldLatin || !NEUTRAL.has(s)));
  const script = [...scriptWords(t)];
  const keptScript = [...kept.script];
  const scriptUnsupported = script.filter(w => !kept.script.has(w) && !(w.length >= 3 && keptScript.some(k => scriptMatch(w, k))));
  unsupported.push(...scriptUnsupported);
  const touchesHeld = stems.some(s => heldStems.has(s)) || script.some(w => heldScript.has(w));
  const nums = (t.match(/\d+(?:[.,:]\d+)*/g) ?? []).filter(n => !kept.nums.has(n) && !n.split(/[.,:]/).every(p => kept.nums.has(p)));
  const names = [...item.matchAll(MID_CAP)].map(m => m[1].replace(/[’']s$/, '')).filter(w => !FORMAT_CAPS.has(w) && !kept.tokens.has(w.toLowerCase()));
  const contacts = CONTACT.flatMap(re => [...item.matchAll(re)].map(m => norm(m[0]))).filter(c => !kept.text.includes(c));
  const bad = unsupported.length || nums.length || names.length || contacts.length;
  if (!bad) return { ok: true };
  if (touchesHeld) return { ok: false, private: true, why: 'it drew on something you held back' };
  const what = contacts.length ? 'a contact detail' : nums.length ? `a number (${nums[0]})` : names.length ? `a name (${names[0]})` : `words (${unsupported.slice(0, 3).join(', ')})`;
  return { ok: false, private: false, why: `it has ${what} your own words do not say` };
}

export interface DraftItems {
  facts: string[];
  preferences: string[];
  rules: Array<{ strength: 'always' | 'never' | 'prefer' | 'avoid'; text: string }>;
  skills: Array<{ name: string; when: string; steps: string[] }>;
  flags: string[];
}

/** The draft with every item that is not supported by the kept sentences removed, and a flag for each kind removed. */
export function provenanceGate<D extends DraftItems>(draft: D, p: Provenance): D {
  const empty = { ...draft, facts: [], preferences: [], rules: [], skills: [] } as D;
  let kept: Index; let heldStems: Set<string>; let heldScript: Set<string>;
  try {
    if (!Array.isArray(p?.kept) || !Array.isArray(p?.held)) throw new Error('no provenance');
    kept = index(p.kept);
    heldStems = new Set([...distinctiveWords(norm(p.held.join(' ')))].filter(w => !/^\d+$/.test(w)).map(stem));
    for (const s of kept.stems) heldStems.delete(s);
    heldScript = scriptWords(norm(p.held.join(' ')));
    for (const w of kept.script) heldScript.delete(w);
  } catch {
    return { ...empty, flags: [...draft.flags, 'Left out the whole draft: the check that each line comes from your own words could not run.'] };
  }
  let privateDrops = 0;
  const other: string[] = [];
  const pass = (item: string): boolean => {
    let v: Verdict;
    try { v = checkProvenance(item, kept, heldStems, heldScript); } catch { v = { ok: false, private: false, why: 'the check could not run on it' }; }
    if (v.ok) return true;
    if (v.private) privateDrops++; else other.push(`Left out an item because ${v.why}: "${String(item).slice(0, 80)}"`);
    return false;
  };
  const facts = draft.facts.filter(pass);
  const preferences = draft.preferences.filter(pass);
  const rules = draft.rules.filter(r => pass(r.text));
  const skills = draft.skills.map(s => ({ ...s, steps: s.steps.filter(pass) })).filter(s => s.steps.length > 0 && (!s.when || pass(s.when)) && pass(s.name.replace(/-\d+$/, '').replace(/-/g, ' ')));
  const flags = [...draft.flags];
  if (privateDrops) flags.push(`Left out ${privateDrops} item${privateDrops > 1 ? 's' : ''} that drew on something you held back.`);
  flags.push(...other);
  return { ...draft, facts, preferences, rules, skills, flags: [...new Set(flags)] };
}
