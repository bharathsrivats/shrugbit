/**
 * "Did Shrugbit sort it right?". After an import is sorted, the person sees what the local
 * model put in each everyday area, with a count and up to two of their own lines, and answers each area with one tap: "Looks right"
 * files every line offered for that area as the person's own placement (the same record as filing each line on the Review page), so
 * an app granted that area reads it under D-STEADY-HOLD. "Let me check" opens the Review page on that area.
 *
 * What is never offered, whatever the model said: a line in a locked area (identity, health, money, beliefs), a secret, a line held
 * as an instruction to an AI or left out as noise, a line the person keeps private, a line the sorter is unsure of (it waits on the
 * Review page), a line any decision of the person's already covers, a line a rule placed, a line in a private note, a heading, and a
 * line whose areas or subtopics are more than one (filing it under one would drop the others). Only lines of the notes the last
 * import added are offered: the person confirms what they just brought, never the rest of the vault.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import type { FileAnalysis, SpanView } from '../sentinel/analyze.js';
import { SILOS, SILO_INFO, type Silo } from '../context/silo.js';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';

/**
 * The notes the last saved import added, kept in the vault folder like the vault's other settings (written the same way as
 * display.json, so it is sealed when the vault is encrypted and survives a restart). Note ids and a time only, never a word of a
 * note. Missing, damaged or sealed while the vault is locked: nothing is offered.
 */
export interface LastImport { ids: string[]; at: string }
const lastImportFile = (root?: string) => path.join(ensureHome(root).root, 'last-import.json');
export function readLastImport(root?: string): LastImport | null {
  try {
    const raw = readTextIfExists(lastImportFile(root));
    if (raw === null) return null;
    const j = JSON.parse(raw) as { v?: unknown; ids?: unknown; at?: unknown } | null;
    if (!j || j.v !== 1 || !Array.isArray(j.ids) || typeof j.at !== 'string' || !j.ids.every(x => typeof x === 'string')) return null;
    return { ids: j.ids as string[], at: j.at };
  } catch {
    return null;
  }
}
export function writeLastImport(root: string | undefined, li: LastImport): void {
  writeText(lastImportFile(root), JSON.stringify({ v: 1, ids: li.ids, at: li.at }));
}

/**
 * A note moved to the Trash leaves the last import's list, so its title-based id does not sit in this file after
 * the note is gone. Only ever removes ids; a list that cannot be read or written is left as it is (the offer already ignores ids of
 * notes that are no longer in the vault).
 */
export function forgetInLastImport(root: string | undefined, gone: string[]): void {
  try {
    const li = readLastImport(root);
    if (!li) return;
    const ids = li.ids.filter(x => !gone.includes(x));
    if (ids.length !== li.ids.length) writeLastImport(root, { ids, at: li.at });
  } catch { /* the list is only an offer; it never shares anything */ }
}

/** How many of the person's own lines an area shows as examples. */
export const CONFIRM_EXAMPLES = 2;

export interface AreaLine { fileId: string; key: string; text: string; sub: string }
export interface SortedArea { area: Silo; label: string; count: number; examples: string[]; sig: string; lines: AreaLine[]; oneTap: boolean }

/**
 * One tap files a whole area only where the area is open (Learning, Interests, Style and tools). An area that needs care (Work,
 * Family and home, Shopping, Other: "Other" also means "not sorted yet, or fits nowhere else") is filed line by line on the Review
 * page, each line read by the person. Locked areas are never offered at all.
 */
export const oneTapArea = (s: Silo): boolean => SILO_INFO[s].posture === 'open';

/** A word holding a digit becomes dots, as the import screen masks its examples (src/ui/import.ts, maskWords). */
const DOTS = '•'.repeat(6);
export function maskLine(t: string, max = 120): string {
  return String(t || '').replace(/[^\s"'()[\]{}<>]*\d[^\s"'()[\]{}<>]*/g, DOTS).replace(/\s+/g, ' ').trim().slice(0, max);
}

/** May "Looks right" file this line under its area? Everything that is not plainly a model-placed everyday line is no. */
export function confirmable(a: FileAnalysis, s: SpanView): boolean {
  if (a.file.share === 'private') return false;
  if (s.unit === 'heading') return false;
  // Shareable only: secret, quarantined, dropped and pending (unsorted, unsure, kept private, decisions unreadable) are all out.
  if (s.state !== 'shareable' || s.secret || s.injection || s.junk || s.hidden) return false;
  if (s.areaUnsure) return false;
  if (s.user) return false;
  if (!s.byModelOnly || !s.model || s.model.silo !== s.silo) return false;
  if (SILO_INFO[s.silo].posture === 'locked') return false;
  if (s.silos.length !== 1 || s.silos[0] !== s.silo) return false;
  if (s.buckets.length !== 1 || s.buckets[0] !== `${s.silo}/${s.sub}`) return false;
  // A rule that found anything other than this same everyday area, or a second opinion that named another area: not offered.
  if (s.detections.some(d => d.secret || d.silo !== s.silo)) return false;
  if (s.model.adj && s.model.adj.silo !== s.silo) return false;
  return true;
}

/**
 * The fingerprint of an area's lines. A one-tap "Looks right" files exactly the lines the card counted ("All 12 lines"; every one
 * is listed under "Let me check"), not only the two examples drawn; if that set changed since the card was drawn, nothing is filed.
 */
export function areaSig(lines: Array<{ fileId: string; key: string }>): string {
  return createHash('sha256').update(lines.map(l => `${l.fileId}|${l.key}`).sort().join('\n')).digest('hex').slice(0, 16);
}

/** Words compared as the person would read them: spacing and case do not make another sentence. */
export const sameWords = (t: string): string => String(t || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The words of every line the person keeps private anywhere: a line they kept private, or any line of a note they made private.
 * Decisions are kept by note and words, so a copy of a kept-private line in another note (an export imported again, a pasted copy)
 * has no decision of its own; one "Looks right" must not file it. Only ever leaves lines out of the one-tap
 * offer: they still wait on the Review page, where the person answers each one.
 */
export function keptPrivateWords(analyses: FileAnalysis[]): Set<string> {
  const out = new Set<string>();
  for (const a of analyses) for (const s of a.spans) if (a.file.share === 'private' || s.user?.hold) out.add(sameWords(s.text));
  return out;
}

/** Every everyday area with offered lines, in the areas' own order, from the notes in `ids`. `alsoPrivate`: words kept private elsewhere (the Trash). */
export function sortedAreas(analyses: FileAnalysis[], ids: ReadonlySet<string>, alsoPrivate: ReadonlySet<string> = new Set()): SortedArea[] {
  const by = new Map<Silo, AreaLine[]>();
  const kept = keptPrivateWords(analyses);
  for (const a of analyses) {
    if (!ids.has(a.file.id)) continue;
    for (const s of a.spans) {
      if (!confirmable(a, s)) continue;
      const w = sameWords(s.text);
      if (kept.has(w) || alsoPrivate.has(w)) continue;
      const list = by.get(s.silo) ?? [];
      list.push({ fileId: a.file.id, key: s.key, text: s.text, sub: s.sub });
      by.set(s.silo, list);
    }
  }
  return SILOS.filter(x => by.has(x)).map(area => {
    const lines = by.get(area)!;
    return { area, label: SILO_INFO[area].label, count: lines.length, examples: lines.slice(0, CONFIRM_EXAMPLES).map(l => maskLine(l.text)), sig: areaSig(lines), lines, oneTap: oneTapArea(area) };
  });
}

/** The words of a confirmation in the person's own log; the undo looks for exactly these. */
export const CONFIRM_ACTION = 'sorting confirmed: ';
export const UNDO_ACTION = 'sorting confirmation undone: ';
