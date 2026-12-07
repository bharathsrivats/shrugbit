/**
 * The RX release: a delivery the measured RX rule itself decided may pass four product holds
 * that sit on top of it: spanGate "silo" (the area sorter also placed the line in a locked area the tag's app does not hold, with F5),
 * spanGate "pending" for the sorter's own area and follow-on waits, the sweep's guard on an area-unsure line with a locked area among the
 * sorter's guesses (caretaker.ts everydayUnsure), and control 296 (a locked tag among the first three guesses, analyze.ts refitHolds).
 * RX's own protected-subject checks (reader flags, R1, R1b, T2E, R2, hold X, the detector checks) stay in force and are why these can go.
 *
 * One named setting, `rxRelease` in tags.json. Fails to the stricter side: only an explicit true is on; unset, false, a damaged file, an
 * odd value or any error reads as off, and every hold stays. Every change is written to the decisions chain (the Ledger page) together
 * with the setting; if the record cannot be written the setting is put back to off and the change is refused.
 *
 * Off by default, an experimental opt-in: on the first two simulated
 * people the product had never seen, every privacy failure passed only through a hold this release waives, with
 * one local model's answers as the only decision (AGENTS.md rule 7). Nothing turns it on but the person's own setRxRelease(true): turning
 * rule RX on writes nothing here, a new vault and a restore start with it off (vault/restore-strict.ts), and an unreadable setting is off.
 */
import { getRxReleaseRaw, setRxReleaseRaw } from '../context/tags.js';
import { appendDecisionRecord } from './state.js';

/** The release in a vault where the person has not turned it on: off. Nothing writes it on by default. */
export const RX_RELEASE_DEFAULT = false;
/** Its name wherever it is shown or recorded: an experimental opt-in. */
export const RX_RELEASE_LABEL = 'Automatic filing past the extra holds (experimental, off unless you turn it on)';

/** The release in force: only an explicit, readable true is on. */
export function rxReleaseOn(root?: string): boolean {
  try { return getRxReleaseRaw(root) === 'on'; } catch { return false; }
}

/** Sets the release and records the change in the Ledger, together; on any failure it is left off (stricter) and the call throws. */
export function setRxRelease(on: boolean, root?: string, why: 'yours' | 'default' = 'yours'): void {
  if (on !== true && on !== false) throw new Error('choose on or off');
  const was = rxReleaseOn(root);
  try {
    setRxReleaseRaw(on, root);
    // appendDecisionRecord: a vault that has saved no decisions yet saves its empty ones first, so the record never stands alone (which
    // would read as damaged decisions, "it is missing").
    appendDecisionRecord(root, 'rx-release', { on, was, why, label: RX_RELEASE_LABEL });
  } catch (e) {
    try { setRxReleaseRaw(false, root); } catch { /* unreadable reads as off */ }
    throw e instanceof Error ? e : new Error(String(e));
  }
}
