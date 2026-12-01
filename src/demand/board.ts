/**
 * A demand board (demo): anyone could run one. It keeps anonymous demand signals, shows sellers noisy aggregate
 * reports (free), and carries sellers' offers and buyers' anonymous interest. A buyer who wants an offer buys it on
 * the seller's own site; the board holds no balance and sees no payment (2026-10-27; until then sellers paid
 * simulated fees that came back to buyers as blind-signed coupons and cashback). PROOF OF CONCEPT.
 *
 * Rewards (2026-10-28): an offer may carry the seller's reward for a signal, a discount at the seller's own checkout. A
 * person claims it once per signal with that signal's secret, and the seller's key signs a number it cannot read (blind
 * RSA); the code that comes out is redeemed at the seller's checkout, which cannot link it to the claim. In this demo the
 * board keeps the simulated sellers' signing keys (marked `simulated`); a real seller keeps its own. No money moves here.
 *
 * Nothing here can name a buyer: registration shows only that a public key belongs to a verified person;
 * signals and interest are ring-signed; reward codes are signed blind.
 */
import { base } from '../chest/match.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { writeFileAtomic } from '../secure/vault-fs.js';
import { hexToPoint, hexToScalar, keygen, publicFor, sign, verifyAtLeast, verifySignature, type AtLeastProof, type KeyPair, type Signature } from '../market/zk.js';
import { demoIssuerKeys } from '../verify/holder.js';
import { ringVerify, ringVerifyPaused, tagBase, type RingSignature } from './ring.js';
import { publicOf, rsaKeygen, signBlinded, type RsaPrivate } from './blind.js';
import type { SellerKey } from './checkout.js';
import {
  BANDS, CELL_RE, EPSILON, K_MIN, REWARD_CELL_RE, SLOTS, bandFor, cellId, interestContext, interestMessage, isoWeek, previousIsoWeek,
  regionSlug, releaseClosedCount, rewardCovers, sha256, signalMessage, slotContext, tierId, type Offer, type OfferReward, type RewardTerms,
} from './protocol.js';
import { LEGACY, TAXONOMY, isKnown, kindLabel } from './taxonomy.js';

const RING_SIZE = 64;

/**
 * A seller's reward for a signal, as posted: `value` dollars off (amount) or percent off with a `cap` in dollars (percent);
 * for signals in `cells` (default: the offer's own label and city); `limit` rewards in all; `days` until codes and claims
 * end; `checkout`, the seller's page that takes codes. Checked in rewardFor.
 */
export interface RewardInput { kind?: unknown; value?: unknown; cap?: unknown; cells?: unknown; limit?: unknown; days?: unknown; checkout?: unknown }

type DemoOffer = Omit<Offer, 'id' | 'expires' | 'url' | 'reward'> & { reward?: RewardInput };

/**
 * Demo offers: public by nature (a seller posts them). Each gets a page of its own on this board, standing in for the seller's site.
 * Some carry a reward (2026-10-28), so the demo shows both: Maple & Pine's covers any furniture wish in Oakland and is taken at
 * the demo shop's checkout (Maple & Pine is that shop); its oak chair fits the Wishlist page's first example.
 */
const DEMO_OFFERS: DemoOffer[] = [
  { seller: 'Oakland Furniture Co', cat: 'furniture', kind: 'sofa', region: 'Oakland', item: 'Linen couch, like new', details: '100% linen cover, no polyester, oak legs, 3 seats', price: 95 },
  { seller: 'Oakland Furniture Co', cat: 'furniture', kind: 'office-chair', region: 'Oakland', item: 'Ergonomic office chair', details: 'linen lining, adjustable arms, lumbar support, 5-year warranty', price: 180 },
  { seller: 'Desk & Co', cat: 'furniture', kind: 'office-chair', region: 'Oakland', item: 'Mesh gaming chair', details: 'polyester mesh back, fixed arms, headrest', price: 140 },
  { seller: 'Desk & Co', cat: 'furniture', kind: 'office-chair', region: 'Oakland', item: 'Task chair, refurbished', details: 'adjustable height, cotton seat', price: 120, reward: { kind: 'percent', value: 10, cap: 15, limit: 100 } },
  { seller: 'Maple & Pine', cat: 'furniture', kind: 'office-chair', region: 'Oakland', item: 'Oak office chair', details: 'solid oak frame, linen lining, no polyester, adjustable arms', price: 230, reward: { kind: 'amount', value: 20, cells: ['furniture/*|oakland'], limit: 200 } },
  { seller: 'Maple & Pine', cat: 'furniture', kind: 'desk', region: 'Oakland', item: 'Standing desk, walnut top', details: 'electric sit-stand, 120 x 60 cm, walnut veneer, memory presets', price: 380 },
  { seller: 'Bay Bikes', cat: 'bikes', kind: 'city', region: 'San Francisco', item: 'Commuter bike, 7-speed', details: 'steel frame, fenders, rack, size M', price: 300 },
  { seller: 'Bay Bikes', cat: 'bikes', kind: 'ebike', region: 'Oakland', item: 'E-bike, 60 km range', details: 'removable battery, hydraulic disc brakes, step-through frame', price: 1100, reward: { kind: 'amount', value: 50, limit: 50 } },
  { seller: 'Little Steps', cat: 'baby', kind: 'stroller', region: 'Oakland', item: 'Compact travel stroller', details: 'folds one-handed, under 7 kg, no PVC, rain cover', price: 210 },
  { seller: 'Brew Bros', cat: 'appliances', kind: 'coffee', region: 'Oakland', item: 'Espresso machine, refurbished', details: '15 bar, steam wand, stainless steel, 1-year warranty', price: 240 },
  { seller: 'Screen Scene', cat: 'electronics', kind: 'tv', region: 'Oakland', item: '55-inch OLED TV, open box', details: '4K, 120 Hz, 2 HDMI 2.1 ports', price: 780 },
  // More examples, chosen so the checks on your details show every case: fits, ask the seller, and ruled out.
  { seller: 'Linen House', cat: 'home', kind: 'bedding', region: 'Oakland', item: 'Linen duvet cover, queen', details: '100% stonewashed linen, no polyester, coconut buttons', price: 140, reward: { kind: 'amount', value: 15, limit: 100 } },
  { seller: 'Linen House', cat: 'home', kind: 'bedding', region: 'Oakland', item: 'Duvet cover, cotton blend', details: 'cotton and polyester blend, queen, zip closure', price: 60 },
  { seller: 'Summit Supply', cat: 'clothing', kind: 'jacket', region: 'Oakland', item: 'Rain jacket, PFC-free', details: 'waterproof, PFC-free coating, pit zips, size M', price: 165, reward: { kind: 'percent', value: 15, cap: 25, limit: 100 } },
  { seller: 'Summit Supply', cat: 'clothing', kind: 'jacket', region: 'Oakland', item: 'Budget rain shell', details: 'waterproof, packable, size M', price: 70 },
  { seller: 'Summit Supply', cat: 'sports', kind: 'camping', region: 'Oakland', item: '2-person tent', details: 'freestanding, 1.9 kg, aluminium poles', price: 230 },
  { seller: 'Sound Garden', cat: 'electronics', kind: 'audio', region: 'Oakland', item: 'Noise-cancelling headphones', details: 'over-ear, 30-hour battery, USB-C, works without an app', price: 190 },
  { seller: 'Sound Garden', cat: 'music', kind: 'guitar', region: 'Oakland', item: 'Acoustic guitar, solid spruce top', details: 'solid top, gig bag, set up by a luthier', price: 320 },
  { seller: 'Fix-It Depot', cat: 'tools', kind: 'power', region: 'Oakland', item: 'Cordless drill kit', details: '18V, two batteries, brushless motor, 3-year warranty', price: 130 },
  { seller: 'Little Steps', cat: 'baby', kind: 'car-seat', region: 'Oakland', item: 'Convertible car seat', details: 'rear and forward facing, flame-retardant-free fabric, washable cover', price: 260 },
  { seller: 'Screen Scene', cat: 'electronics', kind: 'laptop', region: 'San Francisco', item: '14-inch laptop, refurbished', details: '16 GB memory, 512 GB SSD, backlit keyboard, 1-year warranty', price: 650 },
  { seller: 'Maple & Pine', cat: 'furniture', kind: 'table', region: 'Oakland', item: 'Solid oak dining table', details: 'solid oak, seats six, no veneer, oil finish', price: 520 },
  { seller: 'Bay Bikes', cat: 'bikes', kind: 'road', region: 'Oakland', item: 'Road bike, 54 cm', details: 'aluminium frame, carbon fork, Shimano 105, tubeless ready', price: 850 },
];

/** What the simulated crowd wants, with a typical price: many people on the same labels, so counts pass the minimum. */
const POPULAR: Array<[string, string, number]> = [
  ['furniture', 'sofa', 300], ['furniture', 'office-chair', 200], ['furniture', 'desk', 250], ['furniture', 'bed', 400],
  ['bikes', 'city', 400], ['bikes', 'ebike', 1200], ['electronics', 'laptop', 900], ['electronics', 'phone', 500],
  ['electronics', 'tv', 600], ['baby', 'stroller', 250], ['appliances', 'vacuum', 200], ['appliances', 'coffee', 300],
];

interface State {
  id: string;
  keys: string[];                      // registered public keys, in order; rings are chunks of RING_SIZE
  attested: string[];                  // attestation signatures already used (one registration per attestation)
  /** The issuer's signature for each key, served with the rings. A key from before 2026-10-30 has none, and its ring cannot be used. */
  vouched?: Record<string, Signature>;
  /** Who posted under a seller's name: a hash of the key it was given, or null for a name this board holds itself (its demo sellers). */
  nameOwners?: Record<string, string | null>;
  signals: Array<{ cell: string; claimHash: string; tag: string; context: string; ts: string; simulated?: boolean }>;
  usedTags: Record<string, true>;      // context|tag
  offers: Offer[];
  interests: Array<{ offerId: string; pseudonym: string; tag: string; ts: string }>;
  /** The board's own secret for report noise (see report). */
  noiseKey?: string;
  /** Demo: the simulated sellers' signing keys, one per seller and terms (a real seller keeps its own). */
  rewardKeys: Record<string, RewardTerms & { seller: string; key: RsaPrivate; simulated: true }>;
  /** What the sellers' signers saw of each claim: the reward, the signal's claim fingerprint, a blinded number, its signature. */
  claims: Array<{ reward: string; tier: string; claimHash: string; blinded: string; signed: string; ts: string }>;
}

export interface BoardOptions { port: number; dir: string; id?: string; simulatedBuyers?: number }
type SignalBody = { cell: string; claimHash: string; ringId: string; week: string; slot: number; sig: RingSignature };
type InterestBody = { offerId: string; pseudonym: string; pop: Signature; budget: AtLeastProof; ringId: string; sig: RingSignature };

/** A seller's name as it reads: look-alike letters folded, case and punctuation gone. */
const sellerKeyOf = (name: string) => base(name.slice(0, 60)).replace(/[^a-z0-9]+/g, '');

export class Board {
  s: State;
  private file: string;
  constructor(private opts: BoardOptions) {
    fs.mkdirSync(opts.dir, { recursive: true, mode: 0o700 });
    this.file = path.join(opts.dir, 'board.json');
    const prev = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) as State : null;
    // Only what a board keeps now: a file from before 2026-10-27 also held credits, coupon keys, spent coupons, sellers'
    // accounts and sales (simulated money); those are left behind. An offer from then gets a page of its own here.
    this.s = prev ? {
      id: prev.id, keys: prev.keys ?? [], attested: prev.attested ?? [], ...(prev.vouched ? { vouched: prev.vouched } : {}), ...(prev.nameOwners ? { nameOwners: prev.nameOwners } : {}), signals: prev.signals ?? [], usedTags: prev.usedTags ?? {}, interests: prev.interests ?? [],
      ...(prev.noiseKey ? { noiseKey: prev.noiseKey } : {}),
      offers: (prev.offers ?? []).map(o => this.upgrade(o, prev.id)),
      rewardKeys: prev.rewardKeys ?? {}, claims: prev.claims ?? [],
    } : { id: opts.id ?? `http://127.0.0.1:${opts.port}`, keys: [], attested: [], signals: [], usedTags: {}, offers: [], interests: [], rewardKeys: {}, claims: [] };
    this.save();
  }
  save() { writeFileAtomic(this.file, JSON.stringify(this.s), { durable: false }); }

  /** An offer as this version keeps it: a label from the shared list, and the seller's page (this board's, when the seller gave none). */
  private upgrade(o: Offer, board: string): Offer {
    const { cashbackCents: _old, ...rest } = o;
    void _old;
    const [cat, kind] = o.cat ? [o.cat, o.kind] : (LEGACY[o.category ?? 'other'] ?? ['other', 'other']);
    return { ...rest, cat, kind, url: typeof o.url === 'string' && o.url ? o.url : `${board}/offer/${o.id}` };
  }

  info() {
    return {
      board: this.s.id, slots: SLOTS, kMin: K_MIN, epsilon: EPSILON, week: isoWeek(),
      issuers: [demoIssuerKeys('telco').public],
      taxonomy: TAXONOMY.map(c => ({ id: c.id, label: c.label, kinds: c.kinds.map(x => ({ id: x.id, label: x.label })) })), bands: BANDS,
    };
  }

  /** Each ring in one fixed order for everyone, with the issuer's word for each key, so a person's Shrugbit can check it. */
  rings() {
    const out: Array<{ id: string; keys: string[]; vouched: Record<string, Signature> }> = [];
    for (let i = 0; i < this.s.keys.length; i += RING_SIZE) {
      const keys = this.s.keys.slice(i, i + RING_SIZE).sort();
      out.push({ id: `r${i / RING_SIZE}`, keys, vouched: Object.fromEntries(keys.filter(k => this.s.vouched?.[k]).map(k => [k, this.s.vouched![k]])) });
    }
    return out;
  }

  /** A verified person joins: the issuer's signature says this key belongs to a real, unique person. */
  register(publicKey: string, attestation: Signature): { ringId: string } {
    hexToPoint(publicKey);
    if (!verifySignature(demoIssuerKeys('telco').public, ['demand-register', this.s.id, publicKey], attestation)) throw new Error('attestation not valid');
    if (this.s.attested.includes(attestation.s)) throw new Error('this attestation was already used');
    if (!this.s.keys.includes(publicKey)) { this.s.keys.push(publicKey); this.s.attested.push(attestation.s); (this.s.vouched ??= {})[publicKey] = attestation; this.save(); }
    return { ringId: `r${Math.floor(this.s.keys.indexOf(publicKey) / RING_SIZE)}` };
  }

  private ring(id: string): string[] {
    const r = this.rings().find(x => x.id === id);
    if (!r || r.keys.length < 2) throw new Error('unknown ring');
    return r.keys;
  }

  signal(body: SignalBody, simulated = false): { ok: true } {
    const c = this.signalCheck(body);
    if (!ringVerify(c.msg, c.ring, body.sig, c.context)) throw new Error('signature not valid');
    return this.signalAccept(body, c.context, simulated);
  }
  /** signal(), with the ring checked in pieces so one signal does not hold the board's other requests back (round 33, 2026-11-05). */
  async signalPaused(body: SignalBody): Promise<{ ok: true }> {
    const c = this.signalCheck(body);
    if (!(await ringVerifyPaused(c.msg, c.ring, body.sig, c.context))) throw new Error('signature not valid');
    return this.signalAccept(body, c.context, false);
  }
  private signalCheck(body: SignalBody): { context: string; msg: string[]; ring: string[] } {
    // Only labels from the shared list and known bands: a board never stores anyone's own words, whatever a client sends.
    const m = CELL_RE.exec(body.cell ?? '');
    if (!m || !isKnown(m[1], m[2]) || !(BANDS as readonly number[]).includes(Number(m[4]))) throw new Error('bad cell');
    if (m[5] !== body.week || body.week !== isoWeek()) throw new Error('signals are for the current week');
    if (!Number.isInteger(body.slot) || body.slot < 0 || body.slot >= SLOTS) throw new Error(`slot must be 0 to ${SLOTS - 1}`);
    if (!/^[0-9a-f]{64}$/.test(body.claimHash)) throw new Error('bad claim');
    const context = slotContext(this.s.id, body.week, body.slot);
    if (this.s.usedTags[`${context}|${body.sig?.tag}`]) throw new Error('this person already used that slot this week');
    return { context, msg: signalMessage(this.s.id, body.cell, body.claimHash, body.ringId), ring: this.ring(body.ringId) };
  }
  private signalAccept(body: SignalBody, context: string, simulated: boolean): { ok: true } {
    // Asked again, with nothing in between: while a ring was being checked in pieces, the same slot may have been taken.
    if (this.s.usedTags[`${context}|${body.sig.tag}`]) throw new Error('this person already used that slot this week');
    if (body.week !== isoWeek()) throw new Error('signals are for the current week');
    this.s.usedTags[`${context}|${body.sig.tag}`] = true;
    this.s.signals.push({ cell: body.cell, claimHash: body.claimHash, tag: body.sig.tag, context, ts: new Date().toISOString(), ...(simulated ? { simulated: true } : {}) });
    this.save();
    return { ok: true };
  }

  /**
   * A seller sees last week's demand in a city, for one kind ("Furniture › Office chairs") or a whole category: noisy
   * counts per price band, hidden under K_MIN. Free (2026-10-27). Last week only, released once (2026-10-10):
   * the current week's demand was readable live, so a seller reading the same report again and again saw
   * each new wish arrive (its count changed, and the noise with it). Signals are taken for the current week only, so last
   * week's report reads the same all week.
   */
  report(cat: string, kind: string, region: string) {
    if (kind ? !isKnown(cat, kind) : !TAXONOMY.some(c => c.id === cat)) throw new Error('unknown kind of item');
    const r = regionSlug(region);
    const week = previousIsoWeek();
    const parse = (cell: string) => CELL_RE.exec(cell);
    const matched = this.s.signals.filter(x => { const m = parse(x.cell); return !!m && m[1] === cat && (!kind || m[2] === kind) && m[3] === r && m[5] === week; });
    // The noise on a count is fixed by the board's secret, the week, the question and the count itself. Until 2026-10-09 it
    // was drawn afresh for every report, so a seller who bought the same report fifty times could average the noise away
    // and read the exact counts it hides. The same question now gets the same answer; a count that changes gets new noise,
    // so two reports a signal apart do not show that signal either.
    // The rule itself (minimum count, noise, rounding) is releaseClosedCount in protocol.ts (Crowd Watch still uses releaseCount).
    const key = Buffer.from(this.s.noiseKey ??= randomBytes(32).toString('hex'), 'hex');
    const kindCount = (k: string, b: number) => {
      const n = matched.filter(x => { const m = parse(x.cell)!; return m[2] === k && Number(m[4]) === b; }).length;
      // One person sends up to SLOTS signals, so "at least K_MIN people" takes K_MIN x SLOTS signals (2026-10-30, red team: two people passed).
      // Decided on the noisy count, with the noise drawn once for the week and cell (2026-11-15, red team): on the exact count a
      // row appeared exactly when the last signal it needed arrived.
      return releaseClosedCount(n, key, `${week}|${cat}|${k}|${r}|${b}`, K_MIN * SLOTS);
    };
    // One noise draw per count (2026-11-27): a whole category is the sum of its kinds' released counts, nothing drawn afresh. Until
    // then the category report drew its own noise over the same signals, and averaging it with the kind report cut the error
    // (3.04 to 2.37 in 398 trials). Kinds hidden under the minimum add nothing, so a category never shows what its kinds hide.
    const kinds = kind ? [kind] : TAXONOMY.find(c => c.id === cat)!.kinds.map(k => k.id);
    const rows = BANDS.map(b => {
      const shown = kinds.map(k => kindCount(k, b)).filter((c): c is number => c !== null);
      return { band: b, count: shown.length ? shown.reduce((x, y) => x + y, 0) : null };
    }).filter((row, i) => i < 7 || row.count !== null);
    this.s.noiseKey ??= key.toString('hex');
    this.save();
    return { cat, kind: kind || null, label: kind ? kindLabel(cat, kind) : TAXONOMY.find(c => c.id === cat)!.label, region: r, week, rows, note: `Counts below ${K_MIN} are hidden; every count has random noise added.` };
  }

  /**
   * An offer from outside. A seller's name is taken by whoever posts it first, who gets a key to post under it again; nobody else
   * posts under it, and no one under a name that merely looks like it (2026-10-30, red team: a stranger posted $1,000 off as Maple
   * & Pine, and the real checkout honoured the code). Proof of concept: a real board would check who the seller is.
   */
  publicOffer(o: Parameters<Board['offer']>[0] & { sellerKey?: unknown }): Offer & { sellerKey?: string } {
    const name = typeof o.seller === 'string' ? sellerKeyOf(o.seller) : '';
    if (!name) throw new Error('name the seller');
    const sellers = (this.s.nameOwners ??= {});
    for (const k of Object.values(this.s.rewardKeys)) sellers[sellerKeyOf(k.seller)] ??= null;
    for (const x of this.s.offers) sellers[sellerKeyOf(x.seller)] ??= null;
    const had = sellers[name];
    if (had !== undefined && (had === null || typeof o.sellerKey !== 'string' || sha256(o.sellerKey) !== had)) throw new Error('that seller name is taken: post with the seller key it was given');
    const { sellerKey: _given, ...offer } = o;
    void _given;
    const made = this.offer(offer);
    if (had !== undefined) return made;
    const key = randomBytes(24).toString('base64url');
    sellers[name] = sha256(key);
    this.save();
    return { ...made, sellerKey: key };
  }

  /**
   * The offers as anyone may read them. `claimed` is last week's claims under the report's rule (claimedShown), 0 when hidden:
   * until 2026-11-15 it was the live total, so a seller watching it saw each claim arrive.
   */
  publicOffers(): Offer[] {
    return this.activeOffers().map(o => (o.reward ? { ...o, reward: { ...o.reward, claimed: this.claimedShown(o.reward.id) ?? 0 } } : o));
  }

  /** The board's own secret for the noise on every count a seller reads, made once and kept. A damaged one releases nothing. */
  private noise(): Buffer {
    if (!this.s.noiseKey) { this.s.noiseKey = randomBytes(32).toString('hex'); this.save(); }
    return Buffer.from(this.s.noiseKey, 'hex');
  }

  /**
   * How many verified people said they are interested in an offer, as a seller may read it (2026-11-15, red team): the last
   * finished week only, under the report's rule (releaseClosedCount: hidden under K_MIN people, noisy). Null when hidden. Until
   * then the live, exact count was shown on the seller page and in the answer to every "I'm interested".
   */
  interestShown(offerId: string): number | null {
    const week = previousIsoWeek();
    const n = this.s.interests.filter(x => x.offerId === offerId && weekOf(x.ts) === week).length;
    return releaseClosedCount(n, this.noise(), `interest|${week}|${offerId}`, K_MIN);
  }

  /** How many claimed a reward last week, as a seller may read it: one person can claim once per signal, so K_MIN x SLOTS. Null when hidden. */
  claimedShown(rewardId: string): number | null {
    const week = previousIsoWeek();
    const n = this.s.claims.filter(c => c.reward === rewardId && weekOf(c.ts) === week).length;
    return releaseClosedCount(n, this.noise(), `claimed|${week}|${rewardId}`, K_MIN * SLOTS);
  }

  /** A seller posts an offer. `url` is the seller's own page for it; without one, this board serves a page standing in for it. */
  offer(o: Omit<Offer, 'id' | 'expires' | 'url' | 'reward'> & { url?: string; days?: number; reward?: RewardInput | null }): Offer {
    if (!isKnown(o.cat, o.kind)) throw new Error('unknown kind of item');
    if (!Number.isInteger(o.price) || o.price <= 0 || o.price > 1_000_000) throw new Error('price in whole dollars');
    const url = typeof o.url === 'string' ? o.url.trim() : '';
    if (url && !webAddress(url)) throw new Error('the seller page must be a web address');
    const details = typeof o.details === 'string' ? o.details.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    const id = `o_${randomBytes(5).toString('hex')}`;
    const seller = o.seller.slice(0, 60);
    const expires = new Date(Date.now() + (o.days ?? 14) * 86_400_000).toISOString();
    // The reward is checked (and its key made) before anything is kept: an offer with a bad reward is refused whole.
    const reward = o.reward ? this.rewardFor(seller, { cat: o.cat, kind: o.kind, region: o.region }, o.reward, expires) : undefined;
    const offer: Offer = { id, seller, cat: o.cat, kind: o.kind, region: regionSlug(o.region), item: o.item.slice(0, 120), ...(details ? { details } : {}), price: o.price, url: url || `${this.s.id}/offer/${id}`, expires, ...(reward ? { reward } : {}) };
    this.s.offers.push(offer);
    this.save();
    return offer;
  }

  /**
   * A seller's reward for a signal, checked. Its codes are signed with the seller's key for exactly these terms (made here
   * for the demo's simulated sellers, kept in board.json), so rewards with the same terms ending the same day share a key,
   * and more codes look alike at the checkout.
   */
  private rewardFor(seller: string, o: { cat: string; kind: string; region: string }, r: RewardInput, offerExpires: string): OfferReward {
    const kind = r.kind === 'amount' || r.kind === 'percent' ? r.kind : null;
    if (!kind) throw new Error('a reward is an amount off or a percentage off');
    const value = Number(r.value);
    if (!Number.isInteger(value) || value < 1 || value > (kind === 'amount' ? 1000 : 90)) throw new Error(kind === 'amount' ? 'a reward of $1 to $1,000 off' : 'a reward of 1% to 90% off');
    const cap = kind === 'amount' ? value : Number(r.cap);
    if (!Number.isInteger(cap) || cap < 1 || cap > 1000) throw new Error('a percentage off needs a most-off of $1 to $1,000 on one order');
    const limit = r.limit === undefined || r.limit === null ? 100 : Number(r.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100_000) throw new Error('1 to 100,000 rewards in all');
    const cells = r.cells === undefined || r.cells === null ? [`${o.cat}/${o.kind}|${regionSlug(o.region)}`] : r.cells;
    if (!Array.isArray(cells) || !cells.length || cells.length > 20) throw new Error('a reward pays for 1 to 20 labels');
    for (const c of cells) {
      const m = typeof c === 'string' ? REWARD_CELL_RE.exec(c) : null;
      if (!m || !(m[2] === '*' ? TAXONOMY.some(t => t.id === m[1]) : isKnown(m[1], m[2]))) throw new Error('a reward pays for labels from the shared list, in a city');
    }
    const checkout = typeof r.checkout === 'string' ? r.checkout.trim() : '';
    if (checkout && !webAddress(checkout)) throw new Error('the checkout must be a web address');
    // Claims and codes end with the day (UTC) the reward or the offer ends, whichever is first.
    const days = r.days === undefined || r.days === null ? null : Number(r.days);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 90)) throw new Error('a reward lasts 1 to 90 days');
    const end = new Date(Math.min(Date.parse(offerExpires), Date.now() + (days ?? 90) * 86_400_000));
    end.setUTCHours(23, 59, 59, 999);
    const terms: RewardTerms = { kind, value, cap, expires: end.toISOString() };
    const tier = tierId(seller, terms);
    const k = (this.s.rewardKeys[tier] ??= { seller, ...terms, key: rsaKeygen(), simulated: true });
    return { id: `rw_${randomBytes(5).toString('hex')}`, ...terms, cells: [...new Set(cells as string[])], from: isoWeek(), limit, claimed: 0, tier, key: publicOf(k.key), ...(checkout ? { checkout } : {}), simulated: true };
  }

  /** A seller's public signing keys, one per set of terms: what its checkout checks codes against. */
  sellerKeys(seller?: string): SellerKey[] {
    return Object.entries(this.s.rewardKeys).filter(([, k]) => !seller || k.seller === seller)
      .map(([tier, k]) => ({ seller: k.seller, tier, kind: k.kind, value: k.value, cap: k.cap, expires: k.expires, key: publicOf(k.key), simulated: true }));
  }

  /**
   * A person claims a reward: the claim secret of one of their signals (sha256 of it is on this board), and a blinded number
   * for the seller to sign. One claim per signal, whatever the reward; the signal must be in a cell and week the reward pays
   * for; the seller's cap holds. The signer sees only the blinded number: it cannot read the code it signs.
   */
  claimReward(b: { reward?: unknown; claimSecret?: unknown; blinded?: unknown }): { signed: string; claimed: number } {
    const offer = this.s.offers.find(o => !!o.reward && o.reward.id === b.reward);
    const r = offer?.reward;
    if (!r) throw new Error('no such reward');
    const secret = typeof b.claimSecret === 'string' ? b.claimSecret : '';
    if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error('a claim needs the secret of a signal');
    const claimHash = sha256(secret);
    // Only a signal a person sent: the simulated crowd keeps no secrets, and its signals are never claimed.
    const signal = this.s.signals.find(x => x.claimHash === claimHash && !x.simulated);
    if (!signal) throw new Error('no signal on this board has that secret');
    const blinded = typeof b.blinded === 'string' && /^[0-9a-f]{1,1100}$/.test(b.blinded) ? b.blinded : '';
    if (!blinded) throw new Error('a claim needs a blinded number to sign');
    const done = this.s.claims.find(c => c.claimHash === claimHash);
    if (done) {
      // The same claim again (its answer was lost on the way): the same answer, nothing new signed.
      if (done.reward === r.id && done.blinded === blinded) return { signed: done.signed, claimed: 0 };
      throw new Error('this signal already claimed a reward (one per signal)');
    }
    if (Date.now() > Date.parse(r.expires)) throw new Error('this reward has ended');
    if (!rewardCovers(r, signal.cell)) throw new Error('that signal is not for anything this reward pays for');
    if (r.claimed >= r.limit) throw new Error(`all ${r.limit} of these rewards are claimed`);
    const k = this.s.rewardKeys[r.tier];
    if (!k) throw new Error('this reward has no signing key');
    const signed = signBlinded(blinded, k.key);
    r.claimed++;
    this.s.claims.push({ reward: r.id, tier: r.tier, claimHash, blinded, signed, ts: new Date().toISOString() });
    this.save();
    return { signed, claimed: 0 };
  }

  activeOffers(): Offer[] { return this.s.offers.filter(o => o.expires > new Date().toISOString()); }

  /**
   * Demo: sellers with offers across the shared list, some that fit a typical wish's details and some that do not, some with
   * a reward. `checkouts` names a seller's checkout page (the demo shop's, for Maple & Pine). A demo offer kept from before
   * rewards gets its reward added.
   */
  ensureDemoOffers(opts: { checkouts?: Record<string, string> } = {}): number {
    let added = 0;
    for (const o of DEMO_OFFERS) {
      const reward = o.reward ? { ...o.reward, ...(opts.checkouts?.[o.seller] ? { checkout: opts.checkouts[o.seller] } : {}) } : undefined;
      const had = this.activeOffers().find(x => x.seller === o.seller && x.item === o.item);
      if (had) {
        if (reward && !had.reward) { had.reward = this.rewardFor(had.seller, had, reward, had.expires); this.save(); }
        continue;
      }
      this.offer({ ...o, reward });
      added++;
    }
    return added;
  }

  /** An anonymous buyer says "I'm interested": a verified person, whose private budget covers the price. `interested`: last week's count as a seller reads it. */
  interest(b: InterestBody): { interested: number | null } {
    const c = this.interestCheck(b);
    if (!ringVerify(c.msg, c.ring, b.sig, c.context)) throw new Error('signature not valid');
    return this.interestAccept(b, c.context);
  }
  /** interest(), with the ring checked in pieces (round 33, 2026-11-05). */
  async interestPaused(b: InterestBody): Promise<{ interested: number | null }> {
    const c = this.interestCheck(b);
    if (!(await ringVerifyPaused(c.msg, c.ring, b.sig, c.context))) throw new Error('signature not valid');
    return this.interestAccept(b, c.context);
  }
  private interestCheck(b: InterestBody): { context: string; msg: string[]; ring: string[] } {
    const o = this.activeOffers().find(x => x.id === b.offerId);
    if (!o) throw new Error('no such offer');
    if (!verifySignature(b.pseudonym, interestMessage(this.s.id, o.id, b.pseudonym), b.pop)) throw new Error('pseudonym not proven');
    if (!verifyAtLeast(b.budget, o.price, [this.s.id, o.id, b.pseudonym], 20)) throw new Error('budget proof not valid');
    const context = interestContext(this.s.id, o.id);
    if (this.s.usedTags[`${context}|${b.sig?.tag}`]) throw new Error('this person already said they are interested');
    return { context, msg: interestMessage(this.s.id, o.id, b.pseudonym), ring: this.ring(b.ringId) };
  }
  private interestAccept(b: InterestBody, context: string): { interested: number | null } {
    // Asked again, with nothing in between: the offer may have ended, or the same person said it already, during the pauses.
    const o = this.activeOffers().find(x => x.id === b.offerId);
    if (!o) throw new Error('no such offer');
    if (this.s.usedTags[`${context}|${b.sig.tag}`]) throw new Error('this person already said they are interested');
    this.s.usedTags[`${context}|${b.sig.tag}`] = true;
    this.s.interests.push({ offerId: o.id, pseudonym: b.pseudonym, tag: b.sig.tag, ts: new Date().toISOString() });
    this.save();
    return { interested: this.interestShown(o.id) };
  }

  private seeding?: Promise<number>;

  /**
   * Demo only: a crowd of simulated verified buyers with random wishes, so counts pass the crowd minimum. Their
   * keys live in sim.json beside the board (a real board never holds anyone's secret) so the same crowd signals
   * again each new week. The board makes these signals itself, so a ring signature over them would prove
   * nothing: each is recorded with its linking tag only (same one-per-slot rule), which keeps first start under
   * a second instead of about 20. Real signals always go through signal(). Returns how many were added.
   */
  seedSimulated(n: number, cities: string[] = ['oakland', 'san-francisco', 'portland']): Promise<number> {
    this.seeding ??= this.seedWeek(n, cities).finally(() => { this.seeding = undefined; });
    return this.seeding;
  }

  private async seedWeek(n: number, cities: string[]): Promise<number> {
    const simFile = path.join(this.opts.dir, 'sim.json');
    const sim = (fs.existsSync(simFile) ? JSON.parse(fs.readFileSync(simFile, 'utf8')) : { secrets: [], weeks: [] }) as { secrets: string[]; weeks: string[] };
    // Last week as well as this one: a seller's report covers only a finished week, so a demo board needs one to show.
    // A crowd from before keys carried the issuer's word gets it now, or its rings could not be checked.
    const word = demoIssuerKeys('telco');
    for (const secret of sim.secrets) { const pub = publicFor(secret); if (this.s.keys.includes(pub) && !this.s.vouched?.[pub]) (this.s.vouched ??= {})[pub] = sign(word.secret, ['demand-register', this.s.id, pub]); }
    const weeks = [previousIsoWeek(), isoWeek()].filter(w => !(sim.weeks.includes(w) && sim.secrets.length >= n));
    if (!weeks.length) return 0;
    while (sim.secrets.length < n) sim.secrets.push(keygen().secret);
    writeFileAtomic(simFile, JSON.stringify(sim), { durable: false });
    const telco = demoIssuerKeys('telco');
    const people: KeyPair[] = sim.secrets.map(secret => ({ secret, public: publicFor(secret) }));
    for (const p of people) if (!this.s.keys.includes(p.public)) this.register(p.public, sign(telco.secret, ['demand-register', this.s.id, p.public]));
    let added = 0;
    for (const week of weeks) for (const p of people) {
      const wants = 1 + Math.floor(Math.random() * SLOTS);
      for (let slot = 0; slot < wants; slot++) {
        const [cat, kind, price] = POPULAR[Math.floor(Math.random() * POPULAR.length)];
        const cell = cellId({ cat, kind, region: cities[Math.floor(Math.random() * cities.length)], band: bandFor(Math.round(price * (0.6 + Math.random() * 0.8))), week });
        const context = slotContext(this.s.id, week, slot);
        const tag = tagBase(context).multiply(hexToScalar(p.secret)).toHex();
        // A run cut short last time may have used this slot already: skip it.
        if (this.s.usedTags[`${context}|${tag}`]) continue;
        this.s.usedTags[`${context}|${tag}`] = true;
        this.s.signals.push({ cell, claimHash: sha256(randomBytes(32).toString('hex')), tag, context, ts: new Date().toISOString(), simulated: true });
        added++;
      }
      await new Promise(r => setImmediate(r));
    }
    this.save();
    sim.weeks = [...sim.weeks.filter(w => !weeks.includes(w)), ...weeks].slice(-12);
    writeFileAtomic(simFile, JSON.stringify(sim), { durable: false });
    return added;
  }
}

/** The page a seller's offer gets on this board (demo): where the seller's own site would be, with nothing from Shrugbit on it. */
function offerPage(b: Board, id: string): string | null {
  const o = b.activeOffers().find(x => x.id === id);
  if (!o) return null;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(o.seller)}: ${esc(o.item)}</title>
<style>${PAGE_CSS}</style></head><body>
<h1>${esc(o.seller)} <span class="note">(a demo seller's page)</span></h1>
<div class="card"><h2>${esc(o.item)} <span class="note">$${o.price}</span></h2>${o.details ? `<p>${esc(o.details)}</p>` : ''}
<p class="note">${esc(kindLabel(o.cat, o.kind))} · ${esc(o.region)}</p>
${o.reward ? `<p><b>Reward for a signal:</b> ${esc(rewardText(o.reward))} at ${esc(o.seller)}'s own checkout${o.reward.checkout ? ` (<a href="${esc(o.reward.checkout)}">its checkout</a>)` : ''}, until ${esc(o.reward.expires.slice(0, 10))}; ${o.reward.limit} in all, ${shownText(b.claimedShown(o.reward.id), 'claimed')}.</p>` : ''}
<p>This page stands in for the seller's own site, where a buyer would pay the seller directly. Shrugbit only opened the link: it sent nothing about you here and takes no part in what happens next.</p>
<p><a href="/">All offers on this board</a></p></div>
</body></html>`;
}

const PAGE_CSS = `
:root{--bg:#f6f7f5;--fg:#1b1f1d;--muted:#5b6660;--line:#d9dfdb;--card:#fff;--accent:#1f6f54}
@media (prefers-color-scheme: dark){:root{--bg:#121513;--fg:#e8ece9;--muted:#9aa59f;--line:#2b322e;--card:#1a1e1b;--accent:#58c29a}}
body{font-family:system-ui,-apple-system,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;line-height:1.5;color:var(--fg);background:var(--bg)}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem 1.2rem;margin:1rem 0}
table{border-collapse:collapse;width:100%;font-size:.92rem}td,th{border-bottom:1px solid var(--line);padding:.4rem;text-align:left;vertical-align:top}
.note{color:var(--muted);font-size:.85rem}input,select,button{font:inherit;padding:.4rem .55rem;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--fg)}
button{background:var(--accent);color:#fff;border-color:var(--accent);cursor:pointer}form{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}
pre{white-space:pre-wrap;background:var(--bg);padding:.6rem;border-radius:8px}
a{color:var(--accent)}`;

function sellerPage(b: Board): string {
  // Last week's total, like the reports: a live count of this week's signals would show each new one arrive.
  const week = b.s.signals.filter(x => x.cell.endsWith(`|${previousIsoWeek()}`));
  const offers = b.activeOffers().map(o => `<tr><td>${esc(o.seller)}</td><td>${esc(o.item)}${o.details ? `<div class="note">${esc(o.details)}</div>` : ''}</td><td>${esc(kindLabel(o.cat, o.kind))}</td><td>${esc(o.region)}</td><td>$${o.price}</td><td><a href="${esc(o.url)}">seller's page</a></td><td>${shownText(b.interestShown(o.id), 'interested')}</td><td>${o.reward ? `${esc(rewardText(o.reward))} at the seller's own checkout<div class="note">${o.reward.limit} in all, ${shownText(b.claimedShown(o.reward.id), 'claimed')}</div>` : '<span class="note">none</span>'}</td></tr>`).join('');
  const tax = TAXONOMY.filter(c => c.id !== 'other').map(c => ({ id: c.id, label: c.label, kinds: c.kinds.map(k => ({ id: k.id, label: k.label })) }));
  const catOptions = tax.map(c => `<option value="${c.id}">${esc(c.label)}</option>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Demand board (demo)</title>
<style>${PAGE_CSS}</style></head><body>
<h1>Demand board <span class="note">(demo, for sellers)</span></h1>
<p class="note">Every buyer here is anonymous: this board holds coarse wishes ("Furniture › Office chairs, Oakland, up to $250, this week"), each signed by "one of these verified people", never a name, never the buyer's own words or exact budget. ${b.s.keys.length} verified people, ${week.length} signals last week (${week.filter(x => x.simulated).length} simulated). A buyer who wants an offer buys it on the seller's own site; this board holds no balance and takes no part in that.</p>
<div class="card"><h2>See demand <span class="note">(free)</span></h2>
<form id="rep"><select name="cat" aria-label="Category">${catOptions}</select> <select name="kind" aria-label="Kind"></select> <input name="region" value="Oakland" aria-label="City"> <button>See last week's report</button></form>
<pre id="out" class="note">Counts under ${K_MIN} people are hidden, and every count has random noise added.</pre></div>
<div class="card"><h2>Post an offer</h2>
<form id="off"><input name="seller" value="Oakland Furniture Co" aria-label="Seller"> <select name="cat" aria-label="Category">${catOptions}</select> <select name="kind" aria-label="Kind"></select> <input name="region" value="Oakland" aria-label="City" size="10"> <input name="item" value="Linen couch, like new" aria-label="Item" size="24"> <input name="details" value="100% linen cover, oak legs" aria-label="Details buyers can match (materials, size, condition)" size="30"> $<input name="price" value="95" size="5" aria-label="Price"> <input name="url" value="" placeholder="Your page for it (optional)" aria-label="Your page for it" size="26">
<span>Reward for a signal: <select name="rkind" aria-label="Reward for a signal"><option value="">none</option><option value="amount">dollars off</option><option value="percent">percent off</option></select> <input name="rvalue" value="15" size="4" aria-label="How much off"> most off one order $<input name="rcap" value="25" size="4" aria-label="Most off one order, for percent off"> for <input name="rlimit" value="100" size="5" aria-label="How many rewards in all"> signals</span> <button>Post</button></form>
<p class="note">Buyers' computers compare your item and details with their own requirements ("linen, no polyester") privately. Be specific: vague offers are shown to buyers as "check with the seller". A buyer who wants it opens your page and buys there.</p>
<p class="note">A reward for a signal is a discount you give at your own checkout to people whose wish is for what you sell, in your city. A person's computer claims it once per signal, with proof the signal is on this board; your key signs a code it cannot read, so at your checkout you can check a code is yours and unused, never which signal it came from. Demo: this board keeps each seller's signing key; a real seller keeps its own.</p></div>
<div class="card"><h2>Offers</h2><table><tr><th>Seller</th><th>Item</th><th>Kind</th><th>City</th><th>Price</th><th>Where buyers pay</th><th>Anonymous interest</th><th>Reward for a signal</th></tr>${offers || '<tr><td colspan="8">No offers yet.</td></tr>'}</table></div>
<script>
const TAX = ${JSON.stringify(tax).replace(/</g, '\\u003c')};
const post = async (p, b) => { const r = await fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return r.json(); };
function kinds(form, any) {
  const c = TAX.find(x => x.id === form.cat.value);
  form.kind.innerHTML = (any ? '<option value="">Any kind</option>' : '') + c.kinds.map(k => '<option value="' + k.id + '">' + k.label + '</option>').join('');
}
const rep = document.getElementById('rep'), off = document.getElementById('off');
kinds(rep, true); off.cat.value = 'furniture'; kinds(off, false); off.kind.value = 'sofa';
rep.cat.addEventListener('change', () => kinds(rep, true)); off.cat.addEventListener('change', () => kinds(off, false));
rep.addEventListener('submit', async e => { e.preventDefault(); const f = e.target; const r = await post('/report', { cat: f.cat.value, kind: f.kind.value, region: f.region.value });
  document.getElementById('out').textContent = r.error ? r.error : r.label + ', ' + r.region + ', ' + r.week + '\\n' + r.rows.map(x => 'up to $' + x.band + ': ' + (x.count === null ? 'hidden (fewer than ' + ${K_MIN} + ')' : '~' + x.count + ' buyers')).join('\\n') + '\\n' + r.note; });
off.addEventListener('submit', async e => { e.preventDefault(); const f = e.target;
  const reward = f.rkind.value ? { kind: f.rkind.value, value: Number(f.rvalue.value), cap: Number(f.rcap.value), limit: Number(f.rlimit.value) } : null;
  const r = await post('/offer', { seller: f.seller.value, cat: f.cat.value, kind: f.kind.value, region: f.region.value, item: f.item.value, details: f.details.value, price: Number(f.price.value), url: f.url.value, reward }); if (!r.error) location.reload(); else alert(r.error); });
</script>
</body></html>`;
}

/** A count a seller reads, in words: last week's noisy count, or that there were too few to show (2026-11-15). */
const shownText = (n: number | null, what: string) => (n === null ? `last week: too few ${what} to show` : `last week: about ${n} ${what}`);
/** The ISO week a saved time falls in; a time that does not read as one falls in none. */
const weekOf = (ts: string) => { const t = Date.parse(ts); return Number.isFinite(t) ? isoWeek(new Date(t)) : ''; };
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** "$15 off" or "10% off (up to $15)". */
const rewardText = (r: Pick<OfferReward, 'kind' | 'value' | 'cap'>) => (r.kind === 'amount' ? `$${r.value} off` : `${r.value}% off (up to $${r.cap})`);
/** An http or https address, at most 300 characters. */
function webAddress(u: string): boolean {
  if (u.length > 300 || !/^https?:\/\//.test(u)) return false;
  try { new URL(u); return true; } catch { return false; }
}

/** `ready` settles when this week's simulated demand is in; the board answers requests meanwhile. */
export function startBoard(opts: BoardOptions): { server: http.Server; board: Board; ready: Promise<number> } {
  const board = new Board(opts);
  const server = http.createServer(async (req, res) => {
    const send = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(sellerPage(board)); return; }
      if (req.method === 'GET' && url.pathname === '/info') return send(200, board.info());
      if (req.method === 'GET' && url.pathname === '/rings') return send(200, board.rings());
      if (req.method === 'GET' && url.pathname === '/offers') return send(200, board.publicOffers());
      if (req.method === 'GET' && url.pathname === '/rewards/keys') return send(200, board.sellerKeys(url.searchParams.get('seller') ?? undefined));
      if (req.method === 'GET' && url.pathname.startsWith('/offer/')) {
        const html = offerPage(board, decodeURIComponent(url.pathname.slice('/offer/'.length)));
        res.writeHead(html ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(html ?? '<!doctype html><title>No such offer</title><p>No such offer, or it has expired.</p>');
      }
      if (req.method !== 'POST') return send(404, { error: 'not found' });
      const chunks: Buffer[] = [];
      let size = 0;
      // Too large: read the rest and throw it away (up to 64 MB in all), then answer, so the client can still read the 413.
      for await (const c of req) { size += (c as Buffer).length; if (size <= 512 * 1024) chunks.push(c as Buffer); else if (size > 64 * 1024 * 1024) { req.destroy(); return; } }
      if (size > 512 * 1024) return send(413, { error: 'too large' });
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      switch (url.pathname) {
        case '/register': return send(200, board.register(body.publicKey, body.attestation));
        case '/signal': return send(200, await board.signalPaused(body));
        case '/report': return send(200, board.report(String(body.cat ?? ''), String(body.kind ?? ''), String(body.region ?? '')));
        case '/offer': return send(200, board.publicOffer(body));
        case '/interest': return send(200, await board.interestPaused(body));
        case '/rewards/claim': return send(200, board.claimReward(body));
        default: return send(404, { error: 'not found' });
      }
    } catch (e) {
      send(400, { error: (e as Error).message });
    }
  });
  server.listen(opts.port, '127.0.0.1');
  const n = opts.simulatedBuyers ?? 0;
  const ready = n ? board.seedSimulated(n) : Promise.resolve(0);
  if (n) {
    // A demo board left running rolls into the next week with fresh simulated demand.
    const t = setInterval(() => { board.seedSimulated(n).catch(e => console.error(`demo board: ${(e as Error).message}`)); }, 3_600_000);
    t.unref();
    server.on('close', () => clearInterval(t));
  }
  return { server, board, ready };
}
