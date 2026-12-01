/**
 * Deals you can prove (2026-10-30).
 * The proofs existed; what a person or a shop could do with them was not written down anywhere. Each
 * deal here is a question a shop may really have, the statements that ask it, and in plain words what the shop then learns.
 *
 * Who vouches is part of the truth of each one. Today the issuers are simulated, so nothing here is a real-world credential yet. A
 * budget and an Iron Chest answer are the person's own word, and say so. Deals that need a credential no issuer offers (student,
 * veteran) are listed as not available, never faked. Pure: no vault, no network.
 */
import { ageAtLeast, createRequest, verifyResponse, type CheckResult, type Statement, type TrustedIssuer, type VerifyRequest, type VerifyResponse } from './protocol.js';
import { sha256 } from '../sentinel/canon.js';

export type Backing = 'issuer' | 'own word' | 'nobody needed';

export interface Deal {
  id: string;
  title: string;
  /** What the person gets, as a shop would offer it. */
  gets: string;
  shopLearns: string;
  neverLearns: string;
  backing: Backing;
  /** The statements for this deal now. `amount`: whole dollars; `regions`: two-letter codes. */
  statements: (o: { now?: Date; amount?: number; regions?: string[] }) => Statement[];
}

const amountOf = (n: unknown): number => {
  if (!Number.isInteger(n) || (n as number) < 1 || (n as number) >= 2 ** 24) throw new Error('give a whole dollar amount');
  return n as number;
};

export const DEALS: readonly Deal[] = [
  { id: 'adult', title: 'Adults only', gets: 'Buy something sold only to people 21 or older.', shopLearns: 'Yes, 21 or older. Which issuer vouches.', neverLearns: 'Your birth date, your name.', backing: 'issuer', statements: o => [ageAtLeast(21, o.now)] },
  { id: 'senior', title: 'Senior price', gets: 'A price for people 65 or older.', shopLearns: 'Yes, 65 or older. Which issuer vouches.', neverLearns: 'Your birth date, your name.', backing: 'issuer', statements: o => [ageAtLeast(65, o.now)] },
  { id: 'region', title: 'Where you live', gets: 'A price, a shipping offer or a service for people in certain countries.', shopLearns: 'Yes, one of the countries it listed. Which issuer vouches.', neverLearns: 'Which of them, your address.', backing: 'issuer',
    statements: o => { const set = (o.regions ?? []).map(r => String(r).toUpperCase()); if (!set.length || set.some(r => !/^[A-Z]{2}$/.test(r))) throw new Error('give two-letter country codes'); return [{ type: 'inSet', attr: 'region', set }]; } },
  { id: 'funds', title: 'Proof of funds', gets: 'Show a landlord, a dealer or a lender you hold enough, without a bank statement.', shopLearns: 'Yes, at least the amount it asked. Which issuer vouches.', neverLearns: 'Your balance, your bank account, your transactions.', backing: 'issuer',
    statements: o => [{ type: 'atLeast', attr: 'balance_usd', min: amountOf(o.amount) }] },
  { id: 'budget', title: 'Budget that fits', gets: 'See member prices or a deal kept for shoppers ready to spend at least so much.', shopLearns: 'You say your budget reaches this amount. Your own word, and it says so.', neverLearns: 'Your actual budget, or how far above it is.', backing: 'own word',
    statements: o => [{ type: 'atLeast', attr: 'budget_usd', min: amountOf(o.amount) }] },
  { id: 'sign-in', title: 'A private account', gets: 'An account at a shop with no email or password.', shopLearns: 'A private name that only this shop sees, the same each visit.', neverLearns: 'Who you are. Two shops cannot match their names for you.', backing: 'nobody needed', statements: () => [{ type: 'signin' }] },
];

/** Deals a person may expect that need a credential no issuer offers yet. Named so nobody assumes they work. */
export const DEALS_NOT_YET: ReadonlyArray<{ title: string; needs: string }> = [
  { title: 'Student price', needs: 'a school that issues credentials' },
  { title: 'Veteran or first-responder price', needs: 'an agency that issues credentials' },
  { title: 'Neighbor price, for one city', needs: 'an issuer that vouches for a city, not only a country' },
  { title: 'Income band, checked', needs: 'an employer or bank that vouches for income; today an Iron Chest answer is your own word' },
];

export const dealById = (id: unknown): Deal | undefined => DEALS.find(d => d.id === id);

/**
 * A question tied to one order. An AI agent buying for someone can show the shop "this order fits" without saying how much more
 * there is to spend, and the shop can see the proof is for this exact order and no other: the proof's nonce is made from a hash of
 * the order. (In AP2's terms, a budget proof bound to `checkout_hash`: docs/DESIGN-PRIVATE-AGENT-SHOPPING.md, step 3.) Whether a
 * proof of budget or of balance, it shows the amount is covered, not that the money will move: payment stays with the shop and
 * its card network. Shrugbit moves no money.
 */
export function cartNonce(checkoutHash: string): string {
  if (typeof checkoutHash !== 'string' || !checkoutHash) throw new Error('give the order\'s hash');
  return sha256(`shrugbit-cart-v1|${checkoutHash}`);
}

export function cartRequest(o: { rpId: string; rpName: string; secretKeyHex: string; totalUsd: number; checkoutHash: string; attr?: 'budget_usd' | 'balance_usd'; callback?: string; now?: Date }): VerifyRequest {
  const min = Math.ceil(o.totalUsd);
  return createRequest({ rpId: o.rpId, rpName: o.rpName, secretKeyHex: o.secretKeyHex, statements: [{ type: 'atLeast', attr: o.attr ?? 'budget_usd', min: amountOf(min) }], purpose: `Does this order of $${min.toLocaleString('en-US')} fit?`, nonce: cartNonce(o.checkoutHash), ...(o.callback ? { callback: o.callback } : {}), ...(o.now ? { now: o.now } : {}) });
}

/** The shop's check: a good proof, of at least this total, for this very order. */
export function checkCart(res: VerifyResponse, req: VerifyRequest, o: { checkoutHash: string; totalUsd: number; trustedIssuers: TrustedIssuer[]; seen: { nonces: Set<string>; commitments: Set<string> }; now?: Date }): CheckResult {
  const st = req.statements?.[0];
  // The order and its total are checked before the proof (2026-11-27): verifyResponse marks the request answered, so a good proof
  // checked first against the wrong order was spent, and the right order then read "replay".
  const refused = (e: string): CheckResult => ({ ok: false, pseudonym: null, results: [], errors: [e], bytes: 0 });
  if (typeof o.checkoutHash !== 'string' || !o.checkoutHash || req.nonce !== cartNonce(o.checkoutHash)) return refused('this proof is for another order');
  const covers = req.statements?.length === 1 && st?.type === 'atLeast' && Number.isFinite(o.totalUsd) && st.min >= Math.ceil(o.totalUsd);
  if (!covers) return refused('this proof does not cover the order\'s total');
  // A budget is the person's own word: a shop that asked for one takes it as that (`attested: false` in the result says so).
  return verifyResponse(res, req, { trustedIssuers: o.trustedIssuers, seen: o.seen, acceptSelfAsserted: st?.type === 'atLeast' && st.attr === 'budget_usd', ...(o.now ? { now: o.now } : {}) });
}
