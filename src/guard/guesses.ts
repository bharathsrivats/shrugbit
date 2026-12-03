/**
 * The guess budget (2026-11-13; closes the short-number limit of decision D9).
 *
 * A number under seven digits has no shape that tells it from any other (control 193 holds numbers of seven or more by shape). Guard can
 * only compare it as written, so an app that can send calls can find a four-digit PIN by trying all 10,000, at most. Shape cannot close that;
 * counting can. For each tool server, and for every tool server together (ALL_APPS, since 2026-12-03, against a shared budget), Guard counts the DISTINCT numbers of the length of a short Iron Chest value (4, 5 or 6 digits) in the
 * calls that server's app sends out, counted the same whether or not one of them is the value (so the count itself tells an asker nothing).
 * Past the budget, every call carrying a number of that length is held, exactly as a send to a new destination is held: nothing is sent, the
 * app is told that a person must let it continue, and only the person resets it (the Guard page, or `shrugbit guard reset-guesses`).
 *
 * The budget is set above the 99.9th percentile of what ordinary apps send, measured (scripts/bench-guess-budget.ts, record in bench/results):
 * a day of up to 1,000 sentences of ordinary text carries at most 25 distinct 4-digit, 7 distinct 5-digit and 1 distinct 6-digit numbers. What the
 * budget leaves an attacker is stated, not hidden: a guess is stopped when it is the value or its reverse (two of 10^L numbers), so before the
 * hold an app that guesses blindly finds a 4-digit PIN with chance about 2 x budget / 10,000: 0.8% in a day and 3.0% in 30 days; a 5-digit
 * value 0.08% in 30 days; a 6-digit value 0.0024%. A reset clears the count, so the figure repeats per reset: a person who resets without
 * asking why is not protected, and the page says so.
 *
 * One source of truth (2026-11-14): what is counted is exactly what the matcher compared. The matcher (src/chest/match.ts findChest) gathers,
 * for every text it reads in a message going out (any method: tools/call, resources/read, prompts/get, completion, the handshake, the app's
 * answers to the server; the whole params with field names, _meta and the tool name; every decoding at every depth; every join with the
 * recent sends), each digit run of a counted length, whatever it found. countCandidates counts that set, and a message is held when the set
 * holds a number of a held length. A new decoding or a new field the matcher reads is counted by construction.
 *
 * What is kept: for each server, per length, a keyed code of each distinct number (HMAC-SHA-256 under the vault's own secret,
 * src/secure/vault-secret.ts, cut to 128 bits) with the time it was first seen; never a number as written, and no key beside it (an older
 * file's codes, made with a salt kept beside them, still count; the salt is dropped at the next write). It lives in the vault, encrypted with it. A count that cannot be read holds
 * the call (fail closed).
 *
 * A reset is recorded, on every path, in the chained log of what left this computer (sentinel/egress.jsonl, type guess-reset): which app,
 * from where (the command or the page), when, and the count it cleared. The command asks for Touch ID where the vault has it, and otherwise
 * works only in a terminal a person types into, with the tool server's name typed back; a refused try is recorded too. The Guard page shows
 * every reset of the last 7 days.
 */
import path from 'node:path';
import { ensureHome } from '../home.js';
import { listNames, readTextIfExists, remove, writeText } from '../secure/vault-fs.js';
import { vaultCode } from '../secure/vault-secret.js';
import { readCustody } from '../secure/custody.js';
import { touchIdDerive } from '../secure/touchid.js';
import { appendChained, readChain, withFileLock } from '../sentinel/chain.js';
import { monoNow, steadyNow } from '../secure/steady-clock.js';
import { sentinelPaths } from '../sentinel/state.js';
import { newCandidates, SHORT_MAX, SHORT_MIN, type Candidates, type Needle } from '../chest/match.js';
import { outgoingHits } from './guard-checks.js';
import { listId } from './destinations.js';
import { GUESS_BUDGET, overBudget, SHARED_GUESS_BUDGET } from './guess-budget.js';

export { SHORT_MAX, SHORT_MIN };
export { SHARED_GUESS_BUDGET };
/**
 * The name the shared count is kept and shown under (2026-12-03): every app's numbers are also counted here together, against
 * SHARED_GUESS_BUDGET, so several tools do not give a guesser several budgets. A tool server that happened to have this exact name would
 * only add its numbers to the shared count (stricter).
 */
export const ALL_APPS = 'all apps together';
export { GUESS_BUDGET };
const DAY = 24 * 3600_000;
const MONTH = 30 * DAY;
/** How long the Guard page shows a reset. */
export const RESET_SHOWN_DAYS = 7;

/** `resetAt`: when the person last let this app continue (ms); numbers from sends made up to then are not counted again (audit G-01). */
/*
 * Each seen number keeps the steady date it was first seen and, when counted on the real clocks, the monotonic clock's reading too
 * (S-3, 2026-11-28). A number stays in a window while EITHER clock says it is inside, as the sign-in counters do (secure/steady-clock.ts
 * stillCounts), so moving the Mac's date forward a month no longer empties the count. The monotonic clock counts from the Mac's start, so
 * after a restart a reading from before it is ignored (a negative distance) and the date alone decides; never looser than the date.
 */
interface Counts { server: string; seen: Record<string, Array<[string, number] | [string, number, number]>>; over: Record<string, number>; resetAt?: number }

const dir = (root?: string) => path.join(ensureHome(root).root, 'guard');
/*
 * The file's name is a keyed code of the tool server's name (2026-11-15, data-at-rest audit F3): the vault encrypts what a file holds,
 * not its name, so `guesses-mail-<hash>.json` told anyone who could list the folder, before unlock, which AI tools Guard protects. The code
 * is an HMAC under the vault's own secret, so it cannot be tested against a guessed name either; the server's name stays inside the sealed
 * content. A file under the older name is still read, and is moved to the new name at its next write (written first, the old one removed
 * after, so a stop between the two loses nothing: the new file is the one read).
 */
/** The count file of one tool server (or of ALL_APPS); exported for tests that damage it. */
export const guessFile = (root: string | undefined, server: string): string => fileOf(root, server);
const fileOf = (root: string | undefined, server: string) => path.join(dir(root), `guesses-${vaultCode(root, 'guess-file-v1', server).slice(0, 32)}.json`);
const legacyFileOf = (root: string | undefined, server: string) => path.join(dir(root), `guesses-${listId(server)}.json`);
function save(root: string | undefined, server: string, c: Counts): void {
  writeText(fileOf(root, server), JSON.stringify(c));
  if (readTextIfExists(legacyFileOf(root, server)) !== null) remove(legacyFileOf(root, server));
}

function read(root: string | undefined, server: string): Counts {
  const raw = readTextIfExists(fileOf(root, server)) ?? readTextIfExists(legacyFileOf(root, server));
  if (raw === null) return { server, seen: {}, over: {} };
  const c = JSON.parse(raw) as Counts;   // throws on damage: the caller holds the call
  if (typeof c.seen !== 'object' || c.seen === null || typeof c.over !== 'object' || c.over === null) throw new Error('the guess counts are damaged');
  // An older file also kept a salt beside its codes: it is read without error and not written again.
  delete (c as { salt?: unknown }).salt;
  return c;
}

/**
 * When the person last let this tool server's app continue, in ms, or 0 (never, or the file cannot be read: nothing is then left out
 * of the count, the stricter side; countCandidates fails closed on a file it cannot read). A running Guard remembers its last 8 sends
 * for ten minutes; the numbers of sends made up to this time are not counted again, so "let it continue" lets it continue.
 */
export function lastReset(root: string | undefined, server: string): number {
  try { const t = read(root, server).resetAt; return typeof t === 'number' && Number.isFinite(t) ? t : 0; } catch { return 0; }
}

/** The lengths (4 to 6 digits) of the short Iron Chest values: the lengths whose numbers are counted. */
export function shortLengths(needles: Needle[]): number[] {
  const out = new Set<number>();
  for (const n of needles) {
    const L = n.digits?.exact ? n.digits.value.length : 0;
    if (L >= SHORT_MIN && L <= SHORT_MAX) out.add(L);
  }
  return [...out];
}

/** An empty set of candidates for these needles: their short lengths, and amounts too when a short amount is kept. */
export const candidatesFor = (needles: Needle[]): Candidates => newCandidates(shortLengths(needles), needles.some(n => n.kind === 'money' && n.digits?.exact && n.digits.value.length >= SHORT_MIN && n.digits.value.length <= SHORT_MAX));

/**
 * The candidates of one message alone (no recent sends), as the matcher reads it for these needles: the same call Guard makes
 * (outgoingHits), so the set is what the check compared. Throws on a message too deep to check (the caller holds it).
 */
export function messageCandidates(message: unknown, needles: Needle[], before: string[] = []): Candidates {
  const c = candidatesFor(needles);
  if (c.lengths.length) outgoingHits(message, needles, before, c);
  return c;
}

/** The distinct digit runs of the wanted lengths in one outgoing message, as the matcher reads it (every field, form and decoding). */
export function guessRuns(message: unknown, lengths: number[]): Map<number, Set<string>> {
  const c = newCandidates(lengths);
  if (c.lengths.length) outgoingHits(message, [], [], c);
  return c.runs;
}

export interface GuessVerdict { held: boolean; lengths: number[] }

/** The code kept for one number: keyed with the vault's own secret, so the file alone (or a copy) cannot be tested against guesses. */
const codeOf = (root: string | undefined, server: string, L: number, r: string) => vaultCode(root, 'guess-budget-v2', `${server}\u0000${L}\u0000${r}`).slice(0, 32);

/**
 * Counts a message's candidates (what the matcher compared: Candidates) and says whether the message is held. Called for every message an
 * app sends through Guard, before the Iron Chest stop, so a right guess and a wrong one are counted alike. Throws when the counts cannot be
 * read or written: hold the message.
 */
export function countCandidates(root: string | undefined, server: string, candidates: Candidates, given?: number): GuessVerdict {
  const runs = candidates.runs;
  if (!runs.size) return { held: false, lengths: [] };
  // The app's own count, then every app's together (same lock order everywhere: an app's file, then the shared one). Either over holds.
  const own = tally(root, server, runs, given, GUESS_BUDGET);
  const all = server === ALL_APPS ? own : tally(root, ALL_APPS, runs, given, SHARED_GUESS_BUDGET);
  const held = [...new Set([...own, ...all])].sort((a, b) => a - b);
  return { held: held.length > 0, lengths: held };
}

/** One count file: the distinct numbers of each counted length, and the lengths now held against `budget`. Throws when unreadable. */
function tally(root: string | undefined, server: string, runs: Map<number, Set<string>>, given: number | undefined, budget: Record<number, { day: number; month: number }>): number[] {
  // The caller's own time (a test, a replay) is the only clock used; otherwise the steady date plus the monotonic clock (S-3).
  const now = given ?? steadyNow();
  const m = given === undefined ? monoNow() : null;
  const inside = (e: [string, number] | [string, number, number], w: number): boolean => {
    if (now - e[1] < w) return true;
    const em = e[2];
    return m !== null && typeof em === 'number' && m - em >= 0 && m - em < w;
  };
  return withFileLock(`${fileOf(root, server)}.lock`, () => {
    const c = read(root, server);
    const held = new Set<number>();
    for (const [L, set] of runs) {
      if (!set.size) continue;
      const key = String(L);
      const list = (c.seen[key] ?? []).filter(e => inside(e, MONTH));
      const have = new Set(list.map(([h]) => h));
      for (const r of set) {
        const h = codeOf(root, server, L, r);
        if (!have.has(h)) { list.push(m === null ? [h, now] : [h, now, m]); have.add(h); }
      }
      c.seen[key] = list;
      const day = list.filter(e => inside(e, DAY)).length;
      if (overBudget(L, day, list.length, c.over[key] !== undefined, budget)) { c.over[key] = c.over[key] ?? now; held.add(L); }
    }
    save(root, server, c);
    return [...held];
  }, 'the guess counts are busy in another Shrugbit process');
}

/** One message alone, read as Guard reads it: countCandidates over messageCandidates. */
export function countGuesses(root: string | undefined, server: string, message: unknown, needles: Needle[], now?: number): GuessVerdict {
  return countCandidates(root, server, messageCandidates(message, needles), now);
}

/** The tool servers whose apps are held for guessing now, with the time the budget ran out. */
export function guessingServers(root?: string): Array<{ server: string; since: string; lengths: number[] }> {
  const out: Array<{ server: string; since: string; lengths: number[] }> = [];
  for (const name of listNames(dir(root)).names) {
    if (!/^guesses-.+\.json$/.test(name)) continue;
    try {
      const c = JSON.parse(readTextIfExists(path.join(dir(root), name)) ?? 'null') as Counts | null;
      // A file under the older name whose server already has a file under the new name is a leftover of a stop mid-move: the new one counts.
      if (c && typeof c.server === 'string' && name === path.basename(legacyFileOf(root, c.server)) && readTextIfExists(fileOf(root, c.server)) !== null) continue;
      const keys = c ? Object.keys(c.over ?? {}) : [];
      if (c && keys.length) out.push({ server: c.server, since: new Date(Math.min(...keys.map(k => c.over[k]))).toISOString(), lengths: keys.map(Number) });
    } catch { /* a damaged file holds that server's calls (read fails closed in countGuesses); it is listed there as held by the hold itself */ }
  }
  return out;
}

/**
 * Whether Guard keeps counts or a hold for this tool server name: a file for it exists (a damaged one counts, a reset replaces it). The
 * page route resets only such a name, so a name nothing has counted creates no file and no entry in the log of what left this computer.
 */
export function knownGuessServer(root: string | undefined, server: string): boolean {
  return readTextIfExists(fileOf(root, server)) !== null || readTextIfExists(legacyFileOf(root, server)) !== null;
}

/** Where a reset came from: the Guard page (through the browser key) or the command (after Touch ID or the typed name). */
export type ResetBy = 'page' | 'command';
export interface ResetRecord { server: string; by: ResetBy; how?: string; previous: Record<string, number>; held: number[] }

/**
 * Only the person calls this: the count and the hold of one tool server's app are cleared. Every reset is first written to the chained log
 * of what left this computer with where it came from and the count it cleared; if that record cannot be written nothing is reset. The page
 * route calls it with two arguments, so `by` is 'page' unless the command says otherwise.
 */
export function resetGuesses(root: string | undefined, server: string, by: ResetBy = 'page', how?: string, now = new Date()): ResetRecord {
  return withFileLock(`${fileOf(root, server)}.lock`, () => {
    const previous: Record<string, number> = {};
    let held: number[] = [];
    try {
      const c = read(root, server);
      for (const [k, list] of Object.entries(c.seen)) previous[k] = Array.isArray(list) ? list.length : 0;
      held = Object.keys(c.over).map(Number);
    } catch { previous.damaged = 1; /* a damaged file is replaced, and the record says so */ }
    const rec: ResetRecord = { server, by, ...(how ? { how } : {}), previous, held };
    appendChained(sentinelPaths(root).egress, 'guess-reset', rec, now);
    save(root, server, { server, seen: {}, over: {}, resetAt: now.getTime() });
    return rec;
  }, 'the guess counts are busy in another Shrugbit process');
}

/** The resets of the last 7 days, newest first, from the chained log (an unreadable log shows none; the log's own check reports it). */
export function recentResets(root?: string, now = Date.now()): Array<{ server: string; at: string; by: string }> {
  const out: Array<{ server: string; at: string; by: string }> = [];
  for (const e of readChain<ResetRecord>(sentinelPaths(root).egress).entries) {
    if (e.type !== 'guess-reset' || !e.data || typeof e.data.server !== 'string') continue;
    const t = new Date(e.ts).getTime();
    if (!(now - t < RESET_SHOWN_DAYS * DAY)) continue;
    out.push({ server: e.data.server, at: e.ts, by: e.data.by === 'command' ? 'command' : 'page' });
  }
  return out.reverse();
}

/**
 * The command's reset, only with a person there: Touch ID when the vault has it (a refusal stops it), otherwise only in a terminal a
 * person types into (input and output both a terminal) and only when the tool server's name is typed back exactly. An app with a shell
 * tool runs commands without a terminal, so it cannot refill its own budget this way. Every try is recorded: a reset by resetGuesses, a
 * refusal as guess-reset-refused.
 */
export async function commandReset(root: string, server: string, io: { tty: boolean; ask: (prompt: string) => Promise<string> }): Promise<{ ok: boolean; message: string }> {
  const refuse = (why: string, message: string) => {
    try { appendChained(sentinelPaths(root).egress, 'guess-reset-refused', { server, by: 'command', why }); } catch { /* refused either way */ }
    return { ok: false, message };
  };
  let enclaves: Array<{ blob: string; peer: string }> = [];
  try { enclaves = readCustody(root, false).enclaves ?? []; } catch { enclaves = []; }
  if (enclaves.length) {
    try { (await touchIdDerive(enclaves[0].blob, enclaves[0].peer)).fill(0); }
    catch { return refuse('touch-id', 'Touch ID was not confirmed, so nothing changed.'); }
    resetGuesses(root, server, 'command', 'touch-id');
    return { ok: true, message: `Let ${server} continue: its count of short numbers starts again, from now. The numbers it sent before this moment are not counted again.` };
  }
  if (!io.tty) return refuse('no-terminal', 'Nothing changed: letting an app continue needs a person at the keyboard. Run this in Terminal yourself, or use "Let it continue" on the Guard page.');
  const typed = (await io.ask(`To let ${server} continue, type its name exactly: `)).trim();
  if (typed !== server) return refuse('name-mismatch', 'The name did not match, so nothing changed.');
  resetGuesses(root, server, 'command', 'typed-name');
  return { ok: true, message: `Let ${server} continue: its count of short numbers starts again, from now. The numbers it sent before this moment are not counted again.` };
}
