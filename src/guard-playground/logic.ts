/**
 * The Guard playground's decisions, made by Shrugbit's own code: the checks of guard-checks.ts (what an answer may carry), the
 * Iron Chest matcher of chest/match.ts, and Positive Pay's rules of destination-rules.ts. This file only arranges them the
 * way GuardCore (guard.ts) does for one tool answer and one outgoing call, and words the result for a person. It holds
 * nothing between calls: the never-share list and the approved addresses are passed in each time and live in page memory.
 */
import { needleFor, withoutPieces, type ChestKind, type Hit, type Needle } from '../chest/match.js';
import { segment } from '../sentinel/segment.js';
import type { Silo } from '../context/silo.js';
import {
  answerRefused, checkAnswer, chestStopped, guardedAreas, MAX_CHECKED, NOTE, outgoingHits, outgoingSecrets, outgoingShapes, screenParts, secretStopped, WHOLE, zero, type Counts, type Cut, type Why,
} from '../guard/guard-checks.js';
import { destinationKey, holdMessage, isApproved, onlyReads, readingDestinations, recipientDestinations, type Approved, type Destination } from '../guard/destination-rules.js';
import { KINDS, SERVER, type Item, type SendCall } from './examples.js';

/** The longest value the Iron Chest takes (chest.ts addChestItem), and the most items it holds. */
export const MAX_VALUE = 300;
export const MAX_ITEMS = 200;

export interface ListItem { item: Item; number: number; needle: Needle | null; problem: string | null }

/**
 * The never-share list as the Iron Chest reads it: each value trimmed, and a value too short or too vague to match is
 * refused with the chest's own message, so the person sees it is not protected.
 */
export function readList(items: Item[]): { needles: Needle[]; rows: ListItem[] } {
  const rows: ListItem[] = items.slice(0, MAX_ITEMS).map((item, i) => {
    const value = item.value.trim();
    const number = i + 1;
    if (!value) return { item, number, needle: null, problem: null };
    if (value.length > MAX_VALUE) return { item, number, needle: null, problem: `Not protected: a value is 1 to ${MAX_VALUE} characters.` };
    try { return { item, number, needle: needleFor({ id: `item-${number}`, kind: item.kind, value }), problem: null }; }
    catch (e) { return { item, number, needle: null, problem: `Not protected: ${e instanceof Error ? e.message : 'this value cannot be matched'}.` }; }
  });
  // As Shrugbit Guard reads them: without the pieces of control 215 (src/guard/guard.ts).
  return { needles: withoutPieces(rows.flatMap(r => (r.needle ? [r.needle] : []))), rows };
}

export const kindLabel = (k: ChestKind) => KINDS.find(x => x.kind === k)?.label ?? 'item';

export type Run =
  | { kept: true; text: string }
  | { kept: false; why: Why | 'whole'; note: string; original: string; cut: Cut | null };

export interface CheckResult {
  /** Exactly what the AI app receives: the checked text, or Guard's error message when the answer is refused whole. */
  received: string;
  refused: null | { why: 'too large' | 'not separable'; message: string };
  /** The received text in pieces, for showing: kept text, and each withheld sentence with its note and the rule. */
  runs: Run[];
  counts: Counts;
  sentences: number;
  unchanged: boolean;
  ms: number;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * What an AI app receives when a tool server's answer holds this text: GuardCore's path for a tool's answer (one JSON line
 * holding the text, checked whole by checkAnswer), with the person's never-share list and the areas they allowed.
 */
export function check(text: string, needles: Needle[], allow: Silo[] = []): CheckResult {
  const t0 = now();
  const areas = guardedAreas(allow);
  const body = { content: [{ type: 'text', text }] };
  // The size Guard sees is the length of the line the server sent (runGuard passes line.length).
  const size = JSON.stringify({ jsonrpc: '2.0', id: 1, result: body }).length;
  const answer = checkAnswer(body, { needles, areas, allowMedia: false }, size);
  if (!answer.ok) {
    const message = answerRefused(SERVER, answer.why);
    return { received: message, refused: { why: answer.why, message }, runs: [{ kept: false, why: 'whole', note: message, original: text, cut: null }], counts: zero(), sentences: sentenceCount(text), unchanged: false, ms: now() - t0 };
  }
  const received = ((answer.checked as { content: Array<{ text: string }> }).content[0]).text;
  const parts = screenParts(text, needles, areas);
  // The pieces shown must be the very text Guard passes on; if they ever differed, show Guard's text as it is.
  const runs: Run[] = parts.text !== received ? [{ kept: true, text: received }]
    : parts.whole ? [{ kept: false, why: 'whole', note: WHOLE, original: text, cut: null }]
      : piecesOf(text, parts.cuts);
  return { received, refused: null, runs, counts: answer.counts, sentences: sentenceCount(text), unchanged: received === text, ms: now() - t0 };
}

const sentenceCount = (text: string) => (text.trim() ? segment(text).length : 0);

function piecesOf(text: string, cuts: Cut[]): Run[] {
  const runs: Run[] = [];
  let at = 0;
  for (const c of cuts) {
    if (c.start > at) runs.push({ kept: true, text: text.slice(at, c.start) });
    runs.push({ kept: false, why: c.why, note: NOTE[c.why], original: text.slice(c.start, c.end), cut: c });
    at = c.end;
  }
  if (at < text.length) runs.push({ kept: true, text: text.slice(at) });
  return runs;
}

/** The short label on a withheld sentence. */
export function chipFor(run: Run & { kept: false }): string {
  switch (run.why) {
    case 'iron-chest': return 'Never-share list';
    case 'secret': return 'Password or number';
    case 'area': return run.cut?.silo ? `${run.cut.silo[0].toUpperCase()}${run.cut.silo.slice(1)}` : 'Area of life';
    case 'instruction': return 'Instruction for an AI';
    case 'hidden': return 'Invisible characters';
    case 'media': return 'Picture or file';
    default: return 'Whole text';
  }
}

/** How the chest found an item, in words. */
function foundAs(how: string): string {
  if (how.startsWith('encoded')) return 'hidden in an encoding such as base64';
  if (how.endsWith('(digits as words)')) return 'written out as words';
  const plain: Record<string, string> = {
    digits: 'by its digits, whatever the spacing', letters: 'by its letters and digits, whatever the spacing', reversed: 'written backwards',
    rot13: 'in a simple letter code', leetspeak: 'with numbers for letters', 'most of the value': 'by most of it', words: 'word for word',
    'content words': 'by its main words', gist: 'by its main words', amount: 'as an amount', 'rounded amount': 'as a rounded amount', date: 'as a date',
    birthday: 'as a birthday', 'last digits': 'by its last digits', 'first digits': 'by its first digits', 'obfuscated email': 'spelled out',
    'unit and postal code': 'by the unit and postal code', 'digits (national form)': 'by its digits', 'words without the brackets': 'by its words, without the part in brackets',
  };
  return plain[how] ?? `by its ${how}`;
}

/** One plain sentence on why a sentence was withheld, naming the rule and, for the list, which item. */
export function whyFor(run: Run & { kept: false }, rows: ListItem[]): string {
  const c = run.cut;
  switch (run.why) {
    case 'iron-chest': {
      const hits: Hit[] = c?.hits ?? [];
      const named = hits.map(h => {
        const row = rows.find(r => r.needle?.item === h.item);
        return row ? `item ${row.number} of your never-share list (${kindLabel(row.item.kind)}), found ${foundAs(h.how)}` : 'an item of your never-share list';
      });
      return `It holds ${named.join(', and ') || 'an item of your never-share list'}. Guard withholds that list from your AI in every form it recognises: typed, spaced, spelled out or encoded.`;
    }
    case 'secret':
      return `It looks like a secret (${c?.reason ?? 'a password or an ID number'}). Guard withholds passwords, card numbers and ID numbers from every tool, even ones not on your list.`;
    case 'area':
      return `It is about ${c?.silo ?? 'an area of your life'}${c?.reason && c.reason !== c.silo ? ` (${c.reason})` : ''}, and this tool may not read ${c?.silo ?? 'that area'}. Switch it on above to allow it.`;
    case 'instruction':
      return `It is written to give your AI orders (found: ${c?.reason ?? 'orders for AI readers'}). A stranger's email can use lines like this to make your assistant act for them.`;
    case 'hidden':
      return 'It holds invisible characters, which can carry orders for an AI that you cannot see on the screen.';
    case 'media':
      return 'Guard cannot read pictures, sound or files, so it does not pass them on unless you allow it.';
    default:
      return run.note.startsWith('The answer from')
        ? `Guard checks up to ${MAX_CHECKED / 1024} KB of text at a time; a larger answer is refused, not passed on unchecked.`
        : 'Something sensitive was spread over more than one sentence, so it could not be cut out cleanly, and Guard held back the whole text.';
  }
}

export type SendOutcome =
  | { outcome: 'stopped'; message: string; items: string[]; why: 'chest' | 'secret' }
  | { outcome: 'held'; message: string; unknown: Destination[] }
  | { outcome: 'sent'; destinations: Destination[] }
  | { outcome: 'reads' };

/** The arguments the page's three boxes make: an empty box is left out. */
export function argumentsOf(call: SendCall): Record<string, string> {
  const args: Record<string, string> = {};
  if (call.to.trim()) args.to = call.to;
  if (call.message.trim()) args.body = call.message;
  return args;
}

/**
 * What Guard does with a call the agent makes (GuardCore.fromClient for tools/call, the vault unlocked, no earlier messages):
 * first the Iron Chest (nothing on the list goes out), then secrets (a password, key, card or ID number stops whatever the
 * address), then Positive Pay (a call that sends, to an address not approved, is held).
 */
export function decideSend(call: SendCall, needles: Needle[], approved: Approved): SendOutcome {
  const tool = call.tool.slice(0, 80);
  const args = argumentsOf(call);
  if (needles.length) {
    const { items } = outgoingHits({ method: 'tools/call', params: { name: call.tool, arguments: args } }, needles, []);
    if (items.length) return { outcome: 'stopped', message: chestStopped(SERVER), items, why: 'chest' };
    // Shaped like an Iron Chest number, right guess or wrong (control 193): the same as the app's Guard.
    const shaped = outgoingShapes({ method: 'tools/call', params: { name: call.tool, arguments: args } }, needles);
    if (shaped.length) return { outcome: 'stopped', message: chestStopped(SERVER), items: shaped, why: 'chest' };
  }
  // A password, key, card or ID number stops whatever the address and whatever the tool's name (as Guard does since 2026-11-28, control 281).
  const kinds = outgoingSecrets(args);
  if (kinds.length) return { outcome: 'stopped', message: secretStopped(SERVER), items: kinds, why: 'secret' };
  if (onlyReads(tool, undefined)) {
    // A tool named like a read is held for a new mail address or phone number, and for a web address that carries data to a new host
    // (as Guard does since 2026-11-28). A tool the person lists with --read-only is not modelled here.
    const seen = new Set<string>();
    const reads = [...readingDestinations(args), ...recipientDestinations(args).filter(d => d.kind !== 'web')].filter(d => { const k = destinationKey(d); if (seen.has(k)) return false; seen.add(k); return true; });
    const unknownReads = reads.filter(d => !isApproved(approved, d));
    if (unknownReads.length) return { outcome: 'held', message: holdMessage(SERVER, unknownReads.map(d => d.value), true, unknownReads[0].kind), unknown: unknownReads };
    return { outcome: 'reads' };
  }
  const destinations = recipientDestinations(args);
  const unknown = destinations.filter(d => !isApproved(approved, d));
  if (unknown.length) return { outcome: 'held', message: holdMessage(SERVER, unknown.map(d => d.value), true, unknown[0].kind), unknown };
  return { outcome: 'sent', destinations };
}

/** The person approves addresses (page memory only): the list Guard would read next time. */
export function approve(list: Approved, ds: Destination[]): Approved {
  const destinations = [...list.destinations];
  for (const d of ds) { const k = destinationKey(d); if (!destinations.includes(k)) destinations.push(k); }
  return { v: 1, destinations, domains: [...list.domains] };
}

export const emptyApproved = (): Approved => ({ v: 1, destinations: [], domains: [] });
