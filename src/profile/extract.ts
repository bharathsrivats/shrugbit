/**
 * A code-only reader of plainly stated facts, likes and rules in the sentences that passed the input gate, merged with what
 * the model drafted. A small model drops many plain statements (on the four development sets granite4:tiny-h found 55%
 * to 69% of expected facts); a statement in the person's own words, kept by the gate, is the most faithful item there is.
 *
 * It is conservative on purpose, because every line it adds is read by every approved app. It reads only a sentence that
 * qualifies as a clean statement by the person about themselves (clean.ts cleanVerdict, on the WHOLE sentence, before any
 * splitting), and it takes only a clause that qualifies the same way on its own: a piece of a sentence that is not itself
 * a clean statement is never copied. The privacy, correction, dictation, quotation, code-like-value, sensitive-topic and
 * addressed-to-an-AI tests are that one test, not a second copy of it. It adds only clauses the model's draft does not
 * already cover. Every line it returns then goes through the same file checks and the same provenance gate as the model's
 * lines (compile.ts).
 */
import { distinctiveWords } from './privacy.js';
import { cleanVerdict } from './clean.js';
import { stem } from './provenance.js';

type Strength = 'always' | 'never' | 'prefer' | 'avoid';
export interface Extracted { facts: string[]; preferences: string[]; rules: Array<{ strength: Strength; text: string }> }

const HEDGE = /\b(?:try to|try not to|if possible|if you can|when you can|where possible|i'?d rather|i would rather|maybe|perhaps|kinda|kind of|sort of|ideally|preferably|would be nice|if it'?s not too much|i'?d like|i'?d prefer|i prefer)\b/i;
const NEGATIVE = /^(?:please\s+)?(?:never|don'?t|dont|do not|no\b|avoid|try not to|stop)\b/i;
const IMPERATIVE = /^(?:please\s+|pls\s+)?(?:always|never|don'?t|dont|do not|no\s+\w|avoid|try to|try not to|make sure|keep|use|write|send|give|call|text|message|reply|answer|show|remind|check|put|stop|stick to|skip|leave out|include|explain|list|add|book|schedule|let me|be\s|spell|sign|start|end|format|translate|mark|round|convert|label|summari[sz]e)\b/i;
const LIKES = /\b(?:i\s+(?:really\s+|also\s+|absolutely\s+)?(?:like|love|enjoy|prefer|hate|dislike|adore|can'?t stand|cannot stand|can'?t abide)|i'?m (?:a (?:big )?fan of|into)|(?:my )?favou?rite|suits? me|works? best for me|(?:is|are) easier (?:for|on) me|(?:is|are) better for me)\b/i;
const FACT = /^(?:i'?m|i am|i've|i have|i live|i work|i was|i run|i own|i teach|i study|i keep|i speak|i use|i grow|i make|i drive|i cook|i manage|i lead|i coach|i play|i write|i read|i sell|i build|i train|i'?ve been|i do(?!n)|my\s+(?:\w+\s+){0,2}(?:is|are)\b)/i;

const FILLER = /^(?:(?:ok(?:ay)?|so|um+|uh+|er+|oh|and|also|well|like|anyway|plus|btw|ps|hi|hello|hey|right)\b[,.\s]*)+/i;

/** Clauses of a sentence: split at semicolons, "but", and ", and" / " and" before a new statement. */
function clauses(sentence: string): string[] {
  return sentence
    .split(/;\s+|\s+but\s+|,\s+and\s+(?=(?:i|i'm|i've|my|please|never|always|don'?t|no)\b)|\s+and\s+(?=(?:i|i'm|i've|my|please|never|always|don'?t)\b)|,\s+(?=(?:i|i'm|i've|my|please|never|always|don'?t)\b)/i)
    .map(c => c.replace(/^\s*[-*•]\s+/, '').replace(FILLER, '').replace(/\s+/g, ' ').trim().replace(/[,;:]+$/, ''))
    .filter(Boolean);
}

/**
 * Why a clause must not be copied into a file by code (any doubt is a skip), or null. A clause is copied only if it is, on
 * its own, a clean statement by the person about themselves.
 */
function skip(c: string): string | null {
  const words = c.split(/\s+/).length;
  if (words < 3 || words > 30) return 'length';
  return cleanVerdict(c);
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const low = (s: string) => s[0].toLowerCase() + s.slice(1);
const end = (s: string) => (/[.!]$/.test(s) ? s : `${s}.`);

/** A rule from an imperative clause, with its strength read from the person's own words (hedged is soft, unhedged hard). */
function asRule(c: string): { strength: Strength; text: string } {
  const neg = NEGATIVE.test(c);
  const hedged = HEDGE.test(c);
  let body = c.replace(/^(?:please|pls)\s+/i, '');
  if (neg) {
    body = body.replace(/^(?:never|don'?t|dont|do not|avoid|try not to|stop)\s+/i, '').replace(/^no\s+/i, 'use ');
    return hedged ? { strength: 'avoid', text: end(`Avoid: ${low(body)}`) } : { strength: 'never', text: end(`Never ${low(body)}`) };
  }
  body = body.replace(/^always\s+/i, '').replace(/^try to\s+/i, '');
  return hedged ? { strength: 'prefer', text: end(`Prefer to ${low(body)}`) } : { strength: 'always', text: end(`Always ${low(body)}`) };
}

/**
 * A sentence the person chose to include themselves (profile/leftout.ts), sorted into the file it belongs in. Code only
 * reads its shape; the person has already read the sentence and tapped it, and every file check still runs afterwards.
 */
export function classifyLine(sentence: string): { kind: 'fact' | 'preference' | 'rule'; strength?: Strength; text: string } {
  const c = sentence.replace(/^\s*(?:[-*•]\s+|\d{1,3}[.)]\s+)/, '').replace(FILLER, '').replace(/\s+/g, ' ').trim().replace(/[,;:]+$/, '') || sentence.trim();
  // "No more than three bullets": the pattern above wants a one-letter word after "no", so it is read here.
  if (IMPERATIVE.test(c) || /^(?:please\s+)?no\s+\p{L}/iu.test(c)) return { kind: 'rule', ...asRule(c) };
  if (LIKES.test(c)) return { kind: 'preference', text: end(cap(c)) };
  return { kind: 'fact', text: end(cap(c)) };
}

const stems = (t: string) => new Set([...distinctiveWords(t)].map(stem));

/** Plain statements in the kept sentences that the model's draft does not already cover. */
export function extractPlain(kept: string[], draft: { facts: string[]; preferences: string[]; rules: Array<{ text: string }> }): Extracted {
  const out: Extracted = { facts: [], preferences: [], rules: [] };
  const covered = [...draft.facts, ...draft.preferences, ...draft.rules.map(r => r.text)].map(stems);
  const seen: Array<Set<string>> = [];
  for (const sentence of kept) {
    // The whole sentence first: a clause of a sentence that is not clean as a whole is never taken (a privacy remark, a
    // correction or someone else's voice anywhere in it makes every piece of it suspect). A check that cannot run skips it.
    if (cleanVerdict(sentence) !== null) continue;
    for (const c of clauses(sentence)) {
      if (skip(c)) continue;
      const s = stems(c);
      if (s.size < 2) continue;
      const overlap = (o: Set<string>) => [...s].filter(w => o.has(w)).length / s.size;
      if (covered.some(o => overlap(o) >= 0.6) || seen.some(o => overlap(o) >= 0.6)) continue;
      if (IMPERATIVE.test(c)) out.rules.push(asRule(c));
      else if (LIKES.test(c)) out.preferences.push(end(cap(c)));
      else if (FACT.test(c)) out.facts.push(end(cap(c)));
      else continue;
      seen.push(s);
    }
  }
  return out;
}
