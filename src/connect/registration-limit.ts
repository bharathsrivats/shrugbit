/**
 * How many apps may register (OAuth dynamic client registration) in an hour: one implementation for both internet doors, the hosted
 * server (src/server.ts) and the phone door (src/phone/public-entry.ts). Night audit A-3 (2026-11-27): the hosted door's 11-26 fix
 * (counted per address as well as in all) had not reached the phone door's own copy, so the count lives here once.
 *
 * `perSource`: the most one address may register in an hour; left out, every caller counts as one. `total`: the most all callers
 * together may. The phone door no longer counts registrations at all (night audit A-3, 2026-11-28): it stores none, so there is
 * nothing to count; see src/phone/stateless-client.ts.
 */
export const REGISTRATION_WINDOW_MS = 3600_000;

export class RegistrationLimit {
  private seen: Array<{ at: number; source: string }> = [];
  constructor(private readonly o: { total: number; perSource?: number }) {}
  /** Whether one more registration from `source` is allowed now. Nothing is counted until `record`. */
  allowed(source: string, now: number): boolean {
    this.seen = this.seen.filter(t => now - t.at < REGISTRATION_WINDOW_MS);
    if (this.seen.length >= this.o.total) return false;
    if (this.o.perSource !== undefined && this.seen.filter(t => t.source === source).length >= this.o.perSource) return false;
    return true;
  }
  /** Counts a registration that was made. */
  record(source: string, now: number): void { this.seen.push({ at: now, source }); }
}

/** The hosted door: 30 an hour from one address, 300 from everyone together (network audit 2026-11-26). */
export const HOSTED_REGISTRATIONS = { perSource: 30, total: 300 } as const;
