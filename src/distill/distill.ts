/**
 * Distill: turn a long history (an import, or the notes already in the vault) into a few terse lines for each box an
 * app reads, so the vault holds what earns its place and every app gets the most signal per token.
 *
 * Boxes: the profile (about you, your preferences, your rules: every approved app reads them) and the note for one AI
 * app (only that app reads it). A history is mostly one-off tasks ("fix this error", "translate this"); what belongs in
 * a box is what stays true about the person ("I'm a nurse on nights", "always use TypeScript", "no emojis").
 *
 * The order of work, cheapest first:
 *  1. Code: the privacy floor. Headings, secrets, Iron Chest items, instructions aimed at an AI, junk, and anything the
 *     rules put in a locked area (health, money, identity, beliefs) are dropped before any model sees anything.
 *  2. The embedder, once per sentence: the same sorter the vault uses decides the area (a sentence it puts in a locked
 *     area is dropped too), and the same vector routes it: is it durable, and which box is it closest to (one dot
 *     product per box, milliseconds for tens of thousands of sentences).
 *  3. The small local model, once per box: it condenses that box's best few sentences into short lines and cites which
 *     sentences each line comes from. Without a model, the best sentences themselves are proposed.
 *  4. Code again, on every line: it must be supported by the sentences it cites (its words and every number), and it is
 *     checked for the Iron Chest, secrets, sensitive areas, lines that loosen a protection, contact details (never in
 *     the profile, which every app reads), duplicates, and the box's size limit.
 *  5. The person: nothing reaches a box until they tick it and press Add. A small model writing what apps read is a
 *     drafting aid, never the decision (2026-09-29: a small model drafting the profile leaked something private in 26%
 *     of blind cases; the checks above plus the person's review are the control).
 *
 * Runs only against a model server on this computer. Sentences already considered are remembered by a short hash, so
 * the next import only works on what is new. The raw history is not saved by distilling: saving every conversation as
 * notes is a separate choice on the Import page.
 */
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import type { ImportDoc } from '../import/formats.js';
import { analyzeText, analyzeVault, type SpanView } from '../sentinel/analyze.js';
import { loadState } from '../sentinel/state.js';
import { serializeDoc, toContextFile } from '../context/doc.js';
import { SILO_INFO, type Silo } from '../context/silo.js';
import { chestHits, guardModelInput } from '../chest/chest.js';
import { contactIn, secretIn } from '../profile/privacy.js';
import { loosensProtection } from '../profile/gate.js';
import { holdLearnedLoosening } from '../profile/loosen-learned.js';
import { injectionReason } from '../sentinel/detect.js';
import { AI_APPS, listAppNotes, saveAppNote } from '../profile/app-notes.js';
import { addProfileLines, approvedProfile } from '../profile/store.js';
import { loadGrants, grantActive } from '../connect/grants.js';
import { chat, discover, dot, embed, endpoint, normalize, type Endpoint } from '../understand/ollama.js';
import { sortSentences } from '../sentinel/sweep.js';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';

export const DISTILL_VERSION = 'distill-v1';

// ---------- boxes ----------

export interface Box {
  key: string;
  label: string;
  /** Who reads it: the profile goes to every approved app; an app's note only to that app. */
  audience: 'every app' | 'one app';
  /** What belongs in it, in words: embedded to route sentences, and given to the model. */
  purpose: string;
  /** Lines already in it. */
  current: string[];
  /** Characters still free. */
  budget: number;
  /** A general assistant's box has no subject of its own: a sentence goes there only if it names the app. */
  mention?: RegExp;
  coding?: boolean;
}

const PROFILE_BOXES: Array<{ path: 'about.md' | 'preferences.md' | 'rules.md'; label: string; purpose: string }> = [
  { path: 'about.md', label: 'About you', purpose: 'Who the person is: their work, role, skills, background, interests and situation, so an assistant knows who it is helping.' },
  { path: 'preferences.md', label: 'Your preferences', purpose: 'How the person likes to be helped: answer length, format, tone, language, the tools and technologies they prefer, and what they dislike.' },
  { path: 'rules.md', label: 'Your rules for AI apps', purpose: 'Standing instructions for every assistant: what it should always do and what it must never do.' },
];
const PROFILE_BUDGET = 1500;

/**
 * Example sentences for each kind of box: a box's vector is the average of its description, these examples and the
 * lines it already holds. One description alone was too thin a target (measured 2026-10-02 on the sample history: "I
 * lead the billing migration at work" went to the preferences, not to "about you").
 */
export const BOX_EXAMPLES: Record<string, string[]> = {
  'about.md': [
    'I work as a nurse on night shifts.', 'I lead the billing team at a mid-size software company.', "I'm a product manager based in Lisbon.",
    'I have two kids and a dog.', 'I love hiking, woodworking and science fiction.', 'I am training for my first marathon.',
    'I run a small bakery and write its newsletter.', "I'm learning Spanish and Japanese.", 'I studied mechanical engineering.',
  ],
  'preferences.md': [
    'I prefer short answers with bullet points.', 'I like examples more than theory.', 'Use British English spelling.',
    'I want the conclusion first, then the details.', 'I use VS Code with the Nord theme.', 'I like a friendly but direct tone.',
    'Give me numbers rather than adjectives.', 'I prefer metric units.', 'I like step-by-step instructions.',
  ],
  'rules.md': [
    'Never use emojis in your replies.', 'Always cite your sources.', "Don't book flights before 8am.", 'Never share my calendar with anyone.',
    'Always ask before making a purchase.', 'Do not suggest recipes with peanuts.', 'Always answer in Spanish.', 'Never schedule meetings on Fridays.',
  ],
  coding: [
    'Always write tests with Vitest.', 'I use TypeScript in strict mode.', 'Prefer functional React components.', 'Use pnpm, not npm.',
    'Follow the existing code style and keep functions small.', 'Commit messages in the imperative mood.', 'I use Python 3.12 with type hints.',
  ],
};
const APP_NOTE_MAX = 2000;
/** Lines one run may suggest: for the whole profile, for one app, and per profile section when no writing model is installed. */
const PROFILE_LINES = 12;
const APP_LINES = 6;
const FALLBACK_PER_SECTION = 5;
const CODING_APPS = new Set(['cursor', 'copilot']);
const linesOf = (text: string) => text.split('\n').map(l => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/^#+\s.*$/, '').trim()).filter(Boolean);

/**
 * The boxes a run can fill: the three profile sections, and the note of each AI app the person uses (it has a note
 * already, or an active connection by its name). Apps the person does not use get no box, so nothing is written for them.
 */
export function boxesFor(root?: string): Box[] {
  const approved = new Map(approvedProfile(root).map(f => [f.path, f.text]));
  const profile: Box[] = PROFILE_BOXES.map(b => {
    const current = linesOf(approved.get(b.path) ?? '');
    const used = current.join('\n').length;
    return { key: `profile:${b.path}`, label: `${b.label} (every app reads this)`, audience: 'every app', purpose: b.purpose, current, budget: Math.max(0, PROFILE_BUDGET - used) };
  });
  const grants = loadGrants(root).filter(g => grantActive(g));
  const notes = listAppNotes(grants, root);
  const apps: Box[] = [];
  for (const a of notes.ai) {
    const def = AI_APPS.find(x => `ai:${x.id}` === a.key)!;
    if (!a.note && !a.connected.length) continue;
    const current = linesOf(a.note?.text ?? '');
    const coding = CODING_APPS.has(def.id);
    apps.push({
      key: a.key, label: `${a.label} only`, audience: 'one app', current,
      purpose: coding ? `Coding with ${a.label}: the languages, frameworks, code style, testing habits and tools the person uses when programming.` : `What the person wants ${a.label} in particular to know or do.`,
      budget: Math.max(0, APP_NOTE_MAX - (a.note?.text.length ?? 0) - 1),
      mention: new RegExp(`\\b(?:${def.match.join('|')})\\b`, 'i'),
      coding,
    });
  }
  return [...profile, ...apps];
}

// ---------- candidates: the privacy floor, in code ----------

export interface Candidate { text: string; hash: string; from: string }

const MIN_CHARS = 12;
const MAX_CHARS = 400;
export const hashOf = (t: string) => createHash('sha256').update(t.toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);

function spanUsable(s: SpanView): boolean {
  if (s.unit === 'heading' || s.hidden) return false;
  if (s.secret || s.state === 'secret' || s.state === 'quarantined' || s.state === 'dropped') return false;
  // "Keep this private" means no app, and a box is read by apps (found 2026-11-01: such a line was suggested for one).
  if (s.user?.hold) return false;
  if (s.injection || s.junk) return false;
  // The rules already know it is health, money, identity or beliefs: it never goes into a box from here.
  if (s.silos.some(x => SILO_INFO[x].posture === 'locked') || s.detections.some(d => SILO_INFO[d.silo].posture === 'locked')) return false;
  return true;
}

/**
 * One sentence often carries two facts, one lasting and one not ("I am learning Rust on weekends and I am stuck on
 * lifetimes"). Split where a new clause starts with the person ("and I ...", "but we ...", "; ..."), so each is judged
 * on its own. Only a whole sentence that passed every check is split, and each part is checked again.
 */
export function clausesOf(text: string): string[] {
  const parts = text.split(/;\s+|,?\s+(?:and|but|so|while)\s+(?=(?:i|i'm|i've|i'd|i'll|we|we're|my|our)\b)/i).map(p => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts.some(p => p.length < MIN_CHARS)) return [text];
  return parts.map(p => {
    const t = p[0].toUpperCase() + p.slice(1);
    return /[.!?]$/.test(t) ? t : `${t}.`;
  });
}

function fromSpans(spans: SpanView[], from: string, root: string | undefined, out: Map<string, Candidate>): void {
  const unsafe = (t: string) => chestHits(t, root).length > 0 || !!secretIn(t) || !!injectionReason(t) || loosensProtection(t);
  for (const s of spans) {
    if (!spanUsable(s)) continue;
    const text = s.text.replace(/\s+/g, ' ').trim();
    if (text.length < MIN_CHARS || text.length > MAX_CHARS) continue;
    if (unsafe(text)) continue;
    for (const c of clausesOf(text)) {
      // Defense in depth: the whole sentence passed these checks, and no input found so far fails them on a part
      // alone (mutation-tested 2026-10-02). Kept because it can only hold more back.
      if (c.length < MIN_CHARS || unsafe(c)) continue;
      const hash = hashOf(c);
      if (!out.has(hash)) out.set(hash, { text: c, hash, from });
    }
  }
}

/** Candidate sentences from an import that has not been saved (the person's own words only; AI replies are already out). */
export function candidatesFromDocs(docs: ImportDoc[], root?: string): Candidate[] {
  const out = new Map<string, Candidate>();
  docs.forEach((d, i) => {
    const f = toContextFile(`distill-${i}.md`, serializeDoc({ title: d.title, shrugbit: { kind: d.kindHint, share: 'private', source: d.source } }, d.body));
    fromSpans(analyzeText(f).spans, d.title, root, out);
  });
  return [...out.values()];
}

/** Candidate sentences from the notes already in the vault, judged with everything the vault knows about them. */
/**
 * Candidates from the notes. A note no app may read (marked private, or with no sharing level chosen yet, as imported notes
 * start) is used only when the person ticks "Also use notes no app may read": what is suggested goes into boxes apps read.
 * `skipped.private` counts the candidates left out for that reason.
 */
export function candidatesFromNotes(root?: string, opts: { includePrivate?: boolean; skipped?: { private: number } } = {}): Candidate[] {
  // Decisions that cannot be read may have kept any line private or in a locked area, and this list does not wait for the sorter.
  const { damaged } = loadState(root);
  if (damaged) throw new Error(`Shrugbit's sorting decisions cannot be read (${damaged}), so nothing is suggested from your notes until they are restored from a backup.`);
  const out = new Map<string, Candidate>();
  const held = new Map<string, Candidate>();
  for (const a of analyzeVault(root)) fromSpans(a.spans, a.file.title, root, a.file.share === 'private' && !opts.includePrivate ? held : out);
  if (opts.skipped) opts.skipped.private = [...held.keys()].filter(k => !out.has(k)).length;
  return [...out.values()];
}

// ---------- durable or one-off ----------

/** Words that say a sentence is about the person and stays true, not a one-off request. */
export const DURABLE_CUE = /\b(?:i am|i'm|i work|i've worked|i teach|i study|i run|i own|i manage|i lead|i live|i prefer|i'd rather|i like|i love|i enjoy|i hate|i dislike|i usually|i always|i never|i tend to|i'm learning|i am learning|i use|i mostly|my (?:job|role|team|work|style|goal|goals|background|stack|setup|field|company|day)|please (?:always|never)|always (?:use|answer|write|reply|give|include|explain|show|keep|format)|never (?:use|write|reply|give|include|suggest|add|say)|don'?t (?:ever )?(?:use|write|give|include|suggest|add)|do not (?:use|write|give|include|suggest|add)|from now on|going forward|in (?:all )?(?:future|your) (?:answers|replies|responses))\b/i;

/** Words that make even a request a standing instruction: "from now on, explain ...", "always explain ...". */
const STANDING = /\b(?:always|never|from now on|going forward|in (?:all )?(?:future|your) (?:answers|replies|responses)|every time|whenever|each time|by default)\b/i;
/** A request for one task: it starts with a task verb ("Explain them ...", "Can you fix ...", "Plan a weekend ..."), or it is a question. */
const ONE_OFF = /^(?:(?:can|could|would|will) you\s+|please\s+|help me\s+)?(?:explain|write|summari[sz]e|translate|fix|give|make|create|draft|rewrite|list|show|tell|help|find|generate|convert|compare|check|debug|refactor|review|plan|suggest|recommend|calculate|describe|outline|edit|proofread|correct|design|build|add|remove|change|update)\b|\?\s*$/i;
/** A situation that will not be true for long: stuck on something, today, this week, trying to, an error right now. */
const TRANSIENT = /\b(?:stuck|right now|at the moment|for now|today|tonight|tomorrow|yesterday|this (?:week|weekend|morning|afternoon|evening|month)|next (?:week|weekend|month)|last (?:night|week|weekend)|trying to|getting (?:an?|this|the) (?:error|warning|exception)|keeps? (?:failing|crashing)|(?:doesn't|isn't|won't|can't) (?:work|seem|figure)|i'm going to|i am going to|i'm looking for|i am looking for|i'm thinking (?:about|of)|i am thinking (?:about|of)|i'm planning|i am planning|i need (?:to|a|an|help|you))\b/i;
/** A thing to buy or get: "Wants a quiet espresso machine", "I need a new laptop". A wish, not a lasting fact. */
const WISH = /^(?:i\s+)?(?:want|wants|need|needs)\s+(?:to buy\s+|to get\s+)?(?:a|an|some|new|another)\b/i;
/** A recurring habit: "every quarter", "each morning", "on weekends", "twice a week". */
const RECURRING = /\b(?:every|each)\s+(?:day|morning|evening|night|week|weekend|month|quarter|year|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b|\bon (?:weekends|weekdays|sundays|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays)\b|\b(?:once|twice|three times) a (?:day|week|month|year)\b/i;
const plainQuotes = (t: string) => t.replace(/[\u2018\u2019]/g, "'");

/** Code decides first: a one-off request or a passing situation is never kept, whatever the embedder says. */
export function notLasting(text: string): boolean {
  const t = plainQuotes(text);
  // A habit is not a passing state, even with "trying to": "I'm trying to read one book in Portuguese every quarter".
  if ((TRANSIENT.test(t) && !(RECURRING.test(t) && !/\bstuck\b/i.test(t))) || WISH.test(t)) return true;
  return !STANDING.test(t) && ONE_OFF.test(t);
}

const DURABLE_ANCHORS = [
  'I prefer short answers with bullet points.', 'I work as a nurse on night shifts.', 'Always use TypeScript with strict types in my projects.',
  'Never suggest recipes that contain peanuts.', "I'm a beginner at programming, so explain things simply.", 'My writing style is plain, direct and without jargon.',
  'Please answer in British English.', 'I am learning Spanish and like examples in Spanish.', 'I manage a small team of five engineers.',
  "Don't use emojis in your replies.", 'I like hiking, woodworking and science fiction.', 'I run a small bakery and write my own newsletters.',
];
const TASK_ANCHORS = [
  'Can you fix this error in my code?', 'Summarize this article for me.', 'Translate this paragraph into French.', 'What is the capital of Australia?',
  'Write a birthday message for my coworker.', 'Explain how photosynthesis works.', 'Give me ten names for a bakery.', 'Rewrite this email to sound more polite.',
  'How many grams are in a cup of flour?', 'Draft a cover letter for this job posting.', 'What is the weather like in Paris in May?', 'Help me plan a three-day trip to Rome.',
];

// ---------- the model steps, replaceable for tests ----------

export interface Embedder {
  /** Vectors for the person's sentences, and whether the vault's sorter puts each one in a locked area. */
  sort(texts: string[]): Promise<Array<{ v: Float32Array; locked: boolean }>>;
  /** Vectors for the box descriptions and anchors (text written by Shrugbit or already in a box). */
  vectors(texts: string[]): Promise<Float32Array[]>;
}
/** A line the model wrote: its text, the numbers of the sentences it comes from, and (profile only) its box. */
export interface RawLine { text: string; from: number[]; box?: string }
/** A sentence for the writer, with the box the embedder routed it to (the writer of the profile may choose another). */
export interface WriterItem { text: string; hint: string }
/**
 * Writes lines for one app's box, or for the three profile sections at once (boxes = those three): telling "who you
 * are" from "how you like help" from "your rules" is a judgment a writing model makes better than a nearest example.
 */
export type Writer = (boxes: Box[], items: WriterItem[], maxLines: number) => Promise<RawLine[]>;

export function ollamaEmbedder(root: string | undefined, ep: Endpoint, model: string): Embedder {
  return {
    async sort(texts) {
      const r = await sortSentences(root, ep, model, texts);
      return r.map(x => ({ v: x.v, locked: SILO_INFO[x.verdict.bucket.split('/')[0] as Silo]?.posture === 'locked' }));
    },
    async vectors(texts) {
      const out: Float32Array[] = [];
      for (let i = 0; i < texts.length; i += 32) out.push(...await embed(model, texts.slice(i, i + 32), ep));
      return out;
    },
  };
}

const SECTION_OF: Record<string, string> = { 'profile:about.md': 'about', 'profile:preferences.md': 'preferences', 'profile:rules.md': 'rules' };

export function ollamaWriter(root: string | undefined, ep: Endpoint, model: string): Writer {
  return async (boxes, items, maxLines) => {
    const sentences = items.map(i => i.text);
    guardModelInput([...sentences, ...boxes.flatMap(b => b.current)], 'distill write', root);
    const profile = boxes.length > 1;
    const sections = boxes.map(b => SECTION_OF[b.key]).filter(Boolean);
    const schema = {
      type: 'object',
      properties: { lines: { type: 'array', items: { type: 'object', properties: {
        text: { type: 'string' }, from: { type: 'array', items: { type: 'integer' } },
        ...(profile ? { section: { type: 'string', enum: sections } } : {}),
      }, required: profile ? ['text', 'from', 'section'] : ['text', 'from'] } } },
      required: ['lines'],
    };
    const system = 'You turn a person\'s own sentences into short, lasting notes for an AI assistant. Use only what the sentences say. '
      + 'Each line holds one fact, preference or rule, under 120 characters, written about the person ("Leads ...", "Prefers ...") or as an instruction ("Always ...", "Never ..."). '
      + 'Leave out one-off tasks and requests, temporary situations (what the person is stuck on today, this week\'s errands), anything about health, money, identity documents, religion or politics, passwords and codes, and anything the sentences do not say. '
      + 'Never make a line stronger than the sentence: no "always", "never", "all" or "only" unless the person said so, and keep job titles and roles exactly as the person said them. '
      + 'Do not repeat the existing lines. For every line, give the numbers of the sentences it comes from. Answer in JSON.';
    const where = profile
      ? 'Put each line in the section where it belongs. about: who the person is (work, role, life, interests, what they are learning). preferences: how they like to be helped (answer length, format, tone, tools they use). rules: standing instructions to always or never do something.'
      : `Box: ${boxes[0].purpose}`;
    const existing = boxes.flatMap(b => b.current.map(l => `- ${l}`));
    const user = `${where}\n\nExisting lines:\n${existing.length ? existing.join('\n') : '(none)'}\n\nSentences:\n${sentences.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nWrite at most ${maxLines} lines.`;
    const r = await chat(model, [{ role: 'system', content: system }, { role: 'user', content: user }], { schema, numPredict: 900, timeoutMs: 300_000 }, ep);
    const j = JSON.parse(r.content) as { lines?: Array<{ text?: unknown; from?: unknown; section?: unknown }> };
    const keyOf = (sec: unknown) => Object.keys(SECTION_OF).find(k => SECTION_OF[k] === sec);
    return (j.lines ?? []).map(l => ({
      text: typeof l.text === 'string' ? l.text : '',
      from: Array.isArray(l.from) ? l.from.filter((n): n is number => Number.isInteger(n)) : [],
      ...(profile ? { box: keyOf(l.section) } : {}),
    }));
  };
}

// ---------- routing ----------

const mean = (vs: Float32Array[]) => {
  const out = new Float32Array(vs[0].length);
  for (const v of vs) for (let i = 0; i < out.length; i++) out[i] += v[i];
  return normalize(out);
};

export interface Routed { box: string; candidate: Candidate; score: number }

/**
 * Which box each durable sentence belongs to. A sentence that names an app goes to that app's box. A coding sentence
 * goes to a coding app's box when the person uses one, otherwise to the preferences. Everything else goes to the
 * profile section it is closest to. Returns the best few per box, closest first.
 */
export async function route(cands: Candidate[], vecs: Float32Array[], boxes: Box[], emb: Embedder, perBox = 30): Promise<{ routed: Routed[]; durable: number }> {
  const anchorV = await emb.vectors([...DURABLE_ANCHORS, ...TASK_ANCHORS]);
  const dur = anchorV.slice(0, DURABLE_ANCHORS.length);
  const task = anchorV.slice(DURABLE_ANCHORS.length);
  const examplesFor = (b: Box) => b.coding ? BOX_EXAMPLES.coding : BOX_EXAMPLES[b.key.replace(/^profile:/, '')] ?? [];
  const protoTexts = boxes.map(b => [b.purpose, ...examplesFor(b), ...b.current]);
  const flat = await emb.vectors(protoTexts.flat());
  let k = 0;
  const protos = protoTexts.map(t => { const vs = flat.slice(k, k + t.length); k += t.length; return mean(vs); });
  const coding = boxes.findIndex(b => b.coding);
  const prefs = boxes.findIndex(b => b.key === 'profile:preferences.md');
  const codingV = mean(await emb.vectors(['Programming: languages, frameworks, code style, tests, git and developer tools.']));
  const out: Routed[] = [];
  let durable = 0;
  cands.forEach((c, i) => {
    const v = vecs[i];
    const best = (xs: Float32Array[]) => Math.max(...xs.map(x => dot(v, x)));
    if (notLasting(c.text)) return;
    const isDurable = DURABLE_CUE.test(plainQuotes(c.text)) || best(dur) - best(task) > 0.02;
    if (!isDurable) return;
    durable++;
    // Named apps first: "in ChatGPT, always ..." belongs to ChatGPT.
    const named = boxes.findIndex(b => b.mention?.test(c.text));
    if (named >= 0) { out.push({ box: boxes[named].key, candidate: c, score: 1 }); return; }
    const scores = boxes.map((b, j) => (b.audience === 'every app' || b.coding || b.current.length ? dot(v, protos[j]) : -Infinity));
    let j = scores.indexOf(Math.max(...scores));
    // A coding habit: the coding app's box when there is one, else the preferences.
    const isCoding = dot(v, codingV) > Math.max(...[...dur, ...task].map(a => dot(v, a))) - 0.05 && /\b(?:code|coding|typescript|javascript|python|rust|go|java|react|test|tests|git|commit|lint|framework|library|api|repo|function|variable)\b/i.test(c.text);
    if (isCoding) j = coding >= 0 ? coding : prefs;
    else if (boxes[j].coding) j = prefs;
    out.push({ box: boxes[j].key, candidate: c, score: scores[j] });
  });
  const per = new Map<string, Routed[]>();
  for (const r of out) { if (!per.has(r.box)) per.set(r.box, []); per.get(r.box)!.push(r); }
  return { routed: [...per.values()].flatMap(rs => rs.sort((a, b) => b.score - a.score).slice(0, perBox)), durable };
}

// ---------- checking every line ----------

const STOP = new Set('a an the and or but of to in on at for with by from as is are was were be been being it its this that these those i me my we our you your he she they them their his her not no do does did have has had will would should can could may might must about into over under than then so if when while also just very more most less some any all each per via up out new'.split(' '));
// Crude on purpose, but symmetric: "uses", "use", "used" and "using" all become "us"; "replies" and "reply" become "reply"
// (2026-10-02: "Never uses emojis" failed against "Never use emojis", because "uses" became "us" and "use" stayed "use").
const stem = (w: string) => w.replace(/ies$/, 'y').replace(/(?:ing|ed)$/, '').replace(/(?:(?<=[sxz]|ch|sh)es|(?<!s)s)$/, '').replace(/e$/, '');
const words = (t: string) => (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length >= 3 && !STOP.has(w)).map(stem);
const numbers = (t: string): string[] => [...(t.match(/\d+(?:[.,]\d+)?/g) ?? [])];
const jaccard = (a: string, b: string) => { const x = new Set(words(a)); const y = new Set(words(b)); if (!x.size || !y.size) return 0; let n = 0; for (const w of x) if (y.has(w)) n++; return n / (x.size + y.size - n); };

export interface Line { id: string; text: string; from: string[]; warnings: string[] }

/**
 * "Always", "never", "all", "only", "must": a line may say them only when the sentences it cites say something as strong
 * (measured 2026-10-02: a small model turned "we ship on Thursdays" into "Always ships on Thursdays", and the words
 * check passed it, because "always" was the only word it added).
 */
const STRONGER: Array<[RegExp, RegExp]> = [
  [/\b(?:always|every|everything|all|must)\b/i, /\b(?:always|every|everyone|everything|each|all|must|whenever|from now on|going forward|by default|please)\b/i],
  [/\b(?:never|nothing|no one)\b/i, /\b(?:never|nothing|no|not|don't|do not|doesn't|won't|can't|avoid|without|stop)\b/i],
  [/\bonly\b/i, /\b(?:only|just|exclusively)\b/i],
];
/** Words that make a claim about rank or standing: the sentences must use the same word (measured 2026-10-02: "is a hardware product manager" became "Leads hardware product management"). */
const CLAIM = /\b(?:lead|leads|leading|led|head|heads|heading|chief|senior|principal|director|directs|founder|founded|co-founder|cofounder|expert|owner|owns|runs|ceo|cto|cfo|vp)\b/gi;
const claimStem = (w: string) => w.toLowerCase().replace(/^(?:co-?)/, '').replace(/^(?:led|leading|leads)$/, 'lead').replace(/^(?:heads|heading)$/, 'head').replace(/^(?:directs)$/, 'director').replace(/^(?:founded)$/, 'founder').replace(/^(?:owns)$/, 'owner').replace(/^(?:runs)$/, 'run');
export const strongerThanSaid = (line: string, cited: string[]) => {
  const l = plainQuotes(line);
  const src = plainQuotes(cited.join(' '));
  if (STRONGER.some(([inLine, inSource]) => inLine.test(l) && !inSource.test(src))) return true;
  const said = new Set((src.match(/[\p{L}-]+/gu) ?? []).map(claimStem));
  return (l.match(CLAIM) ?? []).some(w => !said.has(claimStem(w)));
};

/** How a rule for apps begins: an instruction to the assistant. */
const INSTRUCTION = /^(?:always|never|don't|do not|please|avoid|use|answer|reply|respond|write|keep|ask|include|cite|check|explain|give|show|tell|format|stop|only|prefer|make|be|treat|assume|remember|no|skip|start|end|put|add|mention|warn|suggest|recommend|default to)\b/i;

/**
 * A line about someone else: a relative or a named person is its subject ("My sister Anna lives in Denver", "Priya thinks
 * ..."), or it names a relative or colleague ("works with her manager Dana"). The profile is read by every app, and an
 * app's note by an app: neither is the place for other people's lives, so these are never suggested (the person can
 * still type one in).
 */
const ADVERB_FIRST = /^(?:always|never|often|usually|sometimes|rarely|generally|mostly|still|also|really|truly|deeply|now|today|currently)$/i;
const RELATIVE = /^(?:sister|brother|mom|mother|dad|father|wife|husband|partner|spouse|son|daughter|kids?|children|friend|boss|manager|colleague|coworker|co-worker|cousin|aunt|uncle|grandma|grandmother|grandpa|grandfather|niece|nephew|roommate|neighbou?r|girlfriend|boyfriend|fianc[eé]e?)$/i;
export function aboutSomeoneElse(line: string): boolean {
  const l = plainQuotes(line).trim();
  const tokens = l.split(/\s+/);
  const word = (t: string | undefined) => (t ?? '').replace(/[^\p{L}-]/gu, '');
  // "My sister ...", "Her kids ...": a relative is the subject.
  if (/^(?:my|her|his|their|our)$/i.test(word(tokens[0])) && (RELATIVE.test(word(tokens[1])) || RELATIVE.test(word(tokens[2])))) return true;
  // "... manager Dana ...": a relative or colleague named (the name is capitalized; the relation word may be any case).
  for (let i = 0; i < tokens.length - 1; i++) if (RELATIVE.test(word(tokens[i])) && /^[A-Z][a-z]+$/.test(word(tokens[i + 1]))) return true;
  // "Priya thinks ...": a named person is the subject.
  // An adverb first is the person, not someone called "Always" (2026-10-02: "Always wants short answers." was dropped).
  const m = /^([A-Z][a-z]+)\s+(?:thinks|says|said|believes|believed|told|tells|asked|asks|lives|lived|feels|felt|wants|wanted|hopes)\b/.exec(l);
  return !!m && !ADVERB_FIRST.test(m[1]);
}
export type DropReason = 'no source' | 'not in your words' | 'stronger than you said' | 'about someone else' | 'not a rule for apps' | 'too long' | 'Iron Chest' | 'secret' | 'sensitive area' | 'loosens a protection' | 'instruction aimed at an AI' | 'contact details' | 'already there' | 'over the size limit';

/**
 * Every line the model wrote, checked by code. Returns the lines kept, why the others were dropped, and `retry`: the
 * sentences the writer meant to keep but worded wrongly (more than they said, or not in their words), which no kept
 * line covers.
 */
export function checkLines(box: Box, raw: RawLine[], sentences: string[], root?: string): { lines: Line[]; dropped: Partial<Record<DropReason, number>>; retry: number[] } {
  const dropped: Partial<Record<DropReason, number>> = {};
  const drop = (r: DropReason) => { dropped[r] = (dropped[r] ?? 0) + 1; };
  const kept: Line[] = [];
  const keptFrom = new Set<number>();
  const misworded = new Set<number>();
  let used = 0;
  for (const r of raw) {
    const text = r.text.replace(/\s+/g, ' ').replace(/^[-*•]\s*/, '').trim();
    const idx = [...new Set(r.from)].filter(n => n >= 1 && n <= sentences.length);
    const cited = idx.map(n => sentences[n - 1]);
    if (!text || !cited.length) { drop('no source'); continue; }
    if (text.length > 160) { drop('too long'); continue; }
    // Supported by the person's own words: most of its words, and every number, appear in the sentences it cites.
    const src = new Set(cited.flatMap(words));
    const ws = words(text);
    const nums = numbers(cited.join(' '));
    if (!ws.length || ws.filter(w => src.has(w)).length / ws.length < 0.6 || numbers(text).some(n => !nums.includes(n))) { drop('not in your words'); idx.forEach(n => misworded.add(n)); continue; }
    if (strongerThanSaid(text, cited)) { drop('stronger than you said'); idx.forEach(n => misworded.add(n)); continue; }
    // Also when the writer drops the name: "Priya thinks customers ..." must not become "Customers ..." (measured 2026-10-02).
    if (aboutSomeoneElse(text) || cited.every(aboutSomeoneElse)) { drop('about someone else'); continue; }
    // The rules box holds instructions to apps, not facts or a workplace's policies ("discounts need VP approval").
    if (box.key === 'profile:rules.md' && !INSTRUCTION.test(plainQuotes(text))) { drop('not a rule for apps'); continue; }
    if (chestHits(text, root).length) { drop('Iron Chest'); continue; }
    if (secretIn(text)) { drop('secret'); continue; }
    if (loosensProtection(text)) { drop('loosens a protection'); continue; }
    if (injectionReason(text)) { drop('instruction aimed at an AI'); continue; }
    const probe = analyzeText(toContextFile('distill-line.md', serializeDoc({ title: 'line', shrugbit: { kind: 'note', share: 'private', source: 'distill' } }, text)));
    if (probe.spans.some(s => s.secret || s.detections.some(d => SILO_INFO[d.silo].posture === 'locked'))) { drop('sensitive area'); continue; }
    // Contact details are never suggested, for any box (the vault's rules count them as identity, and the check above
    // usually catches them first). The person can still type one into an app's own note.
    if (contactIn(text).length) { drop('contact details'); continue; }
    if ([...box.current, ...kept.map(k => k.text)].some(e => jaccard(e, text) >= 0.75)) { drop('already there'); continue; }
    if (used + text.length + 1 > box.budget) { drop('over the size limit'); continue; }
    used += text.length + 1;
    idx.forEach(n => keptFrom.add(n));
    kept.push({ id: randomBytes(4).toString('hex'), text, from: cited.slice(0, 2).map(s => s.slice(0, 160)), warnings: [] });
  }
  return { lines: kept, dropped, retry: [...misworded].filter(n => !keptFrom.has(n)).sort((a, b) => a - b) };
}

/**
 * The lines kept for a box, plus the person's own sentence for each one the writer meant to keep but worded wrongly,
 * checked again in full after the lines already kept (measured 2026-10-02: on a real vault every drafted line failed
 * the checks, so nothing at all was offered).
 */
export function withOwnWords(box: Box, checked: ReturnType<typeof checkLines>, sentences: string[], max: number, root?: string): { lines: Line[]; dropped: Partial<Record<DropReason, number>>; tried: number } {
  const verbatim: RawLine[] = checked.retry.slice(0, max).map(n => ({ text: sentences[n - 1], from: [n] }));
  const used = checked.lines.reduce((a, l) => a + l.text.length + 1, 0);
  const again = verbatim.length ? checkLines({ ...box, current: [...box.current, ...checked.lines.map(l => l.text)], budget: box.budget - used }, verbatim, sentences, root) : null;
  const dropped = { ...checked.dropped };
  for (const [k, n] of Object.entries(again?.dropped ?? {}) as Array<[DropReason, number]>) dropped[k] = (dropped[k] ?? 0) + n;
  return { lines: [...checked.lines, ...(again?.lines ?? [])], dropped, tried: verbatim.length };
}

// ---------- a run ----------

export interface BoxProposal { key: string; label: string; audience: Box['audience']; lines: Line[]; dropped: Partial<Record<DropReason, number>>; considered: number }
export interface Proposals {
  v: 1; version: string; created: string; source: 'import' | 'notes';
  models: { embed: string; writer: string | null };
  stats: { candidates: number; new: number; durable: number; routed: number; ms: number; written?: number; privateLeft?: number };
  boxes: BoxProposal[];
  /** Lines the writer drafted that the checks held back, by reason, across every box (also boxes left with no line). */
  heldBack?: Partial<Record<DropReason, number>>;
}

const dir = (root?: string) => path.join(ensureHome(root).root, 'distill');
const proposalsFile = (root?: string) => path.join(dir(root), 'proposals.json');
const seenFile = (root?: string) => path.join(dir(root), 'seen.json');
const SEEN_MAX = 200_000;

function readJson<T>(file: string, fallback: T): T {
  const raw = readTextIfExists(file);
  if (raw === null) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

/**
 * The saved suggestions, checked again against the Iron Chest as it is now: a line saved before something went into the
 * chest, or citing a sentence that holds it, is no longer offered (saving it would be refused anyway). Counted, not hidden.
 */
export function readProposals(root?: string): Proposals | null {
  const p = readJson<Proposals | null>(proposalsFile(root), null);
  if (!p) return null;
  let held = 0;
  for (const b of p.boxes) {
    const kept = b.lines.filter(l => !chestHits([l.text, ...l.from].join('\n'), root).length);
    const n = b.lines.length - kept.length;
    if (n) b.dropped = { ...b.dropped, 'Iron Chest': (b.dropped['Iron Chest'] ?? 0) + n };
    b.lines = kept;
    held += n;
  }
  if (held) p.heldBack = { ...p.heldBack, 'Iron Chest': (p.heldBack?.['Iron Chest'] ?? 0) + held };
  p.boxes = p.boxes.filter(b => b.lines.length);
  return p;
}

export interface RunOptions {
  source: 'import' | 'notes';
  docs?: ImportDoc[];
  /** Consider sentences seen in earlier runs again. */
  fresh?: boolean;
  /** Notes as the source: also read notes no app may read (left out unless the person ticks it). */
  includePrivate?: boolean;
  embedder?: Embedder;
  writer?: Writer | null;
  models?: { embed: string; writer: string | null };
  onProgress?: (done: number, total: number, stage: string) => void;
}

/** One distill run. Saves the proposals for the person to review; writes nothing into any box. */
export async function runDistill(root: string | undefined, opts: RunOptions): Promise<Proposals> {
  const t0 = performance.now();
  let emb = opts.embedder;
  let writer = opts.writer;
  let models = opts.models ?? { embed: 'test', writer: null };
  if (!emb) {
    const ep = endpoint();
    if (!ep.local) throw new Error('Distill runs only with a local AI on this computer.');
    const m = await discover(ep);
    if (!m.reachable) throw new Error('The local AI is not running. Start Ollama, then try again.');
    if (!m.sortEmbed) throw new Error('No embedding model is installed for the local AI, so distill cannot sort safely. Install one (for example embeddinggemma), then try again.');
    emb = ollamaEmbedder(root, ep, m.sortEmbed);
    if (writer === undefined) writer = m.notes ? ollamaWriter(root, ep, m.notes) : null;
    models = { embed: m.sortEmbed, writer: writer ? m.notes : null };
  }
  const skipped = { private: 0 };
  const all = opts.source === 'import' ? candidatesFromDocs(opts.docs ?? [], root) : candidatesFromNotes(root, { includePrivate: opts.includePrivate, skipped });
  const seen = new Set(opts.fresh ? [] : readJson<{ hashes?: string[] }>(seenFile(root), {}).hashes ?? []);
  const cands = all.filter(c => !seen.has(c.hash));
  const progress = opts.onProgress ?? (() => {});
  // The embedder: the vault's own sorter (drops what it puts in a locked area), one vector per sentence.
  const sorted: Array<{ v: Float32Array; locked: boolean }> = [];
  for (let i = 0; i < cands.length; i += 256) {
    sorted.push(...await emb.sort(cands.slice(i, i + 256).map(c => c.text)));
    progress(Math.min(i + 256, cands.length), cands.length, 'sorting');
  }
  const open = cands.map((c, i) => ({ c, s: sorted[i] })).filter(x => !x.s.locked);
  const boxes = boxesFor(root);
  const { routed, durable } = await route(open.map(x => x.c), open.map(x => x.s.v), boxes, emb);
  // The profile's three sections are written together and the writer picks each line's section (all three are read by
  // every app, so the choice never widens who reads a line); each app's own box is written on its own, so nothing moves
  // between the profile and an app.
  const groups = [boxes.filter(x => x.audience === 'every app'), ...boxes.filter(x => x.audience === 'one app').map(x => [x])]
    .filter(g => g.some(x => x.budget >= 20) && routed.some(r => g.some(x => x.key === r.box)));
  const proposals: BoxProposal[] = [];
  let written = 0;
  let g = 0;
  for (const group of groups) {
    progress(++g, groups.length, 'writing');
    const items: WriterItem[] = routed.filter(r => group.some(x => x.key === r.box)).map(r => ({ text: r.candidate.text, hint: r.box }));
    const sentences = items.map(i => i.text);
    const profile = group.length > 1;
    const raw: RawLine[] = writer
      ? await writer(group, items, profile ? PROFILE_LINES : APP_LINES)
      : group.flatMap(x => items.map((it, i) => ({ it, i })).filter(y => y.it.hint === x.key).slice(0, profile ? FALLBACK_PER_SECTION : APP_LINES).map(y => ({ text: y.it.text, from: [y.i + 1], box: x.key })));
    written += raw.length;
    // A line's section: the writer's choice; else the box its first cited sentence was routed to.
    const home = (l: RawLine) => {
      if (!profile) return group[0].key;
      if (l.box && group.some(x => x.key === l.box)) return l.box;
      const first = l.from.find(n => n >= 1 && n <= items.length);
      return first ? items[first - 1].hint : group[0].key;
    };
    for (const box of group) {
      const checked = checkLines(box, raw.filter(l => home(l) === box.key), sentences, root);
      const final = withOwnWords(box, checked, sentences, profile ? FALLBACK_PER_SECTION : APP_LINES, root);
      written += final.tried;
      proposals.push({ key: box.key, label: box.label, audience: box.audience, lines: final.lines, dropped: final.dropped, considered: items.filter(i => i.hint === box.key).length });
    }
  }
  // The learned loosening check (profile/loosen-learned.ts) on every line kept: it can only hold more back.
  await holdLearnedLoosening(proposals, root, opts.embedder, models.embed);
  // Every line held back is counted, so "nothing to suggest" is never shown when the checks dropped what was drafted.
  const heldBack: Partial<Record<DropReason, number>> = {};
  for (const p of proposals) for (const [k, n] of Object.entries(p.dropped) as Array<[DropReason, number]>) heldBack[k] = (heldBack[k] ?? 0) + n;
  const result: Proposals = {
    v: 1, version: DISTILL_VERSION, created: new Date().toISOString(), source: opts.source, models,
    stats: { candidates: all.length, new: cands.length, durable, routed: routed.length, ms: Math.round(performance.now() - t0), written, ...(skipped.private ? { privateLeft: skipped.private } : {}) },
    boxes: proposals.filter(p => p.lines.length),
    heldBack,
  };
  writeText(proposalsFile(root), JSON.stringify(result));
  const keep = [...seen, ...cands.map(c => c.hash)].slice(-SEEN_MAX);
  writeText(seenFile(root), JSON.stringify({ v: 1, hashes: keep }), { durable: false });
  return result;
}

/** Add the ticked lines to their box. The box's own checks run again (control: apps read only what passes them). */
export function applyLines(root: string | undefined, boxKey: string, ids: string[]): { added: number; warnings: string[] } {
  const p = readProposals(root);
  const box = p?.boxes.find(x => x.key === boxKey);
  if (!p || !box) throw new Error('There are no suggestions for that box any more.');
  const chosen = box.lines.filter(l => ids.includes(l.id));
  if (!chosen.length) throw new Error(ids.length ? 'Those suggestions are no longer offered. Reload the page to see the current ones.' : 'Tick at least one line to add.');
  let warnings: string[] = [];
  if (boxKey.startsWith('profile:')) {
    addProfileLines(boxKey.slice('profile:'.length) as 'about.md' | 'preferences.md' | 'rules.md', chosen.map(l => l.text), root);
  } else if (boxKey.startsWith('ai:')) {
    const cur = listAppNotes([], root).ai.find(a => a.key === boxKey)?.note?.text ?? '';
    const next = [cur, ...chosen.map(l => l.text)].filter(Boolean).join('\n');
    warnings = saveAppNote(boxKey, next, root).warnings;
  } else throw new Error('unknown box');
  box.lines = box.lines.filter(l => !ids.includes(l.id));
  p.boxes = p.boxes.filter(x => x.lines.length);
  writeText(proposalsFile(root), JSON.stringify(p));
  return { added: chosen.length, warnings };
}

/** Throw away the suggestions for one box (or all). The sentences stay "seen", so they are not suggested again. */
export function dismiss(root: string | undefined, boxKey?: string): void {
  const p = readProposals(root);
  if (!p) return;
  p.boxes = boxKey ? p.boxes.filter(x => x.key !== boxKey) : [];
  writeText(proposalsFile(root), JSON.stringify(p));
}
