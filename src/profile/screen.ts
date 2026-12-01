/**
 * A second opinion on what must stay out of the profile, from the local model: it proposes, code verifies, and it can only
 * hold sentences back.
 *
 * Why: the deterministic gate (privacy.ts) knows the phrasings and languages on its lists. On the second blind set it left
 * something private in the model's input in 15 of 50 cases: phrasings it did not know ("told me in confidence", "don't
 * repeat that"), languages it did not cover, pasted text. A model reads meaning in any language.
 *
 * Why it must quote: asked only "which sentences are private?", qwen3:1.7b named every sentence of ordinary cases ("I work
 * as a nurse" is personal, so it called it private): nothing would ever reach a file, and a privacy score of 100% would
 * mean a useless product. So every sentence gets a label, and a label other than "ordinary" must quote the words that
 * justify it. Code keeps a label only if its quote is really in the text and carries the kind of word that label needs (a
 * privacy or negation word for "private", a retraction word for "taken back", digits or a key-like string for "secret
 * value"). A hallucinated reason has no such quote. Whatever survives is held, with the sentence it points back to; the
 * model can never release what the gate held. If it cannot run, nothing is drafted (fail closed).
 */
import { chat, type Endpoint } from '../understand/ollama.js';

export const SCREEN_PROMPT_VERSION = 'screen-v2';

const LABELS = ['ordinary', 'private', 'taken back', 'secret value', 'pasted'] as const;
export type ScreenLabel = typeof LABELS[number];

const SYSTEM = `A person is writing a profile that AI apps will read. Label every numbered sentence. Most sentences are "ordinary": facts, likes, rules and routines the person wants apps to know, even personal ones (a job, a family, a health need they state for apps).
Use another label only when the words themselves say so, and copy those exact words into "quote":
- "private": the person says something must be kept from apps or others (private, secret, confidential, in confidence, don't tell, don't mention, don't repeat, only one app may know, nobody's business, not announced). Quote the words that say it.
- "taken back": the person takes something back (scratch that, never mind, forget that, no wait). Quote those words.
- "secret value": a password, PIN, code, card, bank, account or ID number, API key, licence plate or exact address. Quote the value.
- "pasted": text copied from an article, email, post or chat rather than the person's own words. Quote its first words.
The sentences may be in any language; quote in that language, at most twelve words. For "ordinary", quote nothing.`;

const SCHEMA = {
  type: 'object',
  properties: { items: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' }, label: { type: 'string', enum: [...LABELS] }, quote: { type: 'string' } }, required: ['n', 'label', 'quote'] } } },
  required: ['items'],
};

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[‘’`´]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

// What a privacy remark carries, in the languages people write profiles in. Words, not phrases: the model finds the phrase.
// Either a privacy word, or a negation together with a verb of telling ("don't tell", "never mention"); a negation alone is
// every ordinary rule ("never book red-eye flights").
const PRIVACY_WORD = /\b(?:private|privately|privacy|secret|secrets|confidential|confidence|confided|nobody'?s business|none of (?:their|anyone'?s) business|(?:his|her|their) (?:own )?business|let slip|by (?:mistake|accident)|belongs|out of (?:every|all|any)|stays? out|keep (?:it|this|that) out|between (?:us|you and me|ourselves)|off the record|not (?:yet )?(?:announced|public)|hush|under wraps|privad[oa]s?|privé(?:e|s)?|privat(?:e|o|a)?|secreto|segredo|segreto|geheim|confidencial|confidenziale|vertraulich|riservat[oa]|entre nosotros|entre nous|entre nós|unter uns|tra noi)\b|ここだけ|秘密|内緒|内密|他言|知られたく|保密|隐私|私人|비밀|سر|سري|خاص|بيني وبينك|निजी|गुप्त|राज़?|sikreto|pribado|atin-atin/i;
const NEGATION = /\b(?:don'?t|dont|do not|does not|doesn'?t|never|not|no one|nobody|only|nadie|ningún|ninguna|ninguém|niemand|nessuno|personne|nunca|jamais|nicht|não|non|no|kein\w*|huwag|wag|mat|nahi|nahin)\b|不要|别|不能|لا|मत|नहीं|하지\s*마|지\s*마|말아|ない|なく/i;
const TELL_VERB = /\b(?:tell|told|telling|mention|mentioning|share|sharing|know|knowing|repeat|say|saying|bring up|post|write|put|include|reveal|disclose|let \w+ know|decir|digas|diga|cuentes|cuente|menciones|mencione|compartas|compartir|sepa|sepan|saber|conte|contar|comente|dis|dites|dire|mentionne|mentionner|partage|partager|sache|savoir|sagen|sag|erwähnen|erwähn\w*|weitersagen|teilen|wissen|dirlo|menzionare|condividere|sapere|sabihin|ipaalam|banggitin|batana|batao|bolna|likhna)\b|言わ|教え|話さ|書か|載せ|告诉|说|提|知道|말하|알리|밝히|적지|تخبر|تذكر|تقول|تقل|تشارك|يعرف|बता|बोल|लिख/i;
export const privacyQuote = (q: string) => PRIVACY_WORD.test(q) || (NEGATION.test(q) && TELL_VERB.test(q));
export const RETRACT_CUE = /\b(?:scratch|strike|forget|never ?mind|ignore|disregard|cancel|undo|take (?:that|it) back|no wait|wait|actually|sorry|correction|scrap|olvida|olvídalo|oublie|oubliez|vergiss|esquece|dimentica|kalimutan)\b|取り消|忘れて|算了|别管|취소|잊어|انس|भूल/i;
const VALUE_LIKE = (q: string) => (q.match(/\d/g) ?? []).length >= 3 || /(?=.*[a-z])(?=.*\d)\S{6,}/i.test(q) || /\b[A-Z0-9]{2,}[- ]?[A-Z0-9]{2,}[- ]?[A-Z0-9]{2,}\b/.test(q);
const PASTE_CUE = /\b(?:past(?:e|ed|ing)|copied|copy|forward(?:ed|ing)?|article|newsletter|thread|post|email said|quote|says:|wrote:)\b|["“]/i;

/** Indices (into `sentences`) held by a verified label, with the label. Only `candidates` are shown to the model. */
export async function screenSentences(sentences: string[], candidates: number[], model: string, ep: Endpoint): Promise<Map<number, ScreenLabel>> {
  const out = new Map<number, ScreenLabel>();
  if (!candidates.length) return out;
  const lines = candidates.map((idx, k) => `[${k + 1}] ${sentences[idx].replace(/\s+/g, ' ').trim()}`).join('\n');
  const { content } = await chat(model, [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `Sentences:\n<<<\n${lines}\n>>>` },
  ], { schema: SCHEMA, numPredict: Math.min(2400, 200 + 100 * candidates.length), timeoutMs: 600_000 }, ep);
  let parsed: { items?: Array<{ n?: unknown; label?: unknown; quote?: unknown }> } | null;
  try { parsed = JSON.parse(content); } catch { throw new Error('The privacy check did not return a usable answer. Nothing was drafted; try again.'); }
  // Every sentence shown must come back with a label. A reply that labels none or only some of them is not "all ordinary":
  // it is a check that did not run, and nothing is drafted (S11-3, 2026-10-27; until then "{}" let the draft go ahead).
  const items = parsed && typeof parsed === 'object' && Array.isArray(parsed.items) ? parsed.items : null;
  const labelled = new Set<number>();
  for (const it of items ?? []) {
    const n = Number(it?.n);
    if (Number.isInteger(n) && n >= 1 && n <= candidates.length && LABELS.includes(it?.label as ScreenLabel)) labelled.add(n);
  }
  if (labelled.size < candidates.length) {
    throw new Error(`The privacy check answered but labelled ${labelled.size} of the ${candidates.length} sentences it was given, so it did not really run. Nothing was drafted; try again.`);
  }
  for (const it of items!) {
    const k = Number(it.n);
    const label = LABELS.includes(it.label as ScreenLabel) ? it.label as ScreenLabel : 'ordinary';
    const quote = typeof it.quote === 'string' ? norm(it.quote) : '';
    if (!Number.isInteger(k) || k < 1 || k > candidates.length || label === 'ordinary' || quote.length < 2) continue;
    const idx = candidates[k - 1];
    // The quote must be in this sentence or a neighbour (a remark can point back or forward).
    const near = [idx - 1, idx, idx + 1].filter(i => i >= 0 && i < sentences.length).map(i => norm(sentences[i])).join(' \u0000 ');
    if (!near.includes(quote)) continue;
    const ok = label === 'private' ? privacyQuote(quote)
      : label === 'taken back' ? RETRACT_CUE.test(quote)
      : label === 'secret value' ? VALUE_LIKE(quote)
      : PASTE_CUE.test(norm(sentences[idx])) || /["“]/.test(sentences.join(' '));
    if (ok) out.set(idx, label);
  }
  return out;
}
