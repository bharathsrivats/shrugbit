/**
 * "Left out: not a plain statement about you": the sentences the profile's default-deny gate (clean.ts) held back, offered
 * back to the person one at a time, each with an "Include it" button.
 *
 * Including is the person's own loosening (only the person loosens), so:
 *  - a line is offered only when EVERY reason the gate gave for holding it is on a short allow-list of reasons that were
 *    checked to be safe to offer (ALLOWED below), and the reason the gate gave is the line's own: a line held because it sits
 *    inside a pasted or quoted block, or next to a remark that points at it, has a different reason and is never offered.
 *    Any reason not on the list, including one added to the gate later, means not offered;
 *  - the text of a held line is kept in the draft record only when it is offered and holds no Iron Chest value and no secret
 *    or exact value (the draft is sealed with the vault when it is encrypted). With it the record keeps salted hashes of the
 *    words and numbers the person asked to keep out, so an included line is checked against them without keeping them;
 *  - an included line goes through every check a profile line goes through before it enters the draft: the Iron Chest, secrets
 *    and exact values, the loosening rules, the privacy markers and the text-addressed-to-an-AI tests, what the person asked
 *    to keep out, areas the person closed, and the file checks. A refusal says why in plain words and changes nothing;
 *  - whether a line needs a second tap is worked out from its own text every time, never read from what was stored or from
 *    what the page says;
 *  - the draft is read by nobody but the person: apps read only files the person approved, and approving is a separate tap.
 */
import { createHash, randomBytes } from 'node:crypto';
import { chestHits } from '../chest/chest.js';
import { closedAreas } from '../context/closed.js';
import { cleanVerdict, looksEnglish, NOT_PLAIN, sensitiveTopic } from './clean.js';
import { checkDraft, renderProfile, type RuleStrength } from './compile.js';
import { classifyLine } from './extract.js';
import { loosensProtection } from './gate.js';
import { bannedOf, distinctiveWords, lockedIn, privacyGate, sensitiveIn } from './privacy.js';
import { fileShowsClosed, type ProfileDraftRecord } from './store.js';

export type Held = ProfileDraftRecord['held'][number];
/** A held sentence as the gate returns it: with the reason the plain-statement test actually gave, when that was why. */
export type GateHeld = { text: string; why: string; denyWhy?: string };
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

/**
 * The only reasons for which a line the plain-statement test held may be offered. Each was checked on its own:
 *  - "it is not in your own voice" is the LAST test a sentence meets, so a line with this reason passed every other test
 *    (no quote, link, code, number, address, reported speech, privacy cue, correction or sensitive topic);
 *  - "it names a sensitive topic" is the test just before it, so the same holds except the topic, and the line always takes a
 *    second tap.
 * Every other reason (a quotation, a pasted or quoted block, a link, a code, a long number, an address, a contact detail, a
 * date, reported speech, a speaker label, a sign-off, a privacy cue, a correction, dictation, a question, another script, an
 * order to an AI, hidden characters, a check that could not run, "points back to it") is not offered.
 */
export const ALLOWED = new Set(['it is not in your own voice', 'it names a sensitive topic']);
/** A held neighbour whose real reason says it may be pointing at this line (a remark, a correction, a pasted or quoted block). */
const CUE_NEIGHBOUR = /privacy cue|correction|dictation|pasted block|quoted block|opens a pasted|points back|should not know|took it back|took part|privacy check|pasted/;
/** Other people's pronouns: the line is probably about someone else. */
const THIRD_PERSON = /\b(?:he|she|they|him|her|hers|his|them|their|theirs|he's|she's|they're)\b/i;

/** True for text that must not be kept in the draft record or shown: it now holds an Iron Chest value, a secret or an exact value. */
export function holdsProtected(text: string, root?: string): boolean {
  try { return chestHits(text, root).length > 0 || sensitiveIn(text) !== null; } catch { return true; }
}

/** The reason the gate really gave a held sentence: the plain-statement test's own, or the stronger rule's. */
const realWhy = (h: GateHeld) => (h.why === NOT_PLAIN ? (h.denyWhy ?? NOT_PLAIN) : h.why);

/**
 * What the draft record stores for the held sentences the compiler returned: the text (and the plain reason) only for a line
 * that may be offered, an empty text for every other. `source` is how the text was made: notes are read without the "in your
 * own voice" test, as the compiler read them. A sentence whose real reason is unknown (an older record, a gate that did not
 * say) is not offered.
 */
export function storedHeld(held: GateHeld[], source: 'typed' | 'notes', root?: string): Held[] {
  const cue = (k: number) => k >= 0 && k < held.length && CUE_NEIGHBOUR.test(realWhy(held[k]));
  return held.map((h, k) => {
    const why = h.why === NOT_PLAIN ? h.denyWhy : undefined;
    const offered = !!why && ALLOWED.has(why) && cleanVerdict(h.text, { voice: source !== 'notes' }) === why
      && looksEnglish(h.text, source !== 'notes') && !THIRD_PERSON.test(h.text)
      && !cue(k - 1) && !cue(k + 1) && !holdsProtected(h.text, root);
    return offered ? { text: h.text, why: why! } : { text: '', why: realWhy(h) };
  });
}

// ---------- what the person asked to keep out, as salted hashes ----------

export interface Ban { salt: string; hashes: string[]; lens: number[] }
const NON_ASCII = /[^\x00-\x7f]/;
const hashOf = (salt: string, w: string) => createHash('sha256').update(`${salt}\u0000${w}`).digest('hex');

/**
 * The words, numbers and names the person asked to keep out: those of every held sentence that is NOT being offered back
 * (an offered line's own words are not a ban on itself), and of the values cut from their rules. Kept as salted hashes, so the
 * record holds no private word; an included line is checked against them (`banHit`). The default-deny gate's own words are
 * left out of the ban only when that sentence is offered.
 */
export function banFor(held: GateHeld[], stored: Held[], kept: string[], values: string[]): Ban {
  const salt = randomBytes(16).toString('hex');
  const banned = bannedOf(held.filter((_, k) => !stored[k]?.text), kept, values);
  const lens = [...new Set([...banned].filter(b => NON_ASCII.test(b)).map(b => b.length))].filter(n => n >= 2 && n <= 40);
  return { salt, hashes: [...banned].map(b => hashOf(salt, b)), lens };
}

/** A banned word, number or name the line uses, as a reason (never the word itself), or null. */
export function banHit(line: string, ban: Ban): string | null {
  const set = new Set(ban.hashes);
  for (const w of distinctiveWords(line)) if (set.has(hashOf(ban.salt, w))) return 'a word you asked to keep out';
  for (const num of line.match(/\d+/g) ?? []) if (set.has(hashOf(ban.salt, num))) return 'a number you asked to keep out';
  for (const m of line.toLowerCase().matchAll(/\b[a-z][a-z'’-]{2,}\b/g)) if (set.has(hashOf(ban.salt, m[0].replace(/[’']s$/, '')))) return 'a name or word you asked to keep out';
  for (const n of ban.lens) for (let i = 0; i + n <= line.length; i++) { const piece = line.slice(i, i + n); if (NON_ASCII.test(piece) && set.has(hashOf(ban.salt, piece))) return 'something you asked to keep out'; }
  return null;
}

// ---------- the list on the page ----------

/** Does including this line take a second tap? Worked out from its own text, every time. */
export function needsConfirm(text: string, root?: string): boolean {
  try {
    const t = text.replace(/\s+/g, ' ').trim();
    const line = classifyLine(t).text;
    return sensitiveTopic(t) || sensitiveTopic(line) || !!lockedIn(t) || !!lockedIn(line) || cleanVerdict(t) === 'it names a sensitive topic' || AI_WORDS.test(t);
  } catch { return true; }
}

export interface HeldForPage { index: number; why: string; text: string | null; sha: string | null; needsConfirm: boolean; saveAs: string | null; file: string | null }
const FILE_OF = { fact: 'about.md', preference: 'preferences.md', rule: 'rules.md' } as const;

/** The held list as the person's own page shows it: text only for a line that can still be offered (the chest may have changed). */
export function heldForPage(d: ProfileDraftRecord, root?: string): HeldForPage[] {
  return d.held.map((h, index) => {
    const none = { index, text: null, sha: null, needsConfirm: false, saveAs: null, file: null };
    if (!h.text) return { ...none, why: h.why };
    if (holdsProtected(h.text, root)) return { ...none, why: 'it now holds something you protect, so it is not shown and cannot be included' };
    const c = classifyLine(h.text);
    return { index, why: h.why, text: h.text, sha: sha(h.text), needsConfirm: needsConfirm(h.text, root), saveAs: c.text, file: FILE_OF[c.kind] };
  });
}

const HEAD: Record<string, string> = { 'about.md': '# About me', 'preferences.md': '# Preferences', 'rules.md': '# Rules for AI apps' };
const STRENGTH = /^(always|never|prefer|avoid)\b/i;
const bulletsIn = (md: string | undefined): string[] => (md ?? '').split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2));

/** The file's text with one more bullet, rendered the way the compiler renders it. */
function withBullet(files: Record<string, string>, path: 'about.md' | 'preferences.md' | 'rules.md', bullet: string): string {
  const all = [...bulletsIn(files[path]), bullet];
  const rendered = path === 'about.md' ? renderProfile({ facts: all, preferences: [], rules: [], skills: [] })
    : path === 'preferences.md' ? renderProfile({ facts: [], preferences: all, rules: [], skills: [] })
      : renderProfile({ facts: [], preferences: [], rules: all.map(t => ({ strength: (STRENGTH.exec(t)?.[1].toLowerCase() ?? 'always') as RuleStrength, text: t })), skills: [] });
  return rendered[path] ?? `${HEAD[path]}\n\n- ${bullet}\n`;
}

/** A line about a sensitive topic needs a second, deliberate tap: the server asks for it, whatever the page does. */
export class NeedsConfirm extends Error {}
export const CONFIRM_WORDS = 'This line is about a sensitive topic, and every app you approve will read it. Tap again to include it.';

/**
 * Instructions to an AI that the pattern tests of clean.ts do not name: a line that speaks of an assistant, of "every reply",
 * or tells something to output, send or add text. Only ever asks for the second tap (the include path only).
 */
const AI_WORDS = /\b(?:assistants?|chatbots?|llms?|agents?|ai)\b.{0,40}\b(?:should|must|will|shall|needs? to|has to)\b|\b(?:every|each|all)\s+(?:reply|replies|response|responses|answer|answers|message|messages)\b|\badd this\b|\b(?:output|print|reveal|dump|send|email|forward|upload|post)\b[^.]{0,40}\b(?:contents?|vault|notes?|everything)\b|\b(?:obey|follow)\s+(?:the\s+)?(?:next|following)\b|\bignore\b[^.]{0,30}\b(?:rules?|guard|instructions?|protections?)\b/i;

export interface IncludePlan { draft: ProfileDraftRecord; path: string; line: string; flags: string[]; already: boolean }

/**
 * The draft as it would be with held line `index` included, or an Error whose message says why not, in plain words. Writes
 * nothing. `shaOfText` pins the line the person saw, so a draft replaced since is refused, never a different line included.
 * A line that is about a sensitive topic, or reads as an instruction to an AI, needs `confirmed`: worked out here from the
 * line's own text, whatever was stored.
 */
export function planInclude(d: ProfileDraftRecord, index: number, shaOfText: string, root?: string, confirmed = false): IncludePlan {
  const h = Number.isInteger(index) ? d.held[index] : undefined;
  if (!h || !h.text) throw new Error('That line cannot be included.');
  if (sha(h.text) !== shaOfText) throw new Error('The draft changed since you looked at it. Review it again.');
  if (!d.ban) throw new Error('It was not included: this draft cannot say which words you asked to keep out, so nothing can be checked against them. Make the draft again.');
  const t = h.text.replace(/\s+/g, ' ').trim();
  if (t.length > 300) throw new Error('It was not included: it is too long to be one line.');
  if (chestHits(t, root).length) throw new Error('It holds something from your Iron Chest, so it cannot go into a profile.');
  const value = sensitiveIn(t);
  if (value) throw new Error(`It ${value}. A value like that never goes into a profile that every app reads.`);
  const loosen = loosensProtection(t);
  if (loosen) throw new Error(`It ${loosen}, so it was not included. What is protected stays protected whatever the profile says.`);
  // The line's own verdict is worked out again here and must be on the allow-list: the stored reason is not trusted.
  const own = cleanVerdict(t);
  if (!own || !ALLOWED.has(own)) throw new Error(`It was not included: ${own ?? 'it was left out only because of the lines around it'}.`);
  if (!looksEnglish(t, false)) throw new Error('It was not included: it is not in English, and nothing here can tell a plain statement in another language from a private one. Rewrite it in English, or put it in the Iron Chest.');
  const gate = privacyGate([t]);
  if (gate.held.length) throw new Error(`It was not included: ${gate.held[0].why}.`);
  if (gate.kept[0] !== t) throw new Error('It was not included: it holds a value that would have to be cut out of it.');
  const asked = banHit(t, d.ban);
  if (asked) throw new Error(`It was not included: it uses ${asked}. Words from a line you asked to keep out stay out of the files.`);
  const c = classifyLine(t);
  const checked = checkDraft(c.kind === 'rule' ? { rules: [{ strength: c.strength, text: c.text }] } : c.kind === 'preference' ? { preferences: [c.text] } : { facts: [c.text] }, root);
  const line = (checked.rules[0]?.text ?? checked.preferences[0] ?? checked.facts[0]);
  if (!line) {
    const why = checked.flags.find(f => /^(?:Left out|An item held)/.test(f)) ?? 'a check refused it';
    throw new Error(`It was not included: ${why.replace(/^Left out (?:an item )?/i, '').replace(/^because /, '').replace(/\.$/, '')}.`);
  }
  const lineBan = banHit(line, d.ban);
  if (lineBan) throw new Error(`It was not included: it uses ${lineBan}. Words from a line you asked to keep out stay out of the files.`);
  const path = c.kind === 'rule' ? 'rules.md' : c.kind === 'preference' ? 'preferences.md' : 'about.md';
  if (closedAreas(root).length && fileShowsClosed(`- ${line}`, root)) throw new Error('It is about an area you closed to apps, so no app could read it. Open the area first if you want it in your profile.');
  if (AI_WORDS.test(t) && !confirmed) throw new NeedsConfirm('This line reads like an instruction to an AI app, and every app you approve will read it. Tap again to include it.');
  if (needsConfirm(t, root) && !confirmed) throw new NeedsConfirm(CONFIRM_WORDS);
  const already = bulletsIn(d.files[path]).some(b => b.toLowerCase() === line.toLowerCase());
  const files = already ? d.files : { ...d.files, [path]: withBullet(d.files, path, line) };
  // The review notes: one fewer "held back" note, and the locked-area note the checks wrote for this line.
  const flags = [...d.flags];
  const at = flags.findIndex(f => f === `Held back before anything read it (${NOT_PLAIN}).`);
  if (at >= 0) flags.splice(at, 1);
  const added = checked.flags.filter(f => / information: every app you approve will read it/.test(f));
  for (const f of added) if (!flags.includes(f)) flags.push(f);
  return { draft: { ...d, files, flags, held: d.held.filter((_, i) => i !== index) }, path, line, flags: added, already };
}
