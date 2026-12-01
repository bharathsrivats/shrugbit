/**
 * Private matching market, simulated counterparties with real proofs.
 *
 * Two sides that never share a file:
 *   user side      market-private.json   (region, matches); the credentials and the secret behind private names are the
 *                  Verify wallet's (one wallet, 2026-10-10); budgets are the wallet's too (one budget book, 2026-10-11)
 *   merchant side  market-merchants.json (nonces issued, nonces used, credentials seen)
 * The merchant verifier receives only the match package: commitments and proofs.
 *
 * Shrugbit moves information, never money (2026-10-27): a match is a proof the buyer fits, and "Buy at seller" opens the
 * merchant's own page. Until then every match carried a simulated lead fee, a purchase bounty and Shrugbit's cut; a profile
 * file from that time (floors, accepted bids, lead flags) loads, and those fields are ignored.
 */
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { ensureHome, writePrivate } from '../home.js';
import { readTextIfExists, remove } from '../secure/vault-fs.js';
import { addItem } from '../context/vault.js';
import type { ContextKind, Stance } from '../context/doc.js';
import {
  attributeScalar, hexToPoint, hexToScalar, proveAtLeast, proveOneOf, verifyAtLeast, verifyOneOf, verifySignature,
  type AtLeastProof, type OneOfProof, type Signature,
} from './zk.js';
import { credentialMessage, type Credential } from '../verify/protocol.js';
import { demoIssuerPublic, getDemoCredentials, marketPseudonym, marketSignPackage, recordMarketAnswer, takeCredential, unusedCredentials, readBudgets, setCategoryBudgets } from '../verify/holder.js';

export const RANGE_BITS = 24;
export const SIGNAL_REGIONS = ['US', 'CA', 'GB', 'DE', 'FR', 'IN', 'AU'];

/** `url`: the merchant's own site, where a buyer pays. These merchants are made up, so their addresses are reserved example names that go nowhere. */
export interface Merchant { id: string; name: string; url: string }

/** A seller's offer. `price` is the seller's own price, paid on the seller's site; Shrugbit never sees the payment. */
export interface Offer {
  id: string;
  merchantId: string;
  title: string;
  category: string;
  price: number;
  minBudget: number;
  regions: string[];
  perk: string;
  hidden?: boolean;
}

export interface Pack {
  id: string;
  name: string;
  creator: string;
  description: string;
  items: Array<{ kind: ContextKind; text: string; stance?: Stance }>;
}

export const MERCHANTS: Merchant[] = [
  { id: 'oakline', name: 'Oakline Studio', url: 'https://oakline-studio.example/' },
  { id: 'quietaudio', name: 'Quiet Audio Co.', url: 'https://quiet-audio.example/' },
  { id: 'trailgear', name: 'Trailgear Outfitters', url: 'https://trailgear.example/' },
];

export const OFFERS: Offer[] = [
  { id: 'o-desk', merchantId: 'oakline', title: 'Solid oak standing desk', category: 'furniture', price: 389, minBudget: 350, regions: ['US', 'CA'], perk: '12% off and free delivery' },
  { id: 'o-chair', merchantId: 'oakline', title: 'Ergonomic task chair, no particle board', category: 'furniture', price: 610, minBudget: 600, regions: ['US'], perk: 'free 30-day home trial' },
  { id: 'o-headphones', merchantId: 'quietaudio', title: 'Noise-cancelling headphones', category: 'audio', price: 249, minBudget: 200, regions: ['US'], perk: '$30 off', hidden: true },
  { id: 'o-tent', merchantId: 'trailgear', title: '2-person ultralight tent', category: 'outdoor', price: 420, minBudget: 400, regions: ['US', 'CA', 'GB'], perk: 'free footprint' },
];

export const PACKS: Pack[] = [
  {
    id: 'pack-deepwork', name: 'Deep-work reading diet', creator: 'Community example', description: 'Values and filters for long-form, low-noise reading.',
    items: [
      { kind: 'value', text: 'long-form explanations over hot takes' },
      { kind: 'preference', stance: 'more', text: 'systems thinking, primary sources' },
      { kind: 'preference', stance: 'avoid', text: 'celebrity gossip, outrage threads' },
    ],
  },
  {
    id: 'pack-bifl', name: 'Buy-it-for-life shopping rules', creator: 'Community example', description: 'Durability rules for the shopping assistant.',
    items: [
      { kind: 'preference', stance: 'more', text: 'solid wood, steel, repairable products, long warranties' },
      { kind: 'preference', stance: 'avoid', text: 'particle board, glued-in batteries, subscription-locked hardware' },
      { kind: 'skill', text: 'Before buying: check warranty length, repairability, and whether spare parts are sold separately.' },
    ],
  },
];

export interface MatchRecord {
  offerId: string;
  verified: boolean;
  checks: Array<{ name: string; pass: boolean }>;
  proofBytes: number;
  proveMs: number;
  verifyMs: number;
  learned: string[];
  hidden: string[];
  /** The first time this buyer (under its private name) proved a match for this offer: the merchant had not seen them before. */
  firstMatch: boolean;
  at: string;
}

export interface SignalRecord {
  id: string;
  category: string;
  floor: number;
  verified: boolean;
  unlocked: string[];
  proofBytes: number;
  at: string;
}

export interface PrivateProfile {
  region: string;
  matches: Record<string, MatchRecord>;
  signals: SignalRecord[];
  unlocked: string[];
  packs: string[];
}

interface MerchantState {
  nonces: Record<string, { offerId: string; used: boolean }>;
  /** Offer and private name of every verified match: a buyer the merchant has seen before is not a new match. */
  leads: string[];
  /** Commitments of the region credentials this verifier has accepted: each is single-use (S7-8, 2026-10-27). */
  seenCredentials?: string[];
}

function merchantFile(root?: string): string {
  return path.join(ensureHome(root).root, 'market-merchants.json');
}

function readJson<T>(file: string): T | null {
  const raw = readTextIfExists(file);
  if (raw === null) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

export function loadProfile(root?: string): PrivateProfile {
  const p = ensureHome(root);
  const existing = readJson<PrivateProfile>(p.market);
  if (existing) {
    // The market's own credentials and secret (its second books, until 2026-10-10) are dropped: the Verify wallet holds them.
    const legacy = existing as PrivateProfile & { credentials?: unknown; userSecret?: unknown; budgets?: Record<string, number> };
    let changed = false;
    if ('credentials' in legacy || 'userSecret' in legacy) {
      delete legacy.credentials;
      delete legacy.userSecret;
      changed = true;
    }
    if ('budgets' in legacy) {
      // One budget book (2026-10-11): the market's budgets move into the wallet, beside the shopping budget Verify proves.
      // A budget the wallet already holds is kept; one that is not a whole number of dollars is dropped.
      const have = readBudgets(root).byCategory;
      const move = Object.fromEntries(Object.entries(legacy.budgets ?? {}).filter(([k, v]) => have[k] === undefined && /^[a-z]{2,20}$/.test(k) && Number.isSafeInteger(v) && v >= 0 && v < 2 ** RANGE_BITS));
      if (Object.keys(move).length) setCategoryBudgets(root, move);
      delete legacy.budgets;
      changed = true;
    }
    if (changed) saveProfile(existing, root);
    return existing;
  }
  // No budgets and no region: a vault starts with neither until the person states them (until 2026-10-11 it started with
  // made-up budgets and assumed the US).
  const fresh: PrivateProfile = {
    region: '',
    matches: {},
    signals: [],
    unlocked: [],
    packs: [],
  };
  saveProfile(fresh, root);
  return fresh;
}

/**
 * Move an earlier version's Market budgets into the wallet now, if that version left a profile; a vault without one gets
 * none (nothing is written). The Verify page calls it, so the one budget book shows the same numbers there before the Market
 * page is ever opened (found walking the demo vault, 2026-10-11).
 */
export function migrateLegacyProfile(root?: string): void {
  if (readTextIfExists(ensureHome(root).market) !== null) loadProfile(root);
}

export function saveProfile(profile: PrivateProfile, root?: string): void {
  writePrivate(ensureHome(root).market, JSON.stringify(profile, null, 2));
}

function loadMerchants(root?: string): MerchantState {
  const s = readJson<MerchantState & { paidLeads?: string[] }>(merchantFile(root));
  // A merchant file from before 2026-10-27 kept the same list under the name of the fee it carried.
  return s ? { ...s, leads: s.leads ?? s.paidLeads ?? [] } : { nonces: {}, leads: [] };
}

function saveMerchants(s: MerchantState, root?: string): void {
  writePrivate(merchantFile(root), JSON.stringify(s, null, 2));
}

/**
 * The issuer merchants trust for region: the same simulated one Verify uses (one wallet, 2026-10-10). One issuer for everyone,
 * as a real one would be; until 2026-10-09 each vault made its own, a key on every credential that tied one person's packages
 * together whatever the single-use commitments hid.
 */
export const regionIssuer = () => demoIssuerPublic('telco');

export function updateProfile(patch: { budgets?: Record<string, number>; region?: string }, root?: string): PrivateProfile {
  const prof = loadProfile(root);
  if (patch.budgets) {
    for (const [k, v] of Object.entries(patch.budgets)) {
      if (!/^[a-z]{2,20}$/.test(k)) throw new Error(`bad category ${k}`);
      if (!Number.isSafeInteger(v) || v < 0 || v >= 2 ** RANGE_BITS) throw new Error(`budget for ${k} must be 0 to ${2 ** RANGE_BITS - 1} dollars`);
    }
    setCategoryBudgets(root, patch.budgets);
  }
  if (patch.region !== undefined) {
    const r = patch.region.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(r)) throw new Error('region must be a two-letter code');
    prof.region = r;
  }
  saveProfile(prof, root);
  return prof;
}

/** Region credentials for the market, issued into the Verify wallet (one wallet): returns how many are unused for the region. */
export function issueCredentials(count = 5, root?: string, now = new Date()): number {
  const prof = loadProfile(root);
  if (!prof.region) throw new Error('state your region first (two letters, such as US), then get credentials for it');
  getDemoCredentials(root, { region: prof.region }, count, now);
  return unusedCredentials(root, 'region', prof.region, now);
}

export function visibleOffers(prof: PrivateProfile): Offer[] {
  return OFFERS.filter(o => !o.hidden || prof.unlocked.includes(o.id));
}

/** The kinds of thing the Market's offers and signals are about. */
export const MARKET_CATEGORIES = [...new Set(OFFERS.map(o => o.category))];

/** Runs on the device only. Nothing is sent when this says no. `budgets` are the wallet's, by kind of thing. */
export function localMatch(prof: PrivateProfile, offer: Offer, budgets: Record<string, number>): { match: boolean; reasons: string[] } {
  const budget = budgets[offer.category];
  const reasons: string[] = [];
  const budgetOk = budget !== undefined && budget >= offer.minBudget;
  reasons.push(budget === undefined
    ? `you have not stated a ${offer.category} budget`
    : budgetOk
      ? `your ${offer.category} budget is at least $${offer.minBudget}`
      : `your ${offer.category} budget is below $${offer.minBudget}`);
  const regionOk = !!prof.region && offer.regions.includes(prof.region);
  reasons.push(!prof.region ? 'you have not stated your region' : regionOk ? `your region is one of ${offer.regions.join(', ')}` : `your region is not one of ${offer.regions.join(', ')}`);
  return { match: budgetOk && regionOk, reasons };
}

export interface MatchPackage {
  offerId: string;
  merchantId: string;
  nonce: string;
  pseudonym: string;
  /** The holder's signature under the private name over this package's context (2026-11-27): the name is a key the holder has. */
  pop: Signature;
  budget: AtLeastProof;
  region: { credential: Credential; proof: OneOfProof };
}


const matchCtx = (merchantId: string, offerId: string, nonce: string, pseudonym: string) => ['match', merchantId, offerId, nonce, pseudonym];

/** Merchant side: a fresh challenge per attempt, so a package can never be replayed. */
export function merchantChallenge(offerId: string, root?: string): string {
  const s = loadMerchants(root);
  const nonce = randomBytes(16).toString('hex');
  s.nonces[nonce] = { offerId, used: false };
  saveMerchants(s, root);
  return nonce;
}

/** User side: build the proofs. Consumes one single-use region credential from the wallet, after the budget proof holds. */
export function buildPackage(offer: Offer, nonce: string, root?: string): MatchPackage {
  const prof = loadProfile(root);
  const pseudonym = marketPseudonym(root, offer.merchantId);
  const ctx = matchCtx(offer.merchantId, offer.id, nonce, pseudonym);
  // The budget first: an offer above it is refused before a credential is spent.
  const stated = readBudgets(root).byCategory[offer.category];
  if (stated === undefined) throw new Error(`you have not stated a ${offer.category} budget; nothing was sent`);
  const budget = proveAtLeast(stated, offer.minBudget, RANGE_BITS, ctx);
  if (!prof.region) throw new Error('you have not stated your region; nothing was sent');
  const held = takeCredential(root, 'region', prof.region);
  if (!held) throw new Error('no unused region credential; get credentials from the issuer first');
  const index = offer.regions.indexOf(prof.region);
  const proof = proveOneOf(
    hexToPoint(held.credential.commitment),
    offer.regions.map(r => attributeScalar('region', r)),
    index,
    hexToScalar(held.r),
    ctx,
  );
  return { offerId: offer.id, merchantId: offer.merchantId, nonce, pseudonym, pop: marketSignPackage(root, offer.merchantId, ctx), budget, region: { credential: held.credential, proof } };
}

export interface VerifyResult {
  ok: boolean;
  checks: Array<{ name: string; pass: boolean }>;
  /** The merchant had not seen this private name for this offer before. */
  firstMatch: boolean;
}

/** Merchant side: sees only the package, the public offer, and the issuer's public key. */
export function merchantVerify(pkgInput: unknown, issuerPublic: string, root?: string, now = new Date()): VerifyResult {
  const checks: VerifyResult['checks'] = [];
  const s = loadMerchants(root);
  const pkg = pkgInput as MatchPackage;
  const offer = OFFERS.find(o => o.id === pkg?.offerId && o.merchantId === pkg?.merchantId);
  checks.push({ name: 'offer exists', pass: !!offer });
  const n = typeof pkg?.nonce === 'string' ? s.nonces[pkg.nonce] : undefined;
  const fresh = !!n && !n.used && n.offerId === pkg.offerId;
  checks.push({ name: 'fresh challenge (no replay)', pass: fresh });
  if (n) n.used = true;
  saveMerchants(s, root);
  if (!offer || !fresh || typeof pkg.pseudonym !== 'string') {
    return { ok: false, checks, firstMatch: false };
  }
  const ctx = matchCtx(offer.merchantId, offer.id, pkg.nonce, pkg.pseudonym);
  // The private name is a key, and its holder signed this package (2026-11-27): before, any string passed.
  checks.push({ name: 'private name signed by its holder', pass: /^[0-9a-f]{64}$/.test(pkg.pseudonym) && verifySignature(pkg.pseudonym, ['shrugbit-market-pop', ...ctx.slice(1)], pkg.pop) });
  checks.push({ name: `budget at least $${offer.minBudget} (self-asserted)`, pass: verifyAtLeast(pkg.budget, offer.minBudget, ctx, 32) });
  const cred = pkg.region?.credential;
  const credOk = !!cred && cred.attr === 'region' && cred.issuer === issuerPublic
    && new Date(cred.expires).getTime() > now.getTime()
    && verifySignature(issuerPublic, credentialMessage({ attr: cred.attr, commitment: cred.commitment, issuer: cred.issuer, issuerName: cred.issuerName, expires: cred.expires }), cred.sig);
  checks.push({ name: 'region credential signed by issuer', pass: credOk });
  // A credential is spent once, as at Verify's own verifier: the holder's wallet marks it used, but the shop cannot rely on
  // the holder's records, so it keeps its own list and refuses one it has accepted before.
  const seen = s.seenCredentials ?? [];
  checks.push({ name: 'region credential not used before', pass: !!cred && typeof cred.commitment === 'string' && !seen.includes(cred.commitment) });
  let regionOk = false;
  try {
    regionOk = credOk && verifyOneOf(hexToPoint(cred.commitment), offer.regions.map(r => attributeScalar('region', r)), pkg.region.proof, ctx);
  } catch { regionOk = false; }
  checks.push({ name: `region is one of ${offer.regions.join(', ')} (attested)`, pass: regionOk });
  const ok = checks.every(c => c.pass);
  const leadKey = `${offer.id}:${pkg.pseudonym}`;
  const firstMatch = ok && !s.leads.includes(leadKey);
  if (ok) s.seenCredentials = [...seen, cred.commitment];
  if (firstMatch) s.leads.push(leadKey);
  if (ok) saveMerchants(s, root);
  return { ok, checks, firstMatch };
}

export function respondToOffer(offerId: string, root?: string): MatchRecord {
  const prof = loadProfile(root);
  const offer = visibleOffers(prof).find(o => o.id === offerId);
  if (!offer) throw new Error('offer not found');
  const local = localMatch(prof, offer, readBudgets(root).byCategory);
  if (!local.match) throw new Error(`not a match: ${local.reasons.filter(r => r.includes('below') || r.includes('not')).join('; ')}. Nothing was sent.`);
  const issuer = regionIssuer();

  const nonce = merchantChallenge(offer.id, root);
  const t0 = performance.now();
  const pkg = buildPackage(offer, nonce, root);
  const proveMs = performance.now() - t0;
  const wire = JSON.stringify(pkg);
  const merchant = MERCHANTS.find(m => m.id === offer.merchantId)!;
  // In the one history of what was proven to whom, from the moment it leaves (one wallet, 2026-10-10).
  recordMarketAnswer(root, { merchantId: offer.merchantId, merchantName: merchant.name, keys: [`inSet:region:${[...offer.regions].sort().join(',')}`, `atLeast:market_budget_${offer.category}:${offer.minBudget}`], requestHash: createHash('sha256').update(wire).digest('hex') });
  const t1 = performance.now();
  const result = merchantVerify(JSON.parse(wire), issuer.key, root);
  const verifyMs = performance.now() - t1;

  const regionSetLabel = offer.regions.length === 1 ? `your region (${offer.regions[0]})` : `that your region is one of ${offer.regions.join(', ')}`;
  const others = Object.keys(readBudgets(root).byCategory).filter(k => k !== offer.category);
  const record: MatchRecord = {
    offerId: offer.id,
    verified: result.ok,
    checks: result.checks,
    proofBytes: Buffer.byteLength(wire),
    proveMs: Math.round(proveMs),
    verifyMs: Math.round(verifyMs),
    learned: [
      `a buyer claims a ${offer.category} budget of at least $${offer.minBudget}`,
      regionSetLabel,
      'a pseudonym that is stable for this merchant only',
    ],
    hidden: [
      `your exact ${offer.category} budget`,
      ...(offer.regions.length > 1 ? ['which of those regions is yours'] : []),
      ...(others.length ? [`your other budgets (${others.join(', ')})`] : []),
      'your name, email, and your vault',
      'your activity with other merchants',
    ],
    firstMatch: result.firstMatch,
    at: new Date().toISOString(),
  };
  const fresh = loadProfile(root);
  fresh.matches[offer.id] = record;
  saveProfile(fresh, root);
  return record;
}

/** Anonymous demand signal: "someone in one of these regions wants X with budget >= floor". */
export function postSignal(category: string, floor: number, root?: string): SignalRecord {
  if (!/^[a-z]{2,20}$/.test(category)) throw new Error('pick a category');
  const prof = loadProfile(root);
  const stated = readBudgets(root).byCategory[category];
  if (stated === undefined) throw new Error(`you have not stated a ${category} budget. Nothing was sent.`);
  if (!prof.region) throw new Error('you have not stated your region. Nothing was sent.');
  const budget = stated;
  if (!Number.isSafeInteger(floor) || floor < 1) throw new Error('floor must be a whole dollar amount');
  if (budget < floor) throw new Error(`your ${category} budget is below $${floor}; lower the floor or raise the budget. Nothing was sent.`);
  if (!SIGNAL_REGIONS.includes(prof.region)) throw new Error('your region is outside the demo signal area');
  if (!unusedCredentials(root, 'region', prof.region)) throw new Error('no unused region credential; get credentials from the issuer first');

  const id = `s_${randomBytes(8).toString('hex')}`;
  const ctx = ['signal', id, category];
  const budgetProof = proveAtLeast(budget, floor, RANGE_BITS, ctx);
  const held = takeCredential(root, 'region', prof.region);
  if (!held) throw new Error('no unused region credential; get credentials from the issuer first');
  const regionProof = proveOneOf(hexToPoint(held.credential.commitment), SIGNAL_REGIONS.map(r => attributeScalar('region', r)), SIGNAL_REGIONS.indexOf(prof.region), hexToScalar(held.r), ctx);
  const wire = JSON.stringify({ id, category, floor, budget: budgetProof, region: { credential: held.credential, proof: regionProof } });
  recordMarketAnswer(root, { merchantId: 'signal', merchantName: 'Merchants, as an anonymous signal', keys: [`inSet:region:${[...SIGNAL_REGIONS].sort().join(',')}`, `atLeast:market_budget_${category}:${floor}`], requestHash: createHash('sha256').update(wire).digest('hex') });

  // Merchant side: verify, then answer with offers that fit the proven floor.
  const pkg = JSON.parse(wire);
  const issuer = regionIssuer();
  const c = pkg.region.credential as Credential;
  const verified = verifyAtLeast(pkg.budget, floor, ctx, 32)
    && c.attr === 'region' && c.issuer === issuer.key
    && Date.parse(c.expires) > Date.now()
    && verifySignature(issuer.key, credentialMessage({ attr: c.attr, commitment: c.commitment, issuer: c.issuer, issuerName: c.issuerName, expires: c.expires }), c.sig)
    && verifyOneOf(hexToPoint(pkg.region.credential.commitment), SIGNAL_REGIONS.map(r => attributeScalar('region', r)), pkg.region.proof, ctx);
  const unlocked = verified ? OFFERS.filter(o => o.category === category && o.hidden).map(o => o.id) : [];
  const rec: SignalRecord = { id, category, floor, verified, unlocked, proofBytes: Buffer.byteLength(wire), at: new Date().toISOString() };
  prof.signals.push(rec);
  prof.unlocked = [...new Set([...prof.unlocked, ...unlocked])];
  saveProfile(prof, root);
  return rec;
}

/** Demo only: forget what the pretend merchants remember, so a tour can run again. The wallet's history of answers stays. */
export function resetSimulatedMerchants(root?: string): void {
  remove(merchantFile(root));
  const prof = loadProfile(root);
  prof.matches = {};
  saveProfile(prof, root);
}

export function addPack(packId: string, root?: string): number {
  const pack = PACKS.find(p => p.id === packId);
  if (!pack) throw new Error('pack not found');
  const prof = loadProfile(root);
  if (prof.packs.includes(packId)) throw new Error('pack already added');
  for (const item of pack.items) {
    addItem({ kind: item.kind, stance: item.stance, text: item.text, share: 'personal', source: `pack:${pack.id}` }, root);
  }
  prof.packs.push(packId);
  saveProfile(prof, root);
  return pack.items.length;
}
