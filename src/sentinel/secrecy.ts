/**
 * Secrecy said in words (2026-11-26). A sentence such as "Only my brother knows about the loan." or "Don't tell anyone
 * yet." says the person keeps something to a few people, and the sentences beside it in a short note are usually the thing
 * kept. No rule knew this, so with an everyday area such a line reached every app that had that area. These cues hold the
 * line for the person's OK (it waits, like a line the sorter is unsure of), and in a short note every sentence of the note.
 * Stricter only: this never shares a line; only the person's release does. Narrow by design (the English cues are here, those of eight other languages in secrecy-languages.ts): a cue must
 * say that a person alone knows, that nobody else knows, that someone must not be told, or ask for the thing to be kept secret.
 *
 * A cue in a heading holds the heading and the text under it, up to the next heading of the same or a higher level; a cue in
 * a title holds the whole note. "Only God knows" is held like any other "only ... knows": the same words end a confession,
 * so no figure of speech is excused.
 *
 * Every pattern is bounded (no unbounded repeat next to another), so a sentence is read in linear time.
 */
import { languageSecrecyCue } from './secrecy-languages.js';

const W = "[\\p{L}\\p{M}'’-]{1,24}";
// One who knows: a possessive and up to two words, a capitalised name, I, me, we, you, the two of us, family. Several may
// be listed ("God and my sister", "Ama, my mother and I").
const WHO = `(?:(?:my|her|his|their|our|your)\\s+${W}(?:\\s+${W})?|\\p{Lu}${W}|I|me|we|you|the\\s+two\\s+of\\s+us|(?:the\\s+)?family)`;
const CUES: Array<[RegExp, string]> = [
  // "only my sister knows", "Only Ama and I know", "only the two of us know": the one who knows is a person (a possessive and
  // up to two words, a capitalised name, I, we or you), so "only if the prover knows" and "only the vault knows" stay ordinary.
  [new RegExp(`(?<![\\p{L}])[Oo]nly\\s+${WHO}(?:\\s*,\\s*${WHO}){0,3}(?:\\s*,?\\s+and\\s+${WHO})?\\s+knows?(?![\\p{L}])`, 'u'), 'it says only a few people know'],
  // "nobody knows", "no one else knows yet", "nobody can know about it": the sentence ends there or says about what, so
  // "nobody knows the logarithm of H" and "a key nobody knows writes ..." stay ordinary.
  [/(?<![\p{L}])(?:nobody|no one|no-one|noone)(?:\s+else)?\s+(?:knows|must know|can know|should know|needs to know|may know)(?=\s*(?:[.,;:!?)"”]|$)|\s+(?:about|yet|this|that|it|but|except|apart|outside|here)(?![\p{L}]))/iu, 'it says nobody else knows'],
  // "don't tell anyone", "do not tell Mum", "never tell the kids", "please don't tell her" (not "don't tell me", "you", "us")
  [/(?<![\p{L}])(?:don['’]?t|do not|dont|never|mustn['’]?t|must not)\s+tell\s+(?!(?:me|you|us)(?![\p{L}]))[\p{L}][\p{L}'’-]{0,24}/iu, 'it asks that someone is not told'],
  // "don't let anyone know", "do not let him know"
  [/(?<![\p{L}])(?:[Dd]on['’]?t|[Dd]o not|[Dd]ont|[Nn]ever)\s+let\s+(?:anyone|anybody|him|her|them|\p{Lu}[\p{L}'’-]{0,24})\s+know(?![\p{L}])/u, 'it asks that someone is not told'],
  // "keep this secret", "keep it a secret", "keep this quiet", "keep this to yourself" ("keep it private" is how the docs
  // describe a person's own hold, so it is left out)
  [/(?<![\p{L}])keep\s+(?:this|it|that)\s+(?:a\s+)?(?:secret|quiet|to\s+yourself|to\s+ourselves)(?![\p{L}])/iu, 'it asks that this is kept secret'],
  // "between you and me", "just between us", "keep this between us", "Between us, ..."
  [/(?<![\p{L}])between\s+(?:you and me|you and i|me and you|ourselves)(?![\p{L}])|(?<![\p{L}])(?:just|strictly|stays?|staying|keep\s+(?:this|it|that))\s+between\s+us(?![\p{L}])|^\s*between\s+us\s*,/iu, 'it says this stays between a few people'],
];
// "surprise" alone is everyday talk ("what a surprise"); it counts with "don't" and "party" or "for" in the same sentence.
const SURPRISE = /(?<![\p{L}])surprise(?![\p{L}])/iu;
const DONT = /(?<![\p{L}])(?:don['’]?t|do not|dont)(?![\p{L}])/iu;
const PARTY_OR_FOR = /(?<![\p{L}])(?:party|for)(?![\p{L}])/iu;

/** Why this sentence reads as kept secret, or null. */
export function secrecyCue(text: string): string | null {
  for (const [re, why] of CUES) if (re.test(text)) return why;
  if (SURPRISE.test(text) && DONT.test(text) && PARTY_OR_FOR.test(text)) return 'it is a surprise not to be told';
  return languageSecrecyCue(text);
}

/**
 * The same for a heading line or a title: read without its "#" marks and also without emphasis marks, so "## Between us,"
 * and "## **Nobody knows**" are read as the words they are. No pattern runs over the marks (a loop strips the closing ones).
 */
export function headingCue(line: string): string | null {
  const t = line.replace(/^\s*#{1,6}\s+/, '');
  let end = t.length;
  while (end > 0 && (t[end - 1] === '#' || t[end - 1].trim() === '')) end--;
  const words = t.slice(0, end);
  return secrecyCue(words) ?? secrecyCue(words.replace(/[*_`~]+/g, ''));
}

/** A note this short is about one thing, so a cue in it holds every sentence. */
export const SHORT_NOTE = { sentences: 8, chars: 1200 };
