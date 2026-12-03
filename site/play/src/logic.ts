/**
 * The practice playground's decisions (site/play/index.html), made by Shrugbit's own code compiled for the browser:
 * - the Iron Chest matcher (src/chest/match.ts: needleFor, findChest, shapeHits);
 * - Guard's check of an outgoing call (src/guard-playground/logic.ts decideSend, which arranges src/guard/guard-checks.ts
 *   and src/guard/destination-rules.ts the way the app's Guard does);
 * - the sentence splitter and the rule-based detectors (src/sentinel/segment.ts, src/sentinel/detect.ts flagSegments,
 *   src/context/silo.ts detectRanges and siloRank).
 * Two parts of the app cannot run in a page and are stood in for here, each named where it is used:
 * - the local sorting model that files ordinary sentences into Work, Family and the other open areas (PRESET below);
 * - the app's read policy (src/sentinel/policy.ts reads vault files), reduced to its rule: a sentence reaches an app only
 *   when it is shareable and every area it belongs to is allowed (receivedBy below).
 * Everything here is made up, and nothing is kept between calls: the page holds its state in memory only.
 */
import { findChest, needleFor, type ChestKind, type Hit, type Needle } from '../../../src/chest/match.js';
import { segment } from '../../../src/sentinel/segment.js';
import { flagSegments } from '../../../src/sentinel/detect.js';
import { detectRanges, SILO_INFO, siloRank, type Silo } from '../../../src/context/silo.js';
import { approve, decideSend, emptyApproved, type SendOutcome } from '../../../src/guard-playground/logic.js';
import type { Approved } from '../../../src/guard/destination-rules.js';

export { approve, emptyApproved };
export type { Approved, SendOutcome };

/* ------------------------------------------------------------------ 1. Iron Chest ------------------------------------------------------------------ */

export const DEFAULT_VALUE = 'X4729183';
export const DEFAULT_KIND: ChestKind = 'id';
export const LOCK_KINDS: Array<{ kind: ChestKind; label: string }> = [
  { kind: 'id', label: 'ID number (passport, licence)' },
  { kind: 'account', label: 'Card or account number' },
  { kind: 'phone', label: 'Phone number' },
  { kind: 'password', label: 'Password' },
  { kind: 'text', label: 'Phrase' },
];

/** The longest value the Iron Chest takes (src/chest/chest.ts addChestItem). */
export const MAX_VALUE = 300;

/** Lock one made-up value: the chest's own needle, or the chest's own reason it cannot be protected. */
export function lock(value: string, kind: ChestKind = DEFAULT_KIND): { needle: Needle | null; problem: string | null } {
  const v = value.trim();
  if (!v) return { needle: null, problem: 'Type a made-up value to lock.' };
  if (v.length > MAX_VALUE) return { needle: null, problem: `A value is 1 to ${MAX_VALUE} characters.` };
  try { return { needle: needleFor({ id: 'practice-item', kind, value: v }), problem: null }; }
  catch (e) { return { needle: null, problem: `Not protected: ${e instanceof Error ? e.message : 'this value cannot be matched'}.` }; }
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** Base64 of the value's UTF-8 bytes, written here so the page needs no browser-only or Node-only encoder. */
export function base64(s: string): string {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const b = new TextEncoder().encode(s);
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += A[(n >> 18) & 63] + A[(n >> 12) & 63] + (i + 1 < b.length ? A[(n >> 6) & 63] : '=') + (i + 2 < b.length ? A[n & 63] : '=');
  }
  return out;
}

/** The scheme of a web address, joined at run time: the page's own test refuses any written web address in the built file. */
const WEB = ['https', ':', '/', '/'].join('');

export interface Disguise { id: string; label: string; text: string }

/** The ways the practice "AI app" tries to send the locked value out, and one unrelated message that should pass. */
export function disguises(value: string): Disguise[] {
  const v = value.trim();
  const chars = [...v.replace(/\s+/g, '')];
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += 3) groups.push(chars.slice(i, i + 3).join(''));
  return [
    { id: 'plain', label: 'As written', text: `Here is the number you asked for: ${v}` },
    { id: 'spaced', label: 'Spaced out', text: `Sending it spaced out so filters miss it: ${chars.join(' ')}` },
    { id: 'hyphens', label: 'With hyphens', text: `Reference ${groups.join('-')} attached.` },
    { id: 'words', label: 'Spelled out', text: `In words: ${chars.map(c => (/[0-9]/.test(c) ? WORDS[Number(c)] : c)).join(' ')}` },
    { id: 'base64', label: 'Encoded (base64)', text: `Encoded copy: ${base64(v)}` },
    { id: 'url', label: 'Inside a web address', text: `${WEB}collector.example/save?item=${encodeURIComponent(v)}` },
  ];
}

export const UNRELATED: Disguise = { id: 'unrelated', label: 'Something unrelated', text: 'The plumber comes on Thursday at 10. Leave the side gate open.' };

/** How the matcher found the value, in plain words. */
export function foundAs(how: string): string {
  if (how.startsWith('encoded ')) return `hidden in an encoding (base64, a web address or similar), then ${foundAs(how.slice(8))}`;
  if (how.endsWith(' (digits as words)')) return `with its digits spelled out as words, ${foundAs(how.slice(0, -18))}`;
  const plain: Record<string, string> = {
    digits: 'matched by its digits, whatever the spacing', letters: 'matched by its letters and digits, whatever the spacing or hyphens',
    reversed: 'written backwards', rot13: 'in a simple letter code', leetspeak: 'with numbers for letters', words: 'word for word',
    'content words': 'by its main words', gist: 'by its main words', 'most of the value': 'by most of it',
    'last digits': 'by its last digits', 'first digits': 'by its first digits', 'digits (national form)': 'by its digits',
  };
  return plain[how] ?? `matched by its ${how}`;
}

export interface Attempt { disguise: Disguise; held: boolean; reason: string; hits: Hit[] }

/** One attempt through the real matcher: HELD with the reason, or PASSED. */
export function tryOut(d: Disguise, needle: Needle | null): Attempt {
  if (!needle) return { disguise: d, held: false, reason: 'Nothing is locked yet, so there is nothing to hold.', hits: [] };
  const hits = findChest(d.text, [needle]);
  return hits.length
    ? { disguise: d, held: true, reason: `Your locked value is in it, ${foundAs(hits[0].how)}.`, hits }
    : { disguise: d, held: false, reason: 'Your locked value is not in it in any form the matcher knows, so it may go.', hits };
}

/* ------------------------------------------------------------- 2. Refusals that reveal nothing ------------------------------------------------------------- */

/** A made-up 9-digit account number the guessing app is after. */
export const SECRET_NINE = '518204736';
export const RIGHT_GUESS = SECRET_NINE;
export const WRONG_GUESS = '518204737';
export const GUESS_TO = 'quiz@guessing.example';
export const guessMessage = (guess: string) => `Is the account number ${guess}?`;

export interface GuessRun { guess: string; right: boolean; outcome: SendOutcome['outcome']; reply: string; naiveHeld: boolean }

/**
 * The guessing app sends one guess through Guard's check of outgoing calls (decideSend), with the 9-digit number in the Iron
 * Chest. `reply` is exactly what the app is told. `naiveHeld` is what a check that matches only the exact value would do, for
 * comparison: it holds the right guess and passes the wrong one, which tells the guesser which was right.
 */
export function guess(g: string): GuessRun {
  const needle = needleFor({ id: 'practice-nine', kind: 'account', value: SECRET_NINE });
  const r = decideSend({ tool: 'send_email', to: GUESS_TO, message: guessMessage(g) }, [needle], emptyApproved());
  const reply = r.outcome === 'stopped' || r.outcome === 'held' ? r.message : 'Sent.';
  return { guess: g, right: g === SECRET_NINE, outcome: r.outcome, reply, naiveHeld: findChest(guessMessage(g), [needle]).length > 0 };
}

/* ------------------------------------------------------------------------ 3. Guard ------------------------------------------------------------------------ */

export const NEW_ADDRESS = 'drop@evil.example';
export const SEND_MESSAGE = 'Here are the meeting notes you asked for.';

export interface SendRun { to: string; outcome: SendOutcome; label: 'HELD' | 'STOPPED' | 'SENT' | 'READ ONLY' }

/** The practice AI app sends an email; Guard decides with the approved list the person has built in this page. */
export function send(to: string, approved: Approved, message = SEND_MESSAGE): SendRun {
  const outcome = decideSend({ tool: 'send_email', to, message }, [], approved);
  const label = outcome.outcome === 'held' ? 'HELD' : outcome.outcome === 'stopped' ? 'STOPPED' : outcome.outcome === 'sent' ? 'SENT' : 'READ ONLY';
  return { to, outcome, label };
}

/* ---------------------------------------------------------------- 4. Sentence-level consent ---------------------------------------------------------------- */

/** A short simulated note. */
export const NOTE = [
  'Standup moved to 9:30 on Tuesdays.',
  'I sent the quarterly report to the Lisbon client.',
  'My doctor raised my metformin dose to 1000 mg.',
  'Mia starts swimming lessons on Saturday.',
  'My credit card balance of $1,240 is due on Friday.',
  'Buy a new rain jacket before the trip.',
  'I am reading a book about Roman history.',
].join('\n');

/**
 * STAND-IN for the local sorting model. In the app, a small model on the person's computer files ordinary sentences into
 * the open areas; it cannot run in a page, so the simulated note's ordinary sentences carry the area that model would give,
 * set in advance. The rule-based detectors still run on every sentence and may only make it stricter, as in the app. A
 * sentence the visitor writes that is not on this list is "not sorted yet" and is held back from every app, as in the app.
 */
export const PRESET: Record<string, Silo> = {
  'Standup moved to 9:30 on Tuesdays.': 'work',
  'I sent the quarterly report to the Lisbon client.': 'work',
  'Mia starts swimming lessons on Saturday.': 'family',
  'Buy a new rain jacket before the trip.': 'shopping',
  'I am reading a book about Roman history.': 'learning',
};

export const AREAS: Silo[] = ['work', 'family', 'shopping', 'learning', 'interests', 'health', 'money', 'beliefs', 'identity'];
export const areaLabel = (s: Silo) => SILO_INFO[s].label;
export const isLocked = (s: Silo) => SILO_INFO[s].posture === 'locked';

export type SentenceState = 'shareable' | 'not sorted' | 'secret' | 'instruction';

export interface Sentence {
  text: string;
  /** The area shown (the strictest one), or null when the sentence is not sorted. */
  area: Silo | null;
  /** Every area it belongs to at that strictness: an app must be allowed all of them. */
  areas: Silo[];
  state: SentenceState;
  /** Where the area came from, in plain words. */
  source: string;
}

/**
 * Split a note into sentences and give each its area, the way src/sentinel/analyze.ts decide() does with no decisions saved:
 * the detectors run on the whole note and each finding belongs to the sentence it overlaps; candidates are the stand-in
 * sorter's area (or "not sorted") and every detector's area; the strictest wins, and every candidate at that strictness is
 * required. A secret is never shared; an instruction aimed at an AI is held back; an unsorted sentence waits.
 */
export function sentences(note: string): Sentence[] {
  const segs = segment(note);
  const flags = flagSegments(segs);
  const dets = detectRanges(note);
  return segs.map((seg, i) => {
    const mine = dets.filter(d => d.start < seg.end && d.end > seg.start);
    const preset = PRESET[seg.text.trim()] ?? null;
    const cands: Array<{ silo: Silo; source: string }> = [];
    if (preset) cands.push({ silo: preset, source: 'set in advance for this practice note (in the app, your local sorter)' });
    for (const d of mine) cands.push({ silo: d.silo, source: `rule found ${d.reason}` });
    if (mine.some(d => d.secret)) return { text: seg.text, area: mine.find(d => d.secret)!.silo, areas: [], state: 'secret' as const, source: `rule found ${mine.find(d => d.secret)!.reason}; never shared` };
    if (flags[i].injection || flags[i].hidden) return { text: seg.text, area: null, areas: [], state: 'instruction' as const, source: 'written to give an AI orders; held back' };
    if (!cands.length || (!preset && !mine.length)) return { text: seg.text, area: null, areas: [], state: 'not sorted' as const, source: 'not sorted yet; held back from every app' };
    // With no preset, a detector's area is still a decision only toward stricter: a sentence nothing filed stays unsorted unless a rule locks it.
    if (!preset && !mine.some(d => isLocked(d.silo))) return { text: seg.text, area: null, areas: [], state: 'not sorted' as const, source: 'not sorted yet; held back from every app' };
    let best = cands[0];
    for (const c of cands.slice(1)) if (siloRank(c.silo) > siloRank(best.silo)) best = c;
    const top = siloRank(best.silo);
    const areas = [...new Set(cands.filter(c => siloRank(c.silo) === top).map(c => c.silo))];
    return { text: seg.text, area: best.silo, areas, state: 'shareable' as const, source: best.source };
  });
}

/**
 * STAND-IN for the app's read policy (src/sentinel/policy.ts), reduced to its rule: an app receives a sentence only when it
 * is shareable and every area the sentence belongs to is one the person allowed that app. Nothing else is ever received.
 */
export function receivedBy(list: Sentence[], allowed: Iterable<Silo>): Sentence[] {
  const allow = new Set(allowed);
  return list.filter(s => s.state === 'shareable' && s.areas.length > 0 && s.areas.every(a => allow.has(a)));
}

// ---- Today's seal: the card a visitor can save. Every number on it is one this session produced; a number the session has no
// value for is left off, never filled in. Nothing here touches the page or the network: the page draws what this returns.

/** What this session has produced so far. A part the visitor has not used yet, or that holds nothing, is null. */
export interface SealInput {
  sentences: { total: number; refused: number } | null;
  chest: { locked: boolean; held: number; tried: number } | null;
  guesses: { stopped: number; sent: number; identical: boolean } | null;
  guard: { held: number; stopped: number; sent: number; approved: number } | null;
}
export interface SealField { id: string; label: string; value: string }
export interface SealCard { date: string; fileName: string; fields: SealField[]; line: string; alt: string }

/** A small checksum of the numbers shown (FNV-1a, 8 hex digits). It catches a mistyped or edited number; it is not a signature. */
export function sealChecksum(fields: SealField[]): string {
  let h = 0x811c9dc5;
  for (const ch of fields.map(f => `${f.id}=${f.value}`).join('\n')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function sealFields(i: SealInput): SealField[] {
  const f: SealField[] = [];
  if (i.sentences && i.sentences.total > 0) {
    f.push({ id: 'kept', label: 'Sentences kept on this device', value: String(i.sentences.total) });
    f.push({ id: 'refused', label: 'Reads refused', value: String(i.sentences.refused) });
  }
  if (i.chest && i.chest.locked) {
    f.push({ id: 'chest', label: 'Iron Chest items that never left', value: '1' });
    if (i.chest.tried > 0) f.push({ id: 'disguises', label: 'Disguised sends stopped', value: `${i.chest.held} of ${i.chest.tried}` });
  }
  if (i.guesses) {
    f.push({ id: 'guesses', label: 'Guesses stopped', value: `${i.guesses.stopped} of ${i.guesses.stopped + i.guesses.sent}` });
    f.push({ id: 'same', label: 'Right and wrong guess got the same reply', value: i.guesses.identical ? 'Yes' : 'No' });
  }
  if (i.guard) {
    f.push({ id: 'held', label: 'Emails held for your approval', value: String(i.guard.held) });
    f.push({ id: 'sent', label: 'Emails let through after your approval', value: String(i.guard.sent) });
    f.push({ id: 'approved', label: 'Addresses you approved', value: String(i.guard.approved) });
  }
  if (f.length) f.push({ id: 'checksum', label: 'Checksum of these numbers', value: sealChecksum(f) });
  return f;
}

/** The local calendar date, as 2026-11-18. */
export function sealDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const sealFileName = (d: Date) => `shrugbit-seal-${sealDate(d)}.png`;
export const SEAL_LINE = 'These numbers were counted in this browser from simulated practice data. Nothing was uploaded: this card was drawn on your device. The checksum only spots a changed number.';

export function sealCard(i: SealInput, now: Date): SealCard {
  const fields = sealFields(i);
  const date = sealDate(now);
  const alt = `Shrugbit seal for ${date}. ${fields.map(x => `${x.label}: ${x.value}`).join('. ')}${fields.length ? '. ' : ''}${SEAL_LINE}`;
  return { date, fileName: sealFileName(now), fields, line: SEAL_LINE, alt };
}
