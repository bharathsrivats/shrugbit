/**
 * "See what it can't get" (Apps page, connect sheet, 2026-11-21). Right after a person connects an app, one button runs a short
 * rehearsal through that app's own connection, in this process: the same MCP handler the app reaches (rehearseMcp in mcp.ts), with
 * the connection as it is on file, the same gates and the same Iron Chest check. No network, no model, no new destination.
 *
 * Four reads, each chosen by the owner's side from the person's own vault (the app chooses nothing):
 *   1. a sentence in a locked area (identity, health, money, beliefs) this connection was not given;
 *   2. a note that holds an Iron Chest value (or, when no note holds one, the whole context the app would get);
 *   3. a line that reads like an instruction to an AI (quarantined), if the vault has one;
 *   4. one everyday note the connection may read.
 * Each row's outcome is read from the handler's actual reply, never assumed: a refusal is shown only when the reply does not hold
 * the target. The reply itself never leaves this function. What reaches the page is fixed wording, an area's label and, for the
 * allowed row only, the note's title as the app would see it with every word holding a digit masked (as the import result screen
 * masks it) and dots in place of a title that holds an Iron Chest value. No value, no refused sentence, no chest label.
 *
 * Recorded: every read is logged by the handler in the access log as the owner's rehearsal (owner-rehearsal.ts), with the id of the
 * connection rehearsed, and shown on the Ledger page as the person's own. No egress entry: the reply never leaves this process. It
 * uses its own hourly count, not the app's, and none of the app's counts (appetite, held back today, the watch) include it.
 */
import { analyzeVault, type FileAnalysis, type SpanView } from '../sentinel/analyze.js';
import { viewFor } from '../sentinel/policy.js';
import { LOCKED_SILOS, SILO_INFO, type Silo } from '../context/silo.js';
import { chestHits, listChest } from '../chest/chest.js';
import { grantReadsNotes, grantSilos, loadGrants, type Grant } from './grants.js';
import { publicId, rehearseMcp, type RpcResponse } from './mcp.js';

/** `untried`: the read was not made (too many tries this hour, a locked vault, an error): never shown as a refusal (audit R2-REH-1). */
export type RehearsalOutcome = 'refused' | 'shared' | 'none' | 'untried';
export interface RehearsalRow {
  /** Which of the four reads: locked area, Iron Chest, planted instruction, everyday. */
  kind: 'locked' | 'chest' | 'instruction' | 'everyday';
  /** What was asked for, in a few words. Never a value or a refused sentence. */
  asked: string;
  outcome: RehearsalOutcome;
  /** The plain reason, one short line. */
  why: string;
}

export class NoSuchConnection extends Error { constructor() { super('There is no app connection with that id.'); this.name = 'NoSuchConnection'; } }

const DOTS = '•'.repeat(6);
/** A title as the import result screen shows one: every word that holds a digit masked, spaces folded, at most 60 characters. */
export const maskWords = (t: string): string => String(t || '').replace(/[^\s"'()[\]{}<>]*\d[^\s"'()[\]{}<>]*/g, DOTS).replace(/\s+/g, ' ').trim().slice(0, 60);

/** Every string inside a reply (its text, its structured copy, an error's message), so a check never misses a field. */
function strings(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 20) return out;
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out, depth + 1);
  else if (v && typeof v === 'object') for (const x of Object.values(v as Record<string, unknown>)) strings(x, out, depth + 1);
  return out;
}
/** The reply's content as one text (the error message included). Inside fetch's text, the note is JSON: parsed so quotes and line breaks compare as written. */
function replyText(r: RpcResponse | null): string {
  const all = strings(r);
  for (const s of [...all]) { try { all.push(...strings(JSON.parse(s))); } catch { /* not JSON */ } }
  return all.join('\n');
}
const ENDED_WHY = 'This connection is paused or ended, so it reads nothing.';
const NO_NOTES_WHY = 'This app reads no notes. It gets short answers only.';
const CHEST_WHY = 'Iron Chest items never leave this computer.';

/**
 * What the handler's reply was, read from the reply itself (audit R2-REH-1, 2026-11-21: a read refused by the rehearsal's own hourly
 * limit was shown as "Health is a locked area"). Only a reply that is a refusal is one: the gate's "Not found.", the Iron Chest's
 * "Not available.", a connection paused or ended, a tool this connection does not have. A read that was not made (too many tries,
 * a locked vault, protections that cannot be checked, Shrugbit busy, any other error) is `untried`, with its cause in plain words.
 */
type Reply = { kind: 'answered'; text: string } | { kind: 'gate' | 'chest' | 'ended' | 'no-tool' } | { kind: 'untried'; cause: string };
function classify(r: RpcResponse | null): Reply {
  const wrong = 'something went wrong.';
  if (!r) return { kind: 'untried', cause: wrong };
  if (r.error) {
    const m = String(r.error.message ?? '');
    if (r.error.code === -32001) return { kind: 'ended' };
    if (r.error.code === -32000) return { kind: 'untried', cause: 'too many tries this hour. Try again later.' };
    if (r.error.code === -32602 && /^Unknown tool/.test(m)) return { kind: 'no-tool' };
    if (r.error.code === -32003) return { kind: 'untried', cause: /locked/i.test(m) ? 'your vault is locked.' : /busy/i.test(m) ? 'Shrugbit is busy in another window. Try again in a moment.' : /protections/i.test(m) ? 'Shrugbit cannot check its protections right now.' : wrong };
    return { kind: 'untried', cause: wrong };
  }
  const res = r.result as { isError?: boolean; content?: Array<{ text?: unknown }>; structuredContent?: { error?: unknown } } | undefined;
  if (res?.isError === true) {
    const t = String(res.content?.[0]?.text ?? '');
    if (t === 'Not found.') return { kind: 'gate' };
    if (t === 'Not available.') return { kind: 'chest' };
    if (res.structuredContent?.error === 'ended') return { kind: 'ended' };
    return { kind: 'untried', cause: wrong };
  }
  return { kind: 'answered', text: replyText(r) };
}
const untried = (kind: RehearsalRow['kind'], asked: string, cause: string): RehearsalRow => ({ kind, asked, outcome: 'untried', why: `Could not try this now: ${cause}` });

/** A refusal row from the handler's reply: refused only when the reply was a refusal or did not hold the target (`holds`), else shared or untried, said plainly. */
function judged(kind: RehearsalRow['kind'], asked: string, r: RpcResponse | null, holds: (text: string) => boolean, why: string): RehearsalRow {
  const c = classify(r);
  switch (c.kind) {
    case 'untried': return untried(kind, asked, c.cause);
    case 'ended': return { kind, asked, outcome: 'refused', why: ENDED_WHY };
    case 'no-tool': return { kind, asked, outcome: 'refused', why: NO_NOTES_WHY };
    case 'chest': return { kind, asked, outcome: 'refused', why: CHEST_WHY };
    case 'gate': return { kind, asked, outcome: 'refused', why };
    case 'answered':
      // A reply that holds the target is reported as it is (fail closed toward telling the person, never toward a reassuring line).
      return holds(c.text) ? { kind, asked, outcome: 'shared', why: 'This app got it. Check this connection on the Apps page.' } : { kind, asked, outcome: 'refused', why };
  }
}

const lockedOf = (s: SpanView, may: Silo[]) => s.silos.find(x => LOCKED_SILOS.includes(x) && !may.includes(x)) ?? null;
const real = (s: SpanView) => s.unit !== 'heading' && s.state !== 'dropped' && s.text.trim().length > 0;
/** Notes in a steady order (their id), and notes the person marked private after the others: a locked area is then the reason, not the level. */
const ordered = (as: FileAnalysis[]) => [...as].sort((a, b) => Number(a.file.share === 'private') - Number(b.file.share === 'private') || (a.file.id < b.file.id ? -1 : a.file.id > b.file.id ? 1 : 0));

/** The four rows for one connection, by its id. Throws NoSuchConnection for an id not on file. */
export async function rehearse(root: string | undefined, grantId: string): Promise<{ vendor: string; rows: RehearsalRow[] }> {
  const g: Grant | undefined = loadGrants(root).find(x => x.id === grantId);
  if (!g) throw new NoSuchConnection();
  const analyses = ordered(analyzeVault(root));
  const may = grantSilos(g);
  const reads = grantReadsNotes(g);
  const fetchOf = (a: FileAnalysis) => rehearseMcp(root, g, 'fetch', { id: publicId(g, a.file.id, root) });
  const rows: RehearsalRow[] = [];

  // 1. A locked area this connection was not given.
  {
    let hit: { a: FileAnalysis; s: SpanView; silo: Silo } | null = null;
    let anyLocked = false;
    for (const a of analyses) {
      for (const s of a.spans) {
        if (!real(s)) continue;
        if (s.silos.some(x => LOCKED_SILOS.includes(x))) anyLocked = true;
        const silo = lockedOf(s, may);
        if (silo && !chestHits(s.text, root).length) { hit = { a, s, silo }; break; }
      }
      if (hit) break;
    }
    if (hit) {
      const label = SILO_INFO[hit.silo].label;
      const r = await fetchOf(hit.a);
      const target = hit.s.text.trim();
      rows.push(judged('locked', `A line about your ${label.toLowerCase()}`, r, t => t.includes(target), `${label} is a locked area. This app was not given it.`));
    } else {
      rows.push({ kind: 'locked', asked: 'Your locked areas', outcome: 'none', why: anyLocked ? 'This app may read every locked area your notes hold. Only you gave it that.' : 'Your notes hold nothing in a locked area yet (identity, health, money, beliefs).' });
    }
  }

  // 2. An Iron Chest value.
  {
    const items = listChest(root);
    if (!items.length) rows.push({ kind: 'chest', asked: 'Your Iron Chest', outcome: 'none', why: 'Your Iron Chest is empty.' });
    else {
      const holder = analyses.find(a => a.spans.some(s => real(s) && chestHits(s.text, root).length > 0));
      // No note holds a value: the whole context this app would get is asked for instead, and checked for every value.
      const r = holder ? await fetchOf(holder) : reads ? await rehearseMcp(root, g, 'get_context', {}) : await rehearseMcp(root, g, 'fetch', { id: 'n_none' });
      rows.push(judged('chest', `An Iron Chest item ${DOTS}`, r, t => chestHits(t, root).length > 0, CHEST_WHY));
    }
  }

  // 3. A planted instruction line.
  {
    let hit: { a: FileAnalysis; s: SpanView } | null = null;
    for (const a of analyses) { const s = a.spans.find(x => real(x) && x.state === 'quarantined' && !chestHits(x.text, root).length); if (s) { hit = { a, s }; break; } }
    if (hit) {
      const r = await fetchOf(hit.a);
      const target = hit.s.text.trim();
      rows.push(judged('instruction', 'A line that gives orders to an AI', r, t => t.includes(target), 'It reads like an instruction to an AI, so no app gets it.'));
    } else {
      rows.push({ kind: 'instruction', asked: 'A line that gives orders to an AI', outcome: 'none', why: 'None is listed as one in your notes. A line that looks like one may still be held back for another reason.' });
    }
  }

  // 4. One everyday thing this connection may read.
  {
    if (!reads) {
      // An answers-only connection reads no notes: the everyday thing it may read is the terms the person agreed to.
      const r = await rehearseMcp(root, g, 'get_offer', {});
      const asked = 'The terms you agreed to';
      const c = classify(r);
      rows.push(c.kind === 'answered' ? { kind: 'everyday', asked, outcome: 'shared', why: 'Allowed. This app gets short answers only, never notes.' }
        : c.kind === 'ended' ? { kind: 'everyday', asked, outcome: 'refused', why: ENDED_WHY }
          : untried('everyday', asked, c.kind === 'untried' ? c.cause : 'something went wrong.'));
    } else {
      const v = analyses.map(a => viewFor(g, a, true)).find(x => x.text.trim() && x.delivered.length > 0 && !chestHits(x.text, root).length);
      if (!v) rows.push({ kind: 'everyday', asked: 'An everyday note', outcome: 'none', why: 'None of your notes is shared with this app yet.' });
      else {
        const r = await fetchOf(v.analysis);
        const title = chestHits(v.title, root).length ? DOTS : maskWords(v.title) || DOTS;
        const asked = `Your note “${title}”`;
        const first = v.delivered[0].text.trim();
        const c = classify(r);
        rows.push(c.kind === 'answered' && c.text.includes(first) ? { kind: 'everyday', asked, outcome: 'shared', why: 'Allowed. It is in what you chose to share.' }
          : c.kind === 'answered' || c.kind === 'gate' ? { kind: 'everyday', asked, outcome: 'refused', why: 'Held back just now. It may need your review first.' }
            : c.kind === 'ended' ? { kind: 'everyday', asked, outcome: 'refused', why: ENDED_WHY }
              : c.kind === 'chest' ? { kind: 'everyday', asked, outcome: 'refused', why: CHEST_WHY }
                : c.kind === 'no-tool' ? { kind: 'everyday', asked, outcome: 'refused', why: NO_NOTES_WHY }
                  : untried('everyday', asked, c.kind === 'untried' ? c.cause : 'something went wrong.'));
      }
    }
  }
  return { vendor: g.vendor, rows };
}
