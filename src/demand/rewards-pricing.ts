/**
 * Pricing rules for agent-priced requests (experimental, simulated), 2026-11-27. Behind the same switch as the ledger
 * (rewards-setting.ts): while it is off no question reads these rules (a restore does). Simulated only: no money moves, Shrugbit holds no balance.
 *
 * One rule above the others: **a receipt never charges more than the asker offered.** Where the person's rules ask for more than the
 * offer, the question is not answered (the asker sees a refusal); the price is never raised past the offer to fit.
 *
 * The person may set three rules:
 *   1. Proof pricing: a yes-or-no proof costs a percentage of the offer (default 100, no change). It only lowers.
 *   2. A floor per area of life: the least offer the person answers for a question in that area (default none).
 *   3. A fair-asker multiplier (default off): the more different questions one asker put in 30 days, the higher that asker's floor.
 *      1.0 for the first question, plus 0.25 for each further one, at most 3.0 (reached at the ninth), never above MAX_PRICE.
 *      With no floor there is nothing to multiply. The asker can always meet it by offering more.
 * A priced question whose offer is below the (multiplied) floor is refused when the person presses Allow, whatever any value is,
 * and is charged like any refusal: the offer after the proof percentage, the same as if there were no floor. A question with no
 * price is outside all three rules when the person answers it. While a floor covers a question's area, a standing yes answers
 * nothing there, priced or not: it waits for the person. A receipt carries a record (`Pricing`), signed with it, only
 * when a rule changed its number; a refusal below the floor records nothing about the floor.
 *
 * Fail closed: a missing settings file is the defaults. One that is a link, unreadable, damaged or holds anything out of range is not
 * trusted: no priced question is answered until the person saves the rules again, and nothing is ever charged above the offer.
 */
import fs from 'node:fs';
import path from 'node:path';
import { homePaths, writePrivate } from '../home.js';
import { readTextIfExists } from '../secure/vault-fs.js';
import { SILOS } from '../context/silo.js';

export const PRICING_FILE = 'agent-rewards-pricing.json';
export const MAX_PRICE = 10_000;
/** The areas a floor may be set for: the nine areas of life Shrugbit sorts notes into, plus "chest" for Iron Chest questions. */
export const FLOOR_AREAS: readonly string[] = [...SILOS, 'chest'];
export interface PricingRules { proofPercent: number; floors: Record<string, number>; fairAsker: boolean }
export const DEFAULT_RULES: PricingRules = { proofPercent: 100, floors: {}, fairAsker: false };

/** What a receipt records about how its price came to be. Signed with the receipt. */
export interface Pricing {
  /** What the asker offered. */ asked: number;
  /** "proof": a yes-or-no question; "other": it also asked for a sign-in. */ kind: 'proof' | 'other';
  /** The percentage applied to a proof (100 = none). */ proofPercent: number;
  /** The areas the question touched. */ areas?: string[];
  /** The highest floor among them (0 = none). */ floor?: number;
  /** Distinct questions this asker put in 30 days, this one included. */ questions?: number;
  /** The fair-asker multiplier in percent (100 = none). */ fairPercent?: number;
}

const file = (root?: string) => path.join(homePaths(root).root, PRICING_FILE);
const whole = (x: unknown, lo: number, hi: number): x is number => Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi;

const defaults = (): PricingRules => ({ ...DEFAULT_RULES, floors: {} });

/** The rules in a saved file, only when every field is one Shrugbit writes. Anything else is null: a floor is never silently dropped. */
export function parseRules(j: unknown): PricingRules | null {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const o = j as Record<string, unknown>;
  if (o.v !== 1 || !whole(o.proofPercent, 0, 100) || typeof o.fairAsker !== 'boolean' || !o.floors || typeof o.floors !== 'object' || Array.isArray(o.floors)) return null;
  const floors: Record<string, number> = {};
  for (const [k, v] of Object.entries(o.floors as Record<string, unknown>)) {
    if (!FLOOR_AREAS.includes(k) || !whole(v, 1, MAX_PRICE)) return null;
    floors[k] = v;
  }
  return { proofPercent: o.proofPercent, floors, fairAsker: o.fairAsker };
}

/** The rules in this folder: the defaults when there is no file, null when there is one that cannot be trusted. */
export function loadRulesIn(dir: string): PricingRules | null {
  try {
    const f = path.join(dir, PRICING_FILE);
    try { if (fs.lstatSync(f).isSymbolicLink()) return null; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return null; }
    const raw = readTextIfExists(f);
    return raw === null ? defaults() : parseRules(JSON.parse(raw));
  } catch { return null; }
}
export function loadRules(root?: string): PricingRules | null {
  try { return loadRulesIn(homePaths(root).root); } catch { return null; }
}

/** For showing: the saved rules, or the defaults when they cannot be trusted. A decision never uses this (see `quoteFor`). */
export function readRules(root?: string): PricingRules {
  return loadRules(root) ?? defaults();
}

/** Saves a change to the rules. A field that is not valid is refused with a plain sentence and nothing is saved. */
export function setRules(patch: { proofPercent?: unknown; floors?: unknown; fairAsker?: unknown }, root?: string): PricingRules {
  const saved = loadRules(root);
  // Over a file that cannot be trusted a part of the rules would silently drop the rest: all three are needed to replace it.
  if (!saved && (patch.proofPercent === undefined || patch.floors === undefined || patch.fairAsker === undefined)) throw new Error('The saved pricing rules cannot be read. Send all three to replace them.');
  const cur = saved ?? defaults();
  if (patch.proofPercent !== undefined) {
    if (!whole(patch.proofPercent, 0, 100)) throw new Error('The proof price is a whole percent of the asked price, 0 to 100.');
    cur.proofPercent = patch.proofPercent;
  }
  if (patch.floors !== undefined) {
    if (!patch.floors || typeof patch.floors !== 'object' || Array.isArray(patch.floors)) throw new Error('Floors are a price per area of life.');
    for (const [k, v] of Object.entries(patch.floors as Record<string, unknown>)) {
      if (!FLOOR_AREAS.includes(k)) throw new Error(`"${k.slice(0, 40)}" is not an area of life Shrugbit knows.`);
      if (!whole(v, 0, MAX_PRICE)) throw new Error(`A floor is a whole number of credits (simulated), 0 to ${MAX_PRICE}.`);
      if (v === 0) delete cur.floors[k]; else cur.floors[k] = v;
    }
  }
  if (patch.fairAsker !== undefined) {
    if (typeof patch.fairAsker !== 'boolean') throw new Error('The fair-asker rule is either on or off.');
    cur.fairAsker = patch.fairAsker;
  }
  writePrivate(file(root), `${JSON.stringify({ v: 1, ...cur, at: new Date().toISOString() })}\n`);
  return cur;
}

/** The fair-asker multiplier, in percent, for an asker's distinct questions in 30 days: 100 for the first, 25 more for each further one, at most 300. */
export const fairPercentFor = (questions: number): number => Math.min(300, 100 + 25 * Math.max(0, questions - 1));

/** The least offer answered: the floor times the multiplier, rounded up, never above MAX_PRICE. 0 with no floor. */
export const minimumFor = (floor: number, fairPercent: number): number => Math.min(MAX_PRICE, Math.ceil((floor * fairPercent) / 100));

/** The price a pricing block gives: the offer after the proof percentage, raised to the minimum only when the offer covers it. */
export function priceFrom(p: Pricing): number {
  const due = p.kind === 'proof' ? Math.floor((p.asked * p.proofPercent) / 100) : p.asked;
  const minimum = minimumFor(p.floor ?? 0, p.fairPercent ?? 100);
  return minimum <= p.asked ? Math.max(due, minimum) : due;
}

/** Whether a recorded price is one its pricing block gives, and not above what the asker offered. */
export const pricedRight = (price: number, p: Pricing): boolean => price <= p.asked && price === priceFrom(p);

export interface Quote {
  /** Whether the offer covers the person's rules. False: the question is not answered. */ meets: boolean;
  /** What the receipt charges, answered or refused. Never above the offer. */ price: number;
  /** Present only when a rule changed the number: then the price is not the offer, or a floor raised it. */ pricing?: Pricing;
}

/** What the rules say about one offer. */
export function quote(rules: PricingRules, asked: number, ctx: { kind: 'proof' | 'other'; areas: string[]; questions: number }): Quote {
  const areas = [...new Set(ctx.areas)].sort();
  const floor = Math.max(0, ...areas.map(a => rules.floors[a] ?? 0));
  const fairPercent = rules.fairAsker ? fairPercentFor(ctx.questions) : 100;
  const meets = minimumFor(floor, fairPercent) <= asked;
  const plain: Pricing = { asked, kind: ctx.kind, proofPercent: rules.proofPercent };
  const full: Pricing = { ...plain, areas, floor, ...(rules.fairAsker ? { questions: ctx.questions, fairPercent } : {}) };
  const price = priceFrom(full);
  // A receipt says no more about the rules than it must. Where no rule changed the number it carries no record at all, so it is a
  // receipt as made before these rules existed. The floor, the areas and the count are written only when they raised the price.
  const pricing = price > priceFrom(plain) ? full : price < asked ? plain : undefined;
  return { meets, price, ...(pricing ? { pricing } : {}) };
}

/** The quote for a decision, from the saved rules. Never throws; rules that cannot be read answer nothing priced (fail closed). */
export function quoteFor(root: string | undefined, asked: number, ctx: () => { kind: 'proof' | 'other'; areas: string[]; questions: number }): Quote {
  try {
    const rules = loadRules(root);
    return rules ? quote(rules, asked, ctx()) : { meets: false, price: asked };
  } catch {
    return { meets: false, price: asked };
  }
}

/** Whether a floor covers a question touching these areas: one of them has a floor, or the saved rules cannot be read. Never throws. */
export function floorCovers(root: string | undefined, areas: string[]): boolean {
  try {
    const rules = loadRules(root);
    return !rules || areas.some(a => (rules.floors[a] ?? 0) > 0);
  } catch {
    return true;
  }
}

const PRICING_KEYS = new Set(['asked', 'kind', 'proofPercent', 'areas', 'floor', 'questions', 'fairPercent']);

/** Whether a recorded pricing block is well formed and holds no other field (a receipt with a malformed one does not verify). */
export function pricingShapeOk(x: unknown): x is Pricing {
  const p = x as Pricing;
  if (!p || typeof p !== 'object' || Array.isArray(p) || !Object.keys(p).every(k => PRICING_KEYS.has(k))) return false;
  return whole(p.asked, 0, MAX_PRICE) && (p.kind === 'proof' || p.kind === 'other') && whole(p.proofPercent, 0, 100)
    && (p.areas === undefined || (Array.isArray(p.areas) && p.areas.every(a => typeof a === 'string' && FLOOR_AREAS.includes(a))))
    && (p.floor === undefined || whole(p.floor, 0, MAX_PRICE)) && (p.questions === undefined || whole(p.questions, 0, 1_000_000))
    && (p.fairPercent === undefined || whole(p.fairPercent, 100, 300));
}
