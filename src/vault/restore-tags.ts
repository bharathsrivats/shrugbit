/**
 * The restore's one rule for tags (2026-11-29, R8J-1, R9L-1, R9L-2: the third time a restore let an app limited to tags read a line it
 * could not read in the vault in use, so one rule instead of a fourth patch):
 *
 *   After a restore, no connection may read through a tag any line it could not read through that tag in the vault in use.
 *
 * A tag on a line comes from many places: the person's filing, the tag layer's verdict, an adjudicator's answer, all retrained by tag
 * teaching and by every answer the person gives. Comparing the causes missed one each time. This compares the result instead: for every
 * line of the restored vault (notes and Trash), the tags each vault gives it NOW, as the read check sees them (sentinel/analyze.ts).
 *
 *  - The restored line carries tags, and the vault in use does not give it exactly those tags, or would not let a tag-limited app read
 *    it at all (waiting, held, left out), or files it in an area the restored line does not also need: the line is kept private
 *    ("keep this private", its filing kept) until the person files it again, and it is capped at no tag, so "Undo my choice" on it
 *    (which drops the hold and the filing) gives no app limited to tags the line. The report says how many.
 *  - Every other line is capped at the tags the vault in use gives it (none, for a line it has not tagged or does not hold): a later
 *    verdict of the tag layer that names any other tags counts as not sure (analyze.ts tagsFor), so re-sorting after the person resumes
 *    cannot give a line a tag the vault in use did not give it. A held line is never re-sorted, and a hold blocks every read anyway.
 *
 * Fail closed: when the vault in use cannot be read line by line, it counts as giving no line any tag, so every restored line with a
 * tag is held. Only lines are touched; an app limited to areas reads the same or less than before this rule.
 */
import { listContext, trashedNotes } from '../context/vault.js';
import { analyzeVault, type SpanView } from '../sentinel/analyze.js';
import { applyRestoreTagRule } from '../sentinel/state.js';

/** A tag-limited app could read this line if it holds the line's tags and areas (sentinel/policy.ts spanGate, the `tags` branch). */
const passable = (s: SpanView): boolean => s.state !== 'secret' && s.state !== 'quarantined' && s.state !== 'dropped' && (s.state !== 'pending' || s.areaUnsure);
const tagSet = (t: string[] | null | undefined): string[] => [...new Set(t ?? [])].sort();
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

interface Seen { tags: string[]; readable: boolean; silos: string[] }

function linesOf(root: string): Map<string, Seen[]> {
  const out = new Map<string, Seen[]>();
  const files = [...listContext(root), ...trashedNotes(root).notes];
  for (const a of analyzeVault(root, files)) {
    for (const s of a.spans) {
      const seen = { tags: tagSet(s.tags), readable: passable(s), silos: [...new Set(s.silos)] };
      out.set(s.key, [...(out.get(s.key) ?? []), seen]);
    }
  }
  return out;
}

/**
 * Applies the rule to the vault just restored at `restored`, against the vault in use at `current`. Returns how many lines it held,
 * how many it capped, and whether the vault in use could not be read (every tagged line then held).
 */
export function tagRuleAfterRestore(restored: string, current: string, now = new Date()): { held: number; capped: number; unreadable: boolean } {
  let cur: Map<string, Seen[]> | null;
  try { cur = linesOf(current); } catch { cur = null; }
  const here = linesOf(restored);
  const hold: string[] = [];
  const caps = new Map<string, string[]>();
  for (const [key, mine] of here) {
    const theirs = cur?.get(key) ?? [];
    // The same line twice in the vault in use (a note and its copy in the Trash) that the two copies judge differently: the stricter, none.
    const one = theirs.length && theirs.every(t => same(t.tags, theirs[0].tags) && t.readable === theirs[0].readable && same(t.silos.sort(), theirs[0].silos.sort())) ? theirs[0] : null;
    const tc = one?.tags ?? [];
    const differs = mine.some(r => {
      if (!r.tags.length) return false;
      if (!same(r.tags, tc)) return true;
      if (!r.readable) return false;
      return !one || !one.readable || !one.silos.every(x => r.silos.includes(x));
    });
    // A held line is capped at no tag too (REF-1): taking the hold back does not bring the backup's tag back; filing the line does.
    if (differs) hold.push(key);
    // So is any line the vault in use would not let a tag-limited app read, or files in another area (a hold from the backup can be undone too).
    const open = !!one && one.readable && mine.every(r => one.silos.every(x => r.silos.includes(x)));
    caps.set(key, differs || !open ? [] : tc);
  }
  const { held, capped } = applyRestoreTagRule(restored, hold, caps, now);
  return { held, capped, unreadable: cur === null };
}
