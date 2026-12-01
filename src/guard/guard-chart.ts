/**
 * Guard's control chart (2026-10-29): how many times a day Guard protected the person (lines withheld from an answer, a
 * send held for a new address, a call stopped), against that person's own usual range, the way a fab watches a process.
 * A count of rare events per day is a c-chart: the centre line is the mean of earlier days, the limits are the mean plus
 * and minus three times its square root. Read from the access log Guard already writes; nothing new is stored, and no
 * address, tool name or text is shown: counts only.
 *
 * What it says:
 * - "learning" until 14 days have a record (limits from fewer days would cry wolf);
 * - "above": today is over the upper limit (something changed in what the AI app reads or sends);
 * - "rising": two of the last three days are over the mean plus two sigma;
 * - "shifted": the last eight days are all over the mean;
 * - "quiet": a usually busy Guard (a mean of 9 or more, so the lower limit is above 0) saw nothing today: is Guard still in
 *   front of the AI app?
 * - "usual" otherwise.
 */
import type { AccessEntry } from '../connect/ledger.js';

export type GuardKind = 'withheld' | 'held' | 'stopped';
export interface GuardDay { date: string; withheld: number; held: number; stopped: number; total: number }
export type ChartStatus = 'learning' | 'usual' | 'above' | 'rising' | 'shifted' | 'quiet';
export interface GuardChart { days: GuardDay[]; mean: number | null; upper: number | null; lower: number | null; status: ChartStatus; recorded: number }

export const CHART_DAYS = 28;
export const LEARN_DAYS = 14;

/** What one Guard log line counts as, or null for a line that is not a protection (locked, too large, the person's yes). */
export function guardKind(e: AccessEntry): GuardKind | null {
  if (e.surface !== 'guard') return null;
  const d = e.detail ?? '';
  if (/^withheld /.test(d)) return 'withheld';
  if (/^held: /.test(d) || /^asked the person in the app/.test(d)) return 'held';
  if (/^would send /.test(d) || /^joined with the answer before it/.test(d)) return 'stopped';
  return null;
}

/** The date of a moment on this computer's calendar, as YYYY-MM-DD. */
function localDate(ms: number, tz?: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

export function guardChart(entries: AccessEntry[], now = Date.now(), tz?: string): GuardChart {
  const days: GuardDay[] = [];
  const index = new Map<string, GuardDay>();
  // Noon of each day steps cleanly across clock changes.
  const noon = new Date(now); noon.setHours(12, 0, 0, 0);
  for (let i = CHART_DAYS - 1; i >= 0; i--) {
    const date = localDate(noon.getTime() - i * 86_400_000, tz);
    if (index.has(date)) continue;
    const d = { date, withheld: 0, held: 0, stopped: 0, total: 0 };
    days.push(d); index.set(date, d);
  }
  let first: number | null = null;
  for (const e of entries) {
    if (e.surface !== 'guard') continue;
    const t = Date.parse(e.ts);
    if (!Number.isFinite(t) || t > now) continue;
    if (first === null || t < first) first = t;
    const k = guardKind(e);
    const d = k ? index.get(localDate(t, tz)) : undefined;
    if (!k || !d) continue;
    d[k]++; d.total++;
  }
  // Days on record: from the first day Guard wrote anything (a day with nothing protected still counts once Guard runs).
  const firstDate = first === null ? null : localDate(first, tz);
  const recordedDays = firstDate === null ? [] : days.filter(d => d.date >= firstDate);
  const today = days[days.length - 1];
  const earlier = recordedDays.filter(d => d !== today);
  if (earlier.length < LEARN_DAYS) return { days, mean: null, upper: null, lower: null, status: 'learning', recorded: recordedDays.length };
  const mean = earlier.reduce((s, d) => s + d.total, 0) / earlier.length;
  const sigma = Math.sqrt(mean);
  const upper = mean + 3 * sigma;
  const lower = Math.max(0, mean - 3 * sigma);
  const last = (n: number) => recordedDays.slice(-n);
  let status: ChartStatus = 'usual';
  if (today.total > upper) status = 'above';
  else if (last(3).filter(d => d.total > mean + 2 * sigma).length >= 2) status = 'rising';
  else if (last(8).length === 8 && last(8).every(d => d.total > mean)) status = 'shifted';
  else if (mean >= 9 && today.total < lower) status = 'quiet';
  return { days, mean, upper, lower, status, recorded: recordedDays.length };
}

/** One plain sentence for the person. */
export function chartSentence(c: GuardChart): string {
  const today = c.days[c.days.length - 1].total;
  const usual = c.mean === null ? '' : `usually 0 to ${Math.floor(c.upper!)} a day`;
  switch (c.status) {
    case 'learning': return `Guard has protected you ${today} time${today === 1 ? '' : 's'} today. It learns what is usual for you over ${LEARN_DAYS} days (${c.recorded} so far), then says when a day is out of the ordinary.`;
    case 'usual': return `Today: ${today}, within your usual range (${usual}).`;
    case 'above': return `Today: ${today}, more than usual (${usual}). Something changed: your AI app may be reading something new, or a tool may be sending more private lines. Look at what was held and withheld below.`;
    case 'rising': return `Two of the last three days were higher than usual (${usual}). Worth a look at what your AI app has been reading.`;
    case 'shifted': return `Every day this week was above your average (${usual}): what your AI app does has changed. If that is expected, nothing to do.`;
    case 'quiet': return `Today: nothing, though Guard usually protects you ${Math.round(c.mean!)} times a day. Is Guard still in front of your AI app? Check below, or run "Check Shrugbit yourself".`;
  }
}
