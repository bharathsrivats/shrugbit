/**
 * Your side of Verify: the wallet (credentials from issuers, values you state yourself, and a secret
 * from which each app gets its own pseudonym), the consent queue, the privacy budget, and the proofs,
 * built only when you allow a request. Everything is stored in the vault, encrypted when encryption is on.
 *
 * The privacy budget: each yes-or-no answer about a value reveals at most one bit, but many questions
 * with different thresholds can pin the value down. Shrugbit counts the distinct questions answered about
 * each fact across all apps in the last 30 days and refuses to go past a limit. For an Iron Chest amount every answer ever given
 * counts as well: a question that would narrow it too far is not proven, however long ago the others were (cutsMade, R5D-2).
 */
import path from 'node:path';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { appendChained, canonical, readChain, sha256, withFileLock } from '../sentinel/chain.js';
import { sentinelPaths } from '../sentinel/state.js';
import {
  L, attributeScalar, commit, hexToScalar, proveAtLeast, proveAtMost, proveOneOf, publicFor, randomScalar, scalarToHex, sign,
  type KeyPair,
} from '../market/zk.js';
import {
  ATTESTED, ATTR_LABEL, CHEST_BITS, RANGE_BITS, ageAtLeast, checkRequest, chestScalarName, chestText, credentialExpires, credentialMessage, describe, proofContext, requestHash, statementKey, validYmd,
  thanksProblem, type Attr, type Credential, type Presentation, type RequestBody, type Statement, type Thanks, type TrustedIssuer, type VerifyRequest, type VerifyResponse,
} from './protocol.js';
import { listChest, type ChestItem } from '../chest/chest.js';
import { needleFor } from '../chest/match.js';
import { checkLedger, priceOf, pricingState, writeReceipt, type ReceiptDecision } from '../demand/rewards-ledger.js';
import { floorCovers, quoteFor, type Quote } from '../demand/rewards-pricing.js';
import { agentRewardsOn } from '../demand/rewards-setting.js';

export const BUDGET_LIMIT = 4;
export const BUDGET_DAYS = 30;
const MAX_PENDING_PER_APP = 5;
/** Questions from websites waiting for you at once, across all sites. */
const MAX_PENDING_WEB = 20;
/** The most questions the wallet keeps, waiting or settled: beyond it the oldest settled ones are dropped (a waiting question is never dropped). */
export const MAX_PENDING_KEPT = 200;

// ---------- demo issuers ----------

export type IssuerId = 'dmv' | 'bank' | 'telco';
/**
 * Simulated issuers. Their keys come from public seeds so the demo store can trust them without any
 * set-up; that also means anyone could mint demo credentials. Real issuers keep their keys secret.
 */
export const DEMO_ISSUERS: Record<IssuerId, { name: string; attr: Attr; seed: string }> = {
  dmv: { name: 'Demo DMV (simulated)', attr: 'birth_date', seed: 'shrugbit demo issuer v1: dmv' },
  bank: { name: 'Demo Bank (simulated)', attr: 'balance_usd', seed: 'shrugbit demo issuer v1: bank' },
  telco: { name: 'Demo Telco (simulated)', attr: 'region', seed: 'shrugbit demo issuer v1: telco' },
};

export function demoIssuerKeys(id: IssuerId): KeyPair {
  const x = BigInt(`0x${createHash('sha512').update(DEMO_ISSUERS[id].seed).digest('hex')}`) % L;
  const secret = scalarToHex(x === 0n ? 1n : x);
  return { secret, public: publicFor(secret) };
}

export function demoIssuersPublic(): TrustedIssuer[] {
  // The demo DMV also signed years of birth before 2026-10-09.
  return (Object.keys(DEMO_ISSUERS) as IssuerId[]).map(id => ({ name: DEMO_ISSUERS[id].name, key: demoIssuerKeys(id).public, attrs: id === 'dmv' ? ['birth_date', 'birth_year'] : [DEMO_ISSUERS[id].attr] }));
}

/** One simulated issuer's public key and name: what a verifier trusts for that fact. */
export function demoIssuerPublic(id: IssuerId): { name: string; key: string } {
  return { name: DEMO_ISSUERS[id].name, key: demoIssuerKeys(id).public };
}

// ---------- the wallet ----------

interface Held { credential: Credential; value: string; r: string; used: boolean }

export interface Pending {
  id: string;
  request: VerifyRequest;
  source: 'web' | 'app';
  grantId?: string;
  created: string;
  status: 'pending' | 'allowed' | 'denied' | 'failed';
  response?: VerifyResponse;
  error?: string;
  keyNote: 'first time' | 'known' | 'KEY CHANGED' | 'connected app';
  /** Answered without a card, by the person's standing answer with this id (2026-10-28). */
  answeredBy?: string;
  /** The person's answer here also made a standing answer, with this id. */
  ruleMade?: string;
  /** The Iron Chest item behind each question name, as [name, item id], when it was asked or decided (2026-11-28, referee F2). */
  chestOf?: Array<[string, string]>;
  /** The lane the question came from. Another lane's call does not read its answer. */
  lane?: string;
  /**
   * How a website's question arrived (2026-11-27): fromAsker is true only when the person's browser came from the asking site
   * itself. A link a stranger forwards arrives from elsewhere: the card says so, and a sign-in needs a second confirm.
   */
  arrival?: { fromAsker: boolean };
}

export interface LogEntry { /** Allowed by the person, but the price offered was below their floor (experimental, simulated), so nothing was proven: the app saw a refusal. Always with `failed`. */ below?: true; at: string; rp: string; rpName: string; keys: string[]; attrs: Attr[]; decision: 'allow' | 'deny'; bits: number; /** Written before 2026-10-27 (a simulated payment for the answer); read from old wallets, never written now. */ priceCents?: number; requestHash: string; /** Iron Chest items asked about, for their budgets. */ chest?: string[]; /** Which item each question name meant (see Pending.chestOf). */ chestOf?: Array<[string, string]>; /** Allowed by the person but not true, so not proven: the app saw a refusal. */ failed?: true; /** The connected app it came through: its own question, or a website's it passed on. */ via?: string; /** The asker's signing key, and the question's shape (questionShape), so the same answer to the same question from the same asker can be told (2026-10-28). */ key?: string; shape?: string; /** Answered by the person's standing answer with this id, not by a card. */ rule?: string; /** The soft lane the question came from (2026-11-26): one lane's hand answers never offer a standing answer to another. */ lane?: string; /** Which of `keys`, by place, were refused whatever the value is, so make no cut of their own (noCut; by place: a deleted item's thresholds leave the record). */ close?: number[] }

type ChestQ = Extract<Statement, { type: 'chest' }>;

/** The chest item a question names, if the person opened it to questions. */
function chestItemFor(s: ChestQ, root?: string): ChestItem | null {
  return listChest(root).find(x => x.ask && chestText(x.ask.name) === chestText(s.ask)) ?? null;
}

/** What a question compares against: a number (money, a number, a year of a date) or normalised text. */
function chestValue(it: ChestItem): { num?: number; text?: string } {
  const n = needleFor(it);
  // Every number a proof is made from is bounded alike (2026-11-19, audit Z-3): above the bound the question is refused in plain
  // words by the "cannot be answered" path, never by the proof engine's own error.
  const fits = (x: number | undefined): { num?: number } => (x !== undefined && Number.isSafeInteger(x) && x >= 0 && x < 2 ** CHEST_BITS ? { num: x } : {});
  if (it.kind === 'money') return fits(n.money);
  if (it.kind === 'date') return fits(n.date?.y);
  if (it.kind === 'number') { const d = Number(it.value.replace(/[^\d]/g, '')); return Number.isSafeInteger(d) && d < 2 ** CHEST_BITS ? { num: d } : {}; }
  return { text: chestText(it.value) };
}

function chestHolds(s: ChestQ, v: { num?: number; text?: string }): boolean | null {
  if (s.op === 'inSet') return v.text === undefined ? null : s.set!.map(chestText).includes(v.text);
  if (v.num === undefined) return null;
  return s.op === 'atLeast' ? v.num >= s.min! : v.num <= s.max!;
}

/**
 * The distinct questions about an Iron Chest item asked by anyone in the last 30 days, whatever the answer: the limit across
 * all apps and sites (2026-10-11, from an independent pre-audit). Until then only answered questions counted here, so eight
 * sites asking three questions each read a $213,750 salary to within $1,000, with 3 of the 24 questions counted.
 */
function askedRecentChest(w: Wallet, it: ChestItem, now: Date): Set<string> {
  const since = now.getTime() - BUDGET_DAYS * 86_400_000;
  const prefix = `chest:${chestText(it.ask?.name ?? '')}:`;
  const keys = new Set<string>();
  // Under its name now, or its own under any name it had: a rename never starts the month again (2026-11-29).
  for (const e of w.log) if (Date.parse(e.at) > since) for (const k of e.keys) if (k.startsWith(prefix) || isKeyOf(e, k, it)) keys.add(k);
  return keys;
}

/** Is this key of a log entry a question about this item, whatever the item's question name was then? */
function isKeyOf(e: LogEntry, key: string, it: ChestItem): boolean {
  const name = /^chest:(.*?):(?:inSet|atLeast|atMost):/s.exec(key)?.[1];
  if (name === undefined) return false;
  if (e.chestOf) return e.chestOf.some(([n, id]) => n === name && id === it.id);
  // Before ids were kept by name: alone in its entry every key is the item's, beside others the names it ever had.
  return !!e.chest?.includes(it.id) && (e.chest.length === 1 || [...(it.askedAs ?? []), ...(it.ask ? [it.ask.name] : [])].some(n => chestText(n) === name));
}

/** The distinct questions about an Iron Chest item answered with a proof in the last 30 days: what was revealed. */
function distinctRecentChest(w: Wallet, itemId: string, now: Date): Set<string> {
  const since = now.getTime() - BUDGET_DAYS * 86_400_000;
  const keys = new Set<string>();
  for (const e of w.log) if (e.decision === 'allow' && Date.parse(e.at) > since && e.chest?.includes(itemId)) for (const k of e.keys) if (k.startsWith('chest:')) keys.add(k);
  return keys;
}

/** A statement as the append-only egress chain records it: an Iron Chest question without what it asked (it cannot be erased later, audit GA3-1). */
const chainKey = (s: Statement): string => (s.type === 'chest' ? `chest:${chestText(s.ask)}:${s.op}` : statementKey(s));

/**
 * Every number question ever logged about an Iron Chest item, oldest first, whoever asked and under whatever name the item had (R5D-2, 2026-11-29). No
 * time window: a value does not change (an item is never edited, only deleted), so an answer given a year ago still narrows it.
 */
function numberHistory(w: Wallet, it: ChestItem): Array<{ op: 'atLeast' | 'atMost'; n: number; yes: boolean; close: boolean }> {
  const out: Array<{ op: 'atLeast' | 'atMost'; n: number; yes: boolean; close: boolean }> = [];
  for (const e of w.log) {
    // A standing no says the same thing every time and nothing about the value.
    if (e.rule && e.decision === 'deny') continue;
    for (const [i, k] of e.keys.entries()) {
      const m = /^chest:.*?:(atLeast|atMost):(\d+)$/s.exec(k);
      if (!m || !isKeyOf(e, k, it)) continue;
      out.push({ op: m[1] as 'atLeast' | 'atMost', n: Number(m[2]), yes: e.decision === 'allow' && !e.failed, close: !!e.close?.includes(i) });
    }
  }
  return out;
}

/** The range of a chest number that every true answer ever given leaves open (at least lo, at most hi). */
function provenRange(w: Wallet, it: ChestItem): { lo: number; hi: number } {
  // The value's own bounds, not an open line (2026-11-28, audit V-4): chest numbers are whole numbers from 0 below 2^CHEST_BITS
  // (chestValue), so a true "at most 0" or "at least the top" alone says the value exactly.
  const r = { lo: 0, hi: 2 ** CHEST_BITS - 1 };
  for (const q of numberHistory(w, it)) if (q.yes) { if (q.op === 'atLeast') r.lo = Math.max(r.lo, q.n); else r.hi = Math.min(r.hi, q.n); }
  return r;
}

/**
 * Where a question cuts the numbers in two: "at least N" below N, "at most N" below N + 1. Two cuts close together leave, between them, a
 * range that a yes to one and a no to the other says the value is in. They may be no closer than 1 percent of the larger, and never
 * closer than 10 (R5D-2 and M9-4, 2026-11-29), and neither may a cut and the two ends of what a number can be.
 */
const cutOf = (op: 'atLeast' | 'atMost', n: number): number => (op === 'atLeast' ? n : n + 1);
export const minimumGap = (a: number, b: number): number => Math.max(10, Math.ceil(Math.max(a, b) / 100));
const tooClose = (cut: number, cuts: number[]): boolean => cuts.some(c => c !== cut && Math.abs(c - cut) < minimumGap(c, cut));
/**
 * The cuts already made, answered or refused: a refusal reads to an app like a no (the page offers no Allow for a question that is not
 * true, so a Deny often is one). It never looks at the value, so what it refuses says nothing about it. A question that was refused
 * whatever the value (too close, over a limit, a line nothing could answer) says nothing about it and makes no cut; its entry says so
 * when it is made (noCut). Each entry speaks for itself: the order of the log, which a merged restore changes, does not matter.
 */
function cutsMade(w: Wallet, it: ChestItem): number[] {
  const cuts = [0, 2 ** CHEST_BITS];
  for (const q of numberHistory(w, it)) if (q.yes || !q.close) cuts.push(cutOf(q.op, q.n));
  return cuts;
}
/**
 * The places of a refused request's number questions when the request was refused whatever the value is, so the refusal says nothing about
 * it: any line could not be proven for a reason that does not come from a value (assess, `anyway`), a limit was reached, or the price
 * offered was below the person's floor. One such line refuses the whole request, so none of its lines is answered. Reads no value.
 */
function noCut(a: { items: Feasibility[]; overBudget: string[]; appOver: string[] }, priced: Quote | null, statements: Statement[]): { close?: number[] } {
  if (!(a.overBudget.length || a.appOver.length || (priced && !priced.meets) || a.items.some(i => i.anyway))) return {};
  const close = statements.flatMap((s, i) => (s.type === 'chest' && s.op !== 'inSet' ? [i] : []));
  return close.length ? { close } : {};
}

/**
 * The Iron Chest item behind each question name of a request, as [name, item id] (2026-11-28, referee F2). A name says which item only
 * at the moment it is asked: it can be taken off one item and given to another. A chest that cannot be read names no item.
 */
function chestItemsOf(statements: Statement[], root?: string): Array<[string, string]> {
  const out = new Map<string, string>();
  for (const s of statements) {
    if (s.type !== 'chest') continue;
    let it: ChestItem | null = null;
    try { it = chestItemFor(s, root); } catch { /* no item is named */ }
    if (it) out.set(chestText(s.ask), it.id);
  }
  return [...out];
}

const askedItems = (statements: Statement[], root?: string): { chestOf?: Array<[string, string]> } => { const of = chestItemsOf(statements, root); return of.length ? { chestOf: of } : {}; };

/**
 * An Iron Chest item was deleted (2026-11-28, audit GA3-1): every record of a question about it keeps that a question was
 * asked and answered, and loses what it asked (the app's guess or threshold, which once allowed and true is the value).
 * The log's keys keep their item name and operation, so counts still count, with a numbered marker in place of the text.
 *
 * Records are told apart by the item's id, kept with each question, never by a name alone (referee F2: deleting an item that was once
 * asked as "figure" rewrote the answers of the item that is "figure" now, and the rule that two answers must not meet forgot them). Only
 * a record from before ids were kept goes by the names the item had, and then never one that another item uses now, unless the proof
 * log says the question was this item's.
 */
export function forgetChestQuestions(root: string | undefined, itemId: string, askNames: string | string[] | undefined): void {
  if (readWallet(root) === null) return;   // no wallet yet: nothing was ever asked
  const others = listChest(root).filter(x => x.id !== itemId);
  withWallet(root, () => {
    const w = loadWallet(root);
    // Every name the item ever had (audit V-1b): after a rename or questions turned off, its current name finds nothing.
    const names = new Set((askNames === undefined ? [] : Array.isArray(askNames) ? askNames : [askNames]).map(chestText));
    const namesOf = (x: ChestItem): string[] => [...(x.askedAs ?? []), ...(x.ask ? [x.ask.name] : [])].map(chestText);
    const usedNow = new Set(others.flatMap(x => (x.ask ? [chestText(x.ask.name)] : [])));
    const nameOfKey = (k: string): string | null => /^chest:(.*?):(?:inSet|atLeast|atMost):/s.exec(k)?.[1] ?? null;
    /** Is the question under this name this item's? By the ids kept with it; null when none was kept. */
    const byIds = (of: Array<[string, string]> | undefined, n: string): boolean | null => {
      const ids = (of ?? []).filter(([x]) => x === n);
      return ids.length ? ids.some(([, id]) => id === itemId) : null;
    };
    /** The names under which one log entry's keys are this item's. */
    const mineIn = (e: LogEntry): Set<string> => {
      const all = [...new Set(e.keys.map(nameOfKey).filter((n): n is string => n !== null))];
      const unknown = all.filter(n => byIds(e.chestOf, n) === null);
      const mine = new Set(all.filter(n => byIds(e.chestOf, n) === true));
      if (!e.chestOf && e.chest?.includes(itemId)) {
        // Before ids were kept by name, the entry says which items it was about. Alone, or with no name to go by, every key is this
        // item's; beside others, the names only this item had, or, when none tells them apart, every name it had.
        if (e.chest.length === 1 || !names.size) return new Set(all);
        const theirs = new Set(others.filter(x => e.chest!.includes(x.id)).flatMap(namesOf));
        const own = all.filter(n => names.has(n) && !theirs.has(n));
        return new Set(own.length ? own : all.filter(n => names.has(n)));
      }
      // No id for a name: no item had it then, or the record is old. An old record whose names are all accounted for by other items is theirs.
      if (!e.chestOf && e.chest && e.chest.length >= all.length) return mine;
      for (const n of unknown) if (names.has(n) && !usedNow.has(n)) mine.add(n);
      return mine;
    };
    const entries = w.log.map(e => ({ e, mine: mineIn(e), shape: e.shape }));
    const markers = new Map<string, string>();
    const strip = (k: string): string => {
      const m = /^chest:(.*?):(inSet|atLeast|atMost):/s.exec(k);
      if (!m) return k;
      if (!markers.has(k)) markers.set(k, `${m[0]}removed-${markers.size + 1}`);
      return markers.get(k)!;
    };
    for (const { e, mine } of entries) {
      if (!mine.size) continue;
      e.keys = e.keys.map(k => { const n = nameOfKey(k); return n !== null && mine.has(n) ? strip(k) : k; });
      if (e.shape !== undefined) e.shape = 'removed';
    }
    for (const table of [w.pending, w.quiet ?? {}]) for (const p of Object.values(table)) {
      if (!p.request.statements.some(s => s.type === 'chest')) continue;
      // An old question that was decided is this item's when its entry in the log is.
      const rh = requestHash(p.request);
      const logged = new Set(entries.filter(x => x.e.requestHash === rh).flatMap(x => [...x.mine]));
      const placed = entries.some(x => x.e.requestHash === rh && !!(x.e.chest?.length || x.e.chestOf));
      const about = (s: Statement): boolean => {
        if (s.type !== 'chest') return false;
        const n = chestText(s.ask);
        return byIds(p.chestOf, n) ?? (logged.has(n) || (!placed && names.has(n) && !usedNow.has(n)));
      };
      if (!p.request.statements.some(about)) continue;
      p.request.statements = p.request.statements.map(s => (!about(s) || s.type !== 'chest' ? s
        : { type: 'chest', ask: s.ask, op: s.op, ...(s.op === 'inSet' ? { set: ['removed'] } : s.op === 'atLeast' ? { min: 0 } : { max: 0 }) }));
      p.request.purpose = 'removed: the Iron Chest item was deleted';
      // An answer not yet collected repeats the question inside its proof: it goes too (the app sees a refusal).
      if (p.status === 'pending' || p.response) { p.status = 'failed'; p.error = 'the Iron Chest item was deleted'; delete p.response; }
    }
    // A standing answer's wording repeats the question. An old one is this item's when an entry of the same question from the same asker is.
    if (w.rules) w.rules = w.rules.filter(r => {
      const shape = r.shape.toLowerCase();
      const has = (n: string): boolean => shape.startsWith(`chest:${n}:`) || shape.includes(`|chest:${n}:`);
      if (r.chestOf?.some(([n, id]) => id === itemId && has(n))) return false;
      if (entries.some(x => x.shape !== undefined && (x.e.rule === r.id || (x.shape === r.shape && x.e.rp === r.rp && x.e.key === r.key)) && [...x.mine].some(has))) return false;
      return ![...names].some(n => has(n) && byIds(r.chestOf, n) === null && !usedNow.has(n));
    });
    saveWallet(w, root);
  });
}

/** A thanks the person accepted: kept here, shown on the Verify page, honoured by the asker at its own service. */
export interface KeptThanks { rp: string; rpName: string; what: string; code: string; until?: string; at: string; requestHash: string }

/** What a receipt will say: the request's hash, the asker, the price, the decision, the time. No value and no question. */
interface OwedReceipt { requestHash: string; asker: string; price?: number; decision: ReceiptDecision; quote: Quote | null; at: string }

interface Wallet {
  v: 1;
  secret: string;
  thanks?: KeptThanks[];
  held: Held[];
  self: Partial<Record<Attr, number>>;
  pins: Record<string, { key: string; name: string; first: string }>;
  pending: Record<string, Pending>;
  /**
   * Questions from a connected app about an Iron Chest item in an area the app may not read (2026-11-28, audit G2-4). No card is
   * made for the person; the app is told it is waiting, as for a name that does not exist, and get_proof reads this table too.
   */
  quiet?: Record<string, Pending>;
  log: LogEntry[];
  /** When the person last started a fact's count for the month again (2026-10-11). */
  resets?: Partial<Record<Attr, string>>;
  /** Budgets the person stated by kind of thing (furniture, audio, ...), beside the overall one in `self` (2026-10-11). */
  budgets?: Record<string, number>;
  /** Standing answers the person made (2026-10-28). */
  rules?: StandingRule[];
  /**
   * Receipts (simulated credits) not yet known to be in the ledger: kept by the same write that keeps the decision, taken out once the
   * receipt is there, so a stop between the two leaves a receipt to finish, not a missing one (RW-1, 2026-11-29).
   */
  owed?: OwedReceipt[];
  /** When this wallet was last restored from a backup (vault/backup.ts, 2026-11-15): new questions wait 30 days from then. */
  restored?: string;
}

const walletFile = (root?: string) => path.join(ensureHome(root).root, 'verify', 'wallet.json');

/**
 * One change to the wallet at a time, across processes: Shrugbit's own server and the connection Claude Desktop starts
 * (`shrugbit mcp`) both change it. Unlocked, one could save over the other's change: a question lost, a decision undone, a
 * single-use credential marked unused again (so two sites could match its two uses), a line gone from the question count
 * (2026-10-10). Nested calls in one process (a change that reads the wallet again) do not wait for themselves.
 */
const holding = new Set<string>();
function withWallet<R>(root: string | undefined, fn: () => R): R {
  const lock = `${walletFile(root)}.lock`;
  if (holding.has(lock)) return fn();
  return withFileLock(lock, () => { holding.add(lock); try { return fn(); } finally { holding.delete(lock); } }, 'the Verify wallet is busy in another Shrugbit process; try again');
}

function readWallet(root?: string): Wallet | null {
  const raw = readTextIfExists(walletFile(root));
  if (!raw) return null;
  try {
    const w = JSON.parse(raw) as Wallet;
    if (w?.v === 1 && typeof w.secret === 'string') return w;
  } catch { /* fall through: an unreadable wallet is never replaced */ }
  throw new Error('the Verify wallet file is damaged');
}

// ---------- one wallet: the shop market uses it too (2026-10-10) ----------
// The market kept second books: its own region credentials from its own issuer, its own secret for private names, and no
// entry in this history. A fix to one set (single use, the lock, limits) did not reach the other. Now it takes its
// credentials from this wallet, under its lock, derives its private names from this wallet's secret, and every answer it
// gives is in this history and counts like any other.

/** One unused credential for this fact and value, marked used under the lock, or null. Expired ones are never taken. */
export function takeCredential(root: string | undefined, attr: Attr, value: string, now = new Date()): { credential: Credential; value: string; r: string } | null {
  return withWallet(root, () => {
    const w = loadWallet(root);
    const h = w.held.find(x => !x.used && x.credential.attr === attr && x.value === value && Date.parse(x.credential.expires) > now.getTime());
    if (!h) return null;
    h.used = true;
    saveWallet(w, root);
    return { credential: h.credential, value: h.value, r: h.r };
  });
}

/**
 * Whether the tamper-evident access record holds the entry for this answer's proof (SECURITY control 50: a read the log cannot
 * record is not served). The wallet is saved a moment before the record is written; a stop between the two leaves a wallet that
 * says "allowed" and no record, and such a proof is never handed out. An unreadable record counts as missing.
 */
/**
 * The proof the person's own page may hand to a website's callback: only an allowed answer whose record is already in the
 * person's log (control 50, audit Z-1 on the web path, 2026-11-20). Before, the Allow and standing-answer routes returned the
 * saved answer even when a stop between saving it and writing its record had left no record.
 */
export function servableResponse<T extends { status: string; response?: { requestHash?: string } | null }>(root: string | undefined, p: T): T['response'] | null {
  return p.status === 'allowed' && p.response && proofRecorded(root, p.response.requestHash ?? '') ? p.response : null;
}

export function proofRecorded(root: string | undefined, requestHash: string): boolean {
  try { return readChain<{ requestHash?: string }>(sentinelPaths(root).egress).entries.some(e => e.type === 'proof' && e.data?.requestHash === requestHash); } catch { return false; }
}

/** Unused, unexpired credentials for this fact and value. */
export function unusedCredentials(root: string | undefined, attr: Attr, value: string, now = new Date()): number {
  const w = readWallet(root);
  return w ? w.held.filter(x => !x.used && x.credential.attr === attr && x.value === value && Date.parse(x.credential.expires) > now.getTime()).length : 0;
}

/**
 * The private name a market merchant knows the person by: a public key from this wallet's one secret, different for each merchant.
 * Until 2026-11-27 it was a bare 32-character string the merchant could not check, so any string passed; it is now a key whose
 * holder signs each package (marketSignPackage), as Verify's private names are.
 */
const marketSecret = (root: string | undefined, merchantId: string) => scalarToHex(BigInt(`0x${createHmac('sha512', Buffer.from(loadWallet(root).secret, 'hex')).update(`shrugbit-market-pseudonym-v2\u0000${merchantId}`).digest('hex')}`) % L || 1n);
export function marketPseudonym(root: string | undefined, merchantId: string): string {
  return publicFor(marketSecret(root, merchantId));
}
/** The holder's signature over one market package under its private name: what the merchant checks to know the name is a key held. */
export function marketSignPackage(root: string | undefined, merchantId: string, ctx: string[]): { R: string; s: string } {
  return sign(marketSecret(root, merchantId), ['shrugbit-market-pop', ...ctx.slice(1)]);
}

/** A market answer in this history: what was proven to which merchant, counted like any answer. */
export function recordMarketAnswer(root: string | undefined, a: { merchantId: string; merchantName: string; keys: string[]; requestHash: string }, now = new Date()): void {
  withWallet(root, () => {
    const w = loadWallet(root);
    w.log.push({ at: now.toISOString(), rp: `market:${a.merchantId}`, rpName: `${a.merchantName} (shop market)`, keys: a.keys, attrs: a.keys.some(k => k.startsWith('inSet:region:')) ? ['region'] : [], decision: 'allow', bits: a.keys.length, requestHash: a.requestHash });
    saveWallet(w, root);
  });
}

/** Who received a proof since a time (one name per proof): each proof left this device, a yes and a private name. Makes no wallet. */
export function proofsSince(root: string | undefined, since: number): string[] {
  const w = readWallet(root);
  return w ? w.log.filter(e => e.decision === 'allow' && Date.parse(e.at) >= since).map(e => e.rpName) : [];
}

/** Questions waiting for the person that can still be answered, for the line at the top of every page. Makes no wallet. */
export function waitingCount(root?: string, now = new Date()): number {
  const w = readWallet(root);
  return w ? Object.values(w.pending).filter(p => p.status === 'pending' && Date.parse(p.request.expires) > now.getTime()).length : 0;
}

export function loadWallet(root?: string): Wallet {
  // The first wallet is made once, under the lock: two processes making one each would give the person two secrets, and
  // their private names at sites would change when one was saved over the other.
  return readWallet(root) ?? withWallet(root, () => {
    const again = readWallet(root);
    if (again) return again;
    const fresh: Wallet = { v: 1, secret: randomBytes(32).toString('hex'), held: [], self: {}, pins: {}, pending: {}, log: [] };
    saveWallet(fresh, root);
    return fresh;
  });
}

function saveWallet(w: Wallet, root?: string): void {
  writeText(walletFile(root), JSON.stringify(w));
}

/**
 * Writes the receipts a stop left unwritten (RW-1), each once: one already in the ledger (the stop came after it) is only taken off the
 * list. While the experiment is off, or its ledger cannot be trusted, nothing is written and the list waits. Never throws: a receipt
 * never changes or stops a decision.
 */
export function finishReceipts(root?: string): void {
  try {
    if (!readWallet(root)?.owed?.length) return;
    withWallet(root, () => {
      const w = loadWallet(root);
      if (!Array.isArray(w.owed) || !w.owed.length || pricingState(root) !== 'on') return;
      const there = checkLedger(root).receipts;
      const left: OwedReceipt[] = [];
      let busy = false;
      for (const o of w.owed) {
        // One that cannot be written now (the ledger is held by another process) leaves the rest for the next time too.
        if (busy) { left.push(o); continue; }
        if (there.some(r => r.requestHash === o.requestHash && r.asker === o.asker && r.decision === o.decision && r.at === o.at)) continue;
        try { writeReceipt(root, { ...o, price: o.price }, new Date(o.at)); } catch { busy = true; left.push(o); }
      }
      if (left.length) w.owed = left; else delete w.owed;
      saveWallet(w, root);
    });
  } catch { /* it waits for the next time */ }
}

/**
 * The credentials of a fact that may still be presented, newest first: unused and unexpired (2026-10-11, from an independent
 * pre-audit). Until then an expired credential could be presented, and a reissued value kept the old ones first in line, so
 * the app refused while the wallet logged the answer as given.
 */
function usable(w: Wallet, attr: Attr, now: Date): Held[] {
  return w.held.filter(h => !h.used && h.credential.attr === attr && Date.parse(h.credential.expires) > now.getTime())
    .sort((a, b) => Date.parse(b.credential.expires) - Date.parse(a.credential.expires));
}

const valueOk = (s: Statement, v: string): boolean => {
  if (s.type === 'atLeast') return Number(v) >= s.min;
  if (s.type === 'atMost') return Number(v) <= s.max;
  if (s.type === 'inSet') return s.set.includes(v);
  return true;
};

/**
 * Get single-use credentials from the simulated issuers. The issuer sees the value, as a real one would. Each expires on the
 * first of the month six months on (153 to 184 days, as the 180 days before), the same for everyone issued that month.
 */
export function getDemoCredentials(...a: Parameters<typeof getDemoCredentialsNow>): Record<Attr, number> {
  return withWallet(a[0], () => getDemoCredentialsNow(...a));
}
function getDemoCredentialsNow(root: string | undefined, values: { birthDate?: string; birthYear?: number; balance?: number; region?: string }, count = 5, now = new Date()): Record<Attr, number> {
  const w = loadWallet(root);
  const expires = credentialExpires(now, 5);
  const issue = (id: IssuerId, value: string, scalar: bigint, attr: Attr = DEMO_ISSUERS[id].attr) => {
    const keys = demoIssuerKeys(id);
    for (let i = 0; i < count; i++) {
      const r = randomScalar();
      const unsigned = { attr, commitment: commit(scalar, r).toHex(), issuer: keys.public, issuerName: DEMO_ISSUERS[id].name, expires };
      w.held.push({ credential: { ...unsigned, sig: sign(keys.secret, credentialMessage(unsigned)) }, value, r: scalarToHex(r), used: false });
    }
  };
  if (values.birthDate !== undefined) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(values.birthDate.trim());
    const n = m ? Number(`${m[1]}${m[2]}${m[3]}`) : NaN;
    if (!validYmd(n) || n > now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate()) throw new Error('date of birth must be a real day, written as YYYY-MM-DD, not in the future');
    w.held = w.held.filter(h => h.credential.attr !== 'birth_date' || h.value === String(n));
    issue('dmv', String(n), BigInt(n), 'birth_date');
  }
  // The year alone, as credentials were issued before 2026-10-09: an app that asks for it learns "born in that year or earlier".
  if (values.birthYear !== undefined) {
    if (!Number.isInteger(values.birthYear) || values.birthYear < 1900 || values.birthYear > now.getUTCFullYear()) throw new Error('birth year must be between 1900 and this year');
    w.held = w.held.filter(h => h.credential.attr !== 'birth_year' || h.value === String(values.birthYear));
    issue('dmv', String(values.birthYear), BigInt(values.birthYear), 'birth_year');
  }
  if (values.balance !== undefined) {
    if (!Number.isSafeInteger(values.balance) || values.balance < 0 || values.balance >= 2 ** 24) throw new Error('balance must be whole dollars below 16.7 million');
    w.held = w.held.filter(h => h.credential.attr !== 'balance_usd' || h.value === String(values.balance));
    issue('bank', String(values.balance), BigInt(values.balance));
  }
  if (values.region !== undefined) {
    const r = values.region.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(r)) throw new Error('region must be a two-letter code such as US');
    w.held = w.held.filter(h => h.credential.attr !== 'region' || h.value === r);
    issue('telco', r, attributeScalar('region', r));
  }
  saveWallet(w, root);
  return unusedCounts(w, now);
}

/**
 * One budget book (2026-10-11): the overall shopping budget and the budgets by kind of thing that the
 * Market proves live together in the wallet. Until then the Market kept its own, so a budget stated on one page was not the
 * one proven on the other. A budget nobody stated is absent, never a made-up default.
 */
export function readBudgets(root?: string): { overall?: number; byCategory: Record<string, number> } {
  const w = readWallet(root);
  return { overall: w?.self.budget_usd, byCategory: { ...(w?.budgets ?? {}) } };
}

export function setCategoryBudgets(root: string | undefined, patch: Record<string, number>): void {
  for (const [k, v] of Object.entries(patch)) {
    if (!/^[a-z]{2,20}$/.test(k)) throw new Error(`bad category ${k}`);
    if (!Number.isSafeInteger(v) || v < 0 || v >= 2 ** 24) throw new Error(`budget for ${k} must be whole dollars below 16.7 million`);
  }
  withWallet(root, () => {
    const w = loadWallet(root);
    w.budgets = { ...(w.budgets ?? {}), ...patch };
    saveWallet(w, root);
  });
}

export function setSelfValue(...a: Parameters<typeof setSelfValueNow>): void {
  return withWallet(a[0], () => setSelfValueNow(...a));
}
function setSelfValueNow(root: string | undefined, attr: 'budget_usd', value: number): void {
  if (!Number.isSafeInteger(value) || value < 0 || value >= 2 ** 24) throw new Error('budget must be whole dollars below 16.7 million');
  const w = loadWallet(root);
  w.self[attr] = value;
  saveWallet(w, root);
}

// Credentials that have ended are not counted or shown (audit Z-4): the page says what a question can use.
function unusedCounts(w: Wallet, now: Date): Record<Attr, number> {
  const out: Record<Attr, number> = { birth_date: 0, birth_year: 0, balance_usd: 0, region: 0, budget_usd: 0 };
  for (const h of w.held) if (!h.used && Date.parse(h.credential.expires) > now.getTime()) out[h.credential.attr]++;
  return out;
}

export interface WalletSummary {
  unused: Record<Attr, number>;
  values: Partial<Record<Attr, string>>;
  self: Partial<Record<Attr, number>>;
  budget: Record<Attr, { used: number; limit: number; resetAt?: string }>;
  /** Budgets by kind of thing, stated by the person: the ones the Market proves. */
  budgets: Record<string, number>;
  pending: Pending[];
  history: LogEntry[];
  /** Standing answers, newest first. */
  rules: StandingRule[];
  /** What askers gave for a yes, newest first. */
  thanks: KeptThanks[];
}

export function walletSummary(root?: string, now = new Date()): WalletSummary {
  finishReceipts(root);
  const w = loadWallet(root);
  const values: Partial<Record<Attr, string>> = {};
  for (const h of w.held) if (!h.used && Date.parse(h.credential.expires) > now.getTime()) values[h.credential.attr] = h.value;
  const held = restoreHold(w, now);
  const budget = Object.fromEntries(FACTS.map(a => [a, { used: held ? Math.max(BUDGET_LIMIT, askedRecent(w, a, now).size) : askedRecent(w, a, now).size, limit: BUDGET_LIMIT, ...(w.resets?.[a] ? { resetAt: w.resets[a] } : {}) }])) as WalletSummary['budget'];
  return {
    unused: unusedCounts(w, now), values, self: w.self, budget, budgets: { ...(w.budgets ?? {}) },
    pending: Object.values(w.pending).sort((a, b) => (a.created < b.created ? 1 : -1)).slice(0, 30),
    history: w.log.slice(-40).reverse(),
    rules: [...(w.rules ?? [])].reverse(),
    thanks: [...(w.thanks ?? [])].reverse(),
  };
}

// ---------- requests and consent ----------

/**
 * The distinct questions one app asked about a fact in the last 30 days, whatever the answer: allowed, refused by the person,
 * or not true. Until 2026-10-10 only allowed answers counted, so an app could walk a ladder of false questions ("balance at
 * least $9,000? $8,000? ..."), each refused for free, and read the value from where the refusals stopped. A refusal by the
 * person and a false answer count alike, so the app cannot tell them apart by what it may still ask. Refusals that say
 * nothing about the value (over a limit, no credential) are not logged and do not count.
 */
function askedByApp(w: Wallet, asker: string, match: (k: string, e: LogEntry) => boolean, now: Date): Set<string> {
  const since = now.getTime() - BUDGET_DAYS * 86_400_000;
  const proven = new Set<string>();
  const keys = new Set<string>();
  for (const e of w.log) {
    if (Date.parse(e.at) <= since) continue;
    if (askerOf(e) === asker) for (const k of e.keys) if (match(k, e) && !followsFromProven(k, proven)) keys.add(k);
    if (e.decision === 'allow') for (const k of e.keys) proven.add(k);
  }
  return keys;
}

/**
 * Who asked, for that limit: the connected app for anything that came through it, else the website. A connected app that
 * passes on requests naming many websites is still one asker (2026-10-10).
 */
const askerOf = (e: { rp: string; via?: string }) => (e.via ? `app:${e.via}` : e.rp);

/** The area of life each fact belongs to, for the pricing floors (experimental, simulated). */
const ATTR_AREA: Record<Attr, string> = { birth_date: 'identity', birth_year: 'identity', region: 'identity', balance_usd: 'money', budget_usd: 'shopping' };

/** The areas a question touches, as the pricing floors see them. A sign-in touches none. */
const areasOf = (statements: Statement[]): string[] => statements.flatMap(s => (s.type === 'signin' ? [] : [s.type === 'chest' ? 'chest' : ATTR_AREA[s.attr]]));

/**
 * What the person's pricing rules say about a priced question (experimental, simulated; demand/rewards-pricing.ts), or null when the
 * experiment is off or the question carries no price: then the rules file is not even read. It looks only at the question (its kind
 * and areas) and at how many different questions this asker has put in 30 days: never at a value, nor at what others were told.
 */
function priceQuote(root: string | undefined, w: Wallet, p: Pending, now: Date): Quote | null {
  const req = p.request;
  if (req.priceCredits === undefined || !agentRewardsOn(root)) return null;
  return quoteFor(root, req.priceCredits, () => {
    const asker = askerOf({ rp: req.rp.id, via: p.grantId });
    const since = now.getTime() - BUDGET_DAYS * 86_400_000;
    const keys = [...w.log.filter(e => Date.parse(e.at) > since && askerOf(e) === asker).flatMap(e => e.keys), ...req.statements.map(statementKey)];
    return {
      kind: req.statements.some(s => s.type === 'signin') ? 'other' : 'proof',
      areas: areasOf(req.statements),
      questions: new Set(keys.filter(k => k !== 'signin')).size,
    };
  });
}

/** A website's request passed on by a connected app (not the app's own question). */
export const isRelayed = (p: Pending) => !!p.grantId && p.request.rp.id !== `app:${p.grantId}`;

/**
 * The fact a question's key is about, or null for an Iron Chest question (2026-11-15, red team). A chest key is
 * "chest:<item>:..." with the item's own name second, so a chest item named "Region" read as the region fact: refused chest
 * questions spent the region budget.
 */
const factOf = (key: string): string | null => (key.startsWith('chest:') ? null : key.split(':')[1] ?? null);

/**
 * Restored from a backup in the last 30 days (2026-11-15, red team): the questions asked between the backup and the restore
 * are not in this wallet, so every fact's and every Iron Chest item's count is treated as at its limit until 30 days after
 * the restore. A question already answered with a proof reveals nothing new and is answered again; a new one waits. A
 * restore time that does not read as a time holds every new question (fail closed). Null when nothing is held.
 */
function restoreHold(w: Wallet, now: Date): { at: string; until: string } | null {
  if (w.restored === undefined) return null;
  const t = Date.parse(String(w.restored));
  if (!Number.isFinite(t)) return { at: 'an unknown day', until: 'an unknown day' };
  if (now.getTime() >= t + BUDGET_DAYS * 86_400_000) return null;
  return { at: new Date(t).toISOString().slice(0, 10), until: new Date(t + BUDGET_DAYS * 86_400_000).toISOString().slice(0, 10) };
}
const heldWhy = (h: { at: string; until: string }, what: string) => `restored from a backup on ${h.at}: questions asked since that backup are not known here, so new questions about ${what} wait until ${h.until}`;

/** The distinct questions about a fact answered with a proof in the last 30 days: what has been revealed, for "reveals nothing new". */
function distinctRecent(w: Wallet, attr: Attr, now: Date): Set<string> {
  const since = now.getTime() - BUDGET_DAYS * 86_400_000;
  const keys = new Set<string>();
  for (const e of w.log) if (e.decision === 'allow' && Date.parse(e.at) > since) for (const k of e.keys) if (factOf(k) === attr) keys.add(k);
  return keys;
}

/**
 * The distinct questions about a fact asked by anyone in the last 30 days, or since the person last reset that fact's count:
 * the limit across all apps and sites. Refusals count, whether the person refused or the answer was not true (2026-10-11):
 * until then only answers counted, so a ladder spread over many sites ("balance at least $9,000?" from
 * one, "$8,000?" from the next) cost nothing while refused. A stranger's questions can now use up the month, so the person
 * can start a fact's count again; each app keeps its own limit.
 */
function askedRecent(w: Wallet, attr: Attr, now: Date): Set<string> {
  const reset = Date.parse(w.resets?.[attr] ?? '');
  // A reset stamped after now (the date was wrong when the person pressed it, and has been corrected since) has not happened yet by this
  // clock: honouring it would stop every question from counting until the date caught up (time matrix, 2026-11-18). The count stands.
  const since = Math.max(now.getTime() - BUDGET_DAYS * 86_400_000, Number.isFinite(reset) && reset <= now.getTime() ? reset : 0);
  // In order: a question is free only when a proof given before it settles it. A later, tighter proof is new information
  // (each step of a ladder tightens the bound), so it never makes an earlier question free.
  const proven = new Set<string>();
  const keys = new Set<string>();
  for (const e of w.log) {
    if (Date.parse(e.at) <= now.getTime() - BUDGET_DAYS * 86_400_000) continue;
    // A standing no says the same thing every time, and nothing about the value: it spends nothing, so a site cannot use up
    // the fact for everyone else by asking again (2026-10-30, red team).
    if (e.rule && e.decision === 'deny') continue;
    for (const k of e.keys) if (factOf(k) === attr && Date.parse(e.at) > since && !followsFromProven(k, proven)) keys.add(k);
    if (e.decision === 'allow') for (const k of e.keys) proven.add(k);
  }
  return keys;
}

/** Facts that never change: a later question that a proven answer already settles reveals nothing new. */
const FIXED_FACTS = new Set<string>(['birth_date', 'birth_year']);
/**
 * Does a proof already given settle this question? "Born on or before 20 October 2005", proven, settles "on or before
 * 21 October 2005" (2026-10-21: a shop checking "21 or older" once a day was refused from the fifth day, because each day's
 * cutoff counted as a new question). Only for facts that never change, only from proofs (never from refusals), and never
 * the other way: a question with an earlier cutoff, the kind a ladder uses to narrow a birth date, still counts.
 */
export function followsFromProven(key: string, proven: Iterable<string>): boolean {
  const [type, attr, v] = key.split(':');
  if (!FIXED_FACTS.has(attr) || (type !== 'atMost' && type !== 'atLeast')) return false;
  const x = Number(v);
  if (!Number.isFinite(x)) return false;
  for (const p of proven) {
    if (p === key) continue;
    const [pt, pa, pv] = p.split(':');
    const y = Number(pv);
    if (pa !== attr || pt !== type || !Number.isFinite(y)) continue;
    if (type === 'atMost' ? y <= x : y >= x) return true;
  }
  return false;
}

const FACTS: Attr[] = ['birth_date', 'birth_year', 'balance_usd', 'region', 'budget_usd'];

/** The person starts a fact's count for the month again. Each app's own limit is untouched. */
export function resetMonth(root: string | undefined, attr: string, now = new Date()): void {
  if (!FACTS.includes(attr as Attr)) throw new Error('unknown fact');
  withWallet(root, () => {
    const w = loadWallet(root);
    w.resets = { ...(w.resets ?? {}), [attr]: now.toISOString() };
    saveWallet(w, root);
  });
}

/** `valueBased`: it cannot be proven because of the value itself (false), so a refusal of it says something about the value. */
export interface Feasibility { key: string; text: string; can: boolean; why: string; newBit: boolean; attested: boolean; valueBased?: boolean; /** It is refused whatever the value is: true or false, the outcome is the same. Never worked out from the value. */ anyway?: boolean; /** What the person is told before they allow a list question about an Iron Chest item (R5D-1): a yes can say the value itself. */ warning?: string }

/** What allowing would reveal and whether each statement can be proven. Shown on the consent card. */
export function assess(root: string | undefined, p: Pending, now = new Date()): { items: Feasibility[]; overBudget: string[]; appOver: string[] } {
  const w = loadWallet(root);
  const held = restoreHold(w, now);
  const items: Feasibility[] = [];
  const perAttr = new Map<Attr, Set<string>>();
  const needed = new Map<Attr, number>();
  const perRevealed = new Map<Attr, Set<string>>();
  const perChest = new Map<string, Set<string>>();
  const perChestRevealed = new Map<string, Set<string>>();
  const perAppChest = new Map<string, Set<string>>();
  const perRange = new Map<string, { lo: number; hi: number }>();
  const perCuts = new Map<string, number[]>();
  for (const s of p.request.statements) {
    const key = statementKey(s);
    if (s.type === 'signin') { items.push({ key, text: describe(s, now), can: true, why: 'a private name for this app only', newBit: false, attested: false }); continue; }
    if (s.type === 'chest') {
      const it = chestItemFor(s, root);
      const text = describe(s, now);
      if (!it?.ask) { items.push({ key, text, can: false, why: 'no Iron Chest item is open to this question', newBit: true, attested: false, anyway: true }); continue; }
      const revealed = perChestRevealed.get(it.id) ?? new Set(distinctRecentChest(w, it.id, now));
      const newBit = !revealed.has(key);
      revealed.add(key);
      perChestRevealed.set(it.id, revealed);
      const recent = perChest.get(it.id) ?? new Set(askedRecentChest(w, it, now));
      recent.add(key);
      perChest.set(it.id, recent);
      // This app's own questions about the item, whatever the answers (2026-10-10): a false answer
      // and a refusal by the person count alike, and asking again is free. Until then only answered questions counted, so an
      // app could walk a ladder of false ones for free. Refusals that say nothing about the value (does not fit, a limit)
      // are decided before the value is looked at, so they never depend on it.
      const asked = perAppChest.get(it.id) ?? askedByApp(w, askerOf({ rp: p.request.rp.id, via: p.grantId }), (k, e) => k.startsWith(`chest:${chestText(s.ask)}:`) || isKeyOf(e, k, it), now);
      perAppChest.set(it.id, asked);
      const appOver = !asked.has(key) && asked.size >= it.ask.limit;
      asked.add(key);
      const holds = chestHolds(s, chestValue(it));
      const left = Math.max(0, it.ask.limit - recent.size);
      let why = `from your Iron Chest: "${it.label}"; ${left} of ${it.ask.limit} questions left this month`;
      let can = true;
      let valueBased = false;
      let anyway = true;
      if (holds === null) { can = false; why = `this question does not fit "${it.label}"`; }
      else if (held && newBit) { can = false; why = heldWhy(held, `"${it.label}"`); }
      else if (appOver) { can = false; why = `this app has already asked about "${it.label}" ${it.ask.limit} different ways this month`; }
      else if (recent.size > it.ask.limit) { can = false; why = `budget reached for "${it.label}": ${it.ask.limit} different questions a month`; }
      else if (!holds) { can = false; valueBased = true; why = `not true for "${it.label}", so it cannot be proven (the app sees the same as a refusal)`; anyway = false; }
      else anyway = false;
      // Two true range questions that meet (at least N and at most N) say the value exactly (2026-11-28, audit GA3-2): the one
      // that would close the range is not proven, whoever asked the other.
      // Judged whether or not the answer is true, taking the lines before it as true (2026-11-29, referee D1): what is refused here is
      // refused whatever the value, and a request is answered only when all its lines are.
      if (!anyway && (s.op === 'atLeast' || s.op === 'atMost')) {
        const r = perRange.get(it.id) ?? provenRange(w, it);
        const cuts = perCuts.get(it.id) ?? cutsMade(w, it);
        const cut = cutOf(s.op, s.op === 'atLeast' ? s.min! : s.max!);
        const next = s.op === 'atLeast' ? { lo: Math.max(r.lo, s.min!), hi: r.hi } : { lo: r.lo, hi: Math.min(r.hi, s.max!) };
        let no = '';
        if (next.lo >= next.hi) no = `together with an answer already given, this would say "${it.label}" exactly, so it is not proven`;
        // Too close to a question already answered or refused, by any app at any time, so it would narrow the value to a small range. One
        // that the answers already given settle adds nothing.
        else if ((next.lo !== r.lo || next.hi !== r.hi) && tooClose(cut, cuts)) no = `too close to a question already asked: together they could place "${it.label}" in a range narrower than 1 percent (or 10), close to the exact number, so it is not proven`;
        perRange.set(it.id, next);
        perCuts.set(it.id, [...cuts, cut]);
        if (no) { anyway = true; if (can) { can = false; valueBased = true; why = no; } }
      }
      // A list says as much as its other entries are believable: shown before Allow, whether or not it can be proven (R5D-1, 2026-11-29).
      const warning = s.op !== 'inSet' ? undefined : new Set(s.set!.map(chestText)).size === 1
        ? `A yes tells them your ${s.ask} exactly: the list has one entry.`
        : `A yes can tell them your ${s.ask} exactly: they choose the list, and if only one entry could be yours, a yes is that entry.`;
      items.push({ key, text, can, why, newBit, attested: false, valueBased, ...(anyway ? { anyway: true } : {}), ...(warning ? { warning } : {}) });
      continue;
    }
    // What was revealed decides "reveals nothing new"; what was asked, refusals included, decides the limit across all apps.
    const revealed = perRevealed.get(s.attr) ?? new Set(distinctRecent(w, s.attr, now));
    const settled = followsFromProven(key, revealed);
    const newBit = !revealed.has(key) && !settled;
    revealed.add(key);
    perRevealed.set(s.attr, revealed);
    const recent = perAttr.get(s.attr) ?? new Set(askedRecent(w, s.attr, now));
    if (!settled) recent.add(key);
    perAttr.set(s.attr, recent);
    if (held && newBit) { items.push({ key, text: describe(s, now), can: false, why: heldWhy(held, ATTR_LABEL[s.attr]), newBit, attested: ATTESTED[s.attr], anyway: true }); continue; }
    let can = false;
    let why = '';
    let valueBased = false;
    if (ATTESTED[s.attr]) {
      // One credential per question: two questions about one fact need two (2026-10-11: with one left, the card said both
      // could be proven and allowing failed halfway).
      const taken = (needed.get(s.attr) ?? 0);
      needed.set(s.attr, taken + 1);
      const any = usable(w, s.attr, now).slice(taken);
      if (!any.length) why = taken ? 'not enough credentials left for this many questions about it' : 'no credential for this fact yet';
      else if (!any.some(h => valueOk(s, h.value))) { why = 'your credential does not meet this condition, so it cannot be proven'; valueBased = true; }
      else { can = true; why = `attested by ${any[0].credential.issuerName}`; }
    } else {
      const v = w.self[s.attr];
      if (v === undefined) why = 'you have not stated this value';
      else if (!valueOk(s, String(v))) { why = 'your stated value does not meet this condition'; valueBased = true; }
      else { can = true; why = 'self-asserted: the app is told you stated it'; }
    }
    items.push({ key, text: describe(s, now), can, why, newBit, attested: ATTESTED[s.attr], valueBased, ...(!can && !valueBased ? { anyway: true } : {}) });
  }
  const overBudget = [...perAttr.entries()].filter(([, keys]) => keys.size > BUDGET_LIMIT).map(([a]) => a);
  // Each app's own questions about a fact, whatever the answers. Asking again what it already asked tells it nothing new.
  const appAsked = new Map<Attr, Set<string>>();
  const appOver = new Set<Attr>();
  for (const st of p.request.statements) {
    if (st.type === 'signin' || st.type === 'chest') continue;
    const asked = appAsked.get(st.attr) ?? askedByApp(w, askerOf({ rp: p.request.rp.id, via: p.grantId }), k => factOf(k) === st.attr, now);
    appAsked.set(st.attr, asked);
    const k = statementKey(st);
    if (asked.has(k) || followsFromProven(k, distinctRecent(w, st.attr, now))) continue;
    if (asked.size >= BUDGET_LIMIT) appOver.add(st.attr);
    asked.add(k);
  }
  return { items, overBudget, appOver: [...appOver] };
}

/** A signed request from a website or an app, relayed by a link or by an agent. */
export function submitRequest(...a: Parameters<typeof submitRequestNow>): Pending {
  return withWallet(a[0], () => submitRequestNow(...a));
}
/**
 * The same question from the same asker, asked again while a copy still waits (a second click in a shop, an app retrying):
 * the newer copy replaces the waiting one, so the person sees one card per question (2026-10-10, found walking the demo:
 * two identical cards). The replaced copy can no longer be answered; nothing was decided, so nothing is logged.
 */
function replaceSameQuestion(w: Wallet, req: VerifyRequest, grantId: string | undefined, now: Date): void {
  const asker = askerOf({ rp: req.rp.id, via: grantId });
  const ask = req.statements.map(statementKey).sort().join('|');
  // The quiet table too (2026-11-28, audit V-1): a question kept aside must be replaced by its repeat exactly as a card is, or
  // an app tells an out-of-area name from an unknown one by whether repeats pile up against its limit.
  for (const q of [...Object.values(w.pending), ...Object.values(w.quiet ?? {})]) {
    if (q.status !== 'pending' || Date.parse(q.request.expires) <= now.getTime()) continue;
    if (askerOf({ rp: q.request.rp.id, via: q.grantId }) !== asker || q.request.statements.map(statementKey).sort().join('|') !== ask) continue;
    q.status = 'failed';
    q.error = 'asked again: a newer copy of the same question replaced this one';
  }
}

/**
 * Keeps the table of questions bounded. A site can queue a question per page visit, and a replaced or failed copy used to stay for ever,
 * so the sealed wallet grew with every visit. Past MAX_PENDING_KEPT the oldest questions that are no longer waiting (answered, denied,
 * failed, replaced, or expired unanswered) are dropped; a question that can still be answered is kept whatever its age.
 */
/**
 * Waiting questions of one app: its cards and its quiet ones, counted by one rule (2026-11-28, audit V-1): still waiting and not
 * past its time. Until then quiet ones counted by time alone and cards by status alone, so a replaced quiet copy still counted.
 */
const waitingOf = (w: Wallet, grantId: string, now: Date): number =>
  [...Object.values(w.pending), ...Object.values(w.quiet ?? {})].filter(p => p.grantId === grantId && p.status === 'pending' && Date.parse(p.request.expires) > now.getTime()).length;
/**
 * Keeps a question aside, with no card. It is kept and pruned exactly as cards are (prunePending's rule), so get_proof on an old
 * id reads the same for a quiet question as for a card about a name that does not exist (audit V-1).
 */
function keepQuiet(w: Wallet, p: Pending, now: Date): void {
  (w.quiet ??= {})[p.id] = p;
  pruneTable(w.quiet, now);
}

/** A revoked connection's quiet questions go with it (2026-11-28, audit cov2 F5): it can never read them again. */
export function forgetQuietOf(root: string | undefined, grantId: string): void {
  if (readWallet(root) === null) return;
  withWallet(root, () => {
    const w = loadWallet(root);
    const q = Object.values(w.quiet ?? {});
    if (!q.some(p => p.grantId === grantId)) return;
    w.quiet = Object.fromEntries(q.filter(p => p.grantId !== grantId).map(p => [p.id, p]));
    saveWallet(w, root);
  });
}

function prunePending(w: Wallet, now: Date): void {
  pruneTable(w.pending, now);
}
function pruneTable(table: Record<string, Pending>, now: Date): void {
  const all = Object.values(table);
  if (all.length <= MAX_PENDING_KEPT) return;
  const live = (q: Pending) => q.status === 'pending' && Date.parse(q.request.expires) > now.getTime();
  const settled = all.filter(q => !live(q)).sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : 0));
  // Taken first from the asker with the most kept (2026-11-26, audit: one app asking the same thing 205 times erased another app's
  // allowed proof before it fetched it). Oldest first within that asker.
  const byAsker = new Map<string, Pending[]>();
  for (const q of settled) { const k = askerOf({ rp: q.request.rp.id, via: q.grantId }); byAsker.set(k, [...(byAsker.get(k) ?? []), q]); }
  for (let over = all.length - MAX_PENDING_KEPT; over > 0; over--) {
    let most: Pending[] | null = null;
    for (const l of byAsker.values()) if (l.length && (!most || l.length > most.length)) most = l;
    if (!most) break;
    delete table[most.shift()!.id];
  }
}

function submitRequestNow(root: string | undefined, input: unknown, source: 'web' | 'app', grantId?: string, now = new Date(), lane?: string, standing = true, quiet = false): Pending {
  const c = checkRequest(input, now);
  if (!c.ok) throw new Error(c.error);
  const req = c.request;
  const w = loadWallet(root);
  const chestOf = askedItems(req.statements, root);
  // Passed on by a connection, a question is that connection's and that thread's own: the same signed question through another
  // lane gets its own card and its own id, never this one's answer (2026-10-30, red team).
  const id = `v_${(grantId ? sha256(`${requestHash(req)}|${grantId}|${lane ?? ''}`) : requestHash(req)).slice(0, 16)}`;
  if (w.pending[id]) return w.pending[id];
  if (quiet && grantId) {
    if (w.quiet?.[id]) return w.quiet[id];
    replaceSameQuestion(w, req, grantId, now);
    if (waitingOf(w, grantId, now) >= MAX_PENDING_PER_APP) throw new Error('too many questions are waiting for the user');
    const q: Pending = { id, request: req, source, grantId, ...(lane ? { lane } : {}), ...chestOf, created: now.toISOString(), status: 'pending', keyNote: source === 'app' ? 'connected app' : 'first time' };
    keepQuiet(w, q, now);
    saveWallet(w, root);
    return q;
  }
  replaceSameQuestion(w, req, grantId, now);
  if (grantId && waitingOf(w, grantId, now) >= MAX_PENDING_PER_APP) throw new Error('too many questions are waiting for the user');
  if (!grantId) {
    // A website's questions wait only while they can still be answered (at most a day), five per site and twenty in all.
    const waiting = Object.values(w.pending).filter(p => !p.grantId && p.status === 'pending' && Date.parse(p.request.expires) > now.getTime());
    if (waiting.filter(p => p.request.rp.id === req.rp.id).length >= MAX_PENDING_PER_APP || waiting.length >= MAX_PENDING_WEB) throw new Error('too many questions are waiting for you; answer or deny some first');
  }
  const pin = w.pins[req.rp.id];
  const keyNote: Pending['keyNote'] = !pin ? 'first time' : pin.key === req.rp.key ? 'known' : 'KEY CHANGED';
  const p: Pending = { id, request: req, source, ...(grantId ? { grantId } : {}), ...(lane ? { lane } : {}), ...(source === 'web' && !grantId ? { arrival: { fromAsker: standing } } : {}), ...chestOf, created: now.toISOString(), status: 'pending', keyNote };
  w.pending[id] = p;
  prunePending(w, now);
  saveWallet(w, root);
  return byStandingAnswer(root, p, now, standing);
}

/** A question from a connected app, over its own authenticated connection: no signature needed. */
export function appRequest(...a: Parameters<typeof appRequestNow>): Pending {
  return withWallet(a[0], () => appRequestNow(...a));
}
function appRequestNow(root: string | undefined, grant: { id: string; vendor: string; lane?: string }, statements: Statement[], purpose: string, now = new Date(), thanks?: Thanks, priceCredits?: number, quiet = false): Pending {
  const tp = thanksProblem(thanks, now);
  if (tp) throw new Error(tp);
  // Agent-priced requests (experimental, simulated): the caller passes a price only while the person has the experiment on.
  if (priceCredits !== undefined && priceOf(priceCredits) === null) throw new Error('a price is a whole number of credits (simulated), 0 to 10000');
  const w = loadWallet(root);
  const body: RequestBody = {
    v: 1, rp: { id: `app:${grant.id}`, name: grant.vendor, key: '0'.repeat(64) }, nonce: randomBytes(16).toString('hex'),
    statements, purpose: purpose.slice(0, 200), ...(thanks ? { thanks: { what: thanks.what, code: thanks.code, ...(thanks.until ? { until: thanks.until } : {}) } } : {}), ...(priceCredits !== undefined ? { priceCredits } : {}), expires: new Date(now.getTime() + 3_600_000).toISOString(),
  };
  const req: VerifyRequest = { ...body, sig: '' };
  const chestOf = askedItems(req.statements, root);
  replaceSameQuestion(w, req, grant.id, now);
  if (waitingOf(w, grant.id, now) >= MAX_PENDING_PER_APP) throw new Error('too many questions are waiting for the user');
  const id = `v_${requestHash(req).slice(0, 16)}`;
  if (quiet) {
    const q: Pending = { id, request: req, source: 'app', grantId: grant.id, ...(grant.lane ? { lane: grant.lane } : {}), ...chestOf, created: now.toISOString(), status: 'pending', keyNote: 'connected app' };
    keepQuiet(w, q, now);
    saveWallet(w, root);
    return q;
  }
  const p: Pending = { id, request: req, source: 'app', grantId: grant.id, ...(grant.lane ? { lane: grant.lane } : {}), ...chestOf, created: now.toISOString(), status: 'pending', keyNote: 'connected app' };
  w.pending[id] = p;
  prunePending(w, now);
  saveWallet(w, root);
  return byStandingAnswer(root, p, now);
}

const pseudonymSecret = (w: Wallet, rpId: string) => scalarToHex(BigInt(`0x${createHash('sha512').update(`${w.secret}\u0000pseudonym\u0000${rpId}`).digest('hex')}`) % L);

/**
 * Whom the private name is made for. A website's request passed on by a connected app gets a name for that app and that
 * website together, never the one the website knows the person by: the app receives the answer, so it must not collect
 * the person's names at other sites or sign in there as them (2026-10-10).
 */
const nameScope = (p: Pending) => (isRelayed(p) ? `relay\u0000${p.grantId}\u0000${p.request.rp.id}` : p.request.rp.id);

/** You decide. Allowing builds the proofs; denying sends nothing. Either way it is logged. */
/** A website's question that did not arrive from the asking site (a forwarded link), and that would sign the person in. */
export function relayedSignIn(p: Pending): boolean {
  return p.source === 'web' && p.arrival?.fromAsker === false && p.request.statements.some(s => s.type === 'signin');
}
/** The site's name as the card shows it ("shop.example"), or its id as given. */
export function siteName(rpId: string): string {
  try { return new URL(rpId).host || rpId; } catch { return rpId; }
}
export function decide(...a: Parameters<typeof decideNow>): Pending {
  return withWallet(a[0], () => { finishReceipts(a[0]); return decideNow(...a); });
}
/**
 * `opts.always`: the person also asked to answer this question from this asker the same way from now on (offered only once
 * they gave it the same answer before; see ruleOffer). `opts.rule`: answered by that standing answer, not by the person.
 */
function decideNow(root: string | undefined, id: string, decision: 'allow' | 'deny', now = new Date(), opts: { always?: boolean; rule?: string; confirmRelayed?: boolean } = {}): Pending {
  const w = loadWallet(root);
  const p = w.pending[id];
  if (!p) throw new Error('not found');
  if (p.status !== 'pending') {
    // An answer saved just before a stop, whose record was never written, is finished by pressing Allow again: the record is
    // written now (the same proof, nothing new is made or spent), and only then does get_proof serve it.
    if (p.status === 'allowed' && decision === 'allow' && p.response && !proofRecorded(root, p.response.requestHash)) {
      const logged = [...w.log].reverse().find(l => l.requestHash === p.response!.requestHash && l.decision === 'allow');
      appendChained(sentinelPaths(root).egress, 'proof', { rp: p.request.rp.id, vendor: p.request.rp.name, statements: p.request.statements.map(chainKey), bits: logged?.bits ?? 0, requestHash: p.response.requestHash, responseSha256: sha256(canonical(p.response)) });
    }
    return p;
  }
  const req = p.request;
  // A sign-in the person did not open from the site itself (2026-11-27, relayed sign-in): a stranger can forward a site's genuine
  // request with the stranger's own session in it, and an Allow would sign the stranger in as the person. It needs a second
  // confirm; nothing is decided or logged without it.
  if (decision === 'allow' && relayedSignIn(p) && !opts.confirmRelayed) throw new Error(`You did not open this from ${siteName(req.rp.id)}. To sign in there anyway, confirm a second time.`);
  const rh = requestHash(req);
  // Whether a standing answer may be made, judged before this answer is logged (it must be the second same answer).
  const makeRule = !!opts.always && !opts.rule && offered(w, p, decision);
  const asked = { key: req.rp.key, shape: shapeOf(p), ...(opts.rule ? { rule: opts.rule } : {}), ...(p.lane ? { lane: p.lane } : {}) };
  if (Date.parse(req.expires) <= now.getTime()) { p.status = 'failed'; p.error = 'the request expired'; saveWallet(w, root); return p; }
  const keys = req.statements.map(statementKey);
  const attrs = [...new Set(req.statements.flatMap(s => (s.type === 'signin' || s.type === 'chest' ? [] : [s.attr])))];
  const chestIds = [...new Set(req.statements.flatMap(s => (s.type === 'chest' ? [chestItemFor(s, root)?.id ?? ''] : [])).filter(Boolean))];
  // Which item each name means. An answer is the item's that has the name now; a question not answered also stays the item's it was asked of.
  const nowOf = chestItemsOf(req.statements, root);
  const eitherOf = [...nowOf, ...(p.chestOf ?? []).filter(([n, i]) => !nowOf.some(([m, j]) => m === n && j === i))];
  const ofItems = (of: Array<[string, string]>): { chestOf?: Array<[string, string]> } => { if (of.length) p.chestOf = of; return of.length ? { chestOf: of } : {}; };
  const via = p.grantId ? { via: p.grantId } : {};
  // Agent-priced requests (experimental, simulated; src/demand/rewards-ledger.ts): a signed, chained receipt for every request decided
  // here, answered or refused, the refusal charged like an answer. Writes nothing unless the person turned the experiment on; writing it
  // never changes the decision. It holds the request's hash, the asker, the price, the decision and the time: no value. The one thing
  // that does change a decision is a pricing rule the person set (priceQuote above): a priced question below it is not answered.
  // Read once, before the decision, so the floor and the receipt's price come from the same rules.
  const priced = priceQuote(root, w, p, now);
  // The receipt is promised in the write that saves the decision, then written, then the promise is taken out (RW-1, 2026-11-29).
  const owe = (d: ReceiptDecision): OwedReceipt | null => {
    if (pricingState(root) !== 'on') return null;
    const o: OwedReceipt = { requestHash: rh, asker: askerOf({ rp: req.rp.id, via: p.grantId }), ...(req.priceCredits !== undefined ? { price: req.priceCredits } : {}), decision: d, quote: priced, at: now.toISOString() };
    (w.owed ??= []).push(o);
    return o;
  };
  const receipt = (o: OwedReceipt | null) => {
    if (!o) return;
    // Not written (another process holds the ledger, the disk refused): the promise stays for the next time (2026-11-29, referee D3).
    try { writeReceipt(root, { ...o, price: o.price }, now); } catch { return; }
    w.owed = w.owed!.filter(x => x !== o);
    if (!w.owed.length) delete w.owed;
    try { saveWallet(w, root); } catch { /* it is found in the ledger and taken out the next time (finishReceipts) */ }
  };
  // Judged for a Deny as for an Allow: what a refusal says about the value does not depend on which button gave it.
  const a = assess(root, p, now);
  if (decision === 'deny') {
    p.status = 'denied';
    if (opts.rule) p.answeredBy = opts.rule;
    w.log.push({ at: now.toISOString(), rp: req.rp.id, rpName: req.rp.name, keys, attrs, decision: 'deny', bits: 0, requestHash: rh, ...(chestIds.length ? { chest: chestIds } : {}), ...ofItems(eitherOf), ...noCut(a, priced, req.statements), ...via, ...asked });
    if (makeRule) p.ruleMade = addRule(w, p, 'deny', now);
    const o = owe('refused');
    saveWallet(w, root);
    receipt(o);
    return p;
  }
  // A question that could not be proven because of the value is logged too: the app saw a refusal that says something about
  // the value, so it counts against that app's questions. A refusal over a limit says nothing about it.
  const failed = (error: string, counts = false, below = false): Pending => {
    p.status = 'failed';
    p.error = error;
    if (counts) w.log.push({ at: now.toISOString(), rp: req.rp.id, rpName: req.rp.name, keys, attrs, decision: 'deny', bits: 0, requestHash: rh, ...(chestIds.length ? { chest: chestIds } : {}), ...ofItems(eitherOf), ...noCut(a, priced, req.statements), failed: true, ...(below ? { below: true as const } : {}), ...via, ...asked });
    // Refused by a limit, the budget, a missing credential or the value: charged like any refusal.
    const o = owe('refused');
    saveWallet(w, root);
    receipt(o);
    return p;
  };
  if (a.overBudget.length) return failed(`privacy budget reached for ${a.overBudget.join(', ')}: too many different questions about it in ${BUDGET_DAYS} days`);
  if (a.appOver.length) return failed(`this app has asked about ${a.appOver.join(', ')} too many different ways in ${BUDGET_DAYS} days`);
  // A price below the person's floor (experimental, simulated): never charged up to the floor, so not answered. The outcome never
  // depends on a value, and it is counted like the person's own refusal, so the app cannot tell the two apart by what it may still ask,
  // and cannot try one price after another across new questions for free.
  if (priced && !priced.meets) return failed('the price offered does not meet your pricing rules, so nothing was proven (the app sees the same as a refusal)', true, true);
  // A reason that does not come from the value is told first, whatever the lines before it (2026-11-29, referee D1): a false line first made a
  // refused Allow count, a true one did not, so what an app could ask next told the two apart.
  const cannot = a.items.find(i => !i.can && !i.valueBased) ?? a.items.find(i => !i.can);
  if (cannot) return failed(`${cannot.text}: ${cannot.why}`, !!cannot.valueBased);

  const sk = pseudonymSecret(w, nameScope(p));
  const pseudonym = publicFor(sk);
  const presentations: Presentation[] = [];
  for (const s of req.statements) {
    if (s.type === 'signin') continue;
    const ctx = proofContext(req, pseudonym, s);
    if (s.type === 'chest') {
      // Only the proof leaves: a commitment to the value with fresh randomness, never the value.
      const v = chestValue(chestItemFor(s, root)!);
      const r = randomScalar();
      if (s.op === 'atLeast') { const proof = proveAtLeast(v.num!, s.min!, CHEST_BITS, ctx, r); presentations.push({ statement: s, selfAsserted: true, commitment: proof.commitment, proof }); }
      else if (s.op === 'atMost') { const proof = proveAtMost(v.num!, s.max!, CHEST_BITS, ctx, r); presentations.push({ statement: s, selfAsserted: true, commitment: proof.commitment, proof }); }
      else {
        const name = chestScalarName(s.ask);
        const set = s.set!.map(chestText);
        const C = commit(attributeScalar(name, v.text!), r);
        presentations.push({ statement: s, selfAsserted: true, commitment: C.toHex(), proof: proveOneOf(C, set.map(x => attributeScalar(name, x)), set.indexOf(v.text!), r, ctx) });
      }
      continue;
    }
    if (ATTESTED[s.attr]) {
      const h = usable(w, s.attr, now).find(x => valueOk(s, x.value));
      if (!h) return failed(`${describe(s, now)}: no unused, unexpired credential left for it`, true);
      const r = hexToScalar(h.r);
      let proof: Presentation['proof'];
      if (s.type === 'atLeast') proof = proveAtLeast(Number(h.value), s.min, RANGE_BITS[s.attr], ctx, r);
      else if (s.type === 'atMost') proof = proveAtMost(Number(h.value), s.max, RANGE_BITS[s.attr], ctx, r);
      else proof = proveOneOf(commit(attributeScalar('region', h.value), r), (s as Extract<Statement, { type: 'inSet' }>).set.map(x => attributeScalar('region', x)), (s as Extract<Statement, { type: 'inSet' }>).set.indexOf(h.value), r, ctx);
      h.used = true;
      presentations.push({ statement: s, selfAsserted: false, credential: h.credential, proof });
    } else {
      const v = w.self[s.attr]!;
      const proof = proveAtLeast(v, (s as Extract<Statement, { type: 'atLeast' }>).min, RANGE_BITS[s.attr], ctx, randomScalar());
      presentations.push({ statement: s, selfAsserted: true, commitment: proof.commitment, proof });
    }
  }
  // The day only (2026-10-10): nothing checks this field, and the exact moment told an app that collects the answer later
  // (one it passed on, read with get_proof) when the person was at their computer deciding.
  const response: VerifyResponse = { v: 1, requestHash: rh, pseudonym, pop: sign(sk, ['shrugbit-verify-pop', rh]), presentations, created: `${now.toISOString().slice(0, 10)}T00:00:00.000Z` };
  p.status = 'allowed';
  p.response = response;
  if (opts.rule) p.answeredBy = opts.rule;
  if (!w.pins[req.rp.id] && p.source === 'web') w.pins[req.rp.id] = { key: req.rp.key, name: req.rp.name, first: now.toISOString() };
  // A thanks is kept only on a yes, and only as the asker's signed words (checkRequest checked them). Once: a request is decided once.
  if (req.thanks) {
    (w.thanks ??= []).push({ rp: req.rp.id, rpName: req.rp.name, what: req.thanks.what.trim(), code: req.thanks.code, ...(req.thanks.until ? { until: req.thanks.until } : {}), at: now.toISOString(), requestHash: rh });
  }
  const bits = a.items.filter(i => i.newBit).length;
  w.log.push({ at: now.toISOString(), rp: req.rp.id, rpName: req.rp.name, keys, attrs, decision: 'allow', bits, requestHash: rh, ...(chestIds.length ? { chest: chestIds } : {}), ...ofItems(nowOf), ...via, ...asked });
  if (makeRule) p.ruleMade = addRule(w, p, 'allow', now);
  const o = owe('answered');
  saveWallet(w, root);
  // A proof is a free answer (2026-10-27): what a site once offered for it (offerCents) is accepted in the request and ignored.
  appendChained(sentinelPaths(root).egress, 'proof', { rp: req.rp.id, vendor: req.rp.name, statements: req.statements.map(chainKey), bits, requestHash: rh, responseSha256: sha256(canonical(response)) });
  receipt(o);
  return p;
}

// ---------- standing answers (2026-10-28) ----------

/**
 * "Answer this for this site from now on" (2026-10-28), so the person is not asked the same thing again and again. Once the
 * person has given an asker the same answer to the same question, the next card offers to make it standing: from then on
 * that question from that asker (the same website, signed with the same key, or the same connected app, passing on the same
 * website's question or asking its own) is answered the same way without a card. A standing yes still counts against the
 * monthly privacy budget and the asker's own limit: when either is reached, a credential is missing or the value no longer
 * holds, the card comes back to the person instead. A question of another shape (another age, threshold, set or fact, or one
 * more statement) is never covered, and neither is a site whose key changed. Each standing answer is listed on the Verify
 * page, where the person stops it; nothing else ever makes or widens one.
 */
export interface StandingRule {
  id: string;
  /** Who asks: the website, or app:<connection> for anything that came through a connected app. */
  asker: string;
  /** The website or app the question names, its signing key, and the question's shape. */
  rp: string; key: string; shape: string;
  decision: 'allow' | 'deny';
  /** For the page: the asker's name, the app that passes it on, and the question in words when it was made. */
  name: string; via?: string; text: string;
  /**
   * The soft lane it was made on ('' for none), 2026-11-26: it answers only that lane's questions. A rule from a connected app
   * made before lanes were recorded has none and answers nothing, so its question comes back to the person as a card.
   */
  lane?: string;
  /** Which Iron Chest item each question name meant (see Pending.chestOf). */
  chestOf?: Array<[string, string]>;
  created: string; uses: number; last?: string;
}

/** The ages an age check may ask about, for telling today's age check from a cutoff chosen to narrow a birth date. */
const AGE_MIN = 13;
const AGE_MAX = 100;

/**
 * What a question asks, by shape (statements sorted). An age check whose cutoff is the one ageAtLeast gives on that day, or on
 * the day before (a question made just before midnight), is "age:N"; anything else is the statement exactly, so a cutoff moved
 * by a day to narrow a birth date is a new question that no standing answer covers.
 */
export function questionShape(statements: Statement[], at: Date): string {
  const day = (d: Date) => new Map(Array.from({ length: AGE_MAX - AGE_MIN + 1 }, (_, i) => [(ageAtLeast(AGE_MIN + i, d) as { max: number }).max, AGE_MIN + i] as const));
  let today: Map<number, number> | null = null;
  let before: Map<number, number> | null = null;
  return statements.map(s => {
    if (s.type === 'atMost' && s.attr === 'birth_date') {
      today ??= day(at);
      before ??= day(new Date(at.getTime() - 86_400_000));
      const years = today.get(s.max) ?? before.get(s.max);
      if (years !== undefined) return `age:${years}`;
    }
    return statementKey(s);
  }).sort().join('|');
}
const shapeOf = (p: Pending) => questionShape(p.request.statements, new Date(p.created));
const ruleIdentity = (p: Pending) => ({ asker: askerOf({ rp: p.request.rp.id, via: p.grantId }), rp: p.request.rp.id, key: p.request.rp.key, shape: shapeOf(p), lane: p.lane ?? '' });
// A rule's lane: recorded, or '' for a website's rule from before lanes were recorded; an app's rule from before then has none (null) and
// matches no question (2026-11-26, audit: a "from now on" on the Health lane's card answered the Shopping lane's question with no card).
const ruleLane = (r: { lane?: string; via?: string }): string | null => r.lane ?? (r.via ? null : '');
const sameAsker = (r: { asker: string; rp: string; key: string; shape: string; lane?: string; via?: string }, x: { asker: string; rp: string; key: string; shape: string; lane: string }) => r.asker === x.asker && r.rp === x.rp && r.key === x.key && r.shape === x.shape && ruleLane(r) === x.lane;

const RULE_GAP_MS = 60_000;
function ruleFor(w: Wallet, p: Pending): StandingRule | null {
  if (p.keyNote === 'KEY CHANGED') return null;
  const me = ruleIdentity(p);
  return (w.rules ?? []).find(r => sameAsker(r, me)) ?? null;
}

/**
 * Is a standing answer about the Iron Chest items that have its question names now? (C-3, 2026-11-28.) A name can be taken off one item and
 * given to another; an answer given about one item never answers about the other. A rule that kept no item for a name answers nothing once
 * an item has that name, and a chest that cannot be read matches no kept item: the question waits as a card.
 */
function ruleItemsMatch(r: StandingRule, statements: Statement[], root?: string): boolean {
  let owned: ReadonlyMap<string, string>;
  try { owned = new Map(listChest(root).flatMap(x => (x.ask ? [[chestText(x.ask.name), x.id] as const] : [])).reverse()); } catch { return !statements.some(s => s.type === 'chest'); }
  return statements.every(s => {
    if (s.type !== 'chest') return true;
    const n = chestText(s.ask);
    const now = owned.get(n);
    const kept = (r.chestOf ?? []).filter(([x]) => x === n);
    return kept.length ? kept.every(([, id]) => id === now) : now === undefined;
  });
}

/** May the person's answer to this card also make a standing answer? Only when they gave this asker this answer before, by hand. */
function offered(w: Wallet, p: Pending, decision: 'allow' | 'deny'): boolean {
  if (p.status !== 'pending' || p.keyNote === 'KEY CHANGED' || ruleFor(w, p)) return false;
  const me = ruleIdentity(p);
  return w.log.some(e => !e.rule && !e.failed && e.decision === decision && e.key === me.key && e.shape === me.shape && askerOf(e) === me.asker && e.rp === me.rp && (e.lane ?? '') === me.lane);
}

/** For the Verify page and the simulator: does this card offer "and from now on" for this answer? */
export function ruleOffer(root: string | undefined, id: string, decision: 'allow' | 'deny' = 'allow'): boolean {
  const w = readWallet(root);
  const p = w?.pending[id];
  return !!w && !!p && offered(w, p, decision);
}

function addRule(w: Wallet, p: Pending, decision: 'allow' | 'deny', now: Date): string {
  const id = `r_${randomBytes(6).toString('hex')}`;
  w.rules = [...(w.rules ?? []), { id, ...ruleIdentity(p), decision, name: p.request.rp.name, ...(p.grantId ? { via: p.grantId } : {}), text: p.request.statements.map(s => { const sh = questionShape([s], new Date(p.created)); return sh.startsWith('age:') ? `Age is ${sh.slice(4)} or older` : describe(s, now); }).join('; ').slice(0, 300), ...(p.chestOf?.length ? { chestOf: p.chestOf } : {}), created: now.toISOString(), uses: 0 }];
  return id;
}

/**
 * A new question from an asker the person gave a standing answer: answered the same way, with no card, when it can be. A yes
 * that the budget, a limit, a missing credential or the value itself would refuse is left for the person.
 */
function byStandingAnswer(root: string | undefined, p: Pending, now: Date, standing = true): Pending {
  if (!standing) return p;
  const w = loadWallet(root);
  const r = ruleFor(w, p);
  if (!r) return p;
  if (p.request.statements.some(s => s.type === 'chest') && !ruleItemsMatch(r, p.request.statements, root)) return p;
  if (r.decision === 'allow') {
    // While the pricing experiment is on and a floor covers the question (or the rules cannot be read), a standing yes answers nothing,
    // priced or not: it waits for the person. An unpriced question would otherwise beat a low offer, and an app could find the floor
    // by trying offers with nobody pressing anything (referee, 2026-11-27). Off: the rules are not read.
    if (agentRewardsOn(root) && floorCovers(root, areasOf(p.request.statements))) return p;
    // At most one a minute: a burst would spend every credential with no card, and other sites would then get "no credential".
    if (r.last && now.getTime() - Date.parse(r.last) < RULE_GAP_MS) return p;
    const a = assess(root, p, now);
    if (a.overBudget.length || a.appOver.length || a.items.some(i => !i.can)) return p;
  }
  const done = decideNow(root, p.id, r.decision, now, { rule: r.id });
  if (done.status !== (r.decision === 'allow' ? 'allowed' : 'denied')) return done;
  const after = loadWallet(root);
  const kept = (after.rules ?? []).find(x => x.id === r.id);
  if (kept) { kept.uses++; kept.last = now.toISOString(); saveWallet(after, root); }
  return done;
}

/**
 * A lane taken off a connection takes its standing answers with it (2026-11-26), so a lane of the same name added later starts with
 * cards again. Returns how many went.
 */
export function dropLaneRules(root: string | undefined, grantId: string, lane: string): number {
  return withWallet(root, () => {
    const w = readWallet(root);
    if (!w?.rules?.length) return 0;
    const before = w.rules.length;
    w.rules = w.rules.filter(r => !(r.via === grantId && (r.lane === undefined || r.lane === lane)));
    const gone = before - w.rules.length;
    if (gone) saveWallet(w, root);
    return gone;
  });
}

/** The person stops a standing answer: the next such question comes to them again. Returns whether it was there. */
export function stopRule(root: string | undefined, id: string): boolean {
  return withWallet(root, () => {
    const w = loadWallet(root);
    const before = w.rules?.length ?? 0;
    w.rules = (w.rules ?? []).filter(r => r.id !== id);
    if (w.rules.length === before) return false;
    saveWallet(w, root);
    return true;
  });
}

export function pendingById(root: string | undefined, id: string): Pending | null {
  const w = loadWallet(root);
  return w.pending[id] ?? w.quiet?.[id] ?? null;
}

/** What askers gave the person for a yes, newest first (2026-11-05). */
export function thanksKept(root?: string): KeptThanks[] {
  return [...(loadWallet(root).thanks ?? [])].reverse();
}
