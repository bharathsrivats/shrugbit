/**
 * Note ids that never hold an Iron Chest value.
 *
 * Making an id: a title or first sentence that holds a chest item, in whole or in an 8-character piece, never becomes the id; the
 * note gets "note-" and random characters instead. The title, the finished slug and the slug read as words are all checked, and
 * a chest that cannot be checked at that moment means the neutral id (fail closed).
 *
 * Notes that already exist keep their ids (renaming them is a separate, larger change).
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { exists } from '../secure/vault-fs.js';
import { chestNeedles } from '../chest/chest.js';
import { findChest, type Needle } from '../chest/match.js';
import { detectRanges, nativeDigitFindings } from './silo.js';
import { credentialShapes } from './credential-shapes.js';

const holds = (text: string, needles: Needle[]): boolean =>
  needles.length > 0 && (findChest(text, needles).length > 0 || findChest(text.replace(/-+/g, ' '), needles).length > 0);

/**
 * True when none of these texts holds a chest item, a secret (with `detectors`), or a piece of one. False when anything is
 * found or the chest cannot be read.
 */
export function textIsSafeForId(texts: string[], root?: string, detectors = true): boolean {
  try {
    const needles = chestNeedles(root);
    for (const t of texts) {
      if (holds(t, needles)) return false;
      if (detectors && (detectRanges(t.replace(/-+/g, ' ')).some(d => d.secret) || credentialShapes(t).length > 0 || nativeDigitFindings(t.replace(/-+/g, ' ')).some(d => d.secret))) return false;
    }
    return true;
  } catch { return false; }
}

/** "note-" and random characters, free in this folder, and itself checked. */
export function neutralId(dir: string, prefix: string, root?: string): string {
  // Random characters carry nothing the person wrote, so a chest that cannot be read does not stop the note being saved (the
  // conformance finding S10-1: a note must still be added, and the unreadable item's value not shared). When the chest can be
  // read, a random id that happens to hold a piece of an item is drawn again.
  let needles: Needle[] | null;
  try { needles = chestNeedles(root); } catch { needles = null; }
  for (let i = 0; i < 20; i++) {
    const id = `${prefix}-${randomBytes(6).toString('hex')}`;
    if (exists(path.join(dir, `${id}.md`))) continue;
    if (needles === null || !holds(id, needles)) return id;
  }
  throw new Error('could not make a free note id');
}

/**
 * The id for a new note: `base` (a kind and a slug of the title, or a slug of an imported file's name) when neither it nor the
 * words it came from hold a chest item; a neutral id otherwise. A title that is itself a secret keeps "untitled" (control 186).
 */
export function newNoteId(dir: string, kind: string | null, words: string, slug: string, root: string | undefined, unique: (base: string) => string): string {
  const prefix = kind ?? 'note';
  // A chest item first (control 186, extended): its id is random, never the fixed "untitled", even when the same words also read as
  // a secret (a safe combination that is also a chest item). Only the chest is asked here (detectors off); a chest that cannot be read also gives a random id.
  if (kind !== null && !textIsSafeForId([slug, words, words.slice(0, 80)], root, false)) return neutralId(dir, prefix, root);
  if (kind !== null && (detectRanges(words).some(d => d.secret) || credentialShapes(words).length > 0 || nativeDigitFindings(words).some(d => d.secret))) return unique(`${kind}-untitled`);
  const base = kind !== null ? `${kind}-${slug}` : slug;
  if (textIsSafeForId([base, words, words.slice(0, 80)], root)) return unique(base);
  return neutralId(dir, prefix, root);
}
