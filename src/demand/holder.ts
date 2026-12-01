/**
 * The buyer's side of the demand pool, inside Shrugbit. Wishes stay on this computer; only a wish you switch on is
 * sent, and only as a coarse cell, signed so the board knows "one verified person" and never which. Every
 * signal and interest is written to the tamper-evident egress log. Buying happens on the seller's own site: Shrugbit
 * opens the link and takes no part in the payment (2026-10-27; until then it ran a simulated checkout with coupons
 * and cashback, and a demand file from then still loads, those records left behind).
 *
 * Rewards (2026-10-28): a seller may reward a signal with a discount at its own checkout. Shrugbit claims it for one of your
 * signals (once per signal; automatically for switched-on wishes unless you turn that off), gets a code the seller signed
 * without seeing it, keeps it here, and hands it to you to paste at that seller's checkout. Every claim and every code handed
 * out is in the egress log. Shrugbit holds no balance and moves no money: the discount is the seller's, at the seller's.
 */
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { sha512 } from '@noble/hashes/sha2.js';
import { ensureHome, writePrivate } from '../home.js';
import { readLines, readTextIfExists } from '../secure/vault-fs.js';
import { L, proveAtLeast, publicFor, scalarToHex, sign, verifySignature, type Signature } from '../market/zk.js';
import { demoIssuerKeys } from '../verify/holder.js';
import { appendChained } from '../sentinel/chain.js';
import { sentinelPaths } from '../sentinel/state.js';
import { ringSignPaused } from './ring.js';
import { blind, unblind, verifyBlindSig, type RsaPublic } from './blind.js';
import { guardEgress, refuseChest } from '../chest/chest.js';
import {
  CELL_RE, SLOTS, bandFor, cellId, cellsFor, couponCode, couponMessage, interestContext, interestMessage, isoWeek, regionSlug, rewardCovers,
  rewardWorth, sha256, signalMessage, slotContext, type Coupon, type Offer, type OfferReward, type Wish,
} from './protocol.js';
import { LEGACY, kindLabel, labelFor } from './taxonomy.js';
import { judgeOffer, type Fit } from './fit.js';

/** Below this many verified people in your ring, a signal would not hide you: nothing is sent. */
export const MIN_RING = 8;

/**
 * Until the person sets the switch, rewards for switched-on wishes are claimed automatically. A claim goes only to the board
 * the person already sends that wish's signal to, and carries only what proves the signal qualifies (its claim secret) and a
 * blinded number; claiming when the signal goes out, not when buying, also keeps the claim's time apart from the code's use.
 * The reasons and the other side are in docs/REWARDS.md; the owner may choose otherwise.
 */
export const AUTO_CLAIM_DEFAULT = true;

/** A reward code kept here: the code itself (a Coupon), where it came from (never sent with it), and when it was handed out. */
interface StoredReward extends Coupon { board: string; reward: string; offerId: string; wishId: string; week: string; claimed: string; checkout?: string; shown?: string }
/** A claim saved before it is sent: if its answer is lost, exactly this claim (the same blinded number) is sent again. */
interface PendingClaim extends Omit<Coupon, 'sig'> { board: string; week: string; slot: number; wishId: string; reward: string; offerId: string; key: RsaPublic; r: string; blinded: string; checkout?: string; at: string }

interface Store {
  v: 1;
  master: string;
  wishes: Wish[];
  boards: Record<string, { publicKey: string; ringId: string; address?: string }>;
  /** `claimedFor`: the reward this signal's one claim went to ("elsewhere" when the board said it was claimed already). */
  signals: Array<{ board: string; wishId: string; week: string; slot: number; cell: string; claimSecret: string; claimedFor?: string }>;
  interests: Array<{ board: string; offerId: string; pseudonym: string; wishId: string; seller?: string }>;
  /** Discount codes sellers signed for your signals (2026-10-28). Each works once, at that seller's own checkout. */
  rewards?: StoredReward[];
  pendingClaims?: PendingClaim[];
  /** The person's switch "Claim rewards for my switched-on wishes automatically"; absent means AUTO_CLAIM_DEFAULT. */
  autoClaim?: boolean;
}

const file = (root?: string) => path.join(ensureHome(root).root, 'demand.json');

/** A wish saved before the shared list: its fixed item type becomes a label, its words stay its words. */
function upgrade(w: Wish): Wish {
  if (w.cat) return w;
  const [cat, kind] = LEGACY[w.category ?? 'other'] ?? ['other', 'other'];
  const words = w.item ?? '';
  return { ...w, cat, kind, label: kindLabel(cat, kind), exact: kind !== 'other', what: words, details: '', budget: w.maxPrice, tolerance: 0, minPrice: w.maxPrice };
}

/**
 * An offer as an older board sends it: before the shared list (a fixed item type), or before sellers' pages (no url). A
 * reward that is not exactly the shape a reward has is dropped: a board's words never reach the page or the signer unchecked.
 */
export function upgradeOffer(o: Offer): Offer {
  const [cat, kind] = o.cat ? [o.cat, o.kind] : (LEGACY[o.category ?? 'other'] ?? ['other', 'other']);
  const { reward, ...rest } = o;
  return { ...rest, cat, kind, url: webLink(o.url), ...(rewardShape(reward) ? { reward } : {}) };
}

/** A seller's page: a web address or nothing. A board's javascript: or data: link never reaches the Buy at seller button. */
const webLink = (u: unknown) => (typeof u === 'string' && u.length <= 500 && /^https?:\/\//i.test(u) ? u : '');

/** The two demo shops' addresses (src/demo/store.ts), the only plain http a checkout link may use (SHRUGBIT_DEMO_CHECKOUTS: others, for tests). */
const demoCheckouts = () => new Set(['127.0.0.1:3470', '127.0.0.1:3471', ...(process.env.SHRUGBIT_DEMO_CHECKOUTS ?? '').split(',').filter(Boolean)]);
/**
 * A checkout link is shown as "Open <seller>'s checkout", so it says nothing but where that is. https, or a demo shop on this
 * computer; no false name before an @; and no query or fragment, where a board could write a tag per person (2026-10-30, red team).
 */
function checkoutLink(x: unknown): boolean {
  if (typeof x !== 'string' || x.length > 300) return false;
  try {
    const u = new URL(x);
    if (u.username || u.password || u.search || u.hash) return false;
    return u.protocol === 'https:' || (u.protocol === 'http:' && demoCheckouts().has(u.host));
  } catch { return false; }
}

/** A seller's public key divisible by a small prime lets the blinding show which primes divide a code's hash, enough to tell codes apart (2026-10-30, red team: 127 of 200). */
const SMALL_PRIMES = (() => { const out: bigint[] = []; const sieve = new Uint8Array(65_536); for (let i = 2; i < 65_536; i++) { if (sieve[i]) continue; out.push(BigInt(i)); for (let j = i * i; j < 65_536; j += i) sieve[j] = 1; } return out; })();
const keyChecked = new Map<string, boolean>();
function noSmallFactors(nHex: string): boolean {
  const known = keyChecked.get(nHex);
  if (known !== undefined) return known;
  const n = BigInt(`0x${nHex}`);
  const ok = SMALL_PRIMES.every(p => n % p !== 0n);
  if (keyChecked.size >= 1000) keyChecked.clear();
  keyChecked.set(nHex, ok);
  return ok;
}

/** At most this many offers from one answer, and only ones shaped like an offer: a board's answer never stalls this process or reaches a page unchecked. */
const MAX_OFFERS = 500;
function offersFrom(list: unknown): Offer[] {
  if (!Array.isArray(list)) throw new Error('the board did not send a list of offers');
  const text = (x: unknown, max: number) => typeof x === 'string' && x.length <= max;
  const ok = (o: Offer) => !!o && typeof o === 'object' && text(o.id, 60) && !!o.id && text(o.seller, 60) && !!o.seller && text(o.item, 120) && text(o.region, 60)
    && Number.isInteger(o.price) && o.price > 0 && o.price <= 1_000_000 && (o.details === undefined || text(o.details, 500)) && (text(o.cat, 60) || text(o.category, 60));
  return (list as Offer[]).slice(0, MAX_OFFERS).filter(ok).map(upgradeOffer);
}

function rewardShape(r: unknown): r is OfferReward {
  const x = r as OfferReward | undefined;
  const whole = (n: unknown, max: number) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= max;
  return !!x && typeof x === 'object' && typeof x.id === 'string' && /^rw_[0-9a-f]{1,40}$/.test(x.id) && (x.kind === 'amount' || x.kind === 'percent')
    // The same terms a board's own check holds to: "$1,000 off" with a $1 cap, or 5000% off, is no reward.
    && whole(x.value, x.kind === 'amount' ? 1000 : 90) && x.value > 0 && whole(x.cap, 1000) && x.cap > 0 && (x.kind === 'percent' || x.cap === x.value)
    // Exactly the end of a UTC day: anything else in a code's terms could differ per person, and tie the code to its claim.
    && typeof x.expires === 'string' && /^\d{4}-\d{2}-\d{2}T23:59:59\.999Z$/.test(x.expires) && !Number.isNaN(Date.parse(x.expires))
    && Array.isArray(x.cells) && x.cells.length <= 20 && x.cells.every(c => typeof c === 'string' && c.length <= 120) && typeof x.from === 'string' && /^\d{4}-W\d{2}$/.test(x.from)
    // A key of 2048 bits or more with the usual exponent: a weaker one would let anyone make codes, so none is claimed with it.
    && whole(x.limit, 100_000) && whole(x.claimed, 10_000_000) && !!x.key && typeof x.key.n === 'string' && /^[1-9a-f][0-9a-f]{511,1099}$/.test(x.key.n) && x.key.e === '10001' && noSmallFactors(x.key.n)
    && (x.checkout === undefined || checkoutLink(x.checkout));
}

/**
 * Only a missing file starts fresh. Until 2026-10-30 a damaged one read as a new person: the switch the person turned off came
 * back on, and the next save destroyed their codes and secrets.
 */
function load(root?: string): Store {
  const raw = readTextIfExists(file(root));
  if (raw === null) return { v: 1, master: randomBytes(32).toString('hex'), wishes: [], boards: {}, signals: [], interests: [] };
  let j: (Store & { coupons?: unknown; receipts?: unknown }) | null = null;
  try { j = JSON.parse(raw); } catch { /* below */ }
  if (j?.v !== 1 || !Array.isArray(j.wishes)) throw new Error('The wishlist file cannot be read, so nothing was changed or sent. Restore it from a backup.');
  // A file from before 2026-10-27 also held coupons and receipts (simulated money): read past, never used, dropped on the next save.
  const { coupons: _c, receipts: _r, ...kept } = j; void _c; void _r;
  return { ...kept, wishes: kept.wishes.map(upgrade), interests: kept.interests ?? [] };
}
const save = (root: string | undefined, s: Store) => writePrivate(file(root), JSON.stringify(s));

/** A scalar derived from your secret for one purpose: one key per board, one name per seller. */
function derive(master: string, ...parts: string[]): string {
  const h = sha512(new TextEncoder().encode(['SHRUGBIT-demand-v1', master, ...parts].join('\u0000')));
  let x = 0n;
  for (let i = h.length - 1; i >= 0; i--) x = (x << 8n) | BigInt(h[i]);
  x %= L;
  return scalarToHex(x === 0n ? 1n : x);
}

/** What a board lists: each ring's keys, and an issuer's word for each. */
type RingsReply = Array<{ id: string; keys: string[]; vouched?: Record<string, Signature> }>;

/** The board answered, and said no: a refusal, as opposed to no answer at all. */
class BoardRefused extends Error {}

/** The most one answer from a board may be. */
const MAX_REPLY = 4 * 1024 * 1024;
async function readCapped(r: Response): Promise<string> {
  const reader = r.body?.getReader();
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_REPLY) { await reader.cancel().catch(() => undefined); throw new Error('the board sent more than an answer can be'); }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf8');
}

async function call<T>(board: string, p: string, body?: unknown, root?: string): Promise<T> {
  // Nothing from the Iron Chest ever goes to a board, whatever the request (the wish's words never leave anyway).
  if (body !== undefined) guardEgress(body, `demand ${p}`, root);
  // A read says who is asking and when, so it is on the record too (the page promises the log has everything), and written first.
  else logEgress(root, { board, what: 'read from board', path: p });
  // Never a redirect: what a person sends to their board goes nowhere else, and the log says only the board (2026-10-30, red team).
  const r = await fetch(`${board}${p}`, body === undefined ? { redirect: 'error', signal: AbortSignal.timeout(20_000) } : { redirect: 'error', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  const j = JSON.parse(await readCapped(r)) as T & { error?: string };
  if (!r.ok) throw new BoardRefused(j.error ?? `the board answered ${r.status}`);
  return j;
}

const logEgress = (root: string | undefined, data: Record<string, unknown>) => appendChained(sentinelPaths(root).egress, 'demand', data);

export function listWishes(root?: string): Wish[] { return load(root).wishes; }

export interface WishInput { category: string; kind: string; details?: string; budget: number; tolerance?: number; region: string; weeks: number; share?: boolean }

const clean = (t: unknown, max: number) => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** A wish from what the person typed: checked, labelled, its budget turned into a range. Nothing is saved or sent. */
function shape(input: WishInput, root?: string): Omit<Wish, 'id' | 'created' | 'share'> {
  const category = clean(input.category, 60);
  const kind = clean(input.kind, 80);
  const details = typeof input.details === 'string' ? input.details.replace(/[ \t]+/g, ' ').trim().slice(0, 500) : '';
  const tolerance = input.tolerance ?? 0;
  if (!category && !kind) throw new Error('say what you are looking for');
  // Up to $500,000: with 50% flexibility the top stays under what the anonymous budget proof can express (20 bits).
  if (!Number.isInteger(input.budget) || input.budget < 1 || input.budget > 500_000) throw new Error('a budget in whole dollars, up to $500,000');
  if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 50) throw new Error('flexibility of 0 to 50 percent');
  if (!regionSlug(input.region)) throw new Error('a city');
  if (!Number.isInteger(input.weeks) || input.weeks < 1 || input.weeks > 12) throw new Error('1 to 12 weeks');
  // Iron Chest items never go into a wish, not even the parts that stay on this computer.
  refuseChest(`${category} ${kind} ${details} ${input.region}`, 'This wish', root);
  const l = labelFor(category, kind);
  const minPrice = Math.max(1, Math.round(input.budget * (1 - tolerance / 100)));
  const maxPrice = Math.max(minPrice, Math.round(input.budget * (1 + tolerance / 100)));
  // "Computer chair · Furniture": the person's words, first letter up, the category after.
  const cap = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);
  const what = [cap(kind), category && category.toLowerCase() !== kind.toLowerCase() ? cap(category) : ''].filter(Boolean).join(' · ') || l.label;
  return { cat: l.cat, kind: l.kind, label: l.label, exact: l.exact, what, details, budget: input.budget, tolerance, minPrice, maxPrice, region: clean(input.region, 40), weeks: input.weeks };
}

/**
 * What would leave this computer for this wish, and what would not: the live preview under the form. Nothing is saved.
 * The label and the band are exactly what a switched-on wish sends.
 */
export function previewWish(input: WishInput, root?: string) {
  const w = shape(input, root);
  const band = bandFor(w.maxPrice);
  const kindShown = w.exact ? w.label : `${w.label.split(' › ')[0]} (just the category: "${w.what}" is not on the shared list)`;
  return {
    label: w.label, exact: w.exact, band, minPrice: w.minPrice, maxPrice: w.maxPrice,
    sellersSee: `${kindShown} · ${w.region} · up to $${band.toLocaleString('en-US')} · this week`,
    staysHere: [`your words ("${w.what}")`, ...(w.details ? ['your details'] : []), `your exact budget ($${w.minPrice.toLocaleString('en-US')} to $${w.maxPrice.toLocaleString('en-US')}; sellers see only a wide price band)`, 'who you are'],
  };
}

export function addWish(input: WishInput, root?: string): Wish {
  const shaped = shape(input, root);
  const s = load(root);
  const w: Wish = { id: `w_${randomBytes(5).toString('hex')}`, ...shaped, share: input.share === true, created: new Date().toISOString() };
  s.wishes.push(w);
  save(root, s);
  return w;
}

export function setWishShare(id: string, share: boolean, root?: string): Wish {
  const s = load(root);
  const w = s.wishes.find(x => x.id === id);
  if (!w) throw new Error('no such wish');
  w.share = share;
  save(root, s);
  return w;
}

export function deleteWish(id: string, root?: string): boolean {
  const s = load(root);
  const n = s.wishes.length;
  s.wishes = s.wishes.filter(w => w.id !== id);
  if (s.pendingClaims) { s.pendingClaims = s.pendingClaims.filter(p => p.wishId !== id); if (!s.pendingClaims.length) delete s.pendingClaims; }
  save(root, s);
  return s.wishes.length < n;
}

const active = (w: Wish, now = Date.now()) => now < new Date(w.created).getTime() + w.weeks * 7 * 86_400_000;

/**
 * One network operation at a time per vault, and every change saved from a fresh read the moment the board
 * accepts it: two overlapping clicks can neither pick the same slot, claim twice, nor overwrite each other
 * (or a wish added meanwhile) with a stale copy.
 */
const queues = new Map<string, Promise<unknown>>();
function exclusive<T>(root: string | undefined, fn: () => Promise<T>): Promise<T> {
  const key = file(root);
  const run = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
  queues.set(key, run.catch(() => undefined));
  return run;
}
function mutate(root: string | undefined, fn: (s: Store) => void): Store {
  const s = load(root);
  fn(s);
  save(root, s);
  return s;
}

/**
 * A request that carries something about you. It is logged whether the board accepts it or not, because it
 * left this computer either way.
 */
async function logged<T>(root: string | undefined, entry: () => Record<string, unknown>, send: () => Promise<T>): Promise<T> {
  // Written first: what cannot be logged is not sent (2026-10-30, red team: with the log unwritable a claim still went out).
  logEgress(root, entry());
  try {
    return await send();
  } catch (e) {
    logEgress(root, { ...entry(), refused: (e as Error).message.slice(0, 160) });
    throw e;
  }
}

/** True once a wish is switched on. Until then Shrugbit does not contact a board at all. */
export function boardContactAllowed(root?: string): boolean {
  try { return load(root).wishes.some(w => w.share && active(w)); } catch { return false; }
}

/** A signal's secret goes only to the address the signal went to, whatever another address says about itself (2026-10-30, red team). */
function checkAddress(s: Store, boardId: string, address: string): void {
  const known = s.boards[boardId]?.address ?? boardId;
  if (!sameBoard(known, address)) throw new Error('This address says it is a board you used at another address, so nothing was sent.');
}

async function ensureRegistered(board: string, root?: string): Promise<{ id: string; publicKey: string; secret: string }> {
  const s = load(root);
  const info = await call<{ board: string }>(board, '/info', undefined, root);
  const secret = derive(s.master, 'board', info.board);
  const publicKey = publicFor(secret);
  if (!s.boards[info.board]) {
    // Do not even join a board too small to hide you: joining sends your key and proof you are a verified person.
    const rings = checkedRings(await call<RingsReply>(board, '/rings', undefined, root), info.board);
    const people = rings.reduce((n, r) => n + r.keys.length, 0);
    if (people + 1 < MIN_RING) throw new Error(`only ${people} verified people on this board yet; ${MIN_RING} are needed to hide you among them, so nothing was sent`);
    // DEMO: a simulated phone company vouches that this key belongs to one real person.
    const telco = demoIssuerKeys('telco');
    const r = await logged(root, () => ({ board: info.board, what: 'joined board' }),
      () => call<{ ringId: string }>(board, '/register', { publicKey, attestation: sign(telco.secret, ['demand-register', info.board, publicKey]) }, root));
    mutate(root, x => { x.boards[info.board] = { publicKey, ringId: r.ringId, address: board }; });
  } else checkAddress(s, info.board, board);
  return { id: info.board, publicKey, secret };
}

/**
 * A ring is the people a signal hides among, so it is checked here, not taken on the board's word (2026-10-30, red team: seven
 * made-up keys around one real person were signed and logged as 8 people; and a ring in an order of the board's own for each
 * person tags the signature). Only keys an issuer vouched for count, every key in the ring must be one, and the order is fixed.
 */
const vouched = new Set<string>();
function checkedRings(reply: RingsReply, boardId: string): Array<{ id: string; keys: string[] }> {
  if (!Array.isArray(reply)) return [];
  const issuer = demoIssuerKeys('telco').public;
  return reply.filter(r => r && typeof r.id === 'string' && Array.isArray(r.keys) && r.keys.every(k => {
    if (typeof k !== 'string') return false;
    const seen = `${boardId}\u0000${k}`;
    if (vouched.has(seen)) return true;
    const a = r.vouched?.[k];
    const ok = !!a && verifySignature(issuer, ['demand-register', boardId, k], a);
    if (ok) vouched.add(seen);
    return ok;
  })).map(r => ({ id: r.id, keys: [...r.keys].sort() }));
}

async function myRing(board: string, boardId: string, publicKey: string, root?: string) {
  const rings = checkedRings(await call<RingsReply>(board, '/rings', undefined, root), boardId);
  const ring = rings.find(r => r.keys.includes(publicKey));
  if (!ring) throw new Error('not registered on this board, or the people it lists could not be checked, so nothing was sent');
  if (ring.keys.length < MIN_RING) throw new Error(`only ${ring.keys.length} verified people on this board yet; ${MIN_RING} are needed to hide you among them, so nothing was sent`);
  return ring;
}

/** Send this week's signal for every wish you switched on (at most SLOTS a week). */
export function publish(board: string, root?: string): Promise<{ sent: number; skipped: string[] }> {
  return exclusive(root, async () => {
    const skipped: string[] = [];
    let sent = 0;
    if (!boardContactAllowed(root)) return { sent, skipped };
    const me = await ensureRegistered(board, root);
    const week = isoWeek();
    for (const w of load(root).wishes.filter(x => x.share && active(x))) {
      const s = load(root);
      if (s.signals.some(x => x.board === me.id && x.wishId === w.id && x.week === week)) continue;
      const used = new Set(s.signals.filter(x => x.board === me.id && x.week === week).map(x => x.slot));
      const slot = [...Array(SLOTS).keys()].find(k => !used.has(k));
      // `what` is the wish's own words (`item` was its name before the shared list, kept only on old wishes).
      if (slot === undefined) { skipped.push(`${w.what || w.item || w.label}: ${SLOTS} signals a week is the limit`); continue; }
      const ring = await myRing(board, me.id, me.publicKey, root);
      const cell = cellId(cellsFor(w)[0]);
      const claimSecret = randomBytes(32).toString('hex');
      // With pauses, so a ring of 64 does not hold every app's request back while it is signed (round 33, 2026-11-05).
      const sig = await ringSignPaused(signalMessage(me.id, cell, sha256(claimSecret), ring.id), ring.keys, ring.keys.indexOf(me.publicKey), me.secret, slotContext(me.id, week, slot));
      await logged(root, () => ({ board: me.id, what: 'demand signal', cell, anonymitySet: ring.keys.length }),
        () => call(board, '/signal', { cell, claimHash: sha256(claimSecret), ringId: ring.id, week, slot, sig }, root));
      mutate(root, x => { x.signals.push({ board: me.id, wishId: w.id, week, slot, cell, claimSecret }); });
      sent++;
    }
    return { sent, skipped };
  });
}

/**
 * Where a match's reward stands for you: `yours` (its code is under Rewards for your signals), `waiting` (claimed, answer not
 * in yet), `claimable` (one of your signals qualifies and has not claimed anything), `taken` (your signals that qualify each
 * claimed another reward: one per signal), `none` (no signal of yours qualifies), `full` or `ended`.
 */
export type RewardState = 'yours' | 'waiting' | 'claimable' | 'taken' | 'none' | 'full' | 'ended';
export interface Match { offer: Offer; wish: Wish; fit: Fit; price: 'within' | 'under'; interested: boolean; reward?: RewardState }

/** Does this offer answer this wish? Same label (any kind in the category when the wish has only a category), same city, in budget. */
function answers(w: Wish, o: Offer): boolean {
  return o.cat === w.cat && (!w.exact || o.kind === w.kind) && regionSlug(w.region) === o.region && o.price <= w.maxPrice;
}

/**
 * Offers that fit a wish, matched here against your details and budget: the board never learns which offers fit you,
 * and your details never leave. Offers that break a deal-breaker are returned too (verdict "no"), so the page can say
 * how many were left out and why.
 */
export async function matches(board: string, root?: string, fetched?: Offer[]): Promise<Match[]> {
  if (!boardContactAllowed(root)) return [];
  const offers = fetched ?? offersFrom(await call<unknown>(board, '/offers', undefined, root));
  const s = load(root);
  const out: Match[] = [];
  for (const o of offers) {
    const candidates = s.wishes.filter(x => active(x) && answers(x, o));
    if (!candidates.length) continue;
    // The wish this offer fits best, if it answers more than one.
    const judged = candidates.map(w => ({ w, fit: judgeOffer(w.details, `${o.item}. ${o.details ?? ''}`) }))
      .sort((a, b) => rank(a.fit) - rank(b.fit) || b.fit.met.length - a.fit.met.length);
    const { w, fit } = judged[0];
    out.push({ offer: o, wish: w, fit, price: o.price < w.minPrice ? 'under' : 'within', interested: s.interests.some(i => i.offerId === o.id), ...(o.reward ? { reward: rewardState(s, board, o.reward) } : {}) });
  }
  return out.sort((a, b) => rank(a.fit) - rank(b.fit) || b.fit.met.length - a.fit.met.length || a.offer.price - b.offer.price);
}
const rank = (f: Fit) => (f.verdict === 'fits' ? 0 : f.verdict === 'check' ? 1 : 2);

/** "I'm interested", anonymously: a verified person whose budget covers the price, under a name only this seller sees. */
export function interest(board: string, offerId: string, root?: string): Promise<{ interested: number | null }> {
  return exclusive(root, async () => {
    if (load(root).interests.some(x => x.offerId === offerId)) throw new Error('you already said you are interested in this offer');
    const m = (await matches(board, root)).find(x => x.offer.id === offerId);
    if (!m) throw new Error('that offer does not fit any of your switched-on wishes');
    const me = await ensureRegistered(board, root);
    const pSecret = derive(load(root).master, 'pseudonym', me.id, m.offer.seller);
    const pseudonym = publicFor(pSecret);
    const ring = await myRing(board, me.id, me.publicKey, root);
    // Signed before anything is logged or sent, with pauses, as a signal is (round 33, 2026-11-05).
    const sig = await ringSignPaused(interestMessage(me.id, offerId, pseudonym), ring.keys, ring.keys.indexOf(me.publicKey), me.secret, interestContext(me.id, offerId));
    const r = await logged(root, () => ({ board: me.id, what: 'anonymous interest', offerId, seller: m.offer.seller, revealed: `budget covers $${m.offer.price}` }),
      () => call<{ interested: number | null }>(board, '/interest', {
        offerId, pseudonym, pop: sign(pSecret, interestMessage(me.id, offerId, pseudonym)),
        budget: proveAtLeast(m.wish.maxPrice, m.offer.price, 20, [me.id, offerId, pseudonym]),
        ringId: ring.id, sig,
      }, root));
    mutate(root, x => { x.interests.push({ board: me.id, offerId, pseudonym, wishId: m.wish.id, seller: m.offer.seller }); });
    return r;
  });
}

/** The offers on a board, as the board lists them: for the Wishlist page's one fetch, shared by auto-claim and the matching. */
export async function fetchOffers(board: string, root?: string): Promise<Offer[]> {
  if (!boardContactAllowed(root)) return [];
  return offersFrom(await call<unknown>(board, '/offers', undefined, root));
}

/* ---------- Rewards for a signal (2026-10-28) ---------- */

type Signal = Store['signals'][number];
const signalKey = (x: { board: string; week: string; slot: number }) => `${x.board}|${x.week}|${x.slot}`;
const sameBoard = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
/** "Furniture › Office chairs, oakland, week 2026-W44": a signal as the egress log names it. */
function cellWords(cell: string): string {
  const m = CELL_RE.exec(cell);
  return m ? `${kindLabel(m[1], m[2])}, ${m[3]}, week ${m[5]}` : 'a signal';
}

export function autoClaimOn(root?: string): boolean { try { return load(root).autoClaim ?? AUTO_CLAIM_DEFAULT; } catch { return false; } }
export function setAutoClaim(on: boolean, root?: string): boolean { mutate(root, s => { s.autoClaim = on; }); return on; }

/** Signals of yours that have claimed nothing and are not waiting for an answer, on this board. */
function openSignals(s: Store, board: string): Signal[] {
  const waiting = new Set((s.pendingClaims ?? []).map(signalKey));
  return s.signals.filter(x => sameBoard(x.board, board) && !x.claimedFor && !waiting.has(signalKey(x)));
}

function rewardState(s: Store, board: string, r: OfferReward, now = Date.now()): RewardState {
  if ((s.rewards ?? []).some(c => c.reward === r.id)) return 'yours';
  if ((s.pendingClaims ?? []).some(p => p.reward === r.id)) return 'waiting';
  if (now > Date.parse(r.expires)) return 'ended';
  if (r.claimed >= r.limit) return 'full';
  const covered = s.signals.filter(x => sameBoard(x.board, board) && rewardCovers(r, x.cell));
  if (!covered.length) return 'none';
  return openSignals(s, board).some(x => rewardCovers(r, x.cell)) ? 'claimable' : 'taken';
}

/**
 * Automatic claims take only a reward many people can hold: a reward for one person, under terms of its own, ties the code to
 * the claim at the checkout (2026-10-30, red team: 5 of 5 joined). The person can still claim any reward by a click.
 */
export const AUTO_MIN_LIMIT = 20;

/**
 * The rewards a signal could claim automatically, best first: rewards you do not hold yet, then sellers offering what the signal
 * itself says (its label, city and price band, which the board already has), then the most off. Only what is public decides. Until
 * 2026-10-30 a seller's fit to the wish's exact budget and details decided first, so the reward a signal claimed told the board a
 * budget inside its band, and a deal-breaker ("no polyester"), which never leave (red team).
 */
function rewardsFor(s: Store, sig: Signal, offers: Offer[], now = Date.now()): Offer[] {
  const held = new Set((s.rewards ?? []).map(c => c.reward));
  const m = CELL_RE.exec(sig.cell);
  const inCell = new Set(m ? offers.filter(o => o.cat === m[1] && o.kind === m[2] && o.region === m[3] && o.price <= Number(m[4])).map(o => o.seller) : []);
  return offers.filter(o => !!o.reward && rewardCovers(o.reward, sig.cell) && now <= Date.parse(o.reward.expires) && o.reward.claimed < o.reward.limit && o.reward.limit >= AUTO_MIN_LIMIT)
    .map(o => ({ o, held: held.has(o.reward!.id) ? 1 : 0, sells: inCell.has(o.seller) ? 0 : 1, worth: rewardWorth(o.reward!, o.price) }))
    .sort((a, b) => a.held - b.held || a.sells - b.sells || b.worth - a.worth || a.o.reward!.id.localeCompare(b.o.reward!.id))
    .map(x => x.o);
}

/** Saved claims only for wishes switched on now: a wish switched off or deleted sends nothing more (2026-10-30, red team). */
function livePending(s: Store): PendingClaim[] {
  return (s.pendingClaims ?? []).filter(p => s.wishes.some(w => w.id === p.wishId && w.share && active(w)));
}

/** Send a saved claim and keep what comes back. A refusal ends the claim; no answer keeps it to be sent again. */
async function settle(board: string, p: PendingClaim, root?: string): Promise<StoredReward | null> {
  const sig = load(root).signals.find(x => signalKey(x) === signalKey(p));
  const drop = (x: Store) => { const left = (x.pendingClaims ?? []).filter(y => y.serial !== p.serial); if (left.length) x.pendingClaims = left; else delete x.pendingClaims; };
  if (!sig) { mutate(root, drop); return null; }
  let res: { signed: string };
  try {
    res = await logged(root, () => ({ board: p.board, what: 'reward claim', seller: p.seller, offerId: p.offerId, revealed: `to the demand board: which of your signals qualifies (${cellWords(sig.cell)}), and a blinded number for the seller to sign` }),
      () => call<{ signed: string }>(board, '/rewards/claim', { reward: p.reward, claimSecret: sig.claimSecret, blinded: p.blinded }, root));
  } catch (e) {
    if (e instanceof BoardRefused) {
      mutate(root, x => {
        drop(x);
        // This signal's one claim was used already (by another copy of this vault, say): it is never tried again.
        if (/already claimed/.test(e.message)) { const t = x.signals.find(y => signalKey(y) === signalKey(p)); if (t) t.claimedFor ??= 'elsewhere'; }
      });
    }
    throw e;
  }
  const coupon: Coupon = { seller: p.seller, kind: p.kind, value: p.value, cap: p.cap, expires: p.expires, serial: p.serial, sig: '' };
  // The seller signed a number it could not read; taking the blinding off gives its signature on the code itself, checked here
  // with the key every claimer of this reward was shown. A code that does not check out is worth nothing and is not kept.
  try { coupon.sig = unblind(typeof res?.signed === 'string' && /^[0-9a-f]{1,1100}$/.test(res.signed) ? res.signed : '0', p.r, p.key); } catch { coupon.sig = ''; }
  const good = !!coupon.sig && verifyBlindSig(couponMessage(coupon), coupon.sig, p.key);
  const kept: StoredReward = { ...coupon, board: p.board, reward: p.reward, offerId: p.offerId, wishId: p.wishId, week: p.week, claimed: new Date().toISOString(), ...(p.checkout ? { checkout: p.checkout } : {}) };
  mutate(root, x => {
    drop(x);
    const t = x.signals.find(y => signalKey(y) === signalKey(p));
    if (t) t.claimedFor = p.reward;
    if (good) (x.rewards ??= []).push(kept);
  });
  return good ? kept : null;
}

/** Claims whose answer never came, for this board, sent again first. A board that does not answer stops the round. */
async function settlePending(board: string, boardId: string, root?: string, most = Infinity): Promise<StoredReward[]> {
  const out: StoredReward[] = [];
  for (const p of livePending(load(root)).filter(x => x.board === boardId).slice(0, most)) {
    try { const c = await settle(board, p, root); if (c) out.push(c); } catch (e) { if (!(e instanceof BoardRefused)) throw e; }
  }
  return out;
}

/** Claim `offer`'s reward with `sig`: a fresh code, blinded, saved as a pending claim before it is sent, then settled. */
async function claimOne(board: string, boardId: string, sig: Signal, offer: Offer, root?: string): Promise<StoredReward | null> {
  const r = offer.reward!;
  const c = { seller: offer.seller, kind: r.kind, value: r.value, cap: r.cap, expires: r.expires, serial: randomBytes(16).toString('hex') };
  const b = blind(couponMessage(c), r.key);
  const p: PendingClaim = { ...c, board: boardId, week: sig.week, slot: sig.slot, wishId: sig.wishId, reward: r.id, offerId: offer.id, key: r.key, r: b.r, blinded: b.blinded, ...(r.checkout ? { checkout: r.checkout } : {}), at: new Date().toISOString() };
  mutate(root, x => { (x.pendingClaims ??= []).push(p); });
  return settle(board, p, root);
}

const summary = (c: StoredReward) => ({ seller: c.seller, kind: c.kind, value: c.value, cap: c.cap, expires: c.expires });

/**
 * One automatic round: the best reward for ONE switched-on wish's signal that has claimed none, if the person's switch is on.
 * One claim a round, and rounds come at random times (the server's timer), never when a page opens: claims of unlinkable signals
 * sent as one burst down one connection are joined by the board, and a page load lets a seller's site pick the moment a claim
 * leaves (2026-10-30, red team). Nothing is sent when there is nothing to claim. `offers`: the board's list when just fetched.
 */
export function autoClaim(board: string, root?: string, offers?: Offer[]): Promise<{ claimed: number; codes: Array<ReturnType<typeof summary>> }> {
  return exclusive(root, async () => {
    const got: StoredReward[] = [];
    const done = () => ({ claimed: got.length, codes: got.map(summary) });
    const s0 = load(root);
    if (!(s0.autoClaim ?? AUTO_CLAIM_DEFAULT) || !boardContactAllowed(root)) return done();
    const on = (s: Store) => (x: Signal) => s.wishes.some(w => w.id === x.wishId && w.share && active(w));
    const pending = livePending(s0).length > 0;
    const open0 = openSignals(s0, board).filter(on(s0));
    if (!open0.length && !pending) return done();
    // The offers (fetched once) say whether any reward qualifies: when none does, nothing else is sent.
    const list = (offers ?? offersFrom(await call<unknown>(board, '/offers', undefined, root))).filter(o => o.reward);
    if (!pending && !open0.some(sig => rewardsFor(s0, sig, list).length)) return done();
    const info = await call<{ board: string }>(board, '/info', undefined, root);
    checkAddress(load(root), info.board, board);
    // A saved claim first, and that is this round's one.
    if (pending) { got.push(...await settlePending(board, info.board, root, 1)); return done(); }
    const s = load(root);
    for (const sig of openSignals(s, info.board).filter(on(s))) {
      const best = rewardsFor(load(root), sig, list).slice(0, 3);
      if (!best.length) continue;
      // The best reward first; one that says no (all claimed, ended) lets the next one try, up to three.
      for (const o of best) {
        try {
          const c = await claimOne(board, info.board, sig, o, root);
          o.reward!.claimed++;
          if (c) got.push(c);
          break;
        } catch (e) {
          if (!(e instanceof BoardRefused)) throw e; // no answer: stop here; the saved claim is sent again next time
          if (/already claimed/.test(e.message)) break; // this signal's one claim is used
        }
      }
      break;
    }
    return done();
  });
}

/** Claim this offer's reward now, with one of your signals that qualifies and has claimed nothing (the person's click). */
export function claimReward(board: string, offerId: string, root?: string): Promise<ReturnType<typeof summary>> {
  return exclusive(root, async () => {
    if (!boardContactAllowed(root)) throw new Error('switch a wish on first: until then Shrugbit does not contact the board');
    const info = await call<{ board: string }>(board, '/info', undefined, root);
    checkAddress(load(root), info.board, board);
    await settlePending(board, info.board, root);
    const offer = offersFrom(await call<unknown>(board, '/offers', undefined, root)).find(o => o.id === offerId);
    const r = offer?.reward;
    if (!offer || !r) throw new Error('that offer has no reward');
    const s = load(root);
    const mine = (s.rewards ?? []).find(c => c.reward === r.id);
    if (mine) throw new Error(`you already have this reward: its code is under Rewards for your signals`);
    if (Date.now() > Date.parse(r.expires)) throw new Error('this reward has ended');
    const covered = openSignals(s, info.board).filter(x => rewardCovers(r, x.cell));
    if (!covered.length) {
      throw new Error(s.signals.some(x => sameBoard(x.board, info.board) && rewardCovers(r, x.cell))
        ? 'each of your signals for this already claimed a reward (one reward per signal)'
        : 'none of your signals is for what this reward pays for: switch on a wish for it first');
    }
    // A signal of a wish this offer answers first, then the newest.
    const answering = (x: Signal) => { const w = s.wishes.find(y => y.id === x.wishId); return w && answers(w, offer) ? 0 : 1; };
    const sig = [...covered].sort((a, b) => answering(a) - answering(b) || b.week.localeCompare(a.week))[0];
    const c = await claimOne(board, info.board, sig, offer, root);
    if (!c) throw new Error('the seller\'s signature did not check out, so no code was kept');
    return summary(c);
  });
}

/** "SBR1-…a7f3K": enough to tell codes apart on the page, not enough to use one. */
const masked = (code: string) => `${code.slice(0, 5)}…${code.slice(-6)}`;

/** The Wishlist page's "Rewards for your signals": every code (masked), what it is worth, until when, and totals by seller. */
export function rewardsView(root?: string, now = Date.now()) {
  const s = load(root);
  const rewards = (s.rewards ?? []).map(c => ({ serial: c.serial, seller: c.seller, kind: c.kind, value: c.value, cap: c.cap, expires: c.expires, checkout: c.checkout ?? null, masked: masked(couponCode(c)), shown: c.shown ?? null, ended: now > Date.parse(c.expires) }))
    .sort((a, b) => Number(a.ended) - Number(b.ended) || a.expires.localeCompare(b.expires));
  const by = new Map<string, { seller: string; codes: number; dollarsOff: number; percentages: Array<{ value: number; cap: number }>; upTo: number }>();
  for (const c of rewards.filter(x => !x.ended)) {
    const t = by.get(c.seller) ?? { seller: c.seller, codes: 0, dollarsOff: 0, percentages: [], upTo: 0 };
    t.codes++;
    if (c.kind === 'amount') t.dollarsOff += c.value; else t.percentages.push({ value: c.value, cap: c.cap });
    t.upTo += c.cap;
    by.set(c.seller, t);
  }
  return { autoClaim: s.autoClaim ?? AUTO_CLAIM_DEFAULT, rewards, bySeller: [...by.values()].sort((a, b) => b.upTo - a.upTo || a.seller.localeCompare(b.seller)), waiting: (s.pendingClaims ?? []).length };
}

/**
 * A code, whole, for the person to give the seller at its own checkout. This is where it leaves Shrugbit's keeping, so the first
 * time is written to the egress log (refused if the log cannot be written), with nothing about the signal that earned it.
 */
export function revealCode(serial: string, root?: string): { code: string; seller: string; checkout: string | null } {
  const c = (load(root).rewards ?? []).find(x => x.serial === serial);
  if (!c) throw new Error('no such code');
  if (!c.shown) {
    logEgress(root, { board: c.board, what: 'reward code for checkout', seller: c.seller, revealed: 'a one-time discount code, for you to give the seller at its own checkout (nothing about your signal is in it)' });
    mutate(root, x => { const y = (x.rewards ?? []).find(z => z.serial === serial); if (y) y.shown ??= new Date().toISOString(); });
  }
  return { code: couponCode(c), seller: c.seller, checkout: c.checkout ?? null };
}

/**
 * What went to a demand board since `since` (joining, signals, interest and reward claims, refused ones included) and how many
 * reward codes were handed out, from the egress log: for the line at the top of every page, which said "Nothing has left this
 * device today" right after a wish's signal or a claim went to the board (found 2026-10-28). A log that cannot be read throws.
 */
export function demandSentSince(root: string | undefined, since: number): { board: number; codes: number } {
  let board = 0;
  let codes = 0;
  for (const line of readLines(sentinelPaths(root).egress)) {
    let e: { type?: unknown; ts?: unknown; data?: { what?: unknown } };
    try { e = JSON.parse(line); } catch { continue; }
    if (e.type !== 'demand' || typeof e.ts !== 'string' || !(Date.parse(e.ts) >= since)) continue;
    // A refused send is written twice (before it left, and when refused); a read carries nothing about the person's wishes.
    const d = e.data as { what?: unknown; refused?: unknown } | undefined;
    if (d?.what === 'read from board' || d?.refused !== undefined) continue;
    if (d?.what === 'reward code for checkout') codes++; else board++;
  }
  return { board, codes };
}

/** What this computer has done this week, for the Wishlist page: signals sent of the weekly limit, and offers you showed interest in. */
export function activity(root?: string): { signalsThisWeek: number; slots: number; interests: number } {
  const s = load(root);
  return { signalsThisWeek: s.signals.filter(x => x.week === isoWeek()).length, slots: SLOTS, interests: s.interests.length };
}
