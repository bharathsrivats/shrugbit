/**
 * The guess budget's numbers and its one rule, with no Node import, so the app (guesses.ts, which keeps the counts in the vault)
 * and the practice playground's "Two doors" demonstration (site/play, built for the browser) decide from the same lines.
 *
 * What it is and why is explained in guesses.ts. In short: Guard counts, per app, the DISTINCT numbers of the length of a short
 * Iron Chest value (4, 5 or 6 digits) in the calls that app sends, and holds the app past a budget; and the same for every app
 * together, against a shared budget.
 */

/** Distinct numbers of that length an app may send in 24 hours and in 30 days before its calls carrying one are held. */
export const GUESS_BUDGET: Record<number, { day: number; month: number }> = {
  4: { day: 40, month: 150 },
  5: { day: 12, month: 40 },
  6: { day: 4, month: 12 },
};

/**
 * Distinct numbers of that length every app together may send (2026-12-03, reviewer complaint R6 and R10): one budget per app let a
 * person with several tools give a guesser several budgets. Twice one app's, so two ordinary apps at the measured 99.9th percentile (25, 7 and 1
 * distinct numbers a day) stay under it; set by this rule, not measured on several real apps at once. Past it every app is held for
 * numbers of that length until the person resets the shared count.
 */
export const SHARED_GUESS_BUDGET: Record<number, { day: number; month: number }> = {
  4: { day: 80, month: 300 },
  5: { day: 24, month: 80 },
  6: { day: 8, month: 24 },
};

/**
 * Whether the calls of an app that has sent `day` different numbers of length L in the last 24 hours and `month` in the last 30 days
 * are held. A hold, once begun (`alreadyOver`), stays until the person resets it.
 */
export function overBudget(L: number, day: number, month: number, alreadyOver = false, budget: Record<number, { day: number; month: number }> = GUESS_BUDGET): boolean {
  const b = budget[L];
  return alreadyOver || day > b.day || month > b.month;
}
