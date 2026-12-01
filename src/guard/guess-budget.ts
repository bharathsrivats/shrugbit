/**
 * The guess budget's numbers and its one rule, with no Node import, so the app (guesses.ts, which keeps the counts in the vault)
 * and the practice playground's "Two doors" demonstration (site/play, built for the browser) decide from the same lines.
 *
 * What it is and why is explained in guesses.ts. In short: Guard counts, per app, the DISTINCT numbers of the length of a short
 * Iron Chest value (4, 5 or 6 digits) in the calls that app sends, and holds the app past a budget.
 */

/** Distinct numbers of that length an app may send in 24 hours and in 30 days before its calls carrying one are held. */
export const GUESS_BUDGET: Record<number, { day: number; month: number }> = {
  4: { day: 40, month: 150 },
  5: { day: 12, month: 40 },
  6: { day: 4, month: 12 },
};

/**
 * Whether the calls of an app that has sent `day` different numbers of length L in the last 24 hours and `month` in the last 30 days
 * are held. A hold, once begun (`alreadyOver`), stays until the person resets it.
 */
export function overBudget(L: number, day: number, month: number, alreadyOver = false): boolean {
  const b = GUESS_BUDGET[L];
  return alreadyOver || day > b.day || month > b.month;
}
