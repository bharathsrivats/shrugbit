/**
 * How many apps may register (OAuth dynamic client registration) in an hour: one implementation for both internet doors, the hosted
 * server (src/server.ts) and the phone door (src/phone/public-entry.ts). Night audit A-3: the hosted door's 11-26 fix
 * (counted per address as well as in all) had not reached the phone door's own copy, so the count lives here once.
 *
 * `perSource`: the most one address may register in an hour; left out, every caller counts as one. `total`: the most all callers
 * together may. The phone door no longer counts registrations at all: it stores none, so there is
 * nothing to count; see src/phone/stateless-client.ts.
 */
export const REGISTRATION_WINDOW_MS = 3600_000;

/**
 * `total` and `perSource` per hour. A limit with neither (Infinity, no perSource) refuses nothing and keeps no list, so a flood
 * cannot grow it.
 */
export class RegistrationLimit {
  private seen: Array<{ at: number; source: string }> = [];
  constructor(private readonly o: { total: number; perSource?: number }) {}
  private get open(): boolean { return this.o.total === Number.POSITIVE_INFINITY && this.o.perSource === undefined; }
  /** Whether one more registration from `source` is allowed now. Nothing is counted until `record`. */
  allowed(source: string, now: number): boolean {
    if (this.open) return true;
    this.seen = this.seen.filter(t => now - t.at < REGISTRATION_WINDOW_MS);
    if (this.seen.length >= this.o.total) return false;
    if (this.o.perSource !== undefined && this.seen.filter(t => t.source === source).length >= this.o.perSource) return false;
    return true;
  }
  /** Counts a registration that was made. */
  record(source: string, now: number): void { if (!this.open) this.seen.push({ at: now, source }); }
}

/**
 * The hosted door counts nothing: a registration stores nothing there (connect/oauth.ts
 * registerClient signs it), so a count would protect nothing and could only be filled by a stranger to keep the owner's app out (30 an
 * hour from one address, 300 in all, and later a reserve per network, were each filled that way). Each request stays bounded: a body
 * of at most 16 KB (server.ts) and one HMAC over an id of at most 4,096 characters.
 */
export const HOSTED_REGISTRATIONS: { total: number; perSource?: number } = { total: Number.POSITIVE_INFINITY };
