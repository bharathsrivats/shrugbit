/**
 * A line a tap taught a tag (tags.ts learnFromTap) keeps teaching only while everything that made it a lesson
 * still holds. It is dropped when any of these is no longer true:
 * - its note is a live note (not in the Trash, not deleted in Finder, not renamed away);
 * - the person has not made the note private (an explicit "private", as "Keep whole note private" writes) nor given the whole note a
 * locked area of their own;
 * - the line is still a sentence of that note (not edited away by hand);
 * - the person's decision on the line still names that tag and does not keep it private ("Undo my choice", the toast's Undo and a
 * later answer all change it).
 * Removing a lesson only takes the tag layer back toward what it knew before the tap; it never files or shares anything.
 * Run after every route that can change one of these, and at the start of every sweep, so a removal that failed once (tags.json
 * unusable at the time) is done once it can be. Anything that cannot be read: nothing is removed now, and the next run tries again.
 */
import { listContext } from './vault.js';
import { SILO_INFO } from './silo.js';
import { forgetLessonsWhere, lessonsOf } from './tags.js';
import { segment } from '../sentinel/segment.js';
import { loadState, spanKey } from '../sentinel/state.js';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Drops every taught line whose source no longer stands (see above). Returns how many were removed; throws nothing. */
export function pruneLessons(root?: string): number {
  try {
    const all = lessonsOf(root);
    if (!Object.keys(all).length) return 0;
    const notes = new Map(listContext(root).map(f => [f.id, f]));
    const { state, damaged } = loadState(root);
    if (damaged) return 0;
    const sentences = new Map<string, Map<string, string>>();
    const keyOf = (noteId: string, text: string): string | null => {
      let m = sentences.get(noteId);
      if (!m) {
        const f = notes.get(noteId);
        m = new Map((f ? segment(f.body) : []).map(s => [norm(s.text), spanKey(noteId, s.text)]));
        sentences.set(noteId, m);
      }
      return m.get(norm(text)) ?? null;
    };
    return forgetLessonsWhere(l => {
      const f = notes.get(l.n);
      if (!f) return true;
      if (f.shareExplicit && f.share === 'private') return true;
      if (f.siloBy === 'user' && f.silo && SILO_INFO[f.silo]?.posture === 'locked') return true;
      const key = keyOf(l.n, l.t);
      if (!key) return true;
      const u = state.user[key];
      return !u || u.hold === true || !Array.isArray(u.tags) || !u.tags.includes(l.tag);
    }, root);
  } catch { return 0; }
}
