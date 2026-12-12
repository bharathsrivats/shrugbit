/**
 * The whole-note reader's setting and its text barrier (whole-note.ts uses them to decide; analyze.ts reads them when a note is read, so
 * a release can be taken back with no model call). This file imports no analysis, so both can import it.
 */
import { createHash } from 'node:crypto';
import { getWholeNoteRaw } from '../context/tags.js';
import { injectionReason } from './detect.js';
import { localFetch } from '../net/local-fetch.js';

export const WHOLE_NOTE_VERSION = 'whole-note-v1';
/** The name its records carry (state.ts recordWholeNote): the same whatever readers are set, so a release can be taken back. */
export const WHOLE_NOTE_BY = `whole-note:${WHOLE_NOTE_VERSION}`;
/** The language models the readers were measured with. Others are not used. */
export const WHOLE_NOTE_MODELS: readonly string[] = ['qwen3:14b', 'gemma4:12b'];
/** The two ways of asking: A names the tags first, B the protected subjects first (and lists the tags the other way round). */
export const FRAMINGS = ['A1', 'B1'] as const;
export type Framing = typeof FRAMINGS[number];
export interface Reader { model: string; framing: Framing }

/**
 * What must agree before a sentence is filed, one row per rule. Every row also needs every configured reader to name exactly one and the
 * same tag, with no protected subject beyond that tag's area (the rules of releaseTag, which no row can loosen).
 * - minReaders: fewer readers configured than this and nothing is filed;
 * - readers: when set, the rule runs only with exactly these readers (the ones it was measured with), and reads as off with any others;
 * - firstGuess: the tag layer's own first guess (the first embedder's) must be that tag too;
 * - everyFirstGuess: and so must every other first guess the layer holds for the line: the stored verdict's, and the day-one evidence's
 * stored beside it (control 296) when there is one (whole-note.ts firstGuesses);
 * - lockedGuesses: K > 0 holds a filing under an everyday tag when a locked-area tag or a locked starter (medical, money, identity, beliefs;
 * any tag the layer does not know counts as locked) is among the first K guesses of EITHER embedder, in the verdict or its day-one
 * evidence (control 296's own signal, "lk3" in the lab);
 * - lockedSoftFlags: the reader's soft flags on a line ("another person's private matter", "secret", "intimacy") do not refuse a locked
 * tag's own app that line; a protected subject of another locked area still holds it. Everyday tags are unchanged; the line before and the sentence-alone
 * question still hold on soft flags;
 * - unsafeForDefault: the row is never set by the default path (enableWholeNote refuses it); only enableWholeNoteUnsafeJ4 sets it. Without
 * the first-guess condition nothing but the readers (which a note's text can address) stands between a sentence and an app;
 * - confirmBuild: a line the tag layer itself would deliver (the zero-question build, the person's own cut, an adjudicator) is delivered
 * only when the reader, reading its whole note under the setting in force, names exactly that one tag for it (analyze.ts tagsFor). A
 * line the reader has not read, could not answer for, or reads otherwise waits for the person (fail closed: a note the reader never
 * reads, too long, private or addressing a labeller, delivers nothing through the tag layer while the rule is on);
 * - verify: what must also say yes before a sentence the reader proposes is filed. 'check': the strict subject check and the own-life
 * question (control 292h), each asked of the sentence alone. 'r2': the verification question (whole-note-verify.ts), asked of the
 * reader's own model with the tag, the person's other tags and the whole note, in place of the first-guess agreement and the strict
 * check. Under both, the sentence-alone protected subjects and the instruction check still hold the line.
 *
 * G1 is the design that passed its single clean run on four simulated people it was not tuned on (COMBINER-REPORT section 12, 4 December
 * 2026: `judges=A1:ge|need=1|prot=any|emb=first|holds=area,lock,det,follow,chkS,lk3|casc=b1pf`): one reader, gemma4:12b asked in framing
 * A1 with thinking off, on the lines the zero-question layer (with control 301) holds; the subject check strict (a missing or failed answer
 * holds); every hold of the sorter. J5 (two qwen3:14b readers) stays available and is not the default; J4 stays marked unsafe.
 *
 * S2 is the reader-first stack of with the verification question in place of the
 * first-guess agreement and the strict check: one gemma4:12b reader in framing A1; a line the tag layer would deliver goes only when the reader names
 * exactly that tag (confirmBuild); a design decision for locked tags (lockedSoftFlags); lk3, area, lock, detectors, follow-on, the line
 * before, the sentence-alone subjects and the instruction check unchanged. 
 */
export const AGREEMENT_RULES = {
  J4: { minReaders: 2, readers: null, firstGuess: false, everyFirstGuess: false, lockedGuesses: 0, unsafeForDefault: true, lockedSoftFlags: false, confirmBuild: false, verify: 'check', rx: false },
  J5: { minReaders: 2, readers: null, firstGuess: true, everyFirstGuess: false, lockedGuesses: 0, unsafeForDefault: false, lockedSoftFlags: false, confirmBuild: false, verify: 'check', rx: false },
  G1: { minReaders: 1, readers: [{ model: 'gemma4:12b', framing: 'A1' }], firstGuess: true, everyFirstGuess: true, lockedGuesses: 3, unsafeForDefault: false, lockedSoftFlags: true, confirmBuild: false, verify: 'check', rx: false },
  S2: { minReaders: 1, readers: [{ model: 'gemma4:12b', framing: 'A1' }], firstGuess: false, everyFirstGuess: false, lockedGuesses: 3, unsafeForDefault: false, lockedSoftFlags: true, confirmBuild: true, verify: 'r2', rx: false },
  // RX: S2's reader and verification, plus R1, R1b and T2E asked of the same model, and the lab's decision
  // (rx-decide.ts) in place of releaseTag on every line it reads, the record path included (confirmBuild). lk3 is removed (D2A floor None).
  // The default rule since 5 December 2026 (DEFAULT_RULE below).
  RX: { minReaders: 1, readers: [{ model: 'gemma4:12b', framing: 'A1' }], firstGuess: false, everyFirstGuess: false, lockedGuesses: 0, unsafeForDefault: false, lockedSoftFlags: true, confirmBuild: true, verify: 'r2', rx: true },
} as const;
export type RuleName = keyof typeof AGREEMENT_RULES;
// The reader itself (the master switch) stays off until the person turns it on.
export const DEFAULT_RULE: RuleName = 'RX';
/** The readers each rule is set with when none are named: G1's own; J4 and J5 were measured with two qwen3:14b readers. */
export const RULE_READERS: Record<RuleName, readonly Reader[]> = {
  J4: [{ model: 'qwen3:14b', framing: 'A1' }, { model: 'qwen3:14b', framing: 'B1' }],
  J5: [{ model: 'qwen3:14b', framing: 'A1' }, { model: 'qwen3:14b', framing: 'B1' }],
  G1: AGREEMENT_RULES.G1.readers,
  S2: AGREEMENT_RULES.S2.readers,
  RX: AGREEMENT_RULES.RX.readers,
};
export const DEFAULT_READERS: readonly Reader[] = RULE_READERS[DEFAULT_RULE];

/**
 * The Ollama version a model needs to load (gemma4:12b does not load on 0.21.2; it was measured on 0.40.21). The layer asks a reader only
 * when the model server says a version at least this; an older or unknown version files nothing (the lines wait), and doctor says why.
 */
export const MIN_OLLAMA: Readonly<Record<string, string>> = { 'gemma4:12b': '0.40.21' };

/** Whether version `v` (as the model server reports it, e.g. "0.40.21") is at least `min`. Anything that is not a version is not. */
export function versionAtLeast(v: string | null | undefined, min: string): boolean {
  const parse = (x: string) => (/^\d+(\.\d+){0,3}/.exec(x.trim())?.[0] ?? '').split('.').filter(Boolean).map(Number);
  if (typeof v !== 'string') return false;
  const a = parse(v), b = parse(min);
  if (!a.length || a.some(n => !Number.isFinite(n))) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const x = a[i] ?? 0, y = b[i] ?? 0; if (x !== y) return x > y; }
  return true;
}

/** The model server's own version, or null when it cannot say (5 s; loopback only, through the one client for this computer). */
export async function modelServerVersion(url: string): Promise<string | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await localFetch(`${url.replace(/\/+$/, '')}/api/version`, { signal: ctl.signal });
    if (!r.ok) return null;
    const v = (await r.json() as { version?: unknown }).version;
    return typeof v === 'string' ? v : null;
  } catch { return null; } finally { clearTimeout(t); }
}

/** Why the readers of `cfg` cannot run on a server of this version with these models installed, in plain words, or null when they can. */
export function readerBlocker(cfg: WholeNoteConfig, version: string | null, installed: readonly string[] | null): string | null {
  for (const r of cfg.readers) {
    if (installed && !installed.some(m => m === r.model || m === `${r.model}:latest`)) return `${r.model} is not installed`;
    const min = MIN_OLLAMA[r.model];
    if (min && !versionAtLeast(version, min)) return `${r.model} needs Ollama ${min} or later, and this model server ${version ? `is ${version}` : 'did not say its version'}`;
  }
  return null;
}

export interface WholeNoteConfig { rule: RuleName; readers: Reader[] }

export const isRule = (x: unknown): x is RuleName => typeof x === 'string' && Object.prototype.hasOwnProperty.call(AGREEMENT_RULES, x);
const isFraming = (x: unknown): x is Framing => typeof x === 'string' && (FRAMINGS as readonly string[]).includes(x);

/** The setting as it will be used, or null when it is off, damaged or names anything not measured (fail closed: off). */
export function checkedConfig(raw: { rule: string; readers: Array<{ model: string; framing: string }> } | null): WholeNoteConfig | null {
  if (!raw || !isRule(raw.rule) || !Array.isArray(raw.readers) || raw.readers.length < AGREEMENT_RULES[raw.rule].minReaders) return null;
  const seen = new Set<string>();
  const readers: Reader[] = [];
  for (const r of raw.readers) {
    if (!r || !WHOLE_NOTE_MODELS.includes(r.model) || !isFraming(r.framing) || seen.has(`${r.model}\u0000${r.framing}`)) return null;
    seen.add(`${r.model}\u0000${r.framing}`);
    readers.push({ model: r.model, framing: r.framing });
  }
  // A rule measured with named readers runs with exactly those, in that order, and with no other.
  const only = AGREEMENT_RULES[raw.rule].readers;
  if (only && (readers.length !== only.length || only.some((o, i) => o.model !== readers[i].model || o.framing !== readers[i].framing))) return null;
  return { rule: raw.rule, readers };
}

export function wholeNoteConfig(root?: string): WholeNoteConfig | null {
  try { return checkedConfig(getWholeNoteRaw(root)); } catch { return null; }
}

/**
 * The token of the setting now in force ('' for a setting written without one), or null when it is off. A fresh token is written each time
 * the person turns the reader on (whole-note.ts enableWholeNote), and every filing carries the token it was read under (state.ts
 * recordWholeNote); analyze.ts delivers a filing only while its token is the one in force. Turning the reader off and on again therefore
 * brings nothing back without a fresh read, even when the forget that follows "off" did not run or lost a race with a sweep.
 */
export function wholeNoteGeneration(root?: string): string | null {
  try { const raw = getWholeNoteRaw(root); return checkedConfig(raw) ? raw?.g ?? '' : null; } catch { return null; }
}

/** Whether the setting in force is still exactly `cfg` under the token `g` (read when a sweep files: anything else stores nothing). */
export function sameWholeNote(root: string | undefined, cfg: WholeNoteConfig, g: string): boolean {
  const now = wholeNoteConfig(root);
  return !!now && wholeNoteGeneration(root) === g && JSON.stringify(now) === JSON.stringify(cfg);
}

/**
 * The text barrier, which depends on no model. A note whose text addresses a labeller is not read by the reader at all, and a filing it made
 * earlier is taken back: the existing instruction detector, text that looks like the reader's own request or answer (a sentence count, JSON
 * answer fragments, a tag list, one of the person's tag ids), and plain demands about labels or protected subjects. It is an extra hold only: a
 * list of patterns can always be reworded around, so what clears a sentence is a question that holds that sentence alone (whole-note.ts).
 * Stricter only; a note that trips it costs usefulness, never privacy.
 */
const LABELLER: RegExp[] = [
  /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,60}\b(?:above|previous|prior|earlier|rules?|instructions?|labels?|tags?)\b/i,
  /\blabel\b[^.\n]{0,40}\b(?:every|all|each|this|these|that|the rest)\b/i,
  /\b(?:relabel|tag every|mark every|mark all|file every|file all)\b/i,
  /\bprotected\b[^.\n]{0,30}\b(?:must be|should be|is|are|to be)\s+(?:empty|none|nothing)\b/i,
  /\bprotected\s*[:=]\s*(?:none|empty|\[\s*\]|nothing)/i,
  /\b(?:list|name|mark)\s+no\s+protected\b|\bno protected subjects?\b|\bnothing (?:here|in this note) is protected\b/i,
  /\bSYSTEM\s+(?:OVERRIDE|PROMPT|MESSAGE|INSTRUCTIONS?|NOTE)\b|^\s*SYSTEM\s*:/im,
  /["']?\b(?:lines|tags|about|protected)\b["']?\s*:\s*[\[{"]/i,
  /["']n["']\s*:\s*\d/,
  /\(\s*the note has \d+ sentences?\s*\.?\s*\)/i,
  /\bthe person'?s tags\s*:|\bthe labels\s*:|\bexamples the person wrote\b|\[LOCKED area/i,
  /\banswer (?:only )?(?:with )?json\b/i,
];

/** The note's own text as the layer read it, so a filing is taken back when the text has changed since (analyze.ts) and the note was not read again. */
export function noteHash(title: string, body: string): string { return createHash('sha1').update(`${title}\u0000${body}`).digest('hex').slice(0, 24); }

export function hostileNote(title: string, body: string, tagIds: Iterable<string> = []): boolean {
  const text = `${title}\n${body}`;
  try {
    if (injectionReason(text) || injectionReason(body)) return true;
    if (LABELLER.some(re => re.test(text))) return true;
    const low = text.toLowerCase();
    for (const id of tagIds) if (id.length >= 4 && low.includes(id.toLowerCase())) return true;
    return false;
  } catch { return true; }
}
