import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ensureHome, writePrivate } from '../home.js';
import { exists, listNames, readText, remove } from '../secure/vault-fs.js';
import { KINDS, type ContextFile, type ContextKind, type Share } from '../context/doc.js';
import { addItem } from '../context/vault.js';
import { loadGrants, type Grant } from './grants.js';
import { revokedHere } from './revoked-tokens.js';

/** A memory an AI app suggested. Nothing reaches the vault until the user approves it. */
export interface Proposal {
  id: string;
  grantId: string;
  vendor: string;
  kind: ContextKind;
  text: string;
  created: string;
  /** INB-2: set only on a file that cannot be read; the page lists it with a plain message and Discard. */
  damaged?: true;
}

const ID_RE = /^p_[0-9a-f]{16}$/;
/**
 * Characters a person reviewing a suggestion cannot see, and that a model reading it later still reads: control characters other
 * than tab and newline, Unicode line and paragraph separators, zero-width and joiner characters, text-direction marks, overrides
 * and isolates, the byte-order mark, the soft hyphen, variation selectors, fillers that render as blank, and Unicode tag
 * characters: every character a slice drops (slices.ts sanitizeSlice) and the wider set the importer counts
 * (import/formats-core.ts). A suggestion holding any of them is refused rather than cleaned: the text the person approves must
 * be exactly the text the app sent.
 */
const UNSEEN_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u180E\u200B-\u200F\u202A-\u202E\u2028\u2029\u2060-\u2064\u2066-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/u;
/**
 * The same, by Unicode property rather than by a list (AUDF3-6, 2026-11-26: U+E0090, U+180B, U+180F, U+17B4 and U+1D173 passed the
 * list): every default-ignorable code point (assigned or not), every format character, every control character, and the line and
 * paragraph separators. Tab and newline are taken out before the test; the list above still applies too, so nothing it refused
 * is let in.
 */
const UNSEEN_PROP_RE = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}\p{Zl}\p{Zp}]/u;
/**
 * And the cheap carriers no real sentence needs (referee on 2570e0b): private-use and unassigned code points (the noncharacters
 * U+FFFE and U+FFFF among them), a lone surrogate, the object replacement character U+FFFC and the braille blank U+2800; and more
 * than four combining marks in a row (no script this app has met stacks more: Hindi, Persian, Vietnamese and Thai use one to three).
 * Still let through, on purpose, and said in docs/DECISIONS.md D-SUGGEST-CHARS: ordinary spaces (U+0020, the no-break space, the
 * ideographic space of CJK text and the other Zs spaces), up to four combining marks, and the choice of emoji presentation selector
 * after a pictograph (one to two bits per emoji).
 */
const CARRIER_RE = /[\p{Co}\p{Cn}\p{Cs}\uFFFC\u2800]|\p{M}{5,}/u;
const MAX_PENDING_PER_GRANT = 50;
/**
 * INB-1 (2026-11-29): padding that pushes the real words below the fold is refused: two or more blank lines in a row (a line of
 * spaces or tabs counts as blank), or a run of 30 or more spaces or tabs. A normal paragraph break (one blank line) is still fine.
 * Filler is refused too (p2x): more than three lines in a row (blank ones among them) with no letter or digit, 120 or more characters in
 * a row with no letter or digit, the same line three times running, or the same line more than four times in all. Blank lines between do
 * not break a run, and lines are compared by their letters and digits alone, so "ok." and "- ok" are the same line.
 * Not every padding is caught: many different short lines still pass, so the page says how many lines there are, above the text, and
 * puts Keep after its end.
 */
const PADDED_RE = /\n[ \t\p{Zs}]*\n[ \t\p{Zs}]*\n|[ \t\p{Zs}]{30,}/u;
const RE_WORDS = /[\p{L}\p{N}]/u;
const RE_LONG_FILLER = /[^\p{L}\p{N}]{120}/u;
export function isFiller(text: string): boolean {
  if (RE_LONG_FILLER.test(text)) return true;
  let wordless = 0, same = 0, last = '';
  const seen = new Map<string, number>();
  for (const line of text.split('\n')) {
    if (!RE_WORDS.test(line)) { if (++wordless > 3) return true; continue; }
    wordless = 0;
    const key = line.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    same = key === last ? same + 1 : 1;
    last = key;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (same >= 3 || n > 4) return true;
  }
  return false;
}
const FILLER_MSG = 'text has filler: long runs of lines with no letter or digit, or the same line again and again; send the words alone';
const PADDED_MSG = 'text has long runs of blank lines or spaces; send it with at most one blank line between paragraphs';

/**
 * The connections whose suggestions may still be shown and approved: present, not revoked, and not ended on this computer (its own
 * list of ended connections, as authenticate reads it: a vault's list of connections from before a revoke, written back, cannot revive
 * a revoked app's suggestions). Either list that cannot be read shows none (fail closed).
 */
function liveGrantIds(root?: string): Set<string> {
  try { return new Set(loadGrants(root).filter(g => !g.revoked && !revokedHere(g.tokenHash)).map(g => g.id)); } catch { return new Set(); }
}

/**
 * INB-3 (p2x): removes what no page can show: waiting suggestions of an app that is ended (revoked, or ended by its date or by a restore
 * and so on this computer's own list), and the copies of kept suggestions an older build left in the trash folder (the note made from each
 * is in the vault or its Trash). Only an app found in the list and ended for good counts: a list that cannot be read, a paused app, or an
 * app not in the list removes nothing. A damaged suggestion stays listed with Discard (INB-2). Called before the Me page lists them and
 * before a new suggestion is kept, so one that cannot run now runs the next time.
 */
export function sweepSuggestions(root?: string): void {
  const p = ensureHome(root);
  let ended = new Set<string>();
  try { ended = new Set(loadGrants(root).filter(g => g.revoked || revokedHere(g.tokenHash)).map(g => g.id)); } catch { /* nothing is known to be ended */ }
  if (ended.size) for (const n of listNames(p.inbox).names) {
    if (!/^p_[0-9a-f]{16}\.json$/.test(n)) continue;
    const f = path.join(p.inbox, n);
    try { if (ended.has((JSON.parse(readText(f)) as Proposal).grantId)) remove(f); } catch { /* damaged: the page lists it */ }
  }
  for (const n of listNames(p.trash).names) if (/^approved-p_[0-9a-f]{16}\.json$/.test(n)) { try { remove(path.join(p.trash, n)); } catch { /* next time */ } }
}

/** Suggestions waiting for the person. A revoked app's suggestions are not listed (AUDF3-6): it no longer has a say in the vault. */
export function listProposals(root?: string): Proposal[] {
  const p = ensureHome(root);
  // E2 (2026-11-29): an app in no list at all (a list that can be read) is listed as damaged, with Discard and no words, so its file does
  // not stay on disk unseen for ever. A list that cannot be read knows no app and lists none.
  const files = listNames(p.inbox).names.filter(n => /^p_[0-9a-f]{16}\.json$/.test(n));
  let known: Set<string> | null = null;
  try { known = new Set(loadGrants(root).map(g => g.id)); } catch { /* nothing is known */ }
  const live = liveGrantIds(root);
  // The files are listed before the lists of apps are read, so an app connected meanwhile is never taken for an unknown one (COV-1).
  return files
    .map(n => {
      // INB-2: a file that cannot be read, or has no text or app, is listed as damaged so Discard is reachable from the page.
      const damaged: Proposal = { id: n.replace(/\.json$/, ''), grantId: '', vendor: 'An app', kind: 'memory', text: '', created: '', damaged: true };
      try {
        const x = JSON.parse(readText(path.join(p.inbox, n))) as Proposal;
        if (!x || typeof x !== 'object' || typeof x.text !== 'string' || typeof x.grantId !== 'string' || typeof x.vendor !== 'string' || typeof x.kind !== 'string' || typeof x.created !== 'string') return damaged;
        if (known && !known.has(x.grantId)) return damaged;
        return x;
      } catch { return damaged; }
    })
    .filter(x => x.damaged === true || live.has(x.grantId))
    .sort((a, b) => (a.created < b.created ? -1 : 1));
}

export function proposeMemory(g: Grant, input: { text: unknown; kind?: unknown }, root?: string): Proposal {
  if (!g.allowProposals) throw new Error('This connection is not allowed to suggest memories.');
  // A carriage return alone or before a newline is a line break, kept as one; anything else unseen refuses the suggestion.
  const text = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').normalize('NFC').trim() : '';
  if (!text || text.length > 1000) throw new Error('text must be 1 to 1000 characters');
  // One emoji-style selector right after a pictograph ("\u2764\uFE0F") is how emoji are typed; any other selector can carry hidden data.
  const seen = text.replace(/(\p{Extended_Pictographic})[\uFE0E\uFE0F]/gu, '$1');
  if (PADDED_RE.test(text)) throw new Error(PADDED_MSG);
  if (UNSEEN_RE.test(seen) || UNSEEN_PROP_RE.test(seen.replace(/[\t\n]/g, '')) || CARRIER_RE.test(seen)) throw new Error('text holds invisible or control characters; send plain text only');
  if (isFiller(text)) throw new Error(FILLER_MSG);
  const kind = typeof input.kind === 'string' && (KINDS as string[]).includes(input.kind) ? input.kind as ContextKind : 'memory';
  try { sweepSuggestions(root); } catch { /* a remnant left for the next time never stops a suggestion */ }
  const pending = listProposals(root).filter(x => x.grantId === g.id).length;
  if (pending >= MAX_PENDING_PER_GRANT) throw new Error('too many suggestions are waiting for review');
  const p = ensureHome(root);
  const proposal: Proposal = {
    id: `p_${randomBytes(8).toString('hex')}`,
    grantId: g.id,
    vendor: g.vendor,
    kind,
    text,
    created: new Date().toISOString(),
  };
  // K-1 (2026-11-29): a suggestion from a connection revoked while this call was on its way is refused, before and after the write. A
  // revoke saves the connection as ended and then discards its suggestions, so a file written after that discard is seen here as ended
  // and removed: no suggestion is left on disk that the page no longer lists.
  const GONE = 'This connection has ended, so it cannot suggest memories.';
  if (!liveGrantIds(root).has(g.id)) throw new Error(GONE);
  const file = path.join(p.inbox, `${proposal.id}.json`);
  writePrivate(file, JSON.stringify(proposal, null, 2));
  if (!liveGrantIds(root).has(g.id)) { remove(file); throw new Error(GONE); }
  return proposal;
}

export function approveProposal(id: string, share: Share, root?: string): ContextFile {
  if (!ID_RE.test(id)) throw new Error('not found');
  const p = ensureHome(root);
  const file = path.join(p.inbox, `${id}.json`);
  if (!exists(file)) throw new Error('not found');
  // INB-2 (2026-11-28): a damaged file is said in plain words, never as the parser's text; Discard (rejectProposal) removes it by its id.
  let prop: Proposal;
  try { prop = JSON.parse(readText(file)) as Proposal; } catch { throw new Error('This suggestion is damaged and cannot be read, so it cannot be added. Discard it.'); }
  if (!prop || typeof prop !== 'object' || typeof prop.text !== 'string' || typeof prop.grantId !== 'string') throw new Error('This suggestion is damaged and cannot be read, so it cannot be added. Discard it.');
  // A file written before INB-1 may hold padding: it is refused here too, so what is approved is what the page showed.
  if (PADDED_RE.test(prop.text)) throw new Error('This suggestion has long runs of blank lines or spaces, so it cannot be added. Discard it.');
  if (isFiller(prop.text)) throw new Error('This suggestion has long runs of filler lines, so it cannot be added. Discard it.');
  // A revoked app's suggestion cannot be approved (AUDF3-6): it is answered as not found, the same as one that is gone.
  if (!liveGrantIds(root).has(prop.grantId)) throw new Error('not found');
  const cf = addItem({ kind: prop.kind, text: prop.text, share, source: `vendor:${prop.vendor}` }, root);
  // INB-3 (p2x): deleted, not moved to the trash folder: the Trash page lists notes only, so the copy stayed there unseen for ever.
  remove(file);
  return cf;
}

export function rejectProposal(id: string, root?: string): boolean {
  if (!ID_RE.test(id)) return false;
  const p = ensureHome(root);
  const file = path.join(p.inbox, `${id}.json`);
  if (!exists(file)) return false;
  // Deleted outright, not moved to the Trash (2026-11-28, audit G2-5): a suggestion the person turned down was never their note, and
  // the Trash kept the app's words for ever, since only the person can empty it.
  remove(file);
  return true;
}
