/**
 * The person's own words as phrase rules for the tag layer: the compile step and the vote, pure functions, no files, no model, no
 * network, no clock. Fixed by bench/sets/README-v9-armH2.md BEFORE any sentence was scored against them; the replay is
 * scripts/bench-tags-h2.ts.
 *
 * What goes in: for each of the person's tags its name, its description and its six starters (the cold line), and optionally the
 * sentences the person has approved for it (the second line). What comes out: for each tag a set of rule terms that occur in the
 * material of that tag and of no other tag, and a set of "contested" words that occur in the material of two or more tags.
 *
 * A sentence has a phrase vote for tag T when it hits rule terms of T and of no other tag (and, in the strict form, contains no
 * contested word at all). The vote is evidence of a different kind from an embedder's score; it is never a delivery by itself.
 */

/** The material of one tag: what the person wrote when making it. */
export interface TagDef { id: string; name: string; description: string; starters: string[] }

/** Words that carry no topic. English function words, plus the commonest Portuguese, Spanish and French ones. Length 4 and over only matters. */
const STOP_WORDS = `
a about above after again all also am an and any are as at be because been before being below between both but by can could did do does doing
down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me
more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the
their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who
whom why will with would you your yours yourself yourselves got get gets getting going gone goes went come came comes make made makes
want wants wanted need needs needed take took taken takes give gave gives know knew known think thought say said says tell told
every good better best bad early late stop stopped start started starts keep kept call called calls send sent find found look looked looking feel felt feels help helps
write wrote written put set let try tried use used using ask asked asks talk talked check checked finally already soon later whole should must might another anyone
everyone someone something anything nothing everything sure okay right left open new old long little big small high low real same different
still even ever never always today tonight tomorrow yesterday week weekend month year years day days time times thing things really
quite maybe much many lot lots well back away around again next last first
de da do das dos em no na nos nas um uma uns umas para por com sem sob sobre entre mais menos muito pouco como que quando onde porque
mas ou se ao aos os as seu sua seus suas meu minha meus minhas isto isso aquilo ele ela eles elas nao sim ser estar ter foi era
el la los las un una unos unas con sin por para pero como que cuando donde porque muy mas menos del al mi tu su sus
le les des du au aux et ou mais pour avec sans sur dans par que qui quoi
`.split(/\s+/).filter(Boolean);
const STOP = new Set(STOP_WORDS);

/** Lower-case, diacritics removed (so "saúde" and "saude" meet). */
export function fold(s: string): string { return s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase(); }

/**
 * One key for a word and its inflections, across the languages of the sets: diacritics folded, one trailing "s" dropped from a word
 * longer than four letters (not "ss"), then words of seven letters or more cut to six ("therapy", "therapist" and "therapies" meet;
 * so do "physio" and "physiotherapy"). Words of up to six letters are kept whole.
 */
export function stem(word: string): string {
  let w = fold(word);
  if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w.length >= 7 ? w.slice(0, 6) : w;
}

export interface Tok { raw: string; low: string; stem: string; stop: boolean; name: boolean; seg: number }

/** Clause breaks: bigrams never cross them. */
const SEG_BREAK = /[.,;:!?()[\]"“”‘’«»…\n\r—–]|\s-\s|\s\/\s/;

/**
 * Tokens of a text with the clause each lies in. A token is a name when it is capitalised and not the first word of a sentence or
 * clause after a full stop, question mark, exclamation mark, colon, semicolon or line break, when it is an upper-case acronym of at
 * least two letters, or when it mixes letters and digits ("l4", "5mm"). Pure numbers are dropped.
 */
export function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  let seg = 0;
  let sentenceStart = true;
  const re = /[\p{L}\p{M}\p{N}]+|[.!?;:\n\r]+|[,()[\]"“”‘’«»…—–]|\s-\s|\s\/\s/gu;
  for (const m of text.matchAll(re)) {
    const t = m[0];
    if (!/^[\p{L}\p{M}\p{N}]+$/u.test(t)) {
      seg++;
      if (/[.!?;:\n\r]/.test(t)) sentenceStart = true;
      continue;
    }
    if (/^\p{N}+$/u.test(t)) { sentenceStart = false; continue; }
    const low = fold(t);
    const letters = t.replace(/[^\p{L}]/gu, '');
    const capital = /^\p{Lu}/u.test(t) && !/^\p{Lu}+$/u.test(t);
    const acronym = letters.length >= 2 && /^[\p{Lu}\p{N}]+$/u.test(t) && /\p{Lu}/u.test(t);
    const mixed = /\p{L}/u.test(t) && /\p{N}/u.test(t);
    const name = (capital && !sentenceStart && low.length >= 3) || (acronym && low.length >= 2) || (mixed && low.length >= 2);
    out.push({ raw: t, low, stem: stem(t), stop: STOP.has(low), name, seg });
    sentenceStart = false;
  }
  return out;
}

/** A single-word rule term needs a word of four letters or more, or a name of three or more; a stop word is never a term. */
const wordOk = (t: Tok) => !t.stop && /^\p{L}/u.test(t.low) && (t.low.length >= 4 || (t.name && t.low.length >= 3));
/** A two-word phrase: both words of three letters or more, not both stop words, at least one a word of four or more that is not a stop word. */
const pairOk = (a: Tok, b: Tok) => a.seg === b.seg && a.low.length >= 3 && b.low.length >= 3 && /^\p{L}/u.test(a.low) && /^\p{L}/u.test(b.low)
  && ((!a.stop && a.low.length >= 4) || (!b.stop && b.low.length >= 4));

/** The keys a text offers: names and words as `w:<stem>`, adjacent pairs as `b:<stem> <stem>`. */
export function keysOf(text: string): { names: Set<string>; words: Set<string>; pairs: Set<string> } {
  const toks = tokenize(text);
  const names = new Set<string>(), words = new Set<string>(), pairs = new Set<string>();
  for (const t of toks) { if (!wordOk(t)) continue; (t.name ? names : words).add(`w:${t.stem}`); }
  for (let i = 0; i + 1 < toks.length; i++) if (pairOk(toks[i], toks[i + 1])) pairs.add(`b:${toks[i].stem} ${toks[i + 1].stem}`);
  return { names, words, pairs };
}

/** Which kinds of term a rule set uses: N names only; NP names and two-word phrases; NPW names, two-word phrases and single words. */
export type TermKinds = 'N' | 'NP' | 'NPW';

export interface Rules {
  /** Rule term key to the one tag it belongs to. */
  terms: Map<string, string>;
  /** Single-word keys that occur in the material of two or more tags. */
  contested: Set<string>;
  /** How many rule terms each tag has, by kind (for the record). */
  counts: Record<string, { names: number; pairs: number; words: number }>;
}

/** The material the rules are built from: the tag's name, description and starters, and (second line) approved sentences for it. */
export function materialOf(def: TagDef, approved: string[] = []): string[] { return [def.name, def.description, ...def.starters, ...approved]; }

export function buildRules(defs: TagDef[], approved: Record<string, string[]>, kinds: TermKinds): Rules {
  type Own = { names: Set<string>; words: Set<string>; pairs: Set<string> };
  const own = new Map<string, Own>();
  for (const d of defs) {
    const o: Own = { names: new Set(), words: new Set(), pairs: new Set() };
    for (const line of materialOf(d, approved[d.id] ?? [])) {
      const k = keysOf(line);
      k.names.forEach(x => o.names.add(x)); k.words.forEach(x => o.words.add(x)); k.pairs.forEach(x => o.pairs.add(x));
    }
    own.set(d.id, o);
  }
  // Which tags each key occurs in (a name counts as the word it is).
  const owners = new Map<string, Set<string>>();
  for (const [id, o] of own) for (const k of [...o.names, ...o.words, ...o.pairs]) { if (!owners.has(k)) owners.set(k, new Set()); owners.get(k)!.add(id); }
  const terms = new Map<string, string>();
  const counts: Rules['counts'] = {};
  for (const [id, o] of own) {
    counts[id] = { names: 0, pairs: 0, words: 0 };
    const take = (keys: Set<string>, kind: 'names' | 'pairs' | 'words') => {
      for (const k of keys) if (owners.get(k)!.size === 1) { terms.set(k, id); counts[id][kind]++; }
    };
    take(o.names, 'names');
    if (kinds !== 'N') take(o.pairs, 'pairs');
    if (kinds === 'NPW') take(new Set([...o.words].filter(w => !o.names.has(w))), 'words');
  }
  const contested = new Set<string>();
  for (const [k, s] of owners) if (k.startsWith('w:') && s.size >= 2) contested.add(k);
  return { terms, contested, counts };
}

export interface VoteForm {
  /** Distinct rule terms of the tag a sentence must hit. */
  hits: 1 | 2;
  /** Strict: a sentence with any contested word has no vote. */
  strict: boolean;
}

/**
 * The tag the person's own words say a sentence is about, or null. The sentence must hit at least `hits` distinct rule terms of one
 * tag, no rule term of any other tag, and (strict) no word that occurs in the material of two or more tags.
 */
export function phraseVote(rules: Rules, text: string, form: VoteForm): string | null {
  const toks = tokenize(text);
  const hit = new Map<string, Set<string>>();
  const note = (k: string) => { const tag = rules.terms.get(k); if (tag) { if (!hit.has(tag)) hit.set(tag, new Set()); hit.get(tag)!.add(k); } };
  for (const t of toks) if (wordOk(t)) note(`w:${t.stem}`);
  for (let i = 0; i + 1 < toks.length; i++) if (pairOk(toks[i], toks[i + 1])) note(`b:${toks[i].stem} ${toks[i + 1].stem}`);
  if (hit.size !== 1) return null;
  const [[tag, ks]] = [...hit];
  if (ks.size < form.hits) return null;
  if (form.strict && toks.some(t => wordOk(t) && rules.contested.has(`w:${t.stem}`))) return null;
  return tag;
}
