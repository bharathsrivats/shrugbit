/**
 * The end time of phone access (2026-11-18). When the person turns phone access on, they pick how long it stays on: 1 hour,
 * 4 hours, 8 hours, 24 hours, or "until I stop it"; with no choice it is 1 hour (made stricter from 8 hours on 2026-11-18, after a trial where the person left the menu alone). At the end time Shrugbit stops it by itself, down the same
 * path as the Stop button (controller.ts `stop()`).
 *
 * Two clocks keep it honest. The wall clock (the date and time on the Mac) is written to disk so the end survives a restart of
 * Shrugbit; the monotonic clock (a counter that only runs forward, whatever anyone does to the date) runs the live timer. The
 * end comes when EITHER says it has come, so moving the date backward never gives more time, and moving it forward only ends
 * it sooner. The monotonic counter pauses while the Mac sleeps, so after a sleep the wall clock is the one that ends it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from '../secure/vault-fs.js';

export type EndChoice = '1h' | '4h' | '8h' | '24h' | 'never';
export const END_CHOICES: readonly EndChoice[] = ['1h', '4h', '8h', '24h', 'never'];
export const DEFAULT_END: EndChoice = '1h';
export const HOUR_MS = 3_600_000;
const HOURS: Record<Exclude<EndChoice, 'never'>, number> = { '1h': 1, '4h': 4, '8h': 8, '24h': 24 };

/** The choice the person made, or the default when they made none. Anything else is refused: an unknown value never means "no end". */
export function parseChoice(v: unknown): EndChoice | null {
  if (v === undefined || v === null || v === '') return DEFAULT_END;
  return typeof v === 'string' && (END_CHOICES as readonly string[]).includes(v) ? (v as EndChoice) : null;
}

/** How long the choice lasts, in milliseconds; null for "until I stop it". */
export function choiceMs(c: EndChoice): number | null { return c === 'never' ? null : HOURS[c] * HOUR_MS; }

/** The real monotonic clock, in milliseconds. */
export const monotonicMs = (): number => Number(process.hrtime.bigint() / 1_000_000n);

/** A moment in the person's own words: "18:40 today", "10:00 tomorrow", "18:40 on Fri 20 Nov". Local time of this Mac. */
export function endsText(ms: number, nowMs: number): string {
  const d = new Date(ms);
  const n = new Date(nowMs);
  const pad = (x: number) => String(x).padStart(2, '0');
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const key = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  if (key(d) === key(n)) return `${hm} today`;
  if (key(d) === key(new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1))) return `${hm} tomorrow`;
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
  return `${hm} on ${day}`;
}

/** The running end time: a wall-clock deadline and a monotonic one, set together. */
export class EndClock {
  private wall: number | null = null;
  private mono: number | null = null;
  constructor(private readonly now: () => number, private readonly monotonic: () => number) {}

  get active(): boolean { return this.wall !== null && this.mono !== null; }
  /** Starts the end time `ms` from now on both clocks. */
  set(ms: number): void { this.wall = this.now() + ms; this.mono = this.monotonic() + ms; }
  clear(): void { this.wall = null; this.mono = null; }

  /** Milliseconds left by the EARLIER of the two clocks (zero or less once it has come). */
  remaining(): number {
    if (this.wall === null || this.mono === null) return Infinity;
    return Math.min(this.wall - this.now(), this.mono - this.monotonic());
  }
  due(): boolean { return this.active && this.remaining() <= 0; }
  /** The end as a wall-clock moment: the earlier of what the two clocks say. */
  at(): number | null {
    if (this.wall === null || this.mono === null) return null;
    // The deadline the monotonic clock gives, as a wall-clock moment. The two clocks tick apart by a millisecond or so between
    // calls, so while they agree within a second the stored wall deadline is shown (a page and a test read one stable time);
    // when the wall clock was moved, the earlier of the two is shown. Ending itself always uses the earlier (`due`).
    const byMono = this.now() + (this.mono - this.monotonic());
    return Math.abs(byMono - this.wall) < 1000 ? this.wall : Math.min(this.wall, byMono);
  }

  /**
   * One more hour on what is left. Both deadlines are rebuilt from the EARLIER remaining time, so a date that was moved never
   * carries extra time into the new deadline. Returns false (nothing changed) when there is no end time or it has already come.
   */
  extend(ms: number): boolean {
    if (!this.active || this.due()) return false;
    const left = this.remaining();
    this.wall = this.now() + left + ms;
    this.mono = this.monotonic() + left + ms;
    return true;
  }
}

/** Kept beside the vault folder like the phone marker: where the wall-clock end time is written so a restart of Shrugbit still knows it. */
export const endFile = (root: string): string => `${path.resolve(root)}.phone-end.json`;

export interface EndRecord { endsAt: number; choice: EndChoice; id: string }

export function writeEnd(file: string, rec: EndRecord): void { writeFileAtomic(file, JSON.stringify(rec)); }

/** The record a run left, or null when there is none or it is unreadable (nothing to act on then). */
export function readEnd(file: string): EndRecord | null {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<EndRecord>;
    if (typeof j.endsAt !== 'number' || !Number.isFinite(j.endsAt) || typeof j.id !== 'string') return null;
    return { endsAt: j.endsAt, choice: (END_CHOICES as readonly string[]).includes(String(j.choice)) ? (j.choice as EndChoice) : DEFAULT_END, id: j.id };
  } catch { return null; }
}

/** Removes the record only when it is the one named: a newer run's record (or none) stays. */
export function dropEnd(file: string, id: string | null): void {
  if (!id) return;
  try { const r = readEnd(file); if (r && r.id !== id) return; fs.rmSync(file, { force: true }); } catch { /* gone already */ }
}

/** Removes whatever record is there: a new run that never ends by itself starts clean. */
export function clearEnd(file: string): void { try { fs.rmSync(file, { force: true }); } catch { /* gone already */ } }
