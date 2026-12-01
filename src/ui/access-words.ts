/**
 * One line of the access log, told in plain words: who did what to which notes, and how it ended.
 *
 * Pure: no files, no clock, no network. A note's title is the person's own data on the person's own page, so it may be named
 * here, but only as the /me page names it (`safeTitle`: a title holding a secret reads "Untitled note"). The caller builds the
 * lookup from those same titles, so this file never sees a note's text. Nothing here is stored: the words are made from what
 * the log already holds (the action, the note ids, the outcome), never from what an app wrote.
 */
import type { AccessEntry } from '../connect/ledger.js';
import { isRehearsal, REHEARSAL_ACTION } from '../connect/owner-rehearsal.js';

const REHEARSED: Record<string, string> = {
  fetch: 'open a note', get_context: 'read everything it is given', get_offer: 'read its terms', 'Iron Chest check': 'reach an Iron Chest item',
};
/**
 * A line of the owner's rehearsal (owner-rehearsal.ts), in the person's words: the person tried the app's connection, never "the app read".
 * Fixed words from the tool's name and the outcome only.
 */
export function rehearsalWords(a: AccessEntry): AccessWords {
  const tool = String(a.action ?? '').slice(REHEARSAL_ACTION.length).trim();
  const app = (a.vendor ?? '').trim() || 'an app';
  return { sentence: `You tried ${app}'s connection: ${REHEARSED[tool] ?? 'something else'}.`, result: a.outcome === 'ok' ? 'Allowed' : 'Refused' };
}

/** A note's id (its own, or the id an app was given) to the title /me shows for it, or null when no current note has it. */
export type TitleLookup = (id: string) => string | null;

/**
 * `waiting`: the line only recorded an app's ask (more of your notes, a proof, something to remember), which waits for the
 * person: its result reads "Waiting for you", never "Allowed" (2026-11-21, live strip review: an ask that waits is not allowed).
 */
export interface AccessWords { sentence: string; result: string; waiting?: true }

/** The result of a line that only recorded an ask, which waits for the person. */
export const WAITING_WORDS = 'Waiting for you';

const RESULT_WORDS: Record<AccessEntry['outcome'], string> = {
  ok: 'Allowed', denied: 'Refused', not_found: 'Not found', error: 'Failed', rate_limited: 'Too many requests',
};
export const resultWords = (o: string): string => RESULT_WORDS[o as AccessEntry['outcome']] ?? 'Failed';

const REMOVED = 'a note you have since removed';
const SHOW = 3;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Ends a sentence once: a list that already ends in a full stop, question or exclamation mark (a title taken from a note's
 * first sentence, "I paint harbours on weekends.") gets no second one (it read "weekends.." until 2026-11-21). */
const end = (s: string) => (/[.!?\u2026]$/.test(s) ? s : `${s}.`);

/** "Book club, Tomatoes, Choir and 2 more": at most three, then how many are left. A duplicate is named once. */
function nameNotes(ids: string[], title: TitleLookup): string {
  const names: string[] = [];
  for (const id of ids) {
    let t: string | null = null;
    try { t = title(id); } catch { t = null; }
    const n = t ?? REMOVED;
    if (!names.includes(n)) names.push(n);
  }
  const head = names.slice(0, SHOW).join(', ');
  return names.length > SHOW ? `${head} and ${names.length - SHOW} more` : head;
}

const quoted = (ids: string[], title: TitleLookup) => {
  const n = nameNotes(ids.slice(0, 1), title);
  return n === REMOVED ? n : `the note “${n}”`;
};

/** The app's name as the sentence's subject; a download or the person's own action is "You". */
function subject(a: AccessEntry): string {
  if (a.surface === 'export' && a.grantId === null) return 'You';
  if (a.surface === 'guard') return 'Guard';
  const v = (a.vendor ?? '').trim();
  return v && v !== 'you' ? v : 'An app';
}

const FIXED: Record<string, string> = {
  'lock everything': 'You locked everything.',
  'resume connections': 'You turned your paused connections back on.',
  'Touch ID turned on': 'You turned on Touch ID.',
  'Touch ID turned off': 'You turned off Touch ID.',
  'silent opening turned off': 'You turned off opening Shrugbit without asking.',
  'passkey added': 'You added a passkey.',
  'passkey removed': 'You removed a passkey.',
};

export function accessWords(a: AccessEntry, title: TitleLookup): AccessWords {
  if (isRehearsal(a)) return rehearsalWords(a);
  const result = resultWords(a.outcome);
  const who = subject(a);
  const ids = Array.isArray(a.ids) ? a.ids : [];
  const ok = a.outcome === 'ok';
  const refused = a.outcome === 'denied';
  const act = String(a.action ?? '');
  const say = (s: string) => ({ sentence: s, result });
  const waits = (s: string): AccessWords => ({ sentence: s, result: WAITING_WORDS, waiting: true });
  const failed = (what: string): AccessWords | null => {
    if (ok) return null;
    if (refused) return say(`${who} tried to ${what}. Refused.`);
    if (a.outcome === 'not_found') return say(`${who} asked for something that was not found.`);
    if (a.outcome === 'rate_limited') return say(`${who} tried to ${what} too often, so Shrugbit made it wait.`);
    return say(`${who} tried to ${what}, but it did not work.`);
  };

  // Things you did yourself.
  if (FIXED[act]) return say(FIXED[act]);
  if (act.startsWith('vault closed')) return say('Your vault closed.');
  if (act === 'backup') return say('You downloaded an encrypted backup.');

  // An answer Guard cut is logged ok with a detail that starts 'withheld' (guard.ts); it is not "let go" (audit, 30 November 2026).
  if (a.surface === 'guard' && ok && /^withheld\b/.test(String(a.detail ?? ''))) return say('Guard checked an answer coming back to an app and held parts of it back.');
  if (a.surface === 'guard') return say(ok ? 'Guard checked something an app was about to send, and let it go.' : refused ? 'Guard stopped something an app was about to send. Refused.' : 'Guard checked something an app was about to send.');

  if (act.startsWith('export preview')) {
    const n = ids.length;
    return say(`You opened an export preview to copy${n ? `, with ${count(n, 'note', 'notes')} in it` : ''}.`);
  }
  if (act.startsWith('export')) {
    const n = ids.length;
    return say(`You downloaded a file${n ? ` with ${count(n, 'note', 'notes')} in it` : ''}.`);
  }

  if (act.startsWith('ask door:')) {
    const what = act.slice('ask door:'.length).trim();
    if (what === 'yes') return say(`You said yes when ${who} asked to see more of your notes.`);
    if (what === 'not now') return say(`You said not now when ${who} asked to see more of your notes.`);
    if (what === 'never ask again') return say(`You told ${who} never to ask for more again.`);
    if (what === 'ended early') return say('You ended an extra permission early.');
  }

  // Phone access writes its own sentences (src/phone), under the person's name and no connection: told whole, never as "an app made a
  // request" cut off at 60 characters (2026-11-27, real iPhone check: the phone's name was lost). A line under a connection or any other
  // name keeps the wording below.
  const door = /^phone access(: | (?=on at |off(?::|$)))/.exec(act);
  if (a.grantId === null && a.vendor === 'you' && door) {
    const t = act.slice(door[0].length).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 240).trim();
    return say(end(`Phone access: ${t}`));
  }

  // What an app did.
  switch (act) {
    case 'search': {
      const bad = failed('search your notes'); if (bad) return bad;
      if (!ids.length) return say(`${who} searched your notes and found nothing.`);
      return say(end(`${who} searched your notes and saw the title${ids.length === 1 ? '' : 's'} of ${count(ids.length, 'note', 'notes')}: ${nameNotes(ids, title)}`));
    }
    case 'fetch': {
      const bad = failed('open a note it may not read'); if (bad) return bad;
      if (!ids.length) return say(`${who} tried to open a note.`);
      return say(`${who} opened ${quoted(ids, title)}.`);
    }
    case 'get_context':
    case 'resources/read context': {
      const bad = failed('read what it is allowed to read'); if (bad) return bad;
      return say(ids.length ? `${who} read everything it is allowed to read (${count(ids.length, 'note', 'notes')}).` : `${who} asked for everything it is allowed to read, and there was nothing to give.`);
    }
    case 'resources/read file': {
      const bad = failed('open a note it may not read'); if (bad) return bad;
      return say(`${who} opened ${ids.length ? quoted(ids, title) : 'a note'}.`);
    }
    case 'resources/read profile': return say(ok ? `${who} read your approved profile.` : `${who} tried to read your profile. Refused.`);
    case 'resources/read': {
      const bad = failed('open a note it may not read'); if (bad) return bad;
      return say(`${who} read a part of your notes.`);
    }
    case 'resources/list': {
      const bad = failed('list your notes'); if (bad) return bad;
      return say(ids.length ? end(`${who} looked at the list of your notes and saw the titles of ${count(ids.length, 'note', 'notes')}: ${nameNotes(ids, title)}`) : `${who} looked at the list of your notes. There was nothing to show.`);
    }
    case 'ask': {
      const bad = failed('ask a question about your notes'); if (bad) return bad;
      return say(ids.length ? end(`${who} asked a question and Shrugbit answered it from ${count(ids.length, 'note', 'notes')}: ${nameNotes(ids, title)}`) : `${who} asked a question. Shrugbit could not answer it from your notes.`);
    }
    case 'get_offer': return say(`${who} asked what it may do here.`);
    case 'initialize': return say(`${who} connected.`);
    case 'auth': return say(ok ? `${who} signed in.` : `${who} tried to connect with a key that does not work. Refused.`);
    case 'request_proof': return ok ? waits(`${who} asked you for a yes-or-no proof.`) : say(`${who} tried to ask for a proof. Refused.`);
    case 'get_proof': return say(`${who} checked on a proof it asked for.`);
    case 'slice_read': return say(`${who} read its own notebook about you.`);
    case 'slice_write': return say(ok ? `${who} wrote in its own notebook about you.` : `${who} tried to write in its notebook. Refused.`);
    case 'request_access': return ok ? waits(`${who} asked to see more of your notes. You decide.`) : say(`${who} asked for an area that only you can open. Refused.`);
    case 'propose_memory': return ok ? waits(`${who} suggested something to remember. It waits for your OK.`) : say(`${who} tried to suggest something to remember. Refused.`);
    default: break;
  }
  // An app may name a tool Shrugbit does not know: say so plainly, never throw.
  const name = act.slice(0, 60);
  if (ok) return say(`${who} made a request (${name}).`);
  return say(`${who} made a request (${name}). ${result}.`);
}
