/**
 * Agent-priced requests (experimental, simulated), 2026-11-23. An asker (a connected app, an AI agent, a website) may put a price on a
 * yes-or-no question: so many credits (simulated) for asking it. While the person has the experiment on (rewards-setting.ts), every
 * question they decide gets a receipt at the moment it is decided: answered, or refused (by the person, or because a limit or the
 * value refused it). The asker is charged either way: a refusal is information too, so it is counted like an answer.
 *
 * Simulated only. No money moves, Shrugbit holds no balance, nothing is paid out, there is no fee. A receipt says what the asker would
 * owe the person for that one question, in credits (simulated); the counts page adds them up. Nothing here leaves this computer and no network call is made.
 *
 * What a receipt holds: the request's hash, who asked, the price, the decision, the time. Never a value, a question's words, or what
 * was proven. Receipts are one hash-chained log of their own (`agent-rewards.jsonl`, apart from the access and egress logs), sealed
 * with the vault key when the vault is encrypted, like every other vault file, and each is signed with this vault's own receipt key
 * (Ed25519, `agent-rewards-key.json`, made with the first receipt).
 *
 * Fail closed: a ledger, anchor or key that is a link, cannot be read, does not chain, or holds a receipt whose signature does not check
 * makes the experiment unusable: no receipt is written and a priced request is refused (nothing is asked of the person).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ed25519 } from '@noble/curves/ed25519.js';
import { homePaths, writePrivate } from '../home.js';
import { physicalPath, readTextIfExists } from '../secure/vault-fs.js';
import { anchorFile, appendChained, canonical, readChain } from '../sentinel/chain.js';
import { agentRewardsOn, SIMULATED_NOTE } from './rewards-setting.js';
import { loadRules, pricedRight, pricingShapeOk, readRules, type Pricing, type PricingRules, type Quote } from './rewards-pricing.js';

/** The unit, everywhere it is named. Never a currency. */
export const UNIT = 'credits (simulated)';
/** The most one question may be priced at. */
export const MAX_PRICE = 10_000;

export const LEDGER_FILE = 'agent-rewards.jsonl';
export const KEY_FILE = 'agent-rewards-key.json';
const ledgerPath = (root?: string) => path.join(homePaths(root).root, LEDGER_FILE);
const keyPath = (root?: string) => path.join(homePaths(root).root, KEY_FILE);

export type ReceiptDecision = 'answered' | 'refused';
/** What a receipt says: no value of the person's, only the request's hash, the asker, the price, the decision and the time. */
export interface ReceiptBody { v: 1; requestHash: string; asker: string; price: number; unit: typeof UNIT; decision: ReceiptDecision; at: string; /** How the price came to be (2026-11-27, experimental): signed with the receipt. Absent on receipts made before, or with no asked price. */ pricing?: Pricing }
export interface Receipt extends ReceiptBody { signer: string; sig: string }

const te = new TextEncoder();
const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');
const unhex = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));
/** The exact bytes a receipt's signature covers: a domain tag and the seven fields, canonical JSON. */
export const receiptBytes = (b: ReceiptBody): Uint8Array => {
  const base = { v: b.v, requestHash: b.requestHash, asker: b.asker, price: b.price, unit: b.unit, decision: b.decision, at: b.at };
  // A receipt with a pricing block is signed under its own tag with the block inside, so a block cannot be removed or added afterwards.
  return te.encode(canonical(b.pricing ? ['shrugbit-agent-reward-receipt-v2', { ...base, pricing: b.pricing }] : ['shrugbit-agent-reward-receipt-v1', base]));
};

/** A price as an asker may send it: a whole number of credits (simulated), 0 to MAX_PRICE. Anything else is null. */
export function priceOf(x: unknown): number | null {
  return Number.isInteger(x) && (x as number) >= 0 && (x as number) <= MAX_PRICE ? (x as number) : null;
}

const isLink = (f: string): boolean | 'error' => {
  try { return fs.lstatSync(f).isSymbolicLink(); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? false : 'error'; }
};

/** The receipt key's public half, or null when there is none yet. Throws when it is there and is not exactly one Shrugbit wrote. */
function readKey(root?: string): { sk: Uint8Array; pub: string } | null {
  const f = keyPath(root);
  if (isLink(f) !== false) throw new Error('the receipt key is not a plain file');
  const raw = readTextIfExists(f);
  if (raw === null) return null;
  const j = JSON.parse(raw) as { v?: unknown; sk?: unknown };
  if (j?.v !== 1 || typeof j.sk !== 'string' || !/^[0-9a-f]{64}$/.test(j.sk)) throw new Error('the receipt key is damaged');
  const sk = unhex(j.sk);
  return { sk, pub: hex(ed25519.getPublicKey(sk)) };
}

/** The vault's receipt key as a signer (its public half and a sign function; the secret half stays here), or null when there is none or it is damaged. */
export function receiptSigner(root?: string): { pub: string; sign: (message: Uint8Array) => string } | null {
  try {
    const k = readKey(root);
    return k ? { pub: k.pub, sign: m => hex(ed25519.sign(m, k.sk)) } : null;
  } catch { return null; }
}

/** The only fields a receipt has. Anything more was not written by Shrugbit (and no signature covers it). */
const RECEIPT_KEYS = new Set(['v', 'requestHash', 'asker', 'price', 'unit', 'decision', 'at', 'pricing', 'signer', 'sig']);

/** Is this a receipt in shape, signed with this key? Says nothing about whether its price is right (see `verifyReceipt`). */
export function signatureOk(r: unknown, pub: string): boolean {
  try {
    const x = r as Receipt;
    if (!x || typeof x !== 'object' || x.signer !== pub || typeof x.sig !== 'string' || !/^[0-9a-f]{128}$/.test(x.sig)) return false;
    if (!Object.keys(x).every(k => RECEIPT_KEYS.has(k))) return false;
    if (x.pricing !== undefined && !pricingShapeOk(x.pricing)) return false;
    if (x.v !== 1 || x.unit !== UNIT || (x.decision !== 'answered' && x.decision !== 'refused') || priceOf(x.price) === null) return false;
    if (typeof x.at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x.at)) return false;
    return ed25519.verify(unhex(x.sig), receiptBytes(x), unhex(pub), { zip215: false });
  } catch { return false; }
}

/**
 * Does this receipt check out with this key? A receipt with any field changed does not, and neither does a signed one that charges
 * more than was offered or a price its own pricing block does not give.
 */
export function verifyReceipt(r: unknown, pub: string): boolean {
  if (!signatureOk(r, pub)) return false;
  const x = r as Receipt;
  return x.pricing === undefined || pricedRight(x.price, x.pricing);
}

export interface LedgerCheck { ok: boolean; why: string | null; receipts: Receipt[]; brokenAt: number | null; signer: string | null }

/**
 * The whole ledger, checked: no link in place of the ledger, its anchor or the key; the chain unbroken; nothing unreadable inside it;
 * every receipt signed by this vault's key. Reads only; never writes or makes a file.
 */
/**
 * The ledger last found whole, per ledger file (2026-11-23, referee): every tool listing, get_offer, priced request, decision and Verify
 * page checks the ledger, and checking every signature each time grew with the ledger. `stamps` is what the disk says of the ledger, its
 * anchor and the key (device, inode, size, change and modification times, read with `stat`); `ctime` changes on every write and cannot
 * be set back by a program, so any edit, append, replacement or removal changes it. Same stamps and the same key: the answer stands.
 * Otherwise the whole chain is read and checked again, and signatures are checked only after the last entry known good, and only when
 * that entry is still there with the same chain hash (each entry's hash covers every entry before it, so the earlier ones are then
 * unchanged byte for byte). Only a ledger found whole is kept here; anything else is checked in full every time.
 */
interface Verified { stamps: string; signer: string | null; count: number; lastHash: string; receipts: Receipt[] }
const verified = new Map<string, Verified>();
const stampOf = (f: string): string => {
  try { const s = fs.statSync(physicalPath(f)); return `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`; } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'none' : 'error'; }
};
/** For tests: how many signatures checkLedger checked since the last reset. */
export const ledgerStats = { signaturesChecked: 0 };

export function checkLedger(root?: string): LedgerCheck {
  const bad = (why: string, brokenAt: number | null = null): LedgerCheck => ({ ok: false, why, receipts: [], brokenAt, signer: null });
  let f = '';
  try {
    f = ledgerPath(root);
    for (const x of [f, anchorFile(f), keyPath(root)]) if (isLink(x) !== false) { verified.delete(path.resolve(f)); return bad('a ledger file is a link or cannot be looked at'); }
    const stamps = [f, anchorFile(f), keyPath(root)].map(stampOf).join('|');
    // The key is read every time: a locked vault refuses here, and a key changed under the same stamps cannot pass.
    const key = readKey(root);
    const known = verified.get(path.resolve(f));
    if (known && !stamps.includes('error') && known.stamps === stamps && known.signer === (key?.pub ?? null)) {
      return { ok: true, why: null, receipts: [...known.receipts], brokenAt: null, signer: known.signer };
    }
    verified.delete(path.resolve(f));
    const c = readChain<Receipt>(f);
    if (!c.ok) return bad(`the ledger's chain is broken: ${c.reason ?? 'unknown'}`, c.brokenAt);
    if (c.skipped > 0) return bad('part of the ledger cannot be read');
    if (c.entries.length && !key) return bad('the ledger has receipts but its key is missing');
    const from = known && key && known.signer === key.pub && known.count > 0 && c.entries.length >= known.count && c.entries[known.count - 1].h === known.lastHash ? known.count : 0;
    for (let i = 0; i < c.entries.length; i++) {
      const e = c.entries[i];
      if (e.type !== 'receipt') return bad(`receipt ${e.seq} does not carry a valid signature`, e.seq);
      if (i < from) continue;
      ledgerStats.signaturesChecked++;
      if (!verifyReceipt(e.data, key!.pub)) return bad(`receipt ${e.seq} does not carry a valid signature`, e.seq);
    }
    const receipts = c.entries.map(e => e.data);
    if (!stamps.includes('error')) verified.set(path.resolve(f), { stamps, signer: key?.pub ?? null, count: c.entries.length, lastHash: c.entries.at(-1)?.h ?? '', receipts: [...receipts] });
    return { ok: true, why: null, receipts, brokenAt: null, signer: key?.pub ?? null };
  } catch (e) {
    if (f) verified.delete(path.resolve(f));
    return bad(`the ledger cannot be read: ${(e as Error).message.slice(0, 120)}`);
  }
}

/** 'off' (the setting is off: prices are ignored), 'on', or 'unusable' (on, but the ledger cannot be trusted: prices are refused). */
export function pricingState(root?: string): 'off' | 'on' | 'unusable' {
  if (!agentRewardsOn(root)) return 'off';
  return checkLedger(root).ok ? 'on' : 'unusable';
}

/** Null when a request with this price may go on; else why it is refused. Off ignores the price; unusable refuses it. */
export function priceRefusal(root: string | undefined, price: unknown): string | null {
  if (price === undefined || price === null) return null;
  const st = pricingState(root);
  if (st === 'off') return null;
  if (st === 'unusable') return 'Priced requests are unavailable: the rewards ledger on this computer cannot be checked, so nothing was asked.';
  return priceOf(price) === null ? `a price is a whole number of ${UNIT}, 0 to ${MAX_PRICE}` : null;
}

/**
 * Writes the receipt for one decided request, signed and chained, when the experiment is on and its ledger checks out. Returns the
 * receipt, or null when nothing was written (off, unusable, or a field out of shape). Never throws: writing a receipt never changes a
 * decision. Writes nothing at all while the setting is off.
 */
export function recordReceipt(...a: Parameters<typeof writeReceipt>): Receipt | null {
  try { return writeReceipt(...a); } catch { return null; }
}
/** The same, for a caller that keeps a promise of the receipt: null for one that can never be written (a field out of shape); throws for one that cannot be written now. */
export function writeReceipt(root: string | undefined, r: { requestHash: string; asker: string; price: unknown; decision: ReceiptDecision; /** What the person's pricing rules said about this offer, read once before the decision (rewards-pricing.ts). */ quote?: Quote | null }, now = new Date()): Receipt | null {
  if (pricingState(root) !== 'on') throw new Error('the rewards ledger cannot be written now');
  const price = r.price === undefined ? 0 : priceOf(r.price);
  if (price === null || !/^[0-9a-f]{64}$/.test(r.requestHash) || typeof r.asker !== 'string' || !r.asker || r.asker.length > 300) return null;
  if (r.decision !== 'answered' && r.decision !== 'refused') return null;
  let key = readKey(root);
  if (!key) {
    const sk = ed25519.utils.randomSecretKey();
    writePrivate(keyPath(root), `${JSON.stringify({ v: 1, sk: hex(sk) })}\n`);
    key = readKey(root)!;
  }
  // The rules' price, or the offer where none applies. Never above the offer: a quote that says more writes nothing.
  const q = r.price !== undefined ? r.quote ?? null : null;
  if (q && (priceOf(q.price) === null || (q.pricing ? q.pricing.asked !== price || !pricedRight(q.price, q.pricing) : q.price !== price))) return null;
  const body: ReceiptBody = { v: 1, requestHash: r.requestHash, asker: r.asker, price: q ? q.price : price, unit: UNIT, decision: r.decision, at: now.toISOString(), ...(q?.pricing ? { pricing: q.pricing } : {}) };
  const receipt: Receipt = { ...body, signer: key.pub, sig: hex(ed25519.sign(receiptBytes(body), key.sk)) };
  appendChained(ledgerPath(root), 'receipt', receipt, now);
  return receipt;
}

/** The counts the page shows: numbers only, never an asker, a hash or a question. */
export interface RewardCounts { on: boolean; usable: boolean; why: string | null; requests: number; answered: number; refused: number; credits: number; note: string; unit: string; /** The pricing rules in force, shown only while on. */ rules?: PricingRules; /** The saved rules cannot be read: no priced question is answered until they are saved again. */ rulesUnreadable?: true }

export function rewardCounts(root?: string): RewardCounts {
  const on = agentRewardsOn(root);
  const c = checkLedger(root);
  const rs = c.ok ? c.receipts : [];
  return {
    on, usable: c.ok, why: c.ok ? null : 'The ledger on this computer cannot be checked, so no counts are shown and a connected app\'s priced requests are refused. A website\'s request is not checked against the ledger: it is asked as usual, and no receipt is written for it.',
    requests: rs.length, answered: rs.filter(r => r.decision === 'answered').length, refused: rs.filter(r => r.decision === 'refused').length,
    credits: rs.reduce((n, r) => n + r.price, 0), note: SIMULATED_NOTE, unit: UNIT, ...(on ? { rules: readRules(root), ...(loadRules(root) ? {} : { rulesUnreadable: true as const }) } : {}),
  };
}
