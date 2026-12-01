/**
 * The seller's side of a reward code, at the seller's own checkout (2026-10-28). A seller checks that a code is its own,
 * signed with the key it made for exactly the terms the code states, unexpired and unused, and then takes the discount off
 * its own order. Shrugbit takes no part in this: it holds no balance and sees no payment. PROOF OF CONCEPT, not audited.
 *
 * What the seller can see here: the code (its seller name, terms, a random serial, a signature) and its own order. What it
 * cannot see: which claim or which demand signal earned the code. The signature was made on a blinded number (blind.ts),
 * so every claim the seller signed fits every code it is shown equally well (tests/rewards.test.ts checks every pairing).
 */
import { verifyBlindSig, type RsaPublic } from './blind.js';
import { couponMessage, parseCouponCode, tierId, type Coupon, type RewardTerms } from './protocol.js';

/** One of the seller's signing keys, public: made for one set of terms. */
export interface SellerKey extends RewardTerms { seller: string; tier: string; key: RsaPublic; simulated?: true }

export type CodeCheck =
  | { ok: true; coupon: Coupon; tier: string }
  | { ok: false; reason: 'unreadable' | 'seller' | 'unknown' | 'signature' | 'expired' | 'spent'; why: string };

/**
 * Is this code good at this seller's checkout right now? Pure: the caller marks the serial spent, in the same step, when it
 * applies the discount. The order of the checks: a code that is not this seller's, or not signed by it, says nothing more.
 */
export function checkCode(code: unknown, o: { seller: string; keys: SellerKey[]; spent: (serial: string) => boolean; now?: number }): CodeCheck {
  const c = parseCouponCode(code);
  if (!c) return { ok: false, reason: 'unreadable', why: 'This code cannot be read. Copy it again from the Wishlist page in Shrugbit.' };
  if (c.seller !== o.seller) return { ok: false, reason: 'seller', why: `This code is for ${c.seller}, not ${o.seller}. It still works there, and was not used here.` };
  // The key is looked up by the terms the code states. A code that states more than its key was made for finds a different
  // key (or none), so its signature fails: the value cannot be raised after signing, although the signer never saw it.
  const tier = tierId(c.seller, c);
  const k = o.keys.find(x => x.tier === tier && x.seller === o.seller && tierId(x.seller, x) === tier);
  if (!k) return { ok: false, reason: 'unknown', why: `${o.seller} never issued a code with these terms.` };
  if (!verifyBlindSig(couponMessage(c), c.sig, k.key)) return { ok: false, reason: 'signature', why: 'This code\'s signature does not check out: it was changed or made up.' };
  if ((o.now ?? Date.now()) > Date.parse(c.expires)) return { ok: false, reason: 'expired', why: `This code expired on ${c.expires.slice(0, 10)}.` };
  if (o.spent(c.serial)) return { ok: false, reason: 'spent', why: 'This code was already used.' };
  return { ok: true, coupon: c, tier };
}

/** The discount on an order, in cents: the amount, or the percentage of the order, never over the cap or the order itself. */
export function discountCents(t: Pick<RewardTerms, 'kind' | 'value' | 'cap'>, orderCents: number): number {
  if (!Number.isInteger(orderCents) || orderCents <= 0) return 0;
  const raw = t.kind === 'amount' ? t.value * 100 : Math.round((orderCents * t.value) / 100);
  return Math.max(0, Math.min(raw, t.cap * 100, orderCents));
}
