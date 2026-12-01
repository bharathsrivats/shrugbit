/**
 * Does an offer fit what the person asked for? Checked on their computer, against details that never leave it
 * ("linen lining, no polyester, adjustable arms"). The board and the seller never see the details, and never learn
 * which offers fit: the person only ever says "interested" to the ones they choose.
 *
 * The details are read as a short list of wants and deal-breakers:
 *  - a deal-breaker starts with no, not, without, never, avoid, nothing, free of, don't want, or ends in -free
 *    ("no polyester", "polyester-free", "nothing smaller than..."): an offer that names it is out, unless the offer
 *    itself says it has none ("polyester-free cover" fits "no polyester");
 *  - anything else is a want; "linen or cotton" is met by either; "must have", "ideally", "with" and the like are skipped;
 *  - an offer that does not mention a want is not ruled out: it is shown as "check", with what to ask the seller.
 */
import { norm } from './taxonomy.js';

export type Verdict = 'fits' | 'check' | 'no';
/** In the person's own words. `unsaid`: deal-breakers the offer does not mention (it can still fit; the page says so). */
export interface Fit { verdict: Verdict; met: string[]; unknown: string[]; broken: string[]; unsaid: string[] }

const AVOID_START = /^(?:i |we )?(?:no|not|non|without|never|avoid|nothing|zero|free of|dont want|do not want|dont like|do not like|hate|no more than|not too)\s+/;
/**
 * For feed notes only: how people say what to hide in a feed ("don't show me", "mute", "skip"). Not for wishes, where
 * "hide cables" is a feature someone wants. "Show me", "more" and "just" mark what to show.
 */
const FEED_AVOID_START = /^(?:i |we )?(?:do not show(?: me)?|dont show(?: me)?|never show(?: me)?|stop showing(?: me)?|no more|hide|skip|block|mute|filter out|exclude|remove|not interested in)\s+/;
const FEED_FILLER = /^(?:show me|show|more|just|i want to see|want to see|see)\s+/;
/** "don't", "doesn't" and the like, before the apostrophe becomes a space ("don t want polyester" read as a want). */
const CONTRACTIONS: Array<[RegExp, string]> = [[/\b(do|does|did|is|are|was|were|should|would|could)n['’]t\b/gi, '$1 not'], [/\bcan['’]t\b/gi, 'cannot'], [/\bwon['’]t\b/gi, 'will not']];
const expand = (s: string) => CONTRACTIONS.reduce((x, [re, to]) => x.replace(re, to), s);
/** The person's words, lightly cleaned, for showing back ("politics"; the matching form is "politic"). */
const light = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const FILLER = /^(?:i |we )?(?:must have|must be|has to be|should be|should have|needs to be|need|needs|want|wants|i want|would like|prefer|preferably|ideally|with|made of|made from|in|has|have|a|an|the|some|any|and|but|also|plus|good|real|genuine|proper)\s+/;
const STOP = new Set(['a', 'an', 'the', 'of', 'for', 'and', 'or', 'with', 'in', 'on', 'to', 'is', 'be', 'it', 'its', 'my', 'me', 'i', 'please', 'very', 'really', 'nice', 'good', 'great', 'ok', 'okay', 'should', 'must', 'have', 'has']);

export interface Wants { want: string[][]; avoid: string[]; /** Matching form to the person's own words. */ shown: Map<string, string> }

/** One clause: a list of alternatives wanted, or deal-breakers. */
function parseClause(c: string, feed = false): { want: string[] | null; avoid: string[] } {
  const free = /^(.+?)\s+free$/.exec(c);
  if (free) return { want: null, avoid: [stripFiller(free[1])].filter(Boolean) };
  const start = feed && FEED_AVOID_START.test(c) ? FEED_AVOID_START : AVOID_START.test(c) ? AVOID_START : null;
  if (start) return { want: null, avoid: c.replace(start, '').split(/\s+or\s+|\s+nor\s+/).map(stripFiller).filter(Boolean) };
  let x = c;
  for (let i = 0; i < 4; i++) x = x.replace(FILLER, '').replace(feed ? FEED_FILLER : FILLER, '');
  const alts = x.split(/\s+or\s+/).map(stripFiller).filter(Boolean);
  return { want: alts.length ? alts : null, avoid: [] };
}

/** The person's details as wants (each a list of alternatives) and deal-breakers, in normal form. */
export function readDetails(details: string, opts: { feed?: boolean } = {}): Wants {
  const want: string[][] = [];
  const avoid: string[] = [];
  const shown = new Map<string, string>();
  // Each clause is read twice, in matching form and in the person's words; the rules act on small words ("no", "or",
  // "with") that both forms share, so the two readings line up. When they do not (other scripts), the matching form shows.
  for (const raw of expand(details).split(/[,;\n.!]+|\s+(?:and|but|also|plus)\s+/i)) {
    // The same words with the person's capitals ("PFC", "size M"), position for position with the lower-case reading.
    const low = light(raw).split(' '), orig = raw.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ');
    const cased = (phrase: string) => {
      if (orig.length !== low.length) return phrase;
      let at = 0;
      return phrase.split(' ').map(w => { const i = low.indexOf(w, at); if (i < 0) return w; at = i + 1; return orig[i]; }).join(' ');
    };
    const say = (key: string, own: string | undefined) => { if (!shown.has(key)) shown.set(key, own && own.split(' ').length === key.split(' ').length ? cased(own) : key); };
    const n = parseClause(norm(raw), opts.feed);
    const d = parseClause(light(raw), opts.feed);
    n.avoid.forEach((a, i) => { avoid.push(a); say(a, d.avoid[i]); });
    if (n.want) { want.push(n.want); n.want.forEach((w, i) => say(w, d.want?.[i])); }
  }
  return { want, avoid: [...new Set(avoid)], shown };
}

const stripFiller = (s: string) => { let x = s.trim(); for (let i = 0; i < 4; i++) x = x.replace(FILLER, ''); return x.split(' ').filter(w => !STOP.has(w)).join(' ').trim(); };

/** True if every word of the phrase is in the text (as whole words, after normal form). */
function mentions(text: string, phrase: string): boolean {
  const t = ` ${text} `;
  return phrase.split(' ').filter(Boolean).every(w => t.includes(` ${w} `));
}

/** The offer says it has none of this ("polyester-free", "no polyester", "without polyester"). */
function saysNone(text: string, phrase: string): boolean {
  const p = phrase.split(' ')[0];
  return new RegExp(`\\b(?:no|non|without|zero|free of)\\s+(?:\\w+\\s+){0,2}${p}\\b|\\b${p}(?:\\s+\\w+)?\\s+free\\b`).test(text);
}

/** Judge one offer (its item text and any details the seller gave) against the person's details. */
export function judgeOffer(details: string, offerText: string): Fit {
  const { want, avoid, shown } = readDetails(details);
  const own = (k: string) => shown.get(k) ?? k;
  const text = norm(expand(offerText));
  const met: string[] = [];
  const unknown: string[] = [];
  const broken: string[] = [];
  const unsaid: string[] = [];
  for (const a of avoid) {
    if (!mentions(text, a)) { unsaid.push(`no ${own(a)}`); continue; }
    if (saysNone(text, a)) met.push(`no ${own(a)}`); else broken.push(own(a));
  }
  for (const alts of want) {
    const hit = alts.find(a => mentions(text, a));
    if (hit) met.push(own(hit)); else unknown.push(alts.map(own).join(' or '));
  }
  return { verdict: broken.length ? 'no' : unknown.length ? 'check' : 'fits', met, unknown, broken, unsaid };
}
