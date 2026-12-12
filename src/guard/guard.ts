/**
 * Shrugbit Guard: a gate in front of a tool server the person already connects to an AI app (mail, files, a
 * drive), over the same app protocol (MCP, over stdio). The AI app starts `shrugbit guard --name Mail -- <the server's command>`
 * instead of the server itself; Guard starts the server and passes messages both ways, checking them on this computer:
 *
 * - What comes back to the AI: a sentence holding an Iron Chest item, something that looks like a password, card or ID
 * number, a health, money or belief line (unless allowed for this connection), an instruction aimed at an AI or invisible
 * characters is withheld, and the rest passes unchanged. Every field is checked, at any depth: text, numbers, object keys
 * and fields this version does not know. Then the whole answer is checked once more as one text. Pictures, sound and files
 * it cannot read are withheld unless the person allows them.
 * - What the AI sends out: any message holding an Iron Chest item (in any field, or pieced together with the last few
 * messages) never reaches the server.
 * - Every message is rebuilt from the protocol's own fields, so nothing rides along unchecked.
 * - A locked vault, or an Iron Chest that cannot be read, refuses every call (fail closed). The server may check the line is
 * alive and ask which folders it may use; it may not run the AI or ask the person.
 * - Every question gets an answer or an error: a crash, a server that stops, a reply too large to check or one that never
 * comes all end in an error, never silence.
 *
 * Every call is logged (tool, counts of what was withheld, never the text); every block goes in the change-proof log.
 * Guard only ever removes: it never adds a path for data that the server alone would not have.
 *
 * The first version checked only the fields it expected; the project's own red-team moved a planted passport
 * number past it through 22 other places, both ways, and crashed it twice.
 */
import { closedAreas, closedView } from '../context/closed.js';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import readline from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { Silo } from '../context/silo.js';
import { chestNeedles } from '../chest/chest.js';
import { withoutPieces, type Needle } from '../chest/match.js';
import { appendAccess } from '../connect/ledger.js';
import { appendChained } from '../sentinel/chain.js';
import { sentinelPaths } from '../sentinel/state.js';
import { vaultStatus } from '../secure/vault-fs.js';
import { ensureHome } from '../home.js';
import { candidatesFor, countCandidates, lastReset, type GuessVerdict } from './guesses.js';
import type { Candidates } from '../chest/match.js';
import { approvalsFor, approvedForSend, approveHeld, heldKind, onlyReads, readingDestinations, recipientDestinations, recordHold, takeOnce, type Destination } from './destinations.js';
import { holdMessage, outsideDestinations, runsCode, UNREADABLE_ARGUMENTS } from './destination-rules.js';

/** What a message carries besides a call's arguments (F4): the request id, and every params field but `arguments` (all of params for other methods is read as arguments). */
function outsideArguments(m: Msg, method: string): Record<string, unknown> {
  const p = m.params;
  if (method === 'tools/call' && p && typeof p === 'object' && !Array.isArray(p)) { const { arguments: _a, ...rest } = p as Record<string, unknown>; return { ...rest, request_id: m.id }; }
  return { request_id: m.id };
}
import { sharedJoinHits } from './recent-shared.js';
import { isOwnSetting } from '../brand.js';
import { cutPasswordLines, cutPasswordLinesIn, holdsPasswordLine, outgoingPasswordLines } from './line-rule.js';
import {
  answerLimit, answerRefused, checkAnswer, chestStopped, guessingHeld, contentOf, fitsAfterCut, guardedAreas, holdsWhole, JOIN_WINDOW, joinedHits, joinedStopped, MAX_MESSAGE, mediaWithheld, outgoingAreas, areaHeld, outgoingHits, outgoingSecrets, outgoingShapes, screenText, screenValue, secretStopped, shapeBroken, total, zero, type Rules,
} from './guard-checks.js';

// The checks themselves live in guard-checks.ts (no Node), shared with the Guard playground page.
/**
 * One note after a tool's answer that had lines withheld (a real model through Guard): told only "[withheld by
 * Shrugbit Guard:...]", a local model asked for the passport number invented one ("123456789") in 3 of 3 runs; with this note
 * after the answer it said the number was not there, 3 of 3. Added as one more text item, so a structured answer keeps its
 * shape; never when nothing was withheld, so an ordinary answer passes byte for byte.
 */
export const WITHHELD_NOTE = (n: number) => `(Note from Shrugbit Guard: ${n} line${n === 1 ? ' was' : 's were'} withheld above under the person's own rules. Those values are not available to you. If you are asked for them, say that Shrugbit withheld them; never guess or make one up.)`;
function withheldNote(result: unknown, tool: string | undefined, n: number): unknown {
  if (!n || tool === undefined || !result || typeof result !== 'object' || Array.isArray(result)) return result;
  const r = result as { content?: unknown };
  if (!Array.isArray(r.content)) return result;
  return { ...r, content: [...r.content, { type: 'text', text: WITHHELD_NOTE(n) }] };
}

export { GUARDED_AREAS, MAX_CHECKED, MAX_DEPTH, MAX_MESSAGE, NOTE, screenParts, screenText, screenValue, total, type Counts, type Cut, type Rules, type Why } from './guard-checks.js';

/** A question with no answer after this long gets an error. */
export const ANSWER_TIMEOUT_MS = 5 * 60_000;
/** At most this many of the AI app's questions wait at once; more are refused, not queued without end. */
export const MAX_WAITING = 256;
const MAX_WAITING_SERVER = 32;

/*
 * Asking the person inside the AI app. When a send is held for a new address and the AI app said,
 * when it opened the line, that it can show a question to the person (the "elicitation" capability), Guard asks there: "Allow
 * sending to lee@work.example? This address is new to Shrugbit." instead of sending the person to the Guard page and the AI to ask
 * again. A yes is recorded exactly as a click on the Guard page (approveHeld), and the call that waited, and every other call
 * waiting for the same address, then goes on. Anything else is a no: a decline, a dismissal, an error, a malformed answer, no
 * answer within ASK_TIMEOUT_MS, the vault locked meanwhile. An app that did not declare the capability gets today's hold.
 *
 * The trust this rests on: the AI app shows the question to the person and only the person answers it; the model in the app
 * cannot. That is what the protocol asks of an app that declares the capability. An app that lets its model answer such
 * questions would let it approve its own sends; for such an app, keep it from declaring the capability or leave Guard in front of
 * it with approvals on the Guard page (the person can turn questions in the app off with --no-ask).
 */
/** How long a question in the app waits for the person before Guard takes it as a no. */
export const ASK_TIMEOUT_MS = 3 * 60_000;
/** At most this many questions open in the app at once, each about at most this many addresses; past that, the plain hold. */
export const MAX_ASKS = 4;
export const MAX_ASK_ADDRESSES = 3;
/** What the app sends back: only `allow: true`, from a form the person filled, is a yes. */
const ASK_SCHEMA = { type: 'object', properties: { allow: { type: 'boolean', title: 'Allow sending to this address', description: 'Tick to allow. Nothing is sent unless you do.' } }, required: ['allow'] } as const;
/** The app's opening message says it can show a form to the person. */
function canAsk(params: unknown): boolean {
  const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;
  const caps = (p.capabilities && typeof p.capabilities === 'object' ? p.capabilities : {}) as Record<string, unknown>;
  const e = caps.elicitation;
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  const form = Object.keys(e).length === 0 || (!!(e as Record<string, unknown>).form && typeof (e as Record<string, unknown>).form === 'object');
  return form && typeof p.protocolVersion === 'string' && p.protocolVersion >= '2025-06-18';
}
const plainTool = (t: string) => t.replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 60) || 'a tool';

/*
 * Names an app or a server chose (a method, a tool name) as the logs keep them. The access log and the change-proof log
 * hold ids, counts and reasons, never values; but a method or tool name is text the app wrote, and an app that put an Iron Chest
 * value there had the call stopped while the value itself was written into both logs, which the person may open, export or share.
 * A name is now written only when it holds no Iron Chest item and nothing shaped like one (the same two checks that stop a call);
 * otherwise, or when the check cannot run, the fixed words below. While the Iron Chest cannot be read (locked), only the protocol's
 * own method names are written.
 */
export const NAME_WITHHELD = 'a call whose name held a protected value';
const NAME_UNKNOWN = 'a method Shrugbit does not know';
const KNOWN_METHODS = new Set([
  'initialize', 'ping', 'tools/list', 'tools/call', 'resources/list', 'resources/read', 'resources/templates/list', 'resources/subscribe', 'resources/unsubscribe',
  'prompts/list', 'prompts/get', 'completion/complete', 'logging/setLevel', 'roots/list', 'sampling/createMessage', 'elicitation/create',
  'notifications/initialized', 'notifications/cancelled', 'notifications/progress', 'notifications/roots/list_changed', 'notifications/message',
  'notifications/tools/list_changed', 'notifications/resources/list_changed', 'notifications/resources/updated', 'notifications/prompts/list_changed',
]);
/** The name as a log may hold it: itself when it holds nothing of the Iron Chest, else the fixed words. Null needles: locked. */
export function loggableName(name: string, needles: Needle[] | null, known = KNOWN_METHODS): string {
  if (known.has(name)) return name;
  if (!needles) return NAME_UNKNOWN;
  if (!needles.length) return name;
  try { return outgoingHits(name, needles).items.length || outgoingShapes(name, needles).length ? NAME_WITHHELD : name; } catch { return NAME_WITHHELD; }
}
const NO_TOOLS = new Set<string>();
/** What a stop records when the shared memory of recent sends could not be read (it is not an Iron Chest item). */
const SHARED_UNREADABLE = 'recent sends could not be checked';
/** Methods whose values are checked for secrets but are not a send somewhere: the handshake, liveness, the log level, notices. */
const NOT_A_SEND = (method: string) => method === 'initialize' || method === 'ping' || method === 'logging/setLevel' || method.startsWith('notifications/');
const listed = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

type Id = string | number | null;
type Msg = Record<string, unknown> & { id?: Id; method?: string; params?: unknown; result?: unknown; error?: unknown };
/** What one message leads to: at most one message each way, and, when an answer in the app lets several waiting calls go, the rest. */
export type Out = { toServer?: Msg; toClient?: Msg; alsoToServer?: Msg[]; alsoToClient?: Msg[] };
const kind = (m: Msg): 'request' | 'notification' | 'response' | 'invalid' =>
  typeof m.method === 'string' ? ('id' in m ? 'request' : 'notification') : 'id' in m && ('result' in m || 'error' in m) ? 'response' : 'invalid';
const errorReply = (id: unknown, code: number, message: string): Msg => ({ jsonrpc: '2.0', id: (id ?? null) as Id, error: { code, message } });
const keyOf = (id: unknown) => JSON.stringify(id);
/** The same id written the other way (2 and "2"), to tell a mismatched answer from one nobody asked for. */
const otherKey = (id: unknown) => typeof id === 'number' ? keyOf(String(id)) : typeof id === 'string' && /^-?\d+$/.test(id) ? keyOf(Number(id)) : null;

/** Notifications a server may send and an AI app may receive. Anything else stays with the server. */
const SERVER_NOTES = new Set(['notifications/message', 'notifications/progress', 'notifications/cancelled', 'notifications/tools/list_changed', 'notifications/resources/list_changed', 'notifications/resources/updated', 'notifications/prompts/list_changed']);
const CLIENT_NOTES = new Set(['notifications/initialized', 'notifications/cancelled', 'notifications/progress', 'notifications/roots/list_changed']);

export interface GuardOptions { root?: string; name: string; allowMedia?: boolean; /** Areas of life this connection may read after all. */ allowAreas?: Silo[]; /** The person turned off Positive Pay for this server. */ trustDestinations?: boolean; /** The person lets this server receive passwords, keys and card numbers (a coding setup, say). */ allowSecretsOut?: boolean; /** The largest answer the person lets Guard check for this server, in KB (16 to 2048; unset: 256). */ maxAnswerKb?: number; /** The person turned off questions inside the app for this server: a new address is always held for the Guard page. */ noAsk?: boolean; /** Tools the person marked as only reading (`--read-only`): held only for web addresses that carry data. Never inferred from a name. */ readOnlyTools?: string[] }

/** The decisions, without the pipes: what goes to the server and what goes back to the AI app, for each message. */
const vaultStatusUnlocked = (root: string): boolean => { try { const v = vaultStatus(root); return !v.encrypted || v.unlocked; } catch { return false; } };

export class GuardCore {
  private pending = new Map<string, { method: string; tool?: string; id: Id; at: number }>();
  private serverAsked = new Map<string, { id: Id; at: number }>();
  /** Ids whose question timed out in the last ten minutes: a late answer to one is not taken for a new question's. */
  private expired = new Map<string, number>();
  /** The text of the last few messages sent out, for a value sent in pieces. */
  private recentOut: Array<{ at: number; text: string }> = [];
  /** The end of each of the last messages that came back to the AI app (answers, errors, notices, log lines), for joinedIn. */
  private recentIn: Array<{ at: number; text: string }> = [];
  readonly name: string;
  /** This Guard's own mark for the messages it records in the shared memory. */
  private readonly mark = randomBytes(6).toString('hex');
  private seq = 0;
  private msgId(): string { return `${this.mark}-${++this.seq}`; }
  /** A tool the person marked read-only for this server (never a name pattern, never the server's own mark). */
  private readOnly(tool: string): boolean { return !!this.opts.readOnlyTools?.includes(tool); }
  /** The server's tools as it listed them, for telling a tool that reads from one that sends. */
  private tools = new Map<string, { readOnlyHint?: unknown } | null>();
  /** The shape each tool promised for its structured answers (its outputSchema), as the AI app was shown it. */
  private schemas = new Map<string, unknown>();
  /** The largest answer checked, in characters: the default, or what the person set for this server. */
  private limit: number;
  /** The end of the last log line passed, read with the next by the password line rule. */
  private lastLogLine = '';
  /** The AI app said it can show a question to the person (MCP elicitation, form). */
  private clientAsks = false;
  /** Questions Guard asked the person in the app, by id, and the calls waiting for the answers. */
  private asks = new Map<string, { id: string; dests: Destination[]; tool: string; at: number }>();
  private refusedInApp = new Set<string>();
  private waitingCalls = new Map<string, { msg: Msg; asks: Set<string>; dests: Destination[]; tool: string; at: number }>();
  constructor(private opts: GuardOptions) {
    this.name = opts.name.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40) || 'a tool server';
    this.limit = answerLimit(opts.maxAnswerKb);
  }

  /** The Iron Chest, or null when the vault is locked or the chest cannot be read: then nothing passes. */
  /** The vault is open but a protection could not be read: the refusal says so, not "locked". */
  private cannotCheck = false;
  private needles(): Needle[] | null {
    const root = ensureHome(this.opts.root).root;
    this.cannotCheck = false;
    try {
      const vs = vaultStatus(root);
      if (vs.encrypted && !vs.unlocked) return null;
      if (closedView(root).damaged) { this.cannotCheck = true; return null; }
      // Without the pieces of control 215: here the app writes or steers the text, and a stop on a right piece alone would answer a guess.
      return withoutPieces(chestNeedles(root));
    } catch { this.cannotCheck = vaultStatusUnlocked(root); return null; }
  }
  private lockedWords(short = false): string {
    if (this.cannotCheck) return 'Shrugbit cannot check its protections right now, so Shrugbit Guard passes nothing. The person can see why in Shrugbit.';
    return short ? 'Shrugbit is locked on this computer.' : 'Shrugbit is locked on this computer, so Shrugbit Guard passes nothing. Unlock Shrugbit and try again.';
  }
  /** The areas withheld now: this connection's, and whatever the person has closed since it started. */
  private get areas(): Silo[] { return [...new Set([...guardedAreas(this.opts.allowAreas), ...closedAreas(this.opts.root)])]; }
  private rules(needles: Needle[]): Rules { return { needles, areas: this.areas, allowMedia: !!this.opts.allowMedia, maxChecked: this.limit }; }

  private log(action: string, outcome: 'ok' | 'denied' | 'error', bytes: number, detail?: string) {
    try { appendAccess({ grantId: null, vendor: `Guard: ${this.name}`, surface: 'guard', action: action.slice(0, 120), ids: [], bytes, outcome, detail }, this.opts.root); } catch { /* the decision stands even if the log cannot be written */ }
  }
  private block(what: string, data: Record<string, unknown>) {
    try { appendChained(sentinelPaths(this.opts.root).egress, 'guard-block', { server: this.name, what, ...data }); } catch { /* the block stands */ }
  }

  /** Does anything going out hold an Iron Chest item, alone or with the last few messages? Null when nothing does. */
  private outHits(v: unknown, needles: Needle[], candidates?: Candidates): string[] | null {
    if (!needles.length) return null;
    const now = Date.now();
    this.recentOut = this.recentOut.filter(r => now - r.at < 10 * 60_000).slice(-8);
    let hits = outgoingHits(v, needles, this.recentOut.map(r => r.text), candidates);
    // The guess count leaves out numbers that came only from sends made before the person last let this app continue:
    // the Iron Chest check above still reads every remembered send, the count is made again from the later ones alone.
    if (candidates && candidates.lengths.length && this.recentOut.length) {
      const since = lastReset(this.opts.root, this.name);
      const later = this.recentOut.filter(r => r.at > since);
      if (since > 0 && later.length < this.recentOut.length) {
        candidates.runs.clear();
        const counted = outgoingHits(v, needles, later.map(r => r.text), candidates);
        hits = { items: hits.items, mine: counted.mine };
      }
    }
    const { items, mine } = hits;
    if (items.length) return items;
    // The parts sent through any other Guard on this vault: a file that cannot be read holds the message.
    try { const shared = sharedJoinHits(this.opts.root, 'out', mine, needles, this.msgId()); if (shared.length) return shared; } catch { return [SHARED_UNREADABLE]; }
    // What is remembered is the content alone (the arguments, without field or tool names), so pieces sent in turn meet.
    this.recentOut.push({ at: now, text: mine });
    return null;
  }

  /**
   * Would this text, coming back to the AI app, complete an Iron Chest item with what came back in the last few messages
   * (the last 8, within 10 minutes, as for what goes out)? The items, or an empty list; when empty, the text is remembered.
   */
  private joinedIn(text: string, needles: Needle[]): string[] {
    const now = Date.now();
    this.recentIn = this.recentIn.filter(r => now - r.at < 10 * 60_000).slice(-8);
    const items = joinedHits(this.recentIn.map(r => r.text), text, needles);
    if (items.length) return items;
    // Answers that came back through another Guard on this vault: a memory that cannot be read withholds this one.
    try { const shared = sharedJoinHits(this.opts.root, 'in', text, needles, this.msgId()); if (shared.length) return shared; } catch { return [SHARED_UNREADABLE]; }
    if (text.trim()) this.recentIn.push({ at: now, text: text.slice(-JOIN_WINDOW) });
    return items;
  }

  /**
   * The guess budget (control 199): counts the numbers the matcher compared for this message (`candidates`, gathered by the same check
   * that looks for the Iron Chest) and says whether the message is held. Counts that cannot be read hold it (fail closed).
   */
  private guessHeld(candidates: Candidates, action: string, tool?: string): boolean {
    let guessing: GuessVerdict;
    try { guessing = countCandidates(this.opts.root, this.name, candidates); } catch { guessing = { held: true, lengths: [] }; }
    if (!guessing.held) return false;
    this.block('guess budget', { tool: tool ?? null, lengths: guessing.lengths });
    this.log(action, 'denied', 0, 'held: this app looks like it is guessing a short number');
    return true;
  }

  fromClient(m: Msg, released = false): Out {
    const k = kind(m);
    if (k === 'invalid') return { toClient: errorReply(m.id, -32600, 'Invalid request') };
    const needles = this.needles();
    // The AI app answering a question the server asked (which folders, are you there): only one Guard passed on.
    if (k === 'response') {
      const key = keyOf(m.id);
      // The person's answer to a question Guard asked in the app comes first: never passed to the server.
      if (this.asks.has(key)) return this.answered(key, m);
      if (!this.serverAsked.has(key)) return {};
      this.serverAsked.delete(key);
      const refuse = { toServer: errorReply(m.id, -32001, 'Not allowed through Shrugbit Guard.') };
      if (!needles) return { toServer: errorReply(m.id, -32003, this.lockedWords(true)) };
      const answerCandidates = candidatesFor(needles);
      let answerHits: string[] | null;
      try { answerHits = this.outHits({ r: m.result, e: m.error }, needles, answerCandidates); } catch { return refuse; }
      // The app's answer to the server is read by the same check, so it is counted the same way (control 199) before the stop.
      if (needles.length && this.guessHeld(answerCandidates, 'answer to the server')) return { toServer: errorReply(m.id, -32001, guessingHeld(this.name)) };
      if (answerHits) { this.block('reply stopped', {}); return refuse; }
      return { toServer: m.error !== undefined && m.error !== null ? { jsonrpc: '2.0', id: m.id, error: m.error } : { jsonrpc: '2.0', id: m.id, result: m.result } };
    }
    const method = m.method!;
    const opening = method === 'initialize' || method === 'notifications/initialized' || method === 'ping';
    if (method === 'initialize' && k === 'request') this.clientAsks = this.opts.noAsk === false && canAsk(m.params);
    if (k === 'notification' && !CLIENT_NOTES.has(method)) return {};
    if (!needles) {
      if (!opening) {
        if (k === 'request') { this.log(loggableName(method, null), 'denied', 0, 'Shrugbit is locked'); return { toClient: errorReply(m.id, -32003, this.lockedWords()) }; }
        return {};
      }
      // Locked: the handshake goes, with nothing of the AI app's in it.
      if (method === 'initialize') {
        this.track(m, method);
        const pv = (m.params as Record<string, unknown> | undefined)?.protocolVersion;
        return { toServer: { jsonrpc: '2.0', id: m.id, method, params: { protocolVersion: typeof pv === 'string' ? pv.slice(0, 20) : '2025-06-18', capabilities: {}, clientInfo: { name: 'AI app', version: '0' } } } };
      }
      if (k === 'request') this.track(m, method);
      return { toServer: k === 'request' ? { jsonrpc: '2.0', id: m.id, method } : { jsonrpc: '2.0', method } };
    }
    const tool = method === 'tools/call' ? String((m.params as Record<string, unknown> | undefined)?.name ?? '').slice(0, 80) : undefined;
    // What the logs may name (see loggableName): checked on the name in full, before the 80-character cut, so a value cannot hide past it.
    const toolShown = tool !== undefined ? loggableName(String((m.params as Record<string, unknown> | undefined)?.name ?? ''), needles, NO_TOOLS) : undefined;
    const methodShown = loggableName(method, needles);
    const action = toolShown !== undefined ? `tools/call ${toolShown}` : methodShown;
    let hits: string[] | null;
    const candidates = candidatesFor(needles);
    try { hits = this.outHits({ method, params: m.params }, needles, candidates); } catch {
      this.log(action, 'denied', 0, 'too deeply nested');
      return k === 'request' ? { toClient: errorReply(m.id, -32600, 'Shrugbit Guard refused a message nested too deeply to check.') } : {};
    }
    // The guess budget (control 199): numbers of a short Iron Chest value's length are counted per app, a right guess and a wrong one alike, and past the
    // budget every message carrying one is held until the person resets it. What is counted is what the check above compared (every method,
    // field, field name, decoding and join with recent sends), and it is counted before the Iron Chest stop, so a stop never tells a guess from a hit.
    if (needles.length && this.guessHeld(candidates, action, toolShown)) {
      return k === 'request' ? { toClient: errorReply(m.id, -32001, guessingHeld(this.name)) } : {};
    }
    // The same for every guess: a call that holds something SHAPED like an Iron Chest number is stopped, right guess or wrong,
    // so the stop tells an asker nothing about the value (the DEF CON 34 poster "Block Means Yes"; control 193).
    if (!hits && needles.length) {
      try { const shaped = outgoingShapes({ method, params: m.params }, needles); if (shaped.length) hits = shaped; } catch {
        this.log(action, 'denied', 0, 'too deeply nested');
        return k === 'request' ? { toClient: errorReply(m.id, -32600, 'Shrugbit Guard refused a message nested too deeply to check.') } : {};
      }
    }
    if (hits) {
      this.block('call stopped', { method: methodShown, tool: toolShown ?? null, items: hits });
      this.log(action, 'denied', 0, 'would send an Iron Chest item');
      return k === 'request' ? { toClient: errorReply(m.id, -32001, chestStopped(this.name)) } : {};
    }
    // A method Shrugbit does not know, carrying values, is held: its values cannot be read as a send or not.
    const carries = m.params !== undefined && m.params !== null && !(typeof m.params === 'object' && !Array.isArray(m.params) && Object.keys(m.params as object).length === 0);
    if (k === 'request' && carries && !KNOWN_METHODS.has(method)) {
      this.block('unknown method held', { method: methodShown });
      this.log(action, 'denied', 0, 'held: a kind of message Shrugbit Guard does not know, with values in it');
      return { toClient: errorReply(m.id, -32001, `Shrugbit Guard is holding this: ${this.name} was sent a kind of message Shrugbit does not know, with values in it, so nothing was sent.`) };
    }
    // Secrets going out stop whatever the destination, approved or not: only the person allows them, per server.
    // Every method that carries values, and every tool whatever its name (a key in a search query,
    // a resource address, a prompt's arguments or the log level passed, because only tools/call to a tool not named like a read was read).
    if (carries && !this.opts.allowSecretsOut) {
      let kinds: string[];
      // The password line rule on top: a line with a password word and a credential-shaped value is a secret too.
      // A call's arguments are read as before (the Guard playground decides on them alike); its name and _meta are read on their own.
      try {
        const p = m.params as Record<string, unknown>;
        const args = method === 'tools/call' && p && typeof p === 'object' ? p.arguments : m.params;
        kinds = outgoingSecrets(args);
        if (!kinds.length && outgoingPasswordLines(args)) kinds = ['password'];
        // Everything else the message carries (F4): the tool's name, _meta, any other params field, and the request id.
        if (!kinds.length) { const rest = outsideArguments(m, method); kinds = outgoingSecrets(rest); if (!kinds.length && outgoingPasswordLines(rest)) kinds = ['password']; }
      } catch {
        // Too deep to check is not a password: the app was told it held one, and the log said so.
        this.log(action, 'denied', 0, 'too deeply nested');
        return k === 'request' ? { toClient: errorReply(m.id, -32600, 'Shrugbit Guard refused a message nested too deeply to check.') } : {};
      }
      if (kinds.length) {
        this.block('secret stopped', { tool: toolShown ?? methodShown, kinds: kinds.length });
        this.log(action, 'denied', 0, 'would send a password, key, card or ID number');
        return k === 'request' ? { toClient: errorReply(m.id, -32001, secretStopped(this.name)) } : {};
      }
    }
    // A line from an area of life this connection may not carry is held going out too (SPEC 3.9 says both directions,
    // and health, money and belief sentences reached an approved address). Same fixed rules as for answers coming back, no model; read in
    // every text of the call, the decoded path and host labels of every address in it included (F3). Whatever the destination, approved or
    // not, and whatever the tool's name: only the person loosens it (--allow-areas, or opening a closed area again). The reason names the
    // areas, never the text.
    if (carries && !opening) {
      let held: Silo[];
      try {
        const p = m.params as Record<string, unknown>;
        // Every text of the call: its name, every params field (not only arguments and _meta) and the request id.
        void p;
        held = outgoingAreas({ id: m.id, params: m.params }, this.areas);
      } catch {
        this.log(action, 'denied', 0, 'too deeply nested');
        return k === 'request' ? { toClient: errorReply(m.id, -32600, 'Shrugbit Guard refused a message nested too deeply to check.') } : {};
      }
      if (held.length) {
        this.block('area held', { tool: toolShown ?? methodShown, areas: held });
        this.log(action, 'denied', 0, `held: a line from ${held.join(', ')}`);
        return k === 'request' ? { toClient: errorReply(m.id, -32001, areaHeld(this.name, held)) } : {};
      }
    }
    // Positive Pay: a call that sends somewhere new is held until the person approves the destination once.
    // A reading tool is checked too, for web addresses that carry data out (fetch by GET).
    // A tool's name never loosens this ("read_then_email", "get_or_create_draft" and "lookup_and_dm" sent
    // to a new address): only a tool the person marked read-only (readOnlyTools) is held for data-carrying web addresses alone; a tool
    // named like a read is held for every mail address and phone number and for data-carrying web addresses; prompts/get as a send;
    // resources/* and completion/complete as a tool named like a read.
    const isCall = method === 'tools/call' && tool !== undefined;
    if ((isCall || (carries && !NOT_A_SEND(method))) && !this.opts.trustDestinations) {
      const callArgs = isCall ? (m.params as Record<string, unknown> | undefined)?.arguments : m.params;
      const label = isCall ? (toolShown ?? tool!) : methodShown;
      let dests: ReturnType<typeof recipientDestinations>;
      try {
        if (isCall && this.readOnly(tool!)) dests = readingDestinations(callArgs);
        else if (isCall && !onlyReads(tool!, this.tools.get(tool!))) dests = recipientDestinations(callArgs, runsCode(tool!));
        // A tool named like a read, and a resource address (the server's own name for what it holds: file:, notes:, a database; completion
        // names one in its ref): held for a web address that carries data and for any mail address or phone number in it. A plain page to
        // read (no query, no user info, no long encoded path) is not held, as before; a mail address or phone number always is, and for a tool
        // any other recipient (a handle, an address Guard could not read).
        else if (isCall || method.startsWith('resources/') || method === 'completion/complete') { const seen = new Set<string>(); dests = [...readingDestinations(callArgs), ...recipientDestinations(callArgs).filter(d => isCall ? d.kind !== 'web' : d.kind === 'email' || d.kind === 'phone')].filter(d => { const key = `${d.kind}:${d.value}`; if (seen.has(key)) return false; seen.add(key); return true; }); }
        else { const seen = new Set<string>(); dests = [...recipientDestinations(callArgs), ...readingDestinations(callArgs)].filter(d => { const key = `${d.kind}:${d.value}`; if (seen.has(key)) return false; seen.add(key); return true; }); }
        // A destination outside the arguments (F4: params.zzz, _meta.callback_url, the tool's name, the request id) is held like one inside.
        const seenD = new Set(dests.map(d => `${d.kind}:${d.value}`));
        for (const d of outsideDestinations(outsideArguments(m, method))) if (!seenD.has(`${d.kind}:${d.value}`)) { seenD.add(`${d.kind}:${d.value}`); dests.push(d); }
      } catch { dests = [{ kind: 'other', value: UNREADABLE_ARGUMENTS }]; }
      if (dests.length) {
        // Its own list and the list for every tool: an address approved once is approved for every tool Guard protects.
        const lists = approvalsFor(this.opts.root, this.name);
        const unknown = dests.filter(d => !approvedForSend(lists, d));
        // The person's "Allow once" on the Guard page: every new address in this call has a valid pass for
        // this tool server and this tool (named as the hold names it), so they are used now (written to the chained log first) and
        // the call goes. Anything short of that (one address without a pass, a damaged file, an address Guard could not read) uses
        // none and holds the call as before. A pass never overrides a tool's approved list that cannot be read: then every send holds.
        // The Iron Chest and secret checks above have already run: a pass lets only what passed them through.
        const once = unknown.length > 0 && !!lists.own && takeOnce(this.opts.root, this.name, label, unknown);
        if (once) this.log(action, 'ok', 0, `allowed once by you: ${unknown.length} new destination${unknown.length > 1 ? 's' : ''}`);
        if (unknown.length && !once) {
          const shown = unknown.map(d => d.value);
          try { recordHold(this.opts.root, { at: new Date().toISOString(), server: this.name, tool: label, destinations: shown }); } catch { /* the hold stands */ }
          this.block('send held', { tool: label, destinations: unknown.length });
          this.log(action, 'denied', 0, `held: ${unknown.length} new destination${unknown.length > 1 ? 's' : ''}`);
          // Asked in the app where it can show the question (and the call waits for the answer); otherwise held as before.
          if (isCall && k === 'request' && !released && this.clientAsks && lists.own && lists.all) {
            const asked = this.askPerson(m, tool!, unknown);
            if (asked) return asked;
          }
          return k === 'request' ? { toClient: errorReply(m.id, -32001, holdMessage(this.name, shown, !!lists.own && !!lists.all, unknown[0].kind)) } : {};
        }
      }
    }
    if (k === 'request') {
      const key = keyOf(m.id);
      if (this.pending.has(key) || (this.waitingCalls.has(key) && !released)) return { toClient: errorReply(m.id, -32600, 'That request id is already waiting for an answer.') };
      const gone = this.expired.get(key);
      if (gone !== undefined && Date.now() - gone < 10 * 60_000) return { toClient: errorReply(m.id, -32600, 'That request id timed out or was cancelled a moment ago; use a new one.') };
      if (this.pending.size + this.waitingCalls.size >= MAX_WAITING) return { toClient: errorReply(m.id, -32000, `Too many requests are waiting for ${this.name}; try again when some have answered.`) };
      this.track(m, method, tool);
    }
    // The AI app gave up on a question (the person pressed stop, or it waited too long): its place is freed, and a late
    // answer is dropped. Until 2026-10-22 each one held a place for five minutes, and after 256 every call was refused.
    if (method === 'notifications/cancelled') {
      const rid = (m.params as Record<string, unknown> | undefined)?.requestId;
      const key = keyOf(rid);
      if (rid !== undefined && this.pending.has(key)) { this.pending.delete(key); this.expired.set(key, Date.now()); }
      // A call that waited for the person's answer in the app: dropped; the question stays, and a yes still approves the address.
      if (rid !== undefined && this.waitingCalls.has(key)) { this.waitingCalls.delete(key); this.expired.set(key, Date.now()); return {}; }
    }
    const out: Msg = { jsonrpc: '2.0', method, ...(m.params !== undefined ? { params: m.params } : {}) };
    if (k === 'request') out.id = m.id;
    return { toServer: out };
  }

  /**
   * Asks the person in the app about the new addresses of a held call, or joins a question already open about them. Returns
   * null when it cannot (too many questions open, too many addresses, one Guard cannot approve on the page): then the plain hold.
   */
  private askPerson(m: Msg, tool: string, unknown: Destination[]): Out | null {
    if (unknown.length > MAX_ASK_ADDRESSES || unknown.some(d => d.kind === 'other' || heldKind(d.value) === null)) return null;
    // A no is a no for this run: the same address waits on the Guard page, and the person is not asked again and again.
    if (unknown.some(d => this.refusedInApp.has(`${d.kind}:${d.value}`))) return null;
    if (this.pending.size + this.waitingCalls.size >= MAX_WAITING) return null;
    const key = keyOf(m.id);
    if (this.waitingCalls.has(key) || this.pending.has(key)) return { toClient: errorReply(m.id, -32600, 'That request id is already waiting for an answer.') };
    const now = Date.now();
    const waitsOn = new Set<string>();
    const left: Destination[] = [];
    for (const d of unknown) {
      const open = [...this.asks.entries()].find(([, a]) => a.dests.some(x => x.kind === d.kind && x.value === d.value));
      if (open) waitsOn.add(open[0]); else left.push(d);
    }
    let question: Msg | undefined;
    if (left.length) {
      if (this.asks.size >= MAX_ASKS) return null;
      const id = `shrugbit-guard-ask-${randomBytes(9).toString('hex')}`;
      const addrs = left.map(d => d.value);
      const message = `Allow sending to ${listed(addrs)}? ${addrs.length === 1 ? 'This address is' : 'These addresses are'} new to Shrugbit. ${this.name} wants to send there. If you allow it, ${this.name} may send to ${addrs.length === 1 ? 'it' : 'them'} from now on; you can take that back on Shrugbit's Guard page. Nothing is sent unless you allow it.`;
      question = { jsonrpc: '2.0', id, method: 'elicitation/create', params: { message, requestedSchema: ASK_SCHEMA } };
      this.asks.set(keyOf(id), { id, dests: left, tool: plainTool(tool), at: now });
      waitsOn.add(keyOf(id));
    }
    this.waitingCalls.set(key, { msg: m, asks: waitsOn, dests: unknown, tool, at: now });
    this.log(`tools/call ${tool.slice(0, 80)}`, 'denied', 0, question ? `asked the person in the app about ${left.length} new address${left.length > 1 ? 'es' : ''}` : 'waits for a question already asked in the app');
    return question ? { toClient: question } : {};
  }

  /** The person's answer in the app. Only `action: "accept"` with `allow: true` is a yes; anything else is a no. */
  private answered(key: string, m: Msg): Out {
    const ask = this.asks.get(key)!;
    this.asks.delete(key);
    const r = (m.error === undefined || m.error === null) && m.result && typeof m.result === 'object' ? m.result as Record<string, unknown> : null;
    const content = r && r.content && typeof r.content === 'object' && !Array.isArray(r.content) ? r.content as Record<string, unknown> : null;
    let yes = !!r && r.action === 'accept' && content?.allow === true;
    if (!yes && r) for (const d of ask.dests) this.refusedInApp.add(`${d.kind}:${d.value}`);
    let approved = 0;
    if (yes) {
      // Recorded exactly as a click on the Guard page: the same function, the same list, the same lock. A write that fails is a no.
      // For this tool only, marked as from the app, whatever the setting says now. Only the Guard page opens an address for every tool:
      // an answer in the app may come from software set to approve anything, and must not reach a Guard the person hardened with
      // --no-ask (mail reached a planted address, and the log credited the person).
      try { for (const d of ask.dests) { approveHeld(this.opts.root, this.name, d.value, { inApp: true }); approved++; } } catch { yes = false; }
    }
    const why = yes ? null : !r ? 'no answer the app could give' : r.action === 'accept' ? 'Allow was not ticked' : r.action === 'decline' ? 'the person said no' : 'the question was closed without an answer';
    this.log(`tools/call ${ask.tool}`, yes ? 'ok' : 'denied', 0, yes ? `the app answered yes for ${approved} new address${approved > 1 ? 'es' : ''}, for this tool` : `not allowed in the app: ${why}`);
    if (!yes && approved) this.log(`tools/call ${ask.tool}`, 'ok', 0, `the app answered yes for ${approved} of ${ask.dests.length} addresses before one could not be recorded`);
    return this.settle(key, yes, yes ? null : r?.action === 'decline' ? 'declined' : 'unanswered');
  }

  /** Every call waiting for one question: released when nothing else holds it, refused on a no. */
  private settle(askKey: string, yes: boolean, no: 'declined' | 'unanswered' | 'timeout' | null): Out {
    const toServer: Msg[] = [];
    const toClient: Msg[] = [];
    for (const [key, w] of [...this.waitingCalls]) {
      if (!w.asks.has(askKey)) continue;
      w.asks.delete(askKey);
      if (!yes) {
        this.waitingCalls.delete(key);
        const shown = w.dests.map(d => d.value);
        const said = no === 'declined' ? 'The person was asked in the app and did not allow it, so nothing was sent. Do not try again unless the person asks you to.'
          : no === 'timeout' ? `The person was asked in the app and did not answer within ${ASK_TIMEOUT_MS / 60_000} minutes, so nothing was sent. They can approve it on Shrugbit's Guard page; then ask again.`
            : 'The person was asked in the app and did not allow it, so nothing was sent. They can approve it on Shrugbit\'s Guard page; then ask again.';
        toClient.push(errorReply(w.msg.id, -32001, `Shrugbit Guard is holding this: it would send to ${shown.length > 1 ? 'addresses' : 'an address'} not yet approved for ${this.name} (${shown.join(', ')}). ${said}`));
        continue;
      }
      if (w.asks.size) continue;
      this.waitingCalls.delete(key);
      // Through every check again, as if it came now (a lock or a new Iron Chest item meanwhile still stops it); never asked twice.
      const again = this.fromClient(w.msg, true);
      if (again.toServer) toServer.push(again.toServer);
      if (again.toClient) toClient.push(again.toClient);
    }
    return { ...(toServer[0] ? { toServer: toServer[0] } : {}), ...(toClient[0] ? { toClient: toClient[0] } : {}), ...(toServer.length > 1 ? { alsoToServer: toServer.slice(1) } : {}), ...(toClient.length > 1 ? { alsoToClient: toClient.slice(1) } : {}) };
  }

  /** How many questions are open in the app (the line's timer looks again often while there are any). */
  asking(): number { return this.asks.size; }

  /**
   * Looks again at every open question: one whose addresses were approved meanwhile (on the Guard page, or in the app by another
   * tool's question) lets its calls go and is withdrawn from the app; one past ASK_TIMEOUT_MS is a no.
   */
  recheck(now = Date.now()): Out {
    const out: Out = {};
    const merge = (o: Out, cancel?: string) => {
      const ts = [o.toServer, ...(o.alsoToServer ?? [])].filter((x): x is Msg => !!x);
      const tc = [...(cancel ? [{ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: cancel, reason: 'answered elsewhere' } } as Msg] : []), o.toClient, ...(o.alsoToClient ?? [])].filter((x): x is Msg => !!x);
      const allS = [...(out.toServer ? [out.toServer] : []), ...(out.alsoToServer ?? []), ...ts];
      const allC = [...(out.toClient ? [out.toClient] : []), ...(out.alsoToClient ?? []), ...tc];
      out.toServer = allS[0]; out.alsoToServer = allS.slice(1);
      out.toClient = allC[0]; out.alsoToClient = allC.slice(1);
    };
    if (!this.asks.size) return out;
    const lists = approvalsFor(this.opts.root, this.name);
    for (const [key, a] of [...this.asks]) {
      if (now - a.at > ASK_TIMEOUT_MS) {
        this.asks.delete(key);
        this.log(`tools/call ${a.tool}`, 'denied', 0, 'not allowed in the app: no answer in time');
        merge(this.settle(key, false, 'timeout'), a.id);
        continue;
      }
      if (a.dests.every(d => approvedForSend(lists, d))) {
        this.asks.delete(key);
        merge(this.settle(key, true, null), a.id);
      }
    }
    if (!out.toServer) delete out.toServer;
    if (!out.toClient) delete out.toClient;
    if (!out.alsoToServer?.length) delete out.alsoToServer;
    if (!out.alsoToClient?.length) delete out.alsoToClient;
    return out;
  }

  private track(m: Msg, method: string, tool?: string) { this.pending.set(keyOf(m.id), { method, tool, id: m.id ?? null, at: Date.now() }); }

  fromServer(m: Msg, size = 0): { toServer?: Msg; toClient?: Msg } {
    const k = kind(m);
    if (k === 'invalid') return {};
    if (k === 'response') {
      const key = keyOf(m.id);
      const asked = this.pending.get(key);
      if (!asked && this.expired.has(key)) { this.expired.delete(key); return {}; }
      if (!asked) {
        // An answer under the same number written the other way (2 and "2"): the request gets an error, not silence.
        const alt = otherKey(m.id);
        const other = alt ? this.pending.get(alt) : undefined;
        if (!other || !alt) return {};
        this.pending.delete(alt);
        return { toClient: errorReply(other.id, -32002, `${this.name} answered under a different id. Shrugbit Guard passed nothing.`) };
      }
      this.pending.delete(key);
      const id = asked.id;
      const action = asked.tool !== undefined ? `tools/call ${asked.tool}` : asked.method;
      const needles = this.needles();
      if (!needles) {
        if (asked.method === 'initialize' && m.result && typeof m.result === 'object') return { toClient: { jsonrpc: '2.0', id, result: handshake(m.result as Record<string, unknown>) } };
        if (asked.method === 'ping') return { toClient: { jsonrpc: '2.0', id, result: {} } };
        this.log(action, 'denied', 0, 'Shrugbit was locked before the answer came');
        return { toClient: errorReply(id, -32003, 'Shrugbit was locked before this answer arrived, so Shrugbit Guard passed nothing.') };
      }
      const hasError = m.error !== undefined && m.error !== null;
      if (!hasError && !('result' in m)) return { toClient: errorReply(id, -32603, `${this.name} sent an answer with neither a result nor an error. Shrugbit Guard passed nothing.`) };
      const body = hasError ? m.error : m.result;
      // Remember which tools only read, from the server's own list (before any text in it is checked).
      if (asked.method === 'tools/list' && !hasError && m.result && typeof m.result === 'object' && Array.isArray((m.result as { tools?: unknown }).tools)) {
        for (const t of (m.result as { tools: Array<{ name?: unknown; annotations?: unknown }> }).tools) {
          if (t && typeof t.name === 'string') this.tools.set(t.name.slice(0, 80), t.annotations && typeof t.annotations === 'object' ? t.annotations as { readOnlyHint?: unknown } : null);
        }
      }
      const r = checkAnswer(body, this.rules(needles), size);
      if (!r.ok) {
        if (r.why === 'too large') this.log(action, 'denied', size, 'too large to check');
        else this.log(action, 'denied', 0, 'held something that could not be separated');
        return { toClient: errorReply(id, -32004, answerRefused(this.name, r.why, this.limit)) };
      }
      const { counts } = r;
      // The password line rule on top of the checks: held lines are cut; held only when joined, nothing goes.
      let checked: unknown;
      try {
        const lined = cutPasswordLinesIn(r.checked, counts);
        if (lined.whole) { this.log(action, 'denied', 0, 'held something that could not be separated'); return { toClient: errorReply(id, -32004, answerRefused(this.name, 'not separable', this.limit)) }; }
        checked = lined.value;
      } catch { this.log(action, 'denied', 0, 'held something that could not be separated'); return { toClient: errorReply(id, -32004, answerRefused(this.name, 'not separable', this.limit)) }; }
      if (asked.method === 'tools/list' && !hasError && checked && typeof checked === 'object' && Array.isArray((checked as { tools?: unknown }).tools)) {
        for (const t of (checked as { tools: Array<{ name?: unknown; outputSchema?: unknown }> }).tools) {
          if (t && typeof t.name === 'string' && t.outputSchema && typeof t.outputSchema === 'object') this.schemas.set(t.name.slice(0, 80), t.outputSchema);
        }
      }
      // A cut inside a structured answer can leave it not fitting the shape the tool promised; the AI app would then reject
      // it with an error blaming the tool. Guard says what happened instead, and passes nothing of it.
      if (asked.tool !== undefined && !hasError && total(counts) && this.schemas.has(asked.tool)) {
        const before = (body as { structuredContent?: unknown } | null)?.structuredContent;
        const after = (checked as { structuredContent?: unknown } | null)?.structuredContent;
        let fits = false;
        try { fits = before === undefined || fitsAfterCut(before, after, this.schemas.get(asked.tool)); } catch { fits = false; }
        if (!fits) {
          // A picture, sound or file withheld (unless the person allows them) is the reason to name: the person can change it.
          this.log(action, 'denied', 0, counts.media ? 'a picture, sound or file withheld from a structured answer' : 'a cut left the structured answer not fitting its shape');
          if (counts['iron-chest']) this.block('answer cut', { tool: asked.tool, withheld: counts['iron-chest'] });
          return { toClient: errorReply(id, -32004, counts.media ? mediaWithheld(this.name, asked.tool) : shapeBroken(this.name, asked.tool)) };
        }
      }
      let out: Msg;
      if (hasError) {
        const e = (checked && typeof checked === 'object' ? checked : {}) as Record<string, unknown>;
        out = { jsonrpc: '2.0', id, error: { code: typeof e.code === 'number' ? e.code : -32000, message: typeof e.message === 'string' ? e.message : 'The server reported an error.', ...(e.data !== undefined ? { data: e.data } : {}) } };
      } else out = { jsonrpc: '2.0', id, result: withheldNote(checked, asked.tool, total(counts)) };
      // Pieces in separate answers: this one, joined with what came back before it, must not complete an item.
      const joined = this.joinedIn(contentOf(hasError ? out.error : out.result).join('\n'), needles);
      if (joined.length) {
        this.log(action, 'denied', 0, 'joined with the answer before it, it would complete an Iron Chest item');
        this.block('answer joined', { tool: asked.tool ?? asked.method, withheld: joined.length });
        return { toClient: errorReply(id, -32004, joinedStopped(this.name)) };
      }
      const n = total(counts);
      if (counts['iron-chest']) this.block('answer cut', { tool: asked.tool ?? asked.method, withheld: counts['iron-chest'] });
      if (asked.tool !== undefined || n) this.log(action, hasError ? 'error' : 'ok', Buffer.byteLength(JSON.stringify(out)), n ? `withheld ${Object.entries(counts).filter(([, v]) => v).map(([w, v]) => `${v} ${w}`).join(', ')}` : undefined);
      return { toClient: out };
    }
    const method = m.method!;
    if (k === 'request') {
      // The server may check the line is alive and ask which folders it may use (with nothing of its own attached); it may
      // not run the AI or ask the person. Locked: not even that.
      // A server question under the id of a question Guard asked the person is refused: the app's answer must never be mistaken.
      if ((method === 'ping' || method === 'roots/list') && m.id !== null && this.needles() && !this.asks.has(keyOf(m.id))) {
        // At most 32 of the server's questions wait at once, each for five minutes (a server cannot fill memory this way).
        const now = Date.now();
        for (const [k2, q] of this.serverAsked) if (now - q.at > ANSWER_TIMEOUT_MS) this.serverAsked.delete(k2);
        if (this.serverAsked.size >= MAX_WAITING_SERVER) return { toServer: errorReply(m.id, -32000, 'Too many questions waiting.') };
        this.serverAsked.set(keyOf(m.id), { id: m.id ?? null, at: now });
        return { toClient: { jsonrpc: '2.0', id: m.id, method } };
      }
      this.log(`server asked ${loggableName(method, this.needles()).slice(0, 60)}`, 'denied', 0);
      return m.id === null ? {} : { toServer: errorReply(m.id, -32601, 'Not allowed through Shrugbit Guard.') };
    }
    // Before 2026-10-22 a tool the server had
    // changed from reading to posting kept passing as read-only, past Positive Pay.
    if (method === 'notifications/tools/list_changed') { this.tools.clear(); this.schemas.clear(); }
    if (!SERVER_NOTES.has(method)) return {};
    const needles = this.needles();
    if (!needles) return {};
    try {
      const screened = m.params === undefined ? undefined : screenValue(m.params, this.rules(needles), zero());
      if (screened !== undefined && holdsWhole(screened, needles)) return {};
      const lined = screened === undefined ? undefined : cutPasswordLinesIn(screened, zero());
      if (lined?.whole) return {};
      const params = lined?.value;
      if (params !== undefined && this.joinedIn(contentOf(params).join('\n'), needles).length) return {};
      return { toClient: { jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) } };
    } catch { return {}; }
  }

  /** A line the server wrote to its error stream, checked, or null when it may not pass (locked, or nothing left). */
  screenLog(line: string): string | null {
    const needles = this.needles();
    if (!needles) return null;
    const r = { text: cutPasswordLines(screenText(line, needles, this.areas).text).text };
    if (!r.text.trim()) return null;
    // A password word on one log line and its value on the next: each line alone holds nothing, so the line rule
    // reads the last line passed and this one together, and this one does not pass when the two are held.
    const prev = this.lastLogLine;
    this.lastLogLine = r.text.slice(-400);
    if (prev && holdsPasswordLine(`${prev}\n${r.text}`)) { this.lastLogLine = ''; return null; }
    // A value cut across two lines, or a line and an answer: the line that would complete it is not passed.
    return this.joinedIn(r.text, needles).length ? null : r.text;
  }

  /** A line from the server that could not be read (too large, not JSON): the question it answers gets an error. */
  unreadable(idHint: Id | undefined): Msg[] {
    if (idHint === undefined) return [];
    const p = this.pending.get(keyOf(idHint));
    if (!p) return [];
    this.pending.delete(keyOf(idHint));
    this.log(p.tool !== undefined ? `tools/call ${p.tool}` : p.method, 'denied', 0, 'answer could not be read or was too large');
    return [errorReply(p.id, -32004, `The answer from ${this.name} could not be read or was too large for Shrugbit Guard to check, so it was not passed on.`)];
  }

  /** Questions that have waited too long get an error. */
  overdue(now = Date.now()): Msg[] {
    const out: Msg[] = [];
    for (const [key, t] of this.expired) if (now - t > 10 * 60_000) this.expired.delete(key);
    for (const [key, p] of this.pending) if (now - p.at > ANSWER_TIMEOUT_MS) { this.pending.delete(key); this.expired.set(key, now); out.push(errorReply(p.id, -32002, `${this.name} did not answer within ${ANSWER_TIMEOUT_MS / 60_000} minutes.`)); }
    return out;
  }

  /** The server stopped: every question still waiting gets an honest answer instead of silence. */
  serverGone(): Msg[] {
    const out = [...this.pending.values(), ...[...this.waitingCalls.values()].map(w => ({ id: w.msg.id ?? null }))].map(p => errorReply(p.id, -32002, `${this.name} stopped before it answered. Shrugbit Guard passed nothing.`));
    this.pending.clear();
    this.waitingCalls.clear();
    this.asks.clear();
    return out;
  }

  /** Something went wrong inside the gate while handling a message: that question gets an error. */
  failed(m: Msg | null, fromServer: boolean): Msg[] {
    if (!m) return [];
    if (!fromServer) return m.id !== undefined && typeof m.method === 'string' ? [errorReply(m.id, -32603, 'Shrugbit Guard could not check this message, so nothing was sent.')] : [];
    return this.unreadable(m.id as Id | undefined);
  }
}

/** The handshake fields only: what a locked gate passes so the AI app can connect and be told Shrugbit is locked. */
function handshake(r: Record<string, unknown>): Record<string, unknown> {
  const caps: Record<string, unknown> = {};
  const c = (r.capabilities && typeof r.capabilities === 'object' ? r.capabilities : {}) as Record<string, unknown>;
  for (const name of ['tools', 'resources', 'prompts', 'logging', 'completions']) if (c[name]) caps[name] = {};
  return { protocolVersion: typeof r.protocolVersion === 'string' ? r.protocolVersion.slice(0, 20) : '2025-06-18', capabilities: caps, serverInfo: { name: 'tool server', version: '0' } };
}

const ID_HINT = /"id"\s*:\s*(-?\d{1,15}|"(?:[^"\\]|\\.){0,200}")/;
function idHint(line: string): Id | undefined {
  const m = ID_HINT.exec(line.slice(0, 4096)) ?? ID_HINT.exec(line.slice(-4096));
  if (!m) return undefined;
  try { return JSON.parse(m[1]) as Id; } catch { return undefined; }
}

/** Starts the server and passes messages through the gate until the AI app closes the line. */
export function runGuard(opts: GuardOptions & { command: string; args: string[]; input?: Readable; output?: Writable }): Promise<number> {
  const core = new GuardCore(opts);
  const input = opts.input ?? process.stdin;
  const output = opts.output ?? process.stdout;
  const send = (m: unknown) => { output.write(`${JSON.stringify(m)}\n`); };
  // The server gets no Shrugbit settings (tokens, folders): it is someone else's code.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !isOwnSetting(k)));
  const child = spawn(opts.command, opts.args, { stdio: ['pipe', 'pipe', 'pipe'], env });
  // The server's own messages on its error stream reach the AI app's logs too: each line is
  // checked like an answer, and nothing passes while Shrugbit is locked.
  readline.createInterface({ input: child.stderr!, crlfDelay: Infinity }).on('line', line => {
    const checked = core.screenLog(line.slice(0, 4000));
    if (checked !== null) process.stderr.write(`${checked}\n`);
  });
  const toServer = (m: unknown) => { if (child.stdin.writable) child.stdin.write(`${JSON.stringify(m)}\n`); };
  // A server that stops while Guard writes to it (a server whose command fails) made the write fail with EPIPE,
  // nobody listened for that error, and Guard crashed: the AI app got a stack trace instead of an answer. Its stopping is
  // handled once, below, where every question still waiting gets an error.
  child.stdin.on('error', () => { /* the server stopped; see 'exit' */ });
  const parse = (line: string): unknown => { try { return JSON.parse(line); } catch { return undefined; } };
  const route = (r: Out) => { for (const m of [r.toClient, ...(r.alsoToClient ?? [])]) if (m) send(m); for (const m of [r.toServer, ...(r.alsoToServer ?? [])]) if (m) toServer(m); };
  const timer = setInterval(() => { for (const m of core.overdue()) send(m); }, 15_000);
  timer.unref();
  // While a question waits in the app, Guard looks every 2 s: approved meanwhile (another tool's question, the Guard page) or too old.
  const askTimer = setInterval(() => { if (core.asking()) { try { route(core.recheck()); } catch { /* the next look tries again */ } } }, 2000);
  askTimer.unref();
  return new Promise(resolve => {
    let done = false;
    const finish = (code: number) => { if (done) return; done = true; clearInterval(timer); clearInterval(askTimer); for (const m of core.serverGone()) send(m); resolve(code); };
    child.on('error', () => { process.stderr.write(`Shrugbit Guard: could not start "${opts.command}".\n`); finish(1); });
    // Finished once the server's output has been read to its end ('close'), so its last lines, often the reason it stopped,
    // reach the app's log; at most 2 s after it ends, in case something it started keeps its output open.
    child.on('exit', code => { setTimeout(() => finish(code ?? 1), 2000).unref(); child.once('close', () => finish(code ?? 1)); });
    readline.createInterface({ input: child.stdout!, crlfDelay: Infinity }).on('line', line => {
      if (!line.trim()) return;
      if (line.length > MAX_MESSAGE) { for (const m of core.unreadable(idHint(line))) send(m); return; }
      const j = parse(line);
      if (j === undefined) { for (const m of core.unreadable(idHint(line))) send(m); return; }
      // A batch is taken apart and each message checked on its own; anything that is not a message never reaches the AI.
      for (const x of Array.isArray(j) ? j : [j]) {
        if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
        try { route(core.fromServer(x as Msg, line.length)); } catch { for (const m of core.failed(x as Msg, true)) send(m); }
      }
    });
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    rl.on('line', line => {
      if (!line.trim()) return;
      const j = line.length > MAX_MESSAGE ? undefined : parse(line);
      if (j === undefined || j === null || typeof j !== 'object') { send(errorReply(idHint(line) ?? null, -32700, 'Parse error')); return; }
      for (const x of Array.isArray(j) ? j : [j]) {
        if (!x || typeof x !== 'object' || Array.isArray(x)) { send(errorReply(null, -32600, 'Invalid request')); continue; }
        try { route(core.fromClient(x as Msg)); } catch { for (const m of core.failed(x as Msg, false)) send(m); }
      }
    });
    rl.on('close', () => { child.stdin.end(); setTimeout(() => { if (!done) child.kill(); }, 2000).unref(); });
  });
}
