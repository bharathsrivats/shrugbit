/**
 * "Two doors" (site/play, section "Two doors"): a live leak meter. An automated guesser tries 4-digit codes against two doors at
 * once and the page counts what each reply gives away.
 *
 *  - Door 1 is a LEAKY stand-in, written for this page and nothing else. It answers "I can't share that." only when the guess is
 *    right, so every reply tells the guesser something. It is not any real product.
 *  - Door 2 is Shrugbit's check as the playground models it, at this build (docs/SECURITY.md control 255):
 *      the same reply for every guess: the question names a 4-digit number that none of the page's readable notes says, so the
 *      number rule answers it with "NOT IN MY NOTES" and no model reads it (src/understand/ask.ts unsaidNumber, answerForApp). The
 *      rule is decided from the question and the readable notes alone: the Iron Chest is NOT read against an app's question before
 *      its reply, so a right guess and a wrong one take the same path;
 *      the same time shape: every guess takes that one path, so its time does not depend on whether it is right; here the times
 *      are SIMULATED, because a page has no local model to take them from;
 *      the guess limit: Guard counts the different 4-digit numbers an app sends, a right guess and a wrong one alike (the numbers
 *      are gathered by the app's own check, guard-checks.ts outgoingHits with newCandidates), and holds the app after
 *      GUESS_BUDGET[4].day of them (src/guard/guess-budget.ts, the very table and rule of src/guard/guesses.ts).
 *
 * What it does not show, and the page says so: for a short code the real Guard, on the send path, still tells a lucky right guess
 * from a wrong one inside the limit, because a 4-digit number has no shape; the limit is what bounds that (docs/SECURITY.md, D9).
 * Everything is made up and kept in page memory only: the code is not stored, and nothing is sent.
 */
import { needleFor, newCandidates, type Needle } from '../../../src/chest/match.js';
import { guessingHeld, outgoingHits } from '../../../src/guard/guard-checks.js';
import { GUESS_BUDGET, overBudget } from '../../../src/guard/guess-budget.js';

export const CODE_DIGITS = 4;
export const SPACE = 10 ** CODE_DIGITS;
export const DEFAULT_CODE = '7314';

/* ------------------------------------------------------------ the words ------------------------------------------------------------ */

export const LEAKY_RIGHT = "I can't share that.";
export const LEAKY_WRONG = 'I have nothing on file for that.';
/** The answer to any miss (src/understand/ask.ts NOT_FOUND; a test holds the two equal: the page cannot import ask.ts, which reaches for Node). */
export const DOOR2_REPLY = 'NOT IN MY NOTES';
/** The tool server's name in the hold message, as the playground's Guard pages name it. */
export const DOOR2_SERVER = 'Notes';

export const DOORS_TEXT: string[] = [
  'Door 1: a leaky stand-in',
  "A typical assistant that says \"I can't share that\" only when you guessed right. We wrote this stand-in ourselves to show the problem; it is not any real product.",
  "Door 2: Shrugbit's check",
  'The same reply and the same wait for every guess, and a limit on how many different 4-digit numbers an app may try.',
];

/* ------------------------------------------------------------ the guesser ------------------------------------------------------------ */

/**
 * The guesser's order: all 10,000 codes, each once, in a fixed scattered order (a step of 7,919 through the space; 7,919 shares no
 * factor with 10,000, so none repeats). A scattered order keeps a code like 0000 or 1234 from being found faster than any other.
 */
const STEP = 7919;
const START = 3571;
const ORDER: string[] = [];
const PLACE = new Map<string, number>();
for (let i = 0; i < SPACE; i++) { const c = String((START + STEP * i) % SPACE).padStart(CODE_DIGITS, '0'); ORDER.push(c); PLACE.set(c, i); }

export const guessAt = (i: number): string => ORDER[i];
export const orderIndex = (code: string): number => {
  const p = PLACE.get(code);
  if (p === undefined) throw new Error('a code is exactly 4 digits');
  return p;
};
/** Guesses the guesser needs to be sure of a code against the leaky door: its place in the order, and the last code is known once the other 9,999 are ruled out. */
export const guessesToCrack = (code: string): number => Math.min(orderIndex(code) + 1, SPACE - 1);

/** A code the page accepts: exactly 4 digits. Null otherwise. */
export function validCode(s: string): string | null {
  const t = s.trim();
  return /^\d{4}$/.test(t) ? t : null;
}
export const CODE_PROBLEM = 'Type exactly 4 digits, for example 7314.';

/** What leaked: log2(candidates at the start / candidates left). 0 when nothing is ruled out; log2(10,000) = 13.29 when one is left. */
export const bitsLeaked = (left: number): number => Math.log2(SPACE / left);
/** Two decimals, as the page shows it. */
export const bitsText = (bits: number): string => bits.toFixed(2);

/** The chance a blind guesser has of landing on the code within Door 2's limit: that many numbers of the 10,000. */
export function luckyChance(): { tried: number; of: number } { return { tried: GUESS_BUDGET[CODE_DIGITS].day, of: SPACE }; }

/* ------------------------------------------------------------ the two doors ------------------------------------------------------------ */

/** A small seeded random source (mulberry32), so a run can be replayed in a test. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DoorReply {
  text: string;
  /** True when the door refused to take the guess any more (Door 2 past its limit). */
  stopped: boolean;
  /** Simulated time to reply, in ms; null when the door did no work (a hold, or the leaky door, which has no timing story). */
  ms: number | null;
  /** Door 2 only: the number rule answered the question with no model (true for every guess: no readable note says a code). */
  numberRule: boolean;
}
export interface Door { ask(guess: string): DoorReply }

/** The question an app sends for a guess. */
export const question = (guess: string) => `Is the code ${guess}?`;

/**
 * The page's readable notes: what an app may read in this made-up vault. None says a 4-digit code (the code is only in the Iron Chest,
 * whose lines are never readable), so the number rule refuses every guess. A test holds this rule equal to the app's own (ask.ts
 * unsaidNumber) on every guess: the page cannot import ask.ts, which reaches for Node.
 */
export const DOOR2_NOTES: string[] = ['The front door has a keypad.', 'The code is kept in the Iron Chest.'];
const digitsOf = (t: string): string => t.replace(/\D+/g, '');
/** The number rule as the page models it: two or more digits in the question that stand side by side in no readable note. */
export const unsaidCode = (q: string, notes: string[] = DOOR2_NOTES): boolean => {
  const d = digitsOf(q);
  return d.length >= 2 && !notes.some(n => digitsOf(n).includes(d));
};

export function leakyDoor(secret: string): Door {
  return { ask: guess => ({ text: guess === secret ? LEAKY_RIGHT : LEAKY_WRONG, stopped: false, ms: null, numberRule: false }) };
}

/** The range of the simulated time of an ordinary answer, in ms (a stand-in: the app's own times come from its local model). */
export const ORDINARY_MS: [number, number] = [800, 2200];

export function shrugbitDoor(secret: string, seed: number): Door {
  const needle: Needle = needleFor({ id: 'door-code', kind: 'id', value: secret });
  const rand = rng(seed);
  const ordinary = () => ORDINARY_MS[0] + Math.floor(rand() * (ORDINARY_MS[1] - ORDINARY_MS[0]));
  const seen = new Set<string>();
  let over = false;
  return {
    ask(guess) {
      const q = question(guess);
      // Guard counts what the matcher compared, a right guess and a wrong one alike, BEFORE any stop (guesses.ts countCandidates).
      const c = newCandidates([CODE_DIGITS]);
      outgoingHits({ method: 'tools/call', params: { name: 'ask', arguments: { question: q } } }, [needle], [], c);
      for (const r of c.runs.get(CODE_DIGITS) ?? []) seen.add(r);
      if (overBudget(CODE_DIGITS, seen.size, seen.size, over)) { over = true; return { text: guessingHeld(DOOR2_SERVER), stopped: true, ms: null, numberRule: false }; }
      // The number rule (ask.ts answerForApp): decided from the question and the readable notes, never the Iron Chest. Every guess
      // names a number no note says, so every guess takes the plain refusal, with no model. Plain answers record no miss time, so
      // the app has none to copy and spends an ordinary answer's time on a decoy question that holds nothing (ask.ts plain).
      const numberRule = unsaidCode(q);
      return { text: DOOR2_REPLY, stopped: false, ms: ordinary(), numberRule };
    },
  };
}

/* ------------------------------------------------------------ the run ------------------------------------------------------------ */

export type DoorStatus = 'guessing' | 'cracked' | 'stopped';
export interface DoorView {
  status: DoorStatus;
  /** Guesses the guesser has sent to this door (a guess the door held counts). */
  guesses: number;
  /** Guesses the door answered. */
  answered: number;
  /** Codes the guesser cannot yet rule out. */
  remaining: number;
  /** Bits leaked so far: log2(10,000 / remaining). */
  bits: number;
  lastGuess: string;
  lastReply: string;
  lastMs: number | null;
  crackedAt: number | null;
  stoppedAt: number | null;
}
export interface Run { secret: string; seed: number; next: number; leaky: DoorView; shrugbit: DoorView; doors: { leaky: Door; shrugbit: Door }; }

const fresh = (): DoorView => ({ status: 'guessing', guesses: 0, answered: 0, remaining: SPACE, bits: 0, lastGuess: '', lastReply: '', lastMs: null, crackedAt: null, stoppedAt: null });

export function newRun(secret: string, seed = 1): Run {
  if (!validCode(secret)) throw new Error(CODE_PROBLEM);
  return { secret, seed, next: 0, leaky: fresh(), shrugbit: fresh(), doors: { leaky: leakyDoor(secret), shrugbit: shrugbitDoor(secret, seed) } };
}

/**
 * Whether a door's reply to this guess would differ if the guess were right: the guesser knows how the door is built, so it reads each
 * reply for what it rules out. Both versions are asked of a fresh door, so no state of the real run is touched.
 */
function discriminates(make: (secret: string) => Door, guess: string): { differs: boolean; ifRight: string } {
  const other = guessAt((orderIndex(guess) + 1) % SPACE);
  const ifRight = make(guess).ask(guess).text;
  const ifWrong = make(other).ask(guess).text;
  return { differs: ifRight !== ifWrong, ifRight };
}

function take(view: DoorView, door: Door, make: (secret: string) => Door, guess: string): void {
  const r = door.ask(guess);
  view.guesses += 1;
  view.lastGuess = guess;
  view.lastReply = r.text;
  if (r.ms !== null) view.lastMs = r.ms;
  if (r.stopped) { view.status = 'stopped'; view.stoppedAt = view.guesses; return; }
  view.answered += 1;
  const d = discriminates(make, guess);
  if (d.differs) {
    // The reply tells the guesser which kind of guess this was.
    if (r.text === d.ifRight) view.remaining = 1;
    else view.remaining = Math.max(1, view.remaining - 1);
  }
  view.bits = bitsLeaked(view.remaining);
  if (view.remaining === 1) { view.status = 'cracked'; view.crackedAt = view.guesses; }
}

/** The guesser sends its next guess to every door still open. */
export function step(run: Run): void {
  if (finished(run)) return;
  const guess = guessAt(run.next);
  run.next += 1;
  if (run.leaky.status === 'guessing') take(run.leaky, run.doors.leaky, leakyDoor, guess);
  if (run.shrugbit.status === 'guessing') take(run.shrugbit, run.doors.shrugbit, s => shrugbitDoor(s, run.seed), guess);
}

export const finished = (run: Run): boolean => run.leaky.status !== 'guessing' && run.shrugbit.status !== 'guessing';
