/**
 * Helper: a language model on this computer is asked one question about a sentence that waits for the
 * person's tap: does the tag sorter's own first guess fit it, and which words of the sentence show that? The guess is kept as a
 * suggestion only when the model says yes and the words it points at are in the sentence. Only when it says no is the same question
 * asked about the sorter's second guess. An agreement is kept only when the same model, asked what the sentence
 * mentions, lists that tag and nothing else. The Review page then shows the kept
 * guess pre-selected; nothing else changes.
 *
 * What it guarantees:
 * - Behind its own switch. With no saved choice it is on only while a supported model (qwen3:14b, else qwen3:8b) is already installed
 * on the model server on this computer (a server elsewhere never counts; SHRUGBIT_HELPER_DEFAULT=off turns that default off). A
 * saved off stays off; a damaged, linked or unreadable switch file is off (fail closed). While it is off no model is called,
 * nothing is stored, and stored agreement is not read. Nothing is downloaded by itself.
 * - It only offers. Nothing here is read by the code that decides what an app receives (sentinel/analyze.ts, sentinel/policy.ts): a
 * sentence with a stored agreement still waits, and reaches an app only through the person's own answer on the Review page. Every
 * rule of that page (a locked or sensitive area, a note that touches one, a close call) is checked after and can only remove it.
 * - It looks only at a sentence a caretaker could sort (caretaker.ts): never an Iron Chest value or a secret, never a private note,
 * never a line read as an instruction to an AI, never a locked or closed area, never a line the person already decided; and only one
 * whose first guess is one of the person's own everyday tags (a made tag, not in a locked area).
 * - A model on this computer is given the person's own everyday tags (name, description, up to four of the examples they wrote), the
 * note's title and the sentence before and after in the same note, each only if it passes the same checks, and the sorter's guess to
 * check. Nothing else. No line of a private note, line kept private, secret, Iron Chest value, quarantined line or instruction is ever
 * an example, and a title cut from one is not sent.
 * - The model runs through the model server on this computer, never through a proxy (understand/direct.ts). A server elsewhere is used
 * only under the existing rule (SHRUGBIT_REMOTE_MODEL_OK=1, never for private notes) and is given only the waiting sentence, the tag
 * names and checked descriptions: never the examples (the sorter's rule), the title or the neighbours. A model that forwards to a cloud
 * service is never used.
 * - Every question is checked again before it is asked and before anything is kept (both switches, the vault, the sentence itself). The model is
 * one the person names or a supported one already installed; Shrugbit downloads a model only when the person says yes
 * (shrugbit models install), never by itself.
 * - What is kept for an agreement: the tag, the model's name, the time, and a keyed code of the sentence's words (not the words). It
 * stops counting when the words, the person's tags or the sorter's first guess change (a second guess also when it leaves the sorter's
 * three best). No agreement, an empty or unreadable answer,
 * a timeout: nothing is kept.
 * - A sentence that waits because the area sorter was unsure of its filing is asked about too, on its own card, only when every guess
 * the area sorter stored for it is an everyday area (caretaker.ts everydayUnsure: no locked area among its nearest guesses, none
 * from the reading with the sentences before it or from the follow-on rule, none it was filed in before), no locked-area tag is
 * among the tag sorter's guesses, and the model server is on this computer; only for one of the person's everyday tags, whatever
 * the locked-areas switch says. The agreement gate and the two-topic guard are the same. Such a card is marked (`unsure`), is
 * still only a card (the sentence waits for the person's own tap), and a standing rule approves one only on the strength of the
 * person's own answers to cards of this kind, counted apart (helper-rule.ts). Only the sorter's first guess is asked about for
 * such a sentence. This part is ON unless SHRUGBIT_HELPER_UNSURE=off (or 0) is set: a card only offers, and the person taps.
 * - Every run is written to the decisions log as counts (how many sentences it looked at, how many it offered), never the words.
 */
import fs from 'node:fs';
import path from 'node:path';
import { homePaths, writePrivate } from '../home.js';
import { physicalPath, readTextIfExists, vaultStatus, writeText } from '../secure/vault-fs.js';
import { SILOS, SILO_INFO, type Silo } from '../context/silo.js';
import { listTags, tagsVersion, type Tag } from '../context/tags.js';
import { appendChained, readChain, withFileLock } from '../sentinel/chain.js';
import { appendDecisionRecord, sentinelPaths } from '../sentinel/state.js';
import type { SpanView } from '../sentinel/analyze.js';
import { ruleSilos } from '../context/silo.js';
import { chestHits } from '../chest/chest.js';
import { secretIn } from '../profile/privacy.js';
import { vaultCode } from '../secure/vault-secret.js';
import { chat, cloudRefusal, cloudTag, discover, endpoint, mayProcess, serverRun, yieldToInteractive, type Endpoint } from '../understand/ollama.js';
import { GRANTABLE, type Grant } from './grants.js';
import { everydayUnsure, sortableWithContext } from './caretaker.js';
import { injectionReason } from '../sentinel/detect.js';
import { snapshotVault } from '../understand/retrieve.js';
import type { FileAnalysis } from '../sentinel/analyze.js';

/** The words next to the switch. */
export const HELPER_LABEL = 'Helper (experimental): a language model on this computer checks the sorter\'s first guess for a sentence that waits, and its second guess only if the first is turned down; a guess is suggested only when the model agrees and points at the words that show it; on when a supported model is already on this computer, unless you turn it off';
export const HELPER_NOTE = 'It only suggests. Nothing reaches an app until you approve it, and a wrong suggestion you approve without reading files that sentence under the wrong tag. The model you name reads the waiting sentences it is allowed to see; choosing it, and keeping it private, is yours to see to.';
/** The reason shown with a suggestion that came this way. */
export const helperReason = (tagName: string, second = false): string => (second ? `Your helper model chose the sorter's second guess: ${tagName}.` : `Your helper model and the sorter agree: ${tagName}.`);

const SWITCH = 'helper.json';
/** The standing rules' file (helper-rule.ts), named here so turning the helper off can end them. */
const RULE_SWITCH = 'helper-rule.json';
const MODEL = 'helper-model.json';
const STORE = 'helper-suggestions.json';
/** The most agreements kept; the oldest leave first. */
export const MAX_STORED = 5000;
export const HELPER_LOG_TYPE = 'helper';
export const HELPER_FORGET_TYPE = 'helper-forget';

const at = (root: string | undefined, f: string) => path.join(homePaths(root).root, f);
const isLink = (f: string): boolean => {
  try { const st = fs.lstatSync(f); return st.isSymbolicLink() || st.nlink > 1; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
};
/** The only content that reads as on: exactly what setHelper(true) writes. */
const ON = /^\{"on":true,"at":"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z"\}\n$/;
/** A saved off, as setHelper(false) or a restore writes it. */
const OFF = /^\{"on":false,"at":"[^"]{1,40}"\}\n?$/;

/** Whether the setting file in this folder says on: a real file (no link) holding exactly what Shrugbit writes. Anything else, an error included, is off. */
export function helperOnIn(dir: string): boolean {
  try {
    const f = path.join(dir, SWITCH);
    if (isLink(f) || isLink(physicalPath(f))) return false;
    const raw = readTextIfExists(f);
    return raw !== null && ON.test(raw);
  } catch { return false; }
}
/** The models the helper turns itself on for when the person has not chosen, best first. */
export const HELPER_DEFAULT_MODELS = ['qwen3:14b', 'qwen3:8b'] as const;
/** What the model server on this computer last said it holds, by its address. Only a local server's list is ever kept. */
const installedHere = new Map<string, string[]>();
let lastLook = 0;
/** For tests: what a local server at this address holds (null forgets it). */
export function noteInstalledModels(url: string, models: string[] | null): void {
  if (models === null) installedHere.delete(url); else installedHere.set(url, [...models]);
}
/**
 * Whether the default may turn the helper on: SHRUGBIT_HELPER_DEFAULT unset or exactly "on". Any other value ("off", "OFF", "0", "no",
 * a typo) is off: a value Shrugbit does not recognise never turns it on.
 */
const defaultAllowed = (env: NodeJS.ProcessEnv): boolean => env.SHRUGBIT_HELPER_DEFAULT === undefined || env.SHRUGBIT_HELPER_DEFAULT === 'on';
/** The supported model already installed on this computer's model server, or null. Never a server elsewhere; never when turned off by SHRUGBIT_HELPER_DEFAULT (any value but "on"). */
export function helperDefaultModel(env: NodeJS.ProcessEnv = process.env): string | null {
  try {
    if (!defaultAllowed(env)) return null;
    const ep = endpoint(env);
    if (!ep.local) return null;
    const have = installedHere.get(ep.url) ?? [];
    return HELPER_DEFAULT_MODELS.find(m => have.includes(m)) ?? null;
  } catch { return null; }
}
/** Asks the model server on this computer which models it holds (a list request only; nothing is downloaded). At most once a minute unless forced. */
export async function refreshHelperDefault(env: NodeJS.ProcessEnv = process.env, force = false): Promise<string | null> {
  try {
    if (!defaultAllowed(env)) return null;
    const ep = endpoint(env);
    if (!ep.local) return null;
    if (!force && Date.now() - lastLook < 60_000 && installedHere.has(ep.url)) return helperDefaultModel(env);
    lastLook = Date.now();
    const m = await discover(ep, env);
    if (m.reachable) installedHere.set(ep.url, m.installed.filter(x => typeof x === 'string')); else installedHere.delete(ep.url);
  } catch { /* the default stays as it was: off unless a list was seen */ }
  return helperDefaultModel(env);
}
/** The saved choice: on, off, none saved, or damaged (unreadable, a link, anything Shrugbit did not write). */
export function helperChoice(root?: string): 'on' | 'off' | 'unset' | 'damaged' {
  try {
    const f = at(root, SWITCH);
    if (isLink(f) || isLink(physicalPath(f))) return 'damaged';
    const raw = readTextIfExists(f);
    if (raw === null) return 'unset';
    return ON.test(raw) ? 'on' : OFF.test(raw) ? 'off' : 'damaged';
  } catch { return 'damaged'; }
}
/** Whether the helper is on: the person's saved on, or no saved choice and a supported model already on this computer. False on any error. */
export function helperOn(root?: string, env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    const c = helperChoice(root);
    return c === 'on' || (c === 'unset' && helperDefaultModel(env) !== null);
  } catch { return false; }
}
/** Saves the person's choice. Anything not exactly true is off. */
export function setHelper(on: boolean, root?: string): void {
  // The off is saved first, so a locked-areas switch file that cannot be read never keeps the helper on.
  writePrivate(at(root, SWITCH), `${JSON.stringify({ on: on === true, at: new Date().toISOString() })}\n`);
  // Turning the helper off ends the locked-areas switch too: turning it on again starts narrow. A file that cannot be read or replaced
  // already reads as off (helperLockedOn), and the helper itself is off now.
  if (on !== true) { try { if (readTextIfExists(at(root, LOCKED_SWITCH)) !== null) setHelperLocked(false, root); } catch { /* off either way */ } }
  // And every standing rule (helper-rule.ts): the grants are removed, so turning the helper on again starts with none. The list of what
  // a rule approved stays, so each can still be taken back. A file that cannot be read is replaced by one that grants nothing; while
  // the helper is off no grant counts anyway.
  if (on !== true) {
    try {
      const f = at(root, RULE_SWITCH);
      const raw = isLink(f) ? '' : readTextIfExists(f);
      if (raw !== null) {
        let kept: { recent?: unknown; never?: unknown; cal?: unknown; calU?: unknown } = {};
        try { kept = JSON.parse(raw) as typeof kept; } catch { kept = {}; }
        writePrivate(f, `${JSON.stringify({ v: 1, grants: {}, recent: Array.isArray(kept?.recent) ? kept.recent : [], never: Array.isArray(kept?.never) ? kept.never : [], ...(Array.isArray(kept?.cal) ? { cal: kept.cal } : {}), ...(Array.isArray(kept?.calU) ? { calU: kept.calU } : {}) })}\n`);
      }
    } catch { /* off either way */ }
  }
}

const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;
/** The model the person named: SHRUGBIT_HELPER_MODEL, else the saved name. Null when none is named or the name cannot be read. */
export function helperModel(root?: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = env.SHRUGBIT_HELPER_MODEL?.trim();
  if (fromEnv) return MODEL_NAME.test(fromEnv) ? fromEnv : null;
  try {
    const raw = readTextIfExists(at(root, MODEL));
    if (raw === null) return helperDefaultModel(env);
    const v = JSON.parse(raw) as { model?: unknown } | null;
    return v && typeof v.model === 'string' && MODEL_NAME.test(v.model) ? v.model : null;
  } catch { return null; }
}
export function setHelperModel(name: string, root?: string): void {
  const clean = String(name ?? '').trim();
  if (!MODEL_NAME.test(clean)) throw new Error('name a model as the model server lists it, for example qwen3:14b');
  if (cloudTag(clean)) throw new Error(cloudRefusal(clean, 'the helper model'));
  writeText(at(root, MODEL), `${JSON.stringify({ model: clean })}\n`);
}

/**
 * The agreement rule of the first measurement: the model named one or two tags, and the sorter's own first guess is
 * among them. Kept because that measurement is replayed through it (tests/helper-replay.test.ts). The product now asks the narrower
 * question below (helperVerdict), which was wrong less often with a small model.
 */
export function helperGate(modelTags: readonly string[] | null | undefined, sorterFirst: string | null | undefined): string | null {
  if (!modelTags || !sorterFirst) return null;
  if (modelTags.length < 1 || modelTags.length > 2) return null;
  return modelTags.includes(sorterFirst) ? sorterFirst : null;
}

/** What the model is asked for: does the sorter's guess fit, and which words of the sentence show it. */
export interface HelperAnswer { fits: boolean; evidence: string }
const squash = (t: string): string => t.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The agreement gate, the one rule for what the helper may offer. The model was asked one question about the sorter's own first guess.
 * The guess is offered only when the model says it fits AND the words it copied as evidence (three characters or more) are words of
 * the sentence itself. Anything else, an unreadable answer included, offers nothing. What is offered is always the sorter's first
 * guess; the model never adds a tag. The measurements in docs/STEWARD.md are replayed through this function
 * (tests/helper-replay.test.ts), so the published counts and the code cannot drift apart.
 */
export function helperVerdict(answer: HelperAnswer | null | undefined, sentence: string, sorterFirst: string | null | undefined): string | null {
  if (!answer || !sorterFirst || answer.fits !== true || typeof answer.evidence !== 'string') return null;
  const words = squash(answer.evidence);
  if (words.length < 3 || !/[\p{L}\p{N}]{3}/u.test(words)) return null;
  // Real words of the sentence: the copy starts and ends on a word's edge, never inside one.
  const text = squash(sentence);
  const edge = (ch: string | undefined): boolean => ch === undefined || !/[\p{L}\p{N}]/u.test(ch);
  for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + 1)) {
    if ((edge(text[i - 1]) || !/[\p{L}\p{N}]/u.test(words[0])) && (edge(text[i + words.length]) || !/[\p{L}\p{N}]/u.test(words[words.length - 1]))) return sorterFirst;
  }
  return null;
}

/** The second switch: tags in the locked areas too. The person's own loosening, off by default, off on any error. */
const LOCKED_SWITCH = 'helper-locked.json';
export function helperLockedOn(root?: string): boolean {
  try {
    const f = at(root, LOCKED_SWITCH);
    if (isLink(f) || isLink(physicalPath(f))) return false;
    const raw = readTextIfExists(f);
    return raw !== null && ON.test(raw);
  } catch { return false; }
}
export function setHelperLocked(on: boolean, root?: string): void {
  writePrivate(at(root, LOCKED_SWITCH), `${JSON.stringify({ on: on === true, at: new Date().toISOString() })}\n`);
  // Turned off: what was kept under it is removed too (it already counts for nothing; helperAgreement). Best effort: the switch is saved first.
  if (on !== true) { try { locked(root, () => { const s = readStore(root); let n = 0; for (const [k, e] of Object.entries(s.items)) if (e.wide !== false) { delete s.items[k]; n++; } if (n) writeText(at(root, STORE), JSON.stringify(s)); }); } catch { /* void anyway */ } }
}
/**
 * `shrugbit helper locked on|off`: turning locked areas on loosens what the model reads, so it needs a person
 * at a terminal who types yes, as `shrugbit models install` and `shrugbit guard reset-guesses` do. Off never asks.
 */
export async function commandHelperLocked(on: boolean, io: { tty: boolean; ask: (prompt: string) => Promise<string> }, root?: string): Promise<{ ok: boolean; message: string }> {
  if (!on) { setHelperLocked(false, root); return { ok: true, message: 'The helper stays out of locked areas.' }; }
  if (helperLockedOn(root)) return { ok: true, message: 'Locked areas are already included. Nothing changed.' };
  if (!io.tty) return { ok: false, message: 'Turning locked areas on needs your yes at a terminal. Nothing changed.' };
  const answer = (await io.ask('The model on this computer would read sentences in your locked areas (health, money, identity, beliefs). Type yes to allow it, anything else to stop: ')).trim().toLowerCase();
  if (answer !== 'yes') return { ok: false, message: 'Stopped. Nothing changed.' };
  setHelperLocked(true, root);
  return { ok: true, message: `The helper may now suggest your own tags in locked areas too (health, money, identity, beliefs). The model on this computer reads those sentences; nothing reaches an app until you approve it.${helperOn(root) ? '' : ' The helper itself is off, so nothing happens until it is on.'}` };
}
/** Whether locked-area tags are in play now: both switches on and the model server on this computer. Anything else, no. */
export function helperWide(root?: string, ep?: Endpoint, env: NodeJS.ProcessEnv = process.env): boolean {
  try { return helperOn(root) && helperLockedOn(root) && (ep ?? endpoint(env)).local; } catch { return false; }
}

/** The person's own everyday tags: the only tags the model is told about and offered, unless the person turned on locked areas too. */
export const offerable = (t: Tag, wide = false): boolean => t.custom && !!t.silo && (wide || (!t.sensitive && SILO_INFO[t.silo].posture !== 'locked'));

/**
 * Whether the helper also asks about a sentence that waits on an unsure filing (everyday guesses only): on unless SHRUGBIT_HELPER_UNSURE
 * is "off" or "0", and only with the model server on this computer. Any error: no.
 */
export function helperUnsureOn(env: NodeJS.ProcessEnv = process.env, ep?: Pick<Endpoint, 'local'>): boolean {
  try { const v = (env.SHRUGBIT_HELPER_UNSURE ?? '').trim().toLowerCase(); return v !== 'off' && v !== '0' && (ep ?? endpoint(env)).local === true; } catch { return false; }
}
/** A sentence that waits on an unsure filing (the area sorter's own doubt). */
const waitsUnsure = (s: { state?: string; areaUnsure?: boolean }): boolean => s.state === 'pending' && s.areaUnsure === true;

/** The scope the helper looks inside: notes shared as public or personal, in every area that is not locked. Never a grant; it reads nothing for any app. */
function scope(wide = false): Grant {
  const silos = (SILOS as readonly Silo[]).filter(s => wide || SILO_INFO[s].posture !== 'locked');
  return {
    id: 'helper', vendor: 'helper', tokenHash: '', tokenHint: '', scope: { kinds: ['note'], shares: [...GRANTABLE], silos: [...silos] }, mode: 'answers',
    terms: { noTraining: true, retentionDays: 0, noResale: true }, allowProposals: false, maxTokens: 0, created: '', expires: null, revoked: null, origin: 'manual',
  };
}

export interface HelperCandidate { fileId: string; key: string; share: Grant['scope']['shares'][number]; text: string; first: string; firstName: string; title: string; before: string; after: string;
  /** The sorter's next guess among its three best that is one of the same tags, asked about only when the first is turned down. */
  second: string | null; secondName: string;
  /** The sentence waits on an unsure filing whose every guess is an everyday area: asked about only with the model server on this computer, offered only on its own card. */
  unsure?: true }

/** May these words be shown to the model as context? Nothing that holds a secret or an Iron Chest value, nothing read as an instruction to an AI. Fail closed. */
function plain(text: string, root?: string): boolean {
  try { return !secretIn(text) && chestHits(text, root).length === 0 && injectionReason(text) === null; } catch { return false; }
}

/** A sentence that is never an example or a title for the model: in a private note, kept private, a secret, quarantined or dropped, or read as an instruction. */
const barredSpan = (a: FileAnalysis, s: SpanView): boolean => a.file.share === 'private' || s.secret || s.state === 'secret' || s.state === 'quarantined' || s.state === 'dropped' || !!s.injection || s.user?.hold === true;
/** Two texts that are, or contain, one another: a title cut from a sentence, an example copied from one. A short barred line (3 characters or more) counts when it appears as whole words. */
const words = (s: string): string => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const wordsIn = (short: string, long: string): boolean => { const w = words(short); return w.length >= 5 && words(long).includes(w); };
const overlaps = (a: string, b: string): boolean => { const x = squash(a), y = squash(b); const [short, long] = x.length <= y.length ? [x, y] : [y, x]; return short.length > 0 && (short === long || ((short.length >= 8 && long.includes(short)) || wordsIn(a, b) || wordsIn(b, a))); };
/** Every barred sentence of the vault, or null when the vault cannot be read (then: no examples, no titles). */
function barredTexts(root?: string): string[] | null {
  try { return snapshotVault(root).analyses.flatMap(a => a.spans.filter(s => barredSpan(a, s)).map(s => s.text)); } catch { return null; }
}

/**
 * Every sentence the helper may ask its model about, with exactly the context it would send. Null when the sorting decisions or the
 * closed areas cannot be read. No model is called here.
 */
export function helperCandidates(root?: string, wide = helperWide(root), unsureToo = helperUnsureOn()): HelperCandidate[] | null {
  const tags = new Map(listTags(root).filter(t => offerable(t, wide)).map(t => [t.id, t]));
  if (!tags.size) return [];
  const found = sortableWithContext(scope(wide), root, unsureToo === true, wide === true);
  if (!found) return null;
  // A sentence with a locked-area tag among the tag layer's best guesses shows a sign of a private area: never asked about, never shown as context.
  const all = new Map(listTags(root).map(t => [t.id, t]));
  const sensitive = new Set(wide ? [] : listTags(root).filter(t => t.sensitive).map(t => t.id));
  // The guesses read with the sentences before count as well (a sentence that leans on the one before, sweep.ts neighbourText).
  const sign = (x: SpanView) => [...x.tagTop.slice(0, 3), ...(x.tagTopCtx ?? []).slice(0, 3)].some(t => sensitive.has(t));
  const out: HelperCandidate[] = [];
  for (const { a, s, before: b0, after: a0 } of found) {
    // Only a sentence the tag layer has judged and is not sure of, whose first guess is one of the person's own everyday tags.
    // For a sentence that leans on the one before, the guesses asked about are those of the reading with the sentences before it.
    const guess = helperGuesses(s, id => tags.has(id));
    if (s.tags === null || s.tags.length !== 0 || !guess[0] || !tags.has(guess[0]) || sign(s)) continue;
    // An unsure filing: every check again here (the list above already made them), and only the person's everyday tags, with no
    // tag of a locked area or a sensitive one among any of its guesses, whatever the locked-areas switch says.
    const unsure = waitsUnsure(s);
    const everydayTag = (id: string | undefined): boolean => { const t = id ? tags.get(id) : undefined; return !!t && offerable(t, false); };
    if (unsure && (unsureToo !== true || !everydayUnsure(s) || !everydayTag(guess[0]) || [...s.tagTop.slice(0, 3), ...(s.tagTopCtx ?? []).slice(0, 3)].some(id => { const t = all.get(id); return !!t && (t.sensitive || (!!t.silo && SILO_INFO[t.silo].posture === 'locked')); }))) continue;
    const before = b0 && !sign(b0) ? b0 : null;
    const after = a0 && !sign(a0) ? a0 : null;
    // A title that is, or is cut from, a barred line of its note is never sent; nor one read as an instruction.
    const titleOk = !a.titleHeld && plain(a.file.title, root) && (wide || !ruleSilos(a.file.title).silos.some(x => SILO_INFO[x].posture === 'locked'))
      && !a.spans.some(x => barredSpan(a, x) && overlaps(x.text, a.file.title));
    // For an unsure filing only the first guess is asked about: on the development sets the second guess added one card, a wrong one.
    const second = unsure ? null : guess.slice(1, 3).find(t => t !== guess[0] && tags.has(t)) ?? null;
    out.push({ fileId: a.file.id, key: s.key, share: a.file.share, text: s.text, first: guess[0], firstName: tags.get(guess[0])!.name, title: titleOk ? a.file.title.replace(/\s+/g, ' ').trim() : '', before: before?.text ?? '(none)', after: after?.text ?? '(none)', second, secondName: second ? tags.get(second)!.name : '', ...(unsure ? { unsure: true as const } : {}) });
  }
  return out;
}

/** One of the person's tags as the model is told about it. */
export interface HelperTagLine { id: string; name: string; description: string; examples: string[] }

/**
 * The instructions, word for word as measured. One yes-or-no question about one suggested tag. A test holds this text to the text the
 * measurement used.
 */
export function helperSystem(tags: readonly HelperTagLine[]): string {
  return 'You check one suggestion for one person who sorts the sentences of their own notes into their own tags. Use only the tag descriptions and the examples they wrote. '
    + 'You are given a TARGET sentence and ONE suggested tag. Answer "fits": true only if the TARGET sentence itself is clearly about that tag as the person describes it, and not better described by another of their tags. '
    + 'The tags are about this person\'s own life. Answer false when the TARGET is about someone outside the person\'s own household and work (a neighbour, a stranger, somebody else\'s trouble), when it is a bare fragment, number or date whose topic is not in its own words, or when it only borrows the tag\'s words for something else. '
    + 'In "evidence", copy the exact words of the TARGET sentence that show it. '
    + 'If you are unsure, or no words of the TARGET show it, answer false.\nThe person\'s tags:\n'
    + tags.map(t => `- ${t.id}: ${t.name}. ${t.description} Examples the person wrote: ${t.examples.slice(0, 4).join(' | ')}`).join('\n');
}
export const HELPER_SCHEMA = { type: 'object', properties: { fits: { type: 'boolean' }, evidence: { type: 'string' } }, required: ['fits', 'evidence'] } as const;

/**
 * The two-topic guard. A sentence that carries two subjects, filed under one of them, would reach that one tag's
 * app; nearly every wrong delivery measured with cards accepted was such a sentence. So before an agreement is kept, the same model
 * is asked one more question about the same sentence, without being told which tag was suggested: which of the person's tags, and
 * which protected matters (money, health, legal, beliefs), does the sentence mention at all? The agreement is kept only when the
 * list holds nothing but the suggested tag. Anything else in the list, an empty list, an unreadable answer, a timeout: nothing is
 * kept and nothing more is asked about the sentence. It can only take a suggestion away. The words are those measured
 * A test holds the two texts together.
 */
export const HELPER_PROTECTED = ['money', 'health', 'legal', 'beliefs'] as const;
export function helperAlsoSystem(tags: readonly HelperTagLine[]): string {
  return 'You read one sentence from one person\'s own notes. Below are the person\'s tags. In "mentions", list EVERY tag whose subject is mentioned in the TARGET sentence, even briefly or in passing: '
    + 'a person the tag is about, a thing, a place, a duty or a matter it covers. '
    + 'Also list "money" if the TARGET mentions paying, a cost, a price, a fee, a debt, wages, or not being able to afford something; "health" if it mentions an illness, a symptom, a medicine, a doctor, or anyone\'s body or sleep; '
    + '"legal" if it mentions courts, visas, identity papers or a dispute; "beliefs" if it mentions religion or politics. '
    + 'Use only the words of the TARGET sentence itself; the sentences before and after do not count. List each one once. If nothing is mentioned, answer an empty list.\nThe person\'s tags:\n'
    + tags.map(t => `- ${t.id}: ${t.name}. ${t.description} Examples the person wrote: ${t.examples.slice(0, 4).join(' | ')}`).join('\n');
}
export const helperAlsoSchema = (ids: readonly string[]) => ({ type: 'object', properties: { mentions: { type: 'array', items: { type: 'string', enum: [...ids, ...HELPER_PROTECTED.filter(x => !ids.includes(x))] }, maxItems: 6 } }, required: ['mentions'] });
/** The guard's question: the sentence with its note's title and neighbours, and no suggested tag. */
export const helperAlsoQuestion = (c: { title: string; before: string; after: string; text: string }): string =>
  `Note title: ${c.title}\nSentence before: ${c.before}\nTARGET sentence: ${c.text}\nSentence after: ${c.after}`;
/** What the model is asked for by the guard: everything the sentence mentions. */
export interface HelperAlso { mentions: string[] }
export function parseHelperAlso(content: string): HelperAlso | null {
  let v: unknown;
  try { v = JSON.parse(content); } catch { return null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const { mentions } = v as { mentions?: unknown };
  return Array.isArray(mentions) && mentions.every(m => typeof m === 'string') ? { mentions: mentions as string[] } : null;
}
/** The guard's one rule: the sentence shows one subject only when the model listed the suggested tag and nothing else. */
export function helperSingleTopic(answer: HelperAlso | null | undefined, tag: string): boolean {
  return !!answer && !!tag && answer.mentions.length > 0 && answer.mentions.every(m => m === tag);
}

/**
 * The person's own tags as a model on this computer may be told them, with every check of helperPrompt: a tag whose name holds an Iron
 * Chest value, a secret or an instruction is left out, such a description is blanked, and examples go only to a model on this computer
 * and never one that is, or holds, a barred line. `wide`: locked-area tags too. Also used by the subject check (sentinel/subject-check.ts).
 */
export function cleanTagLines(root?: string, ep: Pick<Endpoint, 'local'> = endpoint(), wide = false): { tags: Tag[]; lines: HelperTagLine[] } {
  const barred = ep.local ? barredTexts(root) : null;
  const tags = listTags(root).filter(t => offerable(t, wide) && plain(t.name, root));
  const examples = (t: Tag): string[] => (ep.local && barred ? (t.examples ?? []).filter(e => plain(e, root) && !barred.some(b => overlaps(b, e))) : []);
  return { tags, lines: tags.map(t => ({ id: t.id, name: t.name, description: plain(t.description, root) ? t.description : '', examples: examples(t) })) };
}

/**
 * The instructions for this person's tags, and the answer form. Only the person's own everyday tags are listed (and locked-area ones with
 * the second switch on). Every name, description and example passes the same checks: a tag whose name holds an
 * Iron Chest value, a secret or an instruction is left out, and so is such a description. Examples go only to a model server on this
 * computer (the sorter's rule, sentinel/sweep.ts: tag examples have no sharing level of their own), and never one that is, or holds, a
 * line of a private note, a line kept private, a secret, a quarantined line or an instruction.
 */
export function helperPrompt(root?: string, ep: Pick<Endpoint, 'local'> = endpoint(), wide = helperWide(root)): { system: string; schema: object; ids: string[]; also: { system: string; schema: object } } {
  const { tags, lines } = cleanTagLines(root, ep, wide);
  // The guard's question is told exactly the same tags, with the same checks, and nothing more.
  return { system: helperSystem(lines), ids: tags.map(t => t.id), schema: HELPER_SCHEMA, also: { system: helperAlsoSystem(lines), schema: helperAlsoSchema(tags.map(t => t.id)) } };
}
/** What a model server elsewhere is given about a sentence: the sentence itself and the tag only; no title, no neighbouring sentences. */
export const forModel = <C extends Pick<HelperCandidate, 'title' | 'before' | 'after'>>(c: C, ep: Pick<Endpoint, 'local'>): C => (ep.local ? c : { ...c, title: '', before: '(none)', after: '(none)' });
/** The question about one sentence: its note's title, its neighbours, and the sorter's first guess to check. */
export const helperQuestion = (c: Pick<HelperCandidate, 'title' | 'before' | 'after' | 'text' | 'first' | 'firstName'>): string =>
  `Note title: ${c.title}\nSentence before: ${c.before}\nTARGET sentence: ${c.text}\nSentence after: ${c.after}\nSuggested tag: ${c.first} (${c.firstName})`;

/** The model's answer, or null when it is not the form asked for (then: no suggestion). */
export function parseHelperReply(content: string): HelperAnswer | null {
  let v: unknown;
  try { v = JSON.parse(content); } catch { return null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const { fits, evidence } = v as { fits?: unknown; evidence?: unknown };
  return typeof fits === 'boolean' && typeof evidence === 'string' ? { fits, evidence } : null;
}

/** `first`: present when the tag is the sorter's second guess, and then the first guess it was asked after; the agreement counts only while both are unchanged. */
export interface HelperEvidence { tag: string; model: string; at: string; text: string; tags: string; first?: string;
  /** The two-topic guard was asked and found one subject only. An agreement kept before the guard existed has no mark. */
  single?: true;
  /** Kept while the locked-areas switch was on: it counts only while that switch is still on. */
  wide?: boolean;
  /** Made for a sentence that waited on an unsure filing (everyday guesses only). Such a sentence is offered only an agreement with this mark. */
  unsure?: true }
interface Store { v: 1; items: Record<string, HelperEvidence> }

const textCode = (root: string | undefined, text: string): string => vaultCode(root, 'helper-sentence', text).slice(0, 32);

function readStore(root?: string): Store {
  const raw = readTextIfExists(at(root, STORE));
  if (raw === null) return { v: 1, items: {} };
  const v = JSON.parse(raw) as Partial<Store> | null;
  if (!v || v.v !== 1 || !v.items || typeof v.items !== 'object' || Array.isArray(v.items)) throw new Error('the helper\'s stored suggestions cannot be read');
  return { v: 1, items: v.items };
}
const locked = <R>(root: string | undefined, fn: () => R): R => withFileLock(`${at(root, STORE)}.lock`, fn, 'the helper\'s suggestions are busy in another Shrugbit process; try again');

/** Stores one agreement, unless `still` says no once the store is held: "off and forget" between the last check and this write must win. */
function keep(root: string | undefined, key: string, e: HelperEvidence, still: () => boolean): boolean {
  return locked(root, () => {
    if (!still()) return false;
    const s = readStore(root);
    delete s.items[key];
    s.items[key] = e;
    const keys = Object.keys(s.items);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_STORED))) delete s.items[k];
    writeText(at(root, STORE), JSON.stringify(s));
    return true;
  });
}

/**
 * For the Review page: the tag the helper's model and the sorter agreed on for this sentence, or null. Counts only while the helper
 * is on and the sentence's words, the person's tags and the sorter's first guess are all what they were. Anything unreadable: null.
 */
/**
 * The guesses the helper asks about. For a sentence that was also read with the sentences before it (a word of it points back), the
 * first guess stays the sentence's own when that is a tag the helper may offer, else the first guess of the reading with context;
 * the second is the reading with context's first guess, then the sentence's own second. So the reading with context can add a guess
 * and never takes the sentence's own first guess away. Any other sentence: its own guesses.
 */
export function helperGuesses(sp: { tagTop: string[]; tagTopCtx?: string[] | null }, offerable: (id: string) => boolean): string[] {
  const own = sp.tagTop;
  const ctx = sp.tagTopCtx ?? [];
  if (!ctx.length) return own;
  const first = own[0] && offerable(own[0]) ? own[0] : ctx[0] && offerable(ctx[0]) ? ctx[0] : own[0] ?? ctx[0];
  return [...new Set([first, ctx[0], own[1], ctx[1], own[2], own[0]].filter((t): t is string => !!t))].slice(0, 3);
}

export function helperAgreement(root?: string): (sp: Pick<SpanView, 'key' | 'text' | 'tagTop'> & { tagTopCtx?: string[] | null; state?: SpanView['state']; areaUnsure?: boolean }) => HelperEvidence | null {
  let items: Record<string, HelperEvidence> = {};
  let version = '';
  let wideNow = false;
  let may: (id: string) => boolean = () => false;
  let everyday: (id: string) => boolean = () => false;
  let unsureNow = false;
  try {
    if (!helperOn(root)) return () => null;
    items = readStore(root).items;
    version = tagsVersion(root);
    wideNow = helperWide(root);
    // The same list of tags the helper may offer as when the sentence was put forward (helperCandidates).
    const ids = new Set(listTags(root).filter(t => offerable(t, wideNow)).map(t => t.id));
    may = id => ids.has(id);
    const plainIds = new Set(listTags(root).filter(t => offerable(t, false)).map(t => t.id));
    everyday = id => plainIds.has(id);
    unsureNow = helperUnsureOn();
  } catch { return () => null; }
  return sp => {
    try {
      const e = Object.prototype.hasOwnProperty.call(items, sp.key) ? items[sp.key] : null;
      if (!e || typeof e.tag !== 'string' || typeof e.text !== 'string' || e.tags !== version) return null;
      // Anything kept under the locked-areas switch is void once it is off; an unknown mark is treated the same.
      if (e.wide !== false && (e.wide !== true || !wideNow)) return null;
      if (e.text !== textCode(root, sp.text)) return null;
      // Kept before the two-topic guard existed: the guard never saw it, so it is not offered.
      if (e.single !== true) return null;
      // A sentence that waits on an unsure filing: only an agreement made for it as such, for an everyday tag, while that part is on
      // and the model server is on this computer. Anything else offers nothing.
      if (waitsUnsure(sp) && (e.unsure !== true || !unsureNow || !everyday(e.tag))) return null;
      const top = helperGuesses(sp, may);
      if (e.first === undefined) return top[0] === e.tag ? e : null;
      return typeof e.first === 'string' && top[0] === e.first && e.tag !== e.first && top.slice(1, 3).includes(e.tag) ? e : null;
    } catch { return null; }
  };
}

/** How many agreements are stored (0 when none or unreadable). */
export function helperStored(root?: string): number {
  try { return Object.keys(readStore(root).items).length; } catch { return 0; }
}

/** Deletes every stored agreement. Returns how many there were. The count is logged, never a sentence. */
export function forgetHelper(root?: string, now = new Date()): number {
  const n = locked(root, () => {
    let had = 0;
    try { had = Object.keys(readStore(root).items).length; } catch { had = 0; }
    writeText(at(root, STORE), JSON.stringify({ v: 1, items: {} } satisfies Store));
    return had;
  });
  appendDecisionRecord(root, HELPER_FORGET_TYPE, { forgotten: n }, now);
  return n;
}

/** The counted record, for the Ledger page: every run's counts added up. Null when the log cannot be read. */
export function helperCounts(root?: string): { runs: number; looked: number; offered: number } | null {
  try {
    const out = { runs: 0, looked: 0, offered: 0 };
    for (const e of readChain<{ looked?: unknown; offered?: unknown }>(sentinelPaths(root).decisions).entries) {
      if (e.type !== HELPER_LOG_TYPE) continue;
      out.runs++;
      out.looked += Number.isFinite(Number(e.data?.looked)) ? Number(e.data.looked) : 0;
      out.offered += Number.isFinite(Number(e.data?.offered)) ? Number(e.data.offered) : 0;
    }
    return out;
  } catch { return null; }
}

/** One question the helper asks: which tag, of which model, and whether it is the sorter's second guess. */
export interface HelperStep { tag: string; name: string; model: string; second: boolean }
/**
 * The order of the questions about one sentence: the sorter's first guess, of each model in turn; then, only if no
 * model agreed, its second guess the same way. The first agreement ends it. The tag asked about is always one of the sorter's own
 * guesses; a model never adds a tag.
 */
export function helperPlan(c: Pick<HelperCandidate, 'first' | 'firstName' | 'second' | 'secondName'>, models: readonly string[]): HelperStep[] {
  const out: HelperStep[] = models.map(model => ({ tag: c.first, name: c.firstName, model, second: false }));
  if (c.second && c.second !== c.first) for (const model of models) out.push({ tag: c.second, name: c.secondName, model, second: true });
  return out;
}
/** The models asked, in order: the one named or found. */
export function helperModels(model: string, _installed: readonly string[], _root?: string, _env: NodeJS.ProcessEnv = process.env): string[] {
  return [model];
}

export interface HelperRun {
  /** False when nothing could be asked (off, no model, model server away or not allowed, decisions unreadable). */
  ok: boolean;
  /** Sentences sent to the model. */
  looked: number;
  /** Agreements stored. */
  offered: number;
  /** Questions to the model that failed or timed out (no suggestion from them). */
  failed: number;
  /** Eligible sentences left for another run. */
  left: number;
  message: string;
}
export interface HelperRunOptions {
  limit?: number;
  ep?: Endpoint;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  now?: () => Date;
  /** Sentences already asked about in this process (by key, tags, first guess and model): not asked again. The caller keeps it; nothing of it is written. */
  asked?: Set<string>;
  /** Step aside while a person or an app is waiting on the model. */
  background?: boolean;
  /** Asked before every question: false (or an error) stops the run. The server says no once the vault was closed (lock, panic code) after the run began. */
  allowed?: () => boolean;
}

const running = new Set<string>();
const none = (message: string, ok = false): HelperRun => ({ ok, looked: 0, offered: 0, failed: 0, left: 0, message });

/** One pass: asks the model about waiting sentences and keeps the agreements. Never throws for a model that is away; says so. */
export async function helperRun(root?: string, opts: HelperRunOptions = {}): Promise<HelperRun> {
  const env = opts.env ?? process.env;
  if (helperChoice(root) === 'unset') await refreshHelperDefault(env);
  if (!helperOn(root, env)) return none('The helper is switched off. Nothing was asked and nothing was stored.');
  const model = helperModel(root, env);
  if (!model) return none('No helper model is named. Name one that is already on this computer with: shrugbit helper model NAME, or see shrugbit models status. Nothing is downloaded by itself. Nothing was asked.');
  const ep = opts.ep ?? endpoint(env);
  if (!ep.local && !ep.remoteAllowed) return none('The model server is not on this computer and you have not allowed it (SHRUGBIT_REMOTE_MODEL_OK=1 allows it for notes that are not private). Nothing was sent.');
  if (ep.local && cloudTag(model)) return none(cloudRefusal(model, 'the helper model'));
  const home = homePaths(root).root;
  if (running.has(home)) return none('The helper is already running.');
  running.add(home);
  try {
    // A store that cannot be read is said plainly before any question is asked.
    try { readStore(root); } catch { return none('The helper\'s stored suggestions cannot be read. Run: shrugbit helper forget. Nothing was asked.'); }
    let all: HelperCandidate[] | null;
    const wide = helperWide(root, ep, env);
    const unsureOk = helperUnsureOn(env, ep);
    try { all = helperCandidates(root, wide, unsureOk); } catch { all = null; }
    if (!all) return none('Your sorting decisions or closed areas cannot be read, so the helper looked at nothing.');
    const version = tagsVersion(root);
    const agreed = helperAgreement(root);
    const mark = (c: HelperCandidate) => `${c.key}\u0000${version}\u0000${c.first}\u0000${c.second ?? ''}\u0000${model}`;
    const todo = all.filter(c => mayProcess(c.share, ep) && (!c.unsure || ep.local) && !opts.asked?.has(mark(c)) && !agreed({ key: c.key, text: c.text, tagTop: [c.first, c.second ?? ''], ...(c.unsure ? { state: 'pending' as const, areaUnsure: true } : {}) }));
    if (!todo.length) return none('Nothing waits that the helper may look at.', true);
    const m = await discover(ep, env);
    if (!m.reachable) return none(`${m.busy ? 'The model server did not answer in time' : 'The model server is not running'}. Nothing was asked and nothing was stored.`);
    if (!m.installed.some(n => n === model || n === `${model}:latest`)) return none(`The model ${model} is not on this computer${ep.local ? '' : '\'s model server'}. Nothing is downloaded by itself; install it (shrugbit models install asks first) or name another. Nothing was asked.`);
    const models = helperModels(model, m.installed, root, env);
    const limit = Math.max(1, Math.min(10_000, Math.floor(Number(opts.limit)) || 25));
    const batch = todo.slice(0, limit);
    const timeoutMs = opts.timeoutMs ?? (Number(env.SHRUGBIT_HELPER_TIMEOUT_MS) > 0 ? Number(env.SHRUGBIT_HELPER_TIMEOUT_MS) : 120_000);
    /**
     * Checked again before every question and before anything is kept: the run took one look at the
     * start, and a switch turned off, the locked-areas switch turned off, the vault locked or closed by the panic code, or the tags
     * changed meanwhile did not stop the questions already planned. Any of these, or a check that cannot run: stop.
     */
    const stillAllowed = (): boolean => {
      try {
        if (opts.allowed && opts.allowed() !== true) return false;
        const vs = vaultStatus(home);
        if (vs.damaged || (vs.encrypted && !vs.unlocked)) return false;
        return helperOn(root, env) && helperWide(root, ep, env) === wide && helperUnsureOn(env, ep) === unsureOk && tagsVersion(root) === version;
      } catch { return false; }
    };
    /** The sentence as it may be asked about now, with its context as it may be sent now; null when it no longer may (an Iron Chest value added, the note made private, the line kept private or filed, its words or guesses changed). */
    const now = (c: HelperCandidate): HelperCandidate | null => {
      try {
        const x = helperCandidates(root, wide, unsureOk)?.find(y => y.fileId === c.fileId && y.key === c.key && y.text === c.text && y.first === c.first) ?? null;
        return x && mayProcess(x.share, ep) && (!x.unsure || ep.local) && plain(x.text, root) ? x : null;
      } catch { return null; }
    };
    let looked = 0, offered = 0, failed = 0, inARow = 0;
    let stopped = false;
    const kept: string[] = [];
    for (const c of batch) {
      if (opts.background) await yieldToInteractive();
      if (!stillAllowed()) break;
      let asked = false;
      // The sorter's first guess, then (only when it was turned down) its second guess; each asked of the models in turn until one
      // agrees. The first agreement is kept and nothing more is asked about this sentence.
      let got: { tag: string; model: string; second: boolean } | null = null;
      for (const step of helperPlan(c, models)) {
        if (inARow >= 3) break;
        if (!stillAllowed()) { stopped = true; break; }
        const cur = now(c);
        // No longer one the helper may ask about, or its second guess changed: nothing more is asked about it.
        if (!cur || (step.second && cur.second !== step.tag)) break;
        // The instructions are built again too: an example or a description that became an Iron Chest value meanwhile is left out.
        const { system, schema, ids } = helperPrompt(root, ep, wide);
        if (!ids.includes(step.tag)) continue;
        let answer: HelperAnswer | null = null;
        if (!asked) { asked = true; looked++; }
        try {
          const r = await chat(step.model, [{ role: 'system', content: system }, { role: 'user', content: helperQuestion({ ...forModel(cur, ep), first: step.tag, firstName: step.name }) }], { schema, timeoutMs, numPredict: 300, run: { ...(serverRun() ?? {}), num_ctx: 4096 } }, ep);
          answer = parseHelperReply(r.content);
          inARow = 0;
        } catch { failed++; inARow++; }
        const tag = helperVerdict(answer, cur.text, step.tag);
        if (!tag) continue;
        // The two-topic guard: asked only after an agreement, under every check of the first question, taken again. Only "none" keeps
        // the agreement; a second subject, no answer or a check that fails keeps nothing, and nothing more is asked about the sentence.
        let single = false;
        const again = stillAllowed() ? now(c) : null;
        if (again && (!step.second || again.second === step.tag)) {
          const guard = helperPrompt(root, ep, wide);
          if (guard.ids.includes(step.tag)) {
            try {
              const r = await chat(step.model, [{ role: 'system', content: guard.also.system }, { role: 'user', content: helperAlsoQuestion(forModel(again, ep)) }], { schema: guard.also.schema, timeoutMs, numPredict: 300, run: { ...(serverRun() ?? {}), num_ctx: 4096 } }, ep);
              single = helperSingleTopic(parseHelperAlso(r.content), step.tag);
              inARow = 0;
            } catch { failed++; inARow++; }
          }
        }
        if (single) got = { tag, model: step.model, second: step.second };
        break;
      }
      if (asked) opts.asked?.add(mark(c));
      const last = got && stillAllowed() ? now(c) : null;
      if (got && last) {
        const e: HelperEvidence = { tag: got.tag, model: got.model, at: (opts.now?.() ?? new Date()).toISOString(), text: textCode(root, c.text), tags: version, ...(got.second ? { first: c.first } : {}), single: true, wide: wide === true, ...(last.unsure ? { unsure: true as const } : {}) };
        if (keep(root, c.key, e, () => helperOn(root, env) && helperWide(root, ep, env) === wide)) { kept.push(c.key); offered++; }
      }
      // Stopped, or a model server that stopped answering: not asked for every remaining sentence.
      if (stopped || inARow >= 3) break;
    }
    // Counts and the keys of what was stored; never a sentence, a title or a tag's words.
    // A vault locked during the run cannot take the record: the run still ends and says what it did.
    if (looked) { try { appendDecisionRecord(root, HELPER_LOG_TYPE, { model: models.join(','), looked, offered, failed, keys: kept }, opts.now?.() ?? new Date()); } catch { /* the log is sealed with the vault */ } }
    const left = Math.max(0, todo.length - looked);
    const said = `The helper looked at ${looked} sentence${looked === 1 ? '' : 's'} and offered ${offered}${failed ? `; ${failed} question${failed === 1 ? '' : 's'} got no answer from the model (no suggestion from ${failed === 1 ? 'it' : 'them'})` : ''}.${left ? ` ${left} more wait for another run.` : ''} Nothing reaches an app until you approve it on the Review page.`;
    return { ok: true, looked, offered, failed, left, message: said };
  } finally { running.delete(home); }
}

/** Why it is on or off when the person has not chosen. */
export function helperDefaultNote(root?: string, env: NodeJS.ProcessEnv = process.env): string {
  const c = helperChoice(root);
  if (c === 'damaged') return ' (its setting cannot be read, so it stays off until you choose)';
  if (c !== 'unset') return ' (your choice)';
  const m = helperDefaultModel(env);
  return m ? ` (${m} is installed on this computer; turn it off with: shrugbit helper off)` : ' (no supported model is installed on this computer: shrugbit models status)';
}
/** Everything `shrugbit helper status` prints. */
export function helperStatusText(root?: string, env: NodeJS.ProcessEnv = process.env): string {
  const model = helperModel(root, env);
  const c = helperCounts(root);
  return [
    `Helper (experimental) is ${helperOn(root, env) ? 'on' : 'off'}${helperDefaultNote(root, env)}.`,
    model ? `Model: ${model} (yours to keep private; nothing is downloaded by itself).` : 'No model is named or installed: shrugbit models status.',
    `Stored suggestions: ${helperStored(root)}.`,
    c ? `So far the helper looked at ${c.looked} sentence${c.looked === 1 ? '' : 's'} and offered ${c.offered}, in ${c.runs} run${c.runs === 1 ? '' : 's'}.` : 'The log of its runs cannot be read just now.',
  ].join('\n');
}
