/**
 * The demand pool: people publish anonymous, pooled wishes ("a couch under $100 in Oakland this week"), sellers see
 * how much demand there is (noisy counts, free), and post offers that buyers' computers match privately. A buyer who
 * wants one buys it on the seller's own site: Shrugbit moves information, never money (2026-10-27; until then sellers paid
 * simulated fees that came back as coupons and cashback). PROOF OF CONCEPT; the cryptography is not audited.
 *
 * What each side learns:
 *  - The board: coarse cells (a label from the shared list such as "Furniture › Office chairs", city, price band, week),
 *    each signed by "one of these verified people",
 *    at most SLOTS signals per person per week, never who.
 *  - A seller: noisy counts per price band (cells under K_MIN suppressed); for its own offers, how many
 *    verified people with a budget that covers the price are interested, each under a name unique to that
 *    seller. Never a budget, never an identity until the person chooses to buy, on the seller's own site.
 *    For a reward it offers (2026-10-28): that one signal in a cell it pays for claimed it, and a blinded number to sign;
 *    at its checkout, a code it can check is its own and unused, never which claim or signal earned it.
 *  - The person: everything, on their own computer.
 */
import { createHash, createHmac } from 'node:crypto';

/** Price bands in whole dollars: a wish whose top is $90 falls in the "up to $100" band. The exact budget never leaves. */
// Up to $1,000,000: a wish's budget goes to $500,000 and its range to 150% of that. The top band stopped at $100,000 until
// 2026-09-30, so a $500,000 wish was shown (and signalled) as "up to $100,000".
export const BANDS = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000] as const;
/** Signals per verified person per week. */
export const SLOTS = 3;
/** Cells with fewer signals than this are never shown to sellers. */
export const K_MIN = 5;
/** Laplace noise on every count shown to a seller: scale SLOTS / EPSILON (one person moves a count by up to SLOTS). */
export const EPSILON = 1;

/** Laplace noise of the given scale from six bytes, read as a number between -0.5 and 0.5. */
export function laplaceOf(bytes: Buffer, scale: number): number {
  const u = Math.min(0.5 - 1e-12, Math.max(-0.5 + 1e-12, (bytes.readUIntBE(0, 6) / 2 ** 48) - 0.5));
  return -scale * Math.sign(u) * Math.log(1 - 2 * Math.abs(u));
}

/**
 * A count as a reader may see it: none (null) below K_MIN, otherwise with Laplace noise of scale SLOTS / EPSILON, rounded and
 * never below zero. The noise is fixed by the board's secret key, the question and the count itself, so the same question
 * gets the same answer (averaging repeated reports gains nothing) and a count that changes gets new noise. Moved here from
 * the demand board's report unchanged (2026-10-21) so Crowd Watch (crowd.ts) uses the very same rule.
 */
export function releaseCount(n: number, noiseKey: Buffer, question: string): number | null {
  if (!Number.isInteger(n) || n < K_MIN) return null;
  return Math.max(0, Math.round(n + laplaceOf(createHmac('sha256', noiseKey).update(`${question}|${n}`).digest(), SLOTS / EPSILON)));
}

/**
 * A count from a finished week as a seller may see it (2026-11-15, red team). releaseCount decides on the exact count, so a
 * row appeared exactly when the last signal it needed arrived: someone who sends all but one of those signals learns whether
 * one more person wished for it. Here the decision is made on the noisy count: shown only when the count plus Laplace noise
 * (scale SLOTS / EPSILON) reaches `min`, and never when the count itself is under `min`. The noise is drawn once per
 * question, which names the finished week and the cell, so asking again draws nothing new; and as a finished week's count no
 * longer changes, neither does its answer. What is shown is that same noisy count, rounded: never under `min`. A key too short
 * to be the board's secret releases nothing.
 */
export function releaseClosedCount(n: number, noiseKey: Buffer, question: string, min: number = K_MIN): number | null {
  if (!Number.isInteger(n) || !Number.isInteger(min) || min < 1 || n < min) return null;
  if (!Buffer.isBuffer(noiseKey) || noiseKey.length < 16) return null;
  const noisy = n + laplaceOf(createHmac('sha256', noiseKey).update(`closed-week-v1|${question}`).digest(), SLOTS / EPSILON);
  return noisy >= min ? Math.round(noisy) : null;
}

/**
 * A wish, kept on the person's computer. `what` and `details` are their own words and never leave; `cat` and `kind` are
 * the label from the shared list chosen from those words (`exact` false when only the category could be matched); the
 * budget is a price with a tolerance, which gives a range: only its top's coarse band ever leaves.
 */
export interface Wish {
  id: string; cat: string; kind: string; label: string; exact: boolean; what: string; details: string;
  budget: number; tolerance: number; minPrice: number; maxPrice: number;
  region: string; weeks: number; share: boolean; created: string;
  /** Before the shared list: one of 13 fixed item types. Read from old wishes, never written. */
  category?: string; item?: string;
}
export interface Cell { cat: string; kind: string; region: string; band: number; week: string }

export const regionSlug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
export const bandFor = (maxPrice: number) => BANDS.find(b => maxPrice <= b) ?? BANDS[BANDS.length - 1];
export const cellId = (c: Cell) => `${c.cat}/${c.kind}|${c.region}|<=${c.band}|${c.week}`;
/** A cell a board accepts: a label from the shared list (checked separately), a city slug, a band, a week. */
export const CELL_RE = /^([a-z]+(?:-[a-z]+)*)\/([a-z0-9]+(?:-[a-z0-9]+)*)\|([a-z0-9-]{1,40})\|<=(\d+)\|(\d{4}-W\d{2})$/;

/** ISO week, e.g. 2026-W40. */
/** The week before this one: the last week whose demand is complete, the only one a seller's report covers. */
export function previousIsoWeek(d = new Date()): string {
  return isoWeek(new Date(d.getTime() - 7 * 86_400_000));
}

export function isoWeek(d = new Date()): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const w = Math.ceil(((t.getTime() - y0.getTime()) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(w).padStart(2, '0')}`;
}

export function cellsFor(w: Wish, now = new Date()): Cell[] {
  // A wish counts in the current week only; the person's computer sends it again next week while it is active.
  return [{ cat: w.cat, kind: w.exact ? w.kind : 'other', region: regionSlug(w.region), band: bandFor(w.maxPrice), week: isoWeek(now) }];
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** What a demand signal signs. */
export const signalMessage = (board: string, cell: string, claimHash: string, ringId: string) => ['demand-signal-v1', board, cell, claimHash, ringId];
export const slotContext = (board: string, week: string, slot: number) => `${board}|${week}|slot${slot}`;
/** One interest per person per offer. */
export const interestContext = (board: string, offerId: string) => `${board}|interest|${offerId}`;
export const interestMessage = (board: string, offerId: string, pseudonym: string) => ['demand-interest-v1', board, offerId, pseudonym];
/**
 * A seller's offer: public by nature. `details` is what the seller says about it ("100% linen cover, oak legs"); `price` is
 * the seller's own price, paid on the seller's own site (`url`). A board file from before 2026-10-27 may still carry a
 * `cashbackCents` on an offer: read and ignored. `reward` (2026-10-28): what the seller gives a person for a demand signal,
 * as a discount at the seller's own checkout.
 */
export interface Offer { id: string; seller: string; cat: string; kind: string; region: string; item: string; details?: string; price: number; url: string; expires: string; category?: string; cashbackCents?: number; reward?: OfferReward }

/*
 * Rewards for a signal (2026-10-28). A seller may
 * attach a reward to an offer: a fixed amount off or a percentage off (with a cap), until a date, for signals in the cells
 * it names. A person whose signal qualifies claims it by revealing that signal's claim secret (once per signal) and gets a
 * code the seller signed without seeing it (blind RSA, blind.ts), redeemed at the seller's own checkout. No money passes
 * through Shrugbit: no balance, no fee, no payout; the discount is the seller's, applied by the seller. PROOF OF CONCEPT.
 */
export type RewardKind = 'amount' | 'percent';
/** What a code is worth: `value` whole dollars off (amount) or whole percent off (percent), never more than `cap` dollars. */
export interface RewardTerms { kind: RewardKind; value: number; cap: number; expires: string }
/**
 * A reward as a board lists it, public. `cells` are "cat/kind|region" (kind "*": any kind in the category), any price band;
 * signals from week `from` to the week of `expires` qualify. `limit` is the seller's cap on rewards in all, `claimed` how many
 * went. `key` signs this reward's codes: one key per seller and terms (`tier`), so a code's worth is fixed by the key.
 * `checkout`: where the seller takes codes, when it said. `simulated`: a demo seller whose key the board keeps.
 */
export interface OfferReward extends RewardTerms {
  id: string; cells: string[]; from: string; limit: number; claimed: number; tier: string; key: { n: string; e: string }; checkout?: string; simulated?: true;
}
/** A reward's cell: "furniture/office-chair|oakland", or "furniture/*|oakland" for the whole category. */
export const REWARD_CELL_RE = /^([a-z]+(?:-[a-z]+)*)\/(\*|[a-z0-9]+(?:-[a-z0-9]+)*)\|([a-z0-9-]{1,40})$/;

/** Does this reward pay for a signal in this cell? Same label (or any kind in its category) and city, a week it covers. */
export function rewardCovers(r: Pick<OfferReward, 'cells' | 'from' | 'expires'>, cell: string): boolean {
  const m = CELL_RE.exec(cell);
  if (!m) return false;
  const [, cat, kind, region, , week] = m;
  const until = isoWeek(new Date(r.expires));
  if (Number.isNaN(Date.parse(r.expires)) || week < r.from || week > until) return false;
  return r.cells.includes(`${cat}/${kind}|${region}`) || r.cells.includes(`${cat}/*|${region}`);
}

/** The key a code is signed with is chosen by the seller and the terms: a blind signer cannot read a value, so its key fixes it. */
export const tierId = (seller: string, t: RewardTerms) => sha256(JSON.stringify(['SHRUGBIT-reward-tier-v1', seller, t.kind, t.value, t.cap, t.expires])).slice(0, 32);

/** A reward code: the seller, what it is worth, until when, a random serial, and the seller's signature over all of it. */
export interface Coupon extends RewardTerms { seller: string; serial: string; sig: string }
export const couponMessage = (c: Omit<Coupon, 'sig'>) => JSON.stringify(['SHRUGBIT-reward-v1', c.seller, c.kind, c.value, c.cap, c.expires, c.serial]);
export const CODE_PREFIX = 'SBR1-';

/** The code a person copies to a seller's checkout. It carries nothing about the claim or the signal that earned it. */
export function couponCode(c: Coupon): string {
  const sig = Buffer.from(c.sig.length % 2 ? `0${c.sig}` : c.sig, 'hex').toString('base64url');
  return CODE_PREFIX + Buffer.from(JSON.stringify([c.seller, c.kind, c.value, c.cap, c.expires, c.serial, sig]), 'utf8').toString('base64url');
}

/** A code as pasted: spaces and line breaks ignored; anything that is not exactly a code reads as null, never throws. */
export function parseCouponCode(code: unknown): Coupon | null {
  if (typeof code !== 'string') return null;
  const t = code.replace(/\s+/g, '');
  if (t.length > 4096 || !t.startsWith(CODE_PREFIX) || !/^[A-Za-z0-9_-]+$/.test(t.slice(CODE_PREFIX.length))) return null;
  let a: unknown;
  try { a = JSON.parse(Buffer.from(t.slice(CODE_PREFIX.length), 'base64url').toString('utf8')); } catch { return null; }
  if (!Array.isArray(a) || a.length !== 7) return null;
  const [seller, kind, value, cap, expires, serial, sig] = a as unknown[];
  if (typeof seller !== 'string' || !seller || seller.length > 60) return null;
  if (kind !== 'amount' && kind !== 'percent') return null;
  if (!Number.isInteger(value) || !Number.isInteger(cap) || (value as number) < 1 || (cap as number) < 1 || (value as number) > 10_000 || (cap as number) > 10_000) return null;
  if (typeof expires !== 'string' || expires.length > 40 || Number.isNaN(Date.parse(expires))) return null;
  if (typeof serial !== 'string' || !/^[0-9a-f]{32}$/.test(serial)) return null;
  if (typeof sig !== 'string' || !/^[A-Za-z0-9_-]{1,1400}$/.test(sig)) return null;
  const hex = Buffer.from(sig, 'base64url').toString('hex').replace(/^0+(?=.)/, '');
  return { seller, kind, value: value as number, cap: cap as number, expires, serial, sig: hex };
}

/** What a reward is worth on an order of this price, in whole dollars (an estimate for ranking and display; sellers apply their own). */
export function rewardWorth(t: Pick<RewardTerms, 'kind' | 'value' | 'cap'>, price: number): number {
  return Math.max(0, Math.min(t.cap, t.kind === 'amount' ? t.value : Math.floor((price * t.value) / 100)));
}
