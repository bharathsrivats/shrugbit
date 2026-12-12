/**
 * Strict filing: no sentence is ever filed to a tag of an everyday area by itself, whichever path made
 * the filing (the tag layer's own rule on one or two embedders, the looser pair rule, the zero-question layer, the adjudicating language
 * model, the whole-note reader, rule S2, and a standing rule's approval). Such a filing waits, and the Review page offers it as a one-tap
 * card instead. A filing to tags of a locked area (Health, Money, Identity, Beliefs) is left exactly as the rest of the code decides it.
 * Nothing here can file more than the code without it: it only ever turns a delivery into a wait.
 *
 * One switch, one decision:
 * - The switch is `strictFiling` in tags.json, set only by the person's own request (tags.ts setStrictFiling).
 * - The one place that reads it is strictFilingOn below. Fail closed: a file that cannot be read or used, a value that is not exactly
 * true or false, or any error reads as on. Nothing written reads as STRICT_FILING_DEFAULT.
 * - The one place that applies it to a line is strictHold, called from analyze.ts tagsFor (every verdict of every machine path, and every
 * standing rule's approval, passes through it before any gate reads a line's tags) and from helper-rule.ts approveByHelperRule (which
 * approves nothing while it is on, so no record that looks like the person's own tap is written by a rule).
 */
import { getStrictFilingRaw } from '../context/tags.js';

/**
 * THE DEFAULT, in one constant: what strict filing is when the person has never set it. Changing this line is the only change needed to change the default. A setting that
 * cannot be read is on whatever this says.
 */
export const STRICT_FILING_DEFAULT: boolean = true;

/** Strict filing in force for this vault: the person's explicit choice, else the default; anything unreadable or any error is on. */
export function strictFilingOn(root?: string): boolean {
  try {
    const raw = getStrictFilingRaw(root);
    if (raw === 'off') return false;
    if (raw === 'on' || raw === 'damaged') return true;
    if (raw === 'unset') return STRICT_FILING_DEFAULT !== false;
    return true;
  } catch {
    return true;
  }
}

/** How strict filing stands, for the Review page and the doctor: on or off, and why. */
export function strictFilingView(root?: string): { on: boolean; why: 'yours' | 'default' | 'unreadable' } {
  let raw: ReturnType<typeof getStrictFilingRaw> | 'error';
  try { raw = getStrictFilingRaw(root); } catch { raw = 'error'; }
  const on = strictFilingOn(root);
  return { on, why: raw === 'on' || raw === 'off' ? 'yours' : raw === 'unset' ? 'default' : 'unreadable' };
}

/**
 * The one rule applied to a line's tags. `tags` are the tags a path would file the line under by itself; `locked(id)` says whether a tag
 * is one of a locked area (an unknown tag counts as everyday here, so it is held: stricter). While strict filing is on, any everyday tag
 * among them holds the whole line (an app must hold every tag a line carries, so dropping one tag would widen who reads it): the line
 * waits, and `held` names the tags it would have carried, for the card. Off, or no tags, or locked tags only: unchanged.
 */
export function strictHold(tags: readonly string[] | null, on: boolean, locked: (id: string) => boolean): { tags: string[] | null; held?: string[] } {
  if (!tags || !tags.length) return { tags: tags ? [...tags] : null };
  if (on === false) return { tags: [...tags] };
  if (tags.every(t => locked(t) === true)) return { tags: [...tags] };
  return { tags: [], held: [...tags] };
}
