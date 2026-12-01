/**
 * "Allow a new connection" (phone mode, 2026-10-27). From the internet, a new app may start connecting to this Shrugbit only
 * for 15 minutes after the person pressed the button on their own Mac. The window closes at once when one app has been
 * approved, when the vault locks, and when phone access stops. Connections approved before keep working: the window is
 * only about new ones.
 *
 * Fail closed: the window is shut unless an explicit press opened it and nothing has closed it since. It lives in memory
 * only, so a restart of Shrugbit shuts it too.
 */
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { monoNow, steadyNow } from '../secure/steady-clock.js';

export const WINDOW_MS = 15 * 60_000;
/** Wrong pairing codes a window takes at full speed before it slows to one try every SLOW_TRY_MS. */
export const CODE_GUESSES = 10;
/**
 * After CODE_GUESSES wrong codes the window stays open (it no longer shuts for good because of wrong codes) and takes ONE try every five
 * seconds for the whole window, whoever sends them: at most about 180 tries in the 15 minutes against 10^8 codes, under two in a million
 * per press of the button. A try that arrives too soon is refused without being compared, so it tells its sender nothing, not even about
 * the right code. The pace is shared because a phone that has never signed in cannot be told apart from a stranger, so a sender who
 * keeps one wrong try arriving every few seconds can keep the owner from pairing for as long as they keep sending (a limit, tested).
 */
export const SLOW_TRY_MS = 5000;

export type WindowClosedBecause = 'used' | 'lock' | 'stopped' | 'closed' | 'expired';

export class ConnectionWindow {
  private until = 0;
  private closedBecause: WindowClosedBecause | null = null;
  private pairCode = '';
  private wrong = 0;
  private nextTry = 0;
  /** The pacing on the monotonic clock too (only when the clock is the real one): a date moved forward buys no early try. */
  private nextTryMono = 0;
  /**
   * This window's own registration key (night audit A-3, 2026-11-28): /oauth/register answers with a client id signed by it and stores
   * nothing. Made fresh by every press, in memory only, and dropped the moment the window ends, so every id it signed dies with it.
   */
  private regKey: { id: string; secret: Buffer } | null = null;
  private readonly now: () => number;
  private readonly real: boolean;

  /** Called once each time an open window ends or is shut, whatever the reason (including its own timeout, noticed when next asked). */
  onEnd: (() => void) | null = null;

  constructor(now?: () => number) { this.real = now === undefined; this.now = now ?? steadyNow; }

  /** The person pressed "Allow a new connection" on their Mac. */
  open(): { until: number } {
    this.until = this.now() + WINDOW_MS;
    this.closedBecause = null;
    // A new code every press, shown only on this Mac (the person's own page and command). A stranger at the public address never sees it,
    // so what they send can be refused before it touches the count of wrong passphrases the owner shares (launch audit P2, 2026-11-07).
    this.pairCode = String(randomInt(0, 100_000_000)).padStart(8, '0');
    this.wrong = 0;
    this.nextTry = 0;
    this.nextTryMono = 0;
    this.regKey = { id: randomBytes(9).toString('base64url'), secret: randomBytes(32) };
    return { until: this.until };
  }

  isOpen(): boolean {
    if (this.until && this.now() >= this.until) { this.until = 0; this.closedBecause = 'expired'; this.regKey = null; this.onEnd?.(); }
    if (this.until <= 0) this.regKey = null;
    return this.until > 0;
  }

  /** The key that signs this window's registrations, while it is open; null once it has ended for any reason. */
  registrationKey(): { id: string; secret: Buffer } | null { return this.isOpen() ? this.regKey : null; }

  /** True when the next try would be turned away unread, because the window is pacing its tries (see SLOW_TRY_MS). */
  waiting(): boolean { return this.isOpen() && this.wrong >= CODE_GUESSES && this.tooSoon(); }

  private tooSoon(): boolean { return this.now() < this.nextTry || (this.real && monoNow() < this.nextTryMono); }

  /** True only for this window's code (spaces and dashes ignored), compared in constant time. After ten wrong tries one try is taken per five seconds. */
  checkCode(input: string): boolean {
    if (!this.isOpen()) return false;
    if (this.wrong >= CODE_GUESSES) {
      const t = this.now();
      if (this.tooSoon()) return false;
      this.nextTry = t + SLOW_TRY_MS;
      this.nextTryMono = monoNow() + SLOW_TRY_MS;
    }
    const a = Buffer.from(input.replace(/[\s-]/g, '').padEnd(8, '#').slice(0, 8));
    const b = Buffer.from(this.pairCode);
    const ok = a.length === b.length && timingSafeEqual(a, b) && input.replace(/[\s-]/g, '').length === 8;
    if (ok) return true;
    this.wrong++;
    return false;
  }

  /** Shut it now. `used`: one app was approved; `lock`: the vault locked; `stopped`: phone access ended; `closed`: by hand. */
  close(why: Exclude<WindowClosedBecause, 'expired'>): void {
    if (!this.until && this.closedBecause) return;
    const wasOpen = this.until > 0;
    this.until = 0;
    this.regKey = null;
    this.closedBecause = why;
    if (wasOpen) this.onEnd?.();
  }

  /** The code to show the person on this Mac, while the window is open; nothing otherwise. */
  code(): string { return this.isOpen() ? this.pairCode : ''; }

  status(): { open: boolean; until: string | null; closedBecause: WindowClosedBecause | null; code: string | null } {
    const open = this.isOpen();
    return { open, until: open ? new Date(this.until).toISOString() : null, closedBecause: open ? null : this.closedBecause, code: open ? `${this.pairCode.slice(0, 4)} ${this.pairCode.slice(4)}` : null };
  }
}
