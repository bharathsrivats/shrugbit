/**
 * Undo for the toast: after a change that has a true way back, the page shows "Moved to the Trash. Undo" for six
 * seconds. This is the server's half: it notes the state before the change, and after it hands the page a one-time ticket for
 * the way back. Only the page's own requests ask for one (a header the layout's api sends); nothing else changes for anyone.
 *
 * The rules it keeps:
 * - An undo puts back exactly the state before the change, through the same route and checks the page uses, and only if nothing
 * changed it since (else it refuses and changes nothing). It can never make anything more open than it was before the change.
 * - Where no true way back exists (an ended connection's key is gone; the emergency stop), the toast says so and offers no Undo.
 * - A ticket is random, works once, lives 30 seconds, and is kept in this process's memory only: never on disk, never in a log.
 * It names no note: the page keeps only the ticket and the toast's few words.
 */
import crypto from 'node:crypto';

/** A user decision as the sorter keeps it (src/sentinel/state.ts), without its time. */
type Decision = Record<string, unknown> | null;

export interface UndoDeps {
  /** The server's own route handler: every way back goes through a route the page could call itself. */
  api: (route: string, body: Record<string, unknown>) => Promise<unknown>;
  /** One note's sharing level and section as they are now, or null when there is no such note. */
  note: (id: string) => { share: string; kind: string } | null;
  /** The person's own decisions about sentences, as they are now (a copy). */
  decisions: () => Record<string, Decision>;
  /** The copies of a waiting line in other notes that its question stands for (the route answers them too). */
  copiesOf: (fileId: string, key: string) => Array<{ fileId: string; key: string }>;
  /** Puts the person's decisions back (null removes one), and lets the sorter run again, as the review route does. */
  putDecisions: (items: Array<{ fileId: string; key: string; d: Decision }>) => void;
  /** An error with a status, as the server answers it. */
  fail: (status: number, message: string) => Error;
  now?: () => number;
}

/** What the page shows: the words, and the ticket when there is a way back. */
export interface UndoOffer { done: string; token?: string }

/** The routes this knows. A route not named here gets no toast from it (its page says what it did, as before). */
export const UNDOABLE = ['/api/me/add', '/api/me/trash', '/api/me/share', '/api/me/kind', '/api/review/decide', '/api/review/keep-note-private'] as const;
export const NO_WAY_BACK = ['/api/grants/revoke'] as const;

export const UNDO_TTL_MS = 30_000;
const MAX_TICKETS = 50;

/** The toast's words. Few, plain, and never a note's own words. */
export const WORDS = {
  added: 'Added.',
  alreadySaved: 'Already saved.',
  addUndone: 'Removed again. It is in the Trash.',
  trashed: 'Moved to the Trash.',
  trashUndone: 'Put back.',
  share: 'Sharing changed.',
  shareUndone: 'Sharing put back.',
  kind: 'Moved.',
  kindUndone: 'Put back.',
  decided: 'Saved.',
  decideUndone: 'Undone.',
  privateNote: 'Kept private.',
  privateUndone: 'Undone.',
  revoked: 'Connection ended. This cannot be undone: connect the app again for a new key.',
  late: 'Too late to undo. The change stays.',
  moved: 'It changed since, so nothing was undone.',
} as const;

const s = (v: unknown) => (typeof v === 'string' ? v : '');
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const strip = (d: Decision): Decision => {
  if (!d) return null;
  const { at: _at, ...rest } = d as Record<string, unknown>;
  return rest;
};

export function makeUndo(deps: UndoDeps) {
  const now = deps.now ?? (() => Date.now());
  const tickets = new Map<string, { apply: () => Promise<string>; expires: number }>();
  const issue = (done: string, apply: () => Promise<string>): UndoOffer => {
    for (const [k, t] of tickets) if (t.expires <= now()) tickets.delete(k);
    while (tickets.size >= MAX_TICKETS) tickets.delete(tickets.keys().next().value as string);
    const token = crypto.randomBytes(16).toString('hex');
    tickets.set(token, { apply, expires: now() + UNDO_TTL_MS });
    return { done, token };
  };

  /** The state the change will move from, read just before the route runs. Null when there is nothing to keep. */
  function before(route: string, body: Record<string, unknown>): unknown {
    if (route === '/api/me/share' || route === '/api/me/kind' || route === '/api/review/keep-note-private') {
      return deps.note(s(route === '/api/review/keep-note-private' ? body.fileId : body.id));
    }
    if (route === '/api/review/decide') {
      const fileId = s(body.fileId), key = s(body.key);
      if (!fileId || !key) return null;
      const keys = Array.isArray(body.keys) ? [...new Set([key, ...body.keys.filter((k): k is string => typeof k === 'string')])] : [key];
      const lines = [...keys.map(k => ({ fileId, key: k })), ...deps.copiesOf(fileId, key)];
      const all = deps.decisions();
      return lines.map(l => ({ ...l, d: all[l.key] ?? null }));
    }
    return null;
  }

  /** After the route answered: the toast's words, and a ticket when the change has a true way back. */
  function after(route: string, body: Record<string, unknown>, out: unknown, was: unknown): UndoOffer | null {
    const o = (out ?? {}) as Record<string, unknown>;
    switch (route) {
      case '/api/me/add': {
        const id = s(o.id);
        if (!id) return null;
        // Nothing was added, so there is nothing to undo: a ticket here would trash the note that was already there.
        if (o.duplicate === true) return { done: WORDS.alreadySaved };
        // Adding is undone by moving the new note to the Trash: stricter than before, and it can be put back from there.
        return issue(WORDS.added, async () => {
          if (!deps.note(id)) throw deps.fail(409, WORDS.moved);
          await deps.api('/api/me/trash', { id });
          return WORDS.addUndone;
        });
      }
      case '/api/me/trash': {
        const name = s(o.name);
        if (!name) return { done: WORDS.trashed };
        return issue(WORDS.trashed, async () => { await deps.api('/api/trash/restore', { name }); return WORDS.trashUndone; });
      }
      case '/api/me/share':
      case '/api/me/kind':
      case '/api/review/keep-note-private': {
        const prev = was as { share: string; kind: string } | null;
        const field = route === '/api/me/kind' ? 'kind' : 'share';
        const id = s(route === '/api/review/keep-note-private' ? body.fileId : body.id);
        const nowState = deps.note(id);
        if (!prev || !nowState) return null;
        const left = nowState[field];
        const words = route === '/api/me/kind' ? [WORDS.kind, WORDS.kindUndone] : route === '/api/me/share' ? [WORDS.share, WORDS.shareUndone] : [WORDS.privateNote, WORDS.privateUndone];
        if (prev[field] === left) return { done: words[0] };
        const back = prev[field];
        return issue(words[0], async () => {
          // Only while the note is still as this change left it: a later choice of the person's is never overwritten.
          const cur = deps.note(id);
          if (!cur || cur[field] !== left) throw deps.fail(409, WORDS.moved);
          await deps.api(field === 'kind' ? '/api/me/kind' : '/api/me/share', field === 'kind' ? { id, kind: back } : { id, share: back });
          return words[1];
        });
      }
      case '/api/review/decide': {
        const prev = was as Array<{ fileId: string; key: string; d: Decision }> | null;
        if (!prev || !prev.length) return null;
        const all = deps.decisions();
        const left = prev.map(p => ({ key: p.key, d: all[p.key] ?? null }));
        if (left.every((l, i) => same(strip(l.d), strip(prev[i].d)))) return { done: WORDS.decided };
        return issue(WORDS.decided, async () => {
          const cur = deps.decisions();
          if (left.some(l => !same(cur[l.key] ?? null, l.d))) throw deps.fail(409, WORDS.moved);
          deps.putDecisions(prev.map(p => ({ fileId: p.fileId, key: p.key, d: strip(p.d) })));
          return WORDS.decideUndone;
        });
      }
      case '/api/grants/revoke':
        // The connection's keys were dropped with it: there is no true way back, so the toast says so and offers none.
        return { done: WORDS.revoked };
      default:
        return null;
    }
  }

  /** Uses a ticket once. Unknown, used or expired: refused, and nothing changes. */
  async function run(token: unknown): Promise<{ done: string }> {
    const t = typeof token === 'string' ? tickets.get(token) : undefined;
    if (typeof token === 'string') tickets.delete(token);
    if (!t || t.expires <= now()) throw deps.fail(410, WORDS.late);
    return { done: await t.apply() };
  }

  return { before, after, run, size: () => tickets.size };
}

/** The header the layout's api sends to ask for a toast. Requests without it are answered exactly as before. */
export const UNDO_HEADER = 'x-shrugbit-undo';
