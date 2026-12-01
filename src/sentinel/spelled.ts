/**
 * Short Iron Chest items written one character at a time (2026-11-30, gate quick-b07 S1). A text or password item of under 8 letters
 * and digits has no separator-free form in the matcher (match.ts keeps `alnum` only from 8), so "F-a-l-c-o-n-7" reached apps.
 *
 * Add-only by design, after two matcher changes were rejected (referee-chest-6e0b012, referee-last-856d133): nothing here is read by
 * findChest, crossingHits, Guard, the guess budget or the whole-note hold. analyze.ts calls it only after every other decision about a
 * note is final, and it can only turn a piece that would otherwise go out into a secret one, hold a title or a heading. An app never receives a sentence it could not
 * receive before; under a size limit (get_context max_tokens) the room freed can let in other notes that app was already allowed to
 * read. It never
 * answers whether a guess is right through any other path, and it tests only whole runs (no windows), so a note of random letters tests
 * no more candidates than its plain words already do.
 *
 * What counts: a run of two or more single letters or digits (each standing alone between separators: spaces, hyphens, dots, commas,
 * line breaks, any mix) whose characters, joined, equal the item exactly; either the whole run, or its longest stretch with one
 * separator between each pair. Not caught: groups ("Fal con7"), inside a longer run of single characters with mixed separators
 * ("a 4 8 2 9" with the "a"), cut short, encoded, or reversed.
 */
import { base, type Needle } from '../chest/match.js';

/** The items this rule protects, as their joined letters and digits: text and password items the matcher keeps no `alnum` for. */
export function spelledTargets(needles: Needle[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const n of needles) {
    if ((n.kind !== 'text' && n.kind !== 'password') || n.alnum || !n.words) continue;
    const joined = n.words.replace(/ /g, '');
    // Only values of letters and digits under 8 (the matcher's own `alnum` floor) and at least 4 (its own floor for any value).
    if ([...joined].length >= 4 && [...joined].length < 8) out.set(joined, n.item);
  }
  return out;
}

const TOKEN = /[\p{L}\p{N}]+/gu;

/**
 * Every run of single characters in these texts, read as one stream (a run may go from one text to the next), with the index of each
 * text it touches. Linear in the length of the texts.
 */
function runs(texts: string[], seps: string[]): Array<{ chars: string[]; seps: string[]; owners: number[] }> {
  const out: Array<{ chars: string[]; seps: string[]; owners: number[] }> = [];
  let cur: { chars: string[]; seps: string[]; owners: number[] } | null = null;
  let pendingSep = '';
  const close = () => { if (cur && cur.chars.length >= 2) out.push(cur); cur = null; };
  texts.forEach((raw, ti) => {
    const t = base(raw);
    let last = 0;
    if (ti > 0) pendingSep += seps[ti - 1] ?? ' ';
    for (const m of t.matchAll(TOKEN)) {
      const sep = pendingSep + t.slice(last, m.index);
      pendingSep = '';
      last = m.index! + m[0].length;
      if ([...m[0]].length !== 1) { close(); continue; }
      if (!cur) cur = { chars: [m[0]], seps: [], owners: [ti] };
      else { cur.chars.push(m[0]); cur.seps.push(sep.replace(/[ \t]+/g, ' ')); if (cur.owners[cur.owners.length - 1] !== ti) cur.owners.push(ti); }
    }
    pendingSep += t.slice(last);
  });
  close();
  return out;
}

/** The longest stretches of a run with the same separator between every pair: "9, 4-8-2-1-3" gives "94" and "48213". */
function uniform(chars: string[], seps: string[]): string[] {
  const out: string[] = [];
  let from = 0;
  for (let i = 1; i <= seps.length; i++) {
    if (i === seps.length || seps[i] !== seps[from]) { out.push(chars.slice(from, i + 1).join('')); from = i; }
  }
  return out;
}

/** Which items a run of single characters in these texts spells exactly, by the texts it touches. */
export function spelledIn(texts: string[], targets: Map<string, string>, seps: string[] = []): Map<number, Set<string>> {
  const hits = new Map<number, Set<string>>();
  if (!targets.size) return hits;
  for (const r of runs(texts, seps)) {
    const forms = new Set([r.chars.join(''), ...uniform(r.chars, r.seps)]);
    for (const f of forms) {
      const item = targets.get(f);
      if (!item) continue;
      for (const o of r.owners) { const s = hits.get(o) ?? new Set<string>(); s.add(item); hits.set(o, s); }
    }
  }
  return hits;
}

/** Does this one text (a title, a heading) spell an item? */
export const spellsItem = (text: string, targets: Map<string, string>): boolean => spelledIn([text], targets).size > 0;
