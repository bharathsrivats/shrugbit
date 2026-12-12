/**
 * A standing rule the person grants, one tag at a time: "approve the helper's cards
 * for this tag for me". While a tag's rule is live, a suggestion the helper stores for that tag is approved as the person's own tap
 * would approve it, and written down so that one tap takes it back.
 *
 * What it guarantees:
 * - Only the person turns it on: the app's own page (a request that carries an app's key is refused, server.ts) or a typed yes at a
 * terminal. No app, no model and no tool can; nothing here is reachable from a connection.
 * - A grant is kept with a keyed code of its tag, the tag's area and its dates (the vault's own key). A grant written by hand, copied
 * to another tag, or with changed dates does not count. A file that cannot be read, or is a link, counts as no grant (fail closed).
 * - A restore brings no grant back, and turning the helper off ends every grant: on again starts with none.
 * - Everyday tags of the person's own only: never a tag filed in a locked area, never a built-in tag, whatever the locked-areas
 * switch says. Only with the model server on this computer.
 * - Only an agreement the helper made AFTER the grant, and only one that passed the two-topic guard (helper.ts): a sentence with a
 * second subject is never approved by it.
 * - It approves only what a one-tap card on the Review page would hold at that moment: the server passes it the page's own queue, so
 * every rule of that page (a locked or sensitive area in or near the sentence, a note that touches one, a close call, a line that
 * is not waiting) has already removed what it must.
 * - Risk control: with the grant the person chooses a bound, "at most 1 wrong in 100" unless they pick another of
 * RULE_BOUNDS. Every suggestion has a confidence level 1 to RULE_LEVELS from signals that can each only lower it (ruleLevel). The
 * rule approves a suggestion only at or above a threshold level, and the threshold is never a hand-set cut: it is the loosest level
 * for which the exact upper limit (Clopper-Pearson) of the wrong rate, counted on the person's OWN answers to the helper's cards
 * (a card approved as suggested is right; a card answered otherwise, kept private, or an approval of the rule taken back or
 * changed is wrong), is at or under the bound, at 95% confidence over all levels together (ruleThreshold). With too few answers no level is certified and
 * the rule approves nothing: about 460 answers with none wrong certify 1 in 100, about 230 certify 2 in 100. Every answer and every undo moves the counts. Only counts are kept.
 * - A card for a sentence that waits on an unsure filing (helper.ts, `unsure`) has a record of its own: the person's answers to such
 * cards are counted apart, and the rule approves such a card only at a level that THOSE answers certify for the bound. That
 * record starts empty, so at first no such card is approved, whatever the other record holds. Neither record counts for the other.
 * - Only in an encrypted vault: a vault without encryption cannot grant it, and a grant counts only while the vault is encrypted.
 * The grants, the counts, the approvals and the never list are kept as one store under one keyed code (the vault's own key, with
 * the vault's id): counts, approvals or a never list changed outside Shrugbit, or carried over from before encryption was turned
 * on, make the store count as no grant and no counts.
 * - It ends by itself after RULE_DAYS days unless the person grants it again.
 * - It pauses itself: when RULE_PAUSE_AT or more of a tag's last RULE_PAUSE_WINDOW approvals were taken back or changed by the
 * person, that tag's rule stops until the person grants it again.
 * - Every approval, undo, grant, end and pause is written to the decisions log (the tag and the sentence's key, never its words),
 * and the last approvals are listed with an Undo each. A sentence the person took back is never approved by the rule again.
 */
import fs from 'node:fs';
import path from 'node:path';
import { homePaths, writePrivate } from '../home.js';
import { timingSafeEqual } from 'node:crypto';
import { physicalPath, readTextIfExists, vaultStatus } from '../secure/vault-fs.js';
import { vaultCode } from '../secure/vault-secret.js';
import { listTags, type Tag } from '../context/tags.js';
import { appendDecisionRecord, loadState, recordUser, spanKey } from '../sentinel/state.js';
import { recordAnswers, refusedAnswers } from '../sentinel/one-answer.js';
import { withFileLock } from '../sentinel/chain.js';
import { endpoint } from '../understand/ollama.js';
import { helperOn, offerable } from './helper.js';
import { strictFilingOn } from '../sentinel/strict-filing.js';

export const RULE_FILE = 'helper-rule.json';
/** A grant lasts this many days, then ends unless the person grants it again. */
export const RULE_DAYS = 30;
/** The pause: this many or more of a tag's last RULE_PAUSE_WINDOW approvals taken back or changed (written down before any measurement). */
export const RULE_PAUSE_WINDOW = 20;
export const RULE_PAUSE_AT = 2;
/** The most approvals remembered for the list and the pause; the oldest leave first. */
export const RULE_KEPT = 500;
export const RULE_LOG = { grant: 'helper-rule-grant', end: 'helper-rule-end', approve: 'helper-rule-approve', undo: 'helper-rule-undo', pause: 'helper-rule-pause', carry: 'helper-rule-carry' } as const;
/** The bounds a person may choose: at most this share of the rule's approvals wrong. The default is the second. */
export const RULE_BOUNDS = [0.005, 0.01, 0.02] as const;
export const RULE_DEFAULT_BOUND = 0.01;
/** Confidence levels of a suggestion, 1 (least sure) to RULE_LEVELS. */
export const RULE_LEVELS = 5;
export const RULE_LABEL = 'Approve the helper\'s cards for this tag for me';
/** What the page and the command say when the vault is not encrypted. */
export const RULE_NEEDS_ENCRYPTION = 'The standing rule needs an encrypted vault: turn on encryption first.';
export const RULE_NOTE = `While this is on, a suggestion the helper makes for this tag is approved without your tap and reaches the apps you gave this tag, but only the kind of suggestion that your own answers to its cards have shown to be wrong at most 1 time in 100 (with 95% confidence). It counts as right the cards you approved as suggested and its own approvals you did not undo or change; any other answer, and any approval you undo or change, counts as wrong. About 460 right answers with none wrong are needed, so at first it approves nothing. Each one is listed here with Undo. It ends after ${RULE_DAYS} days, when you turn the helper off, and by itself when you take back ${RULE_PAUSE_AT} of its last ${RULE_PAUSE_WINDOW}. A wrong suggestion would reach an app before you see it.`;

export interface RuleGrant { at: string; until: string; code: string; paused?: string; /** The bound the person chose (one of RULE_BOUNDS). */ bound: number }
export interface RuleApproval { fileId: string; key: string; tag: string; at: string; undone?: string; level?: number; /** A card for a sentence that waited on an unsure filing. */ unsure?: true; /** When the person's own answer was found to differ from it (counted once as a wrong card). */ changed?: string }
/** The person's own answers to the helper's cards, per exact confidence level: how many, and how many of them were not as suggested. Counts only. */
export type RuleCounts = Array<[number, number]>;
interface Store { v: 1; grants: Record<string, RuleGrant>; recent: RuleApproval[]; never: string[]; cal: RuleCounts; /** The same counts for cards of sentences that waited on an unsure filing: a record of their own. */ calU: RuleCounts }
const noCounts = (): RuleCounts => Array.from({ length: RULE_LEVELS }, () => [0, 0] as [number, number]);
const EMPTY = (): Store => ({ v: 1, grants: {}, recent: [], never: [], cal: noCounts(), calU: noCounts() });

/** The exact one-sided upper limit of a rate after `wrong` of `n` (Clopper-Pearson) at the given confidence. 1 when there is nothing to go on. */
export function upperLimit(wrong: number, n: number, confidence = 0.95): number {
  if (!(n > 0) || wrong >= n) return 1;
  // P(X <= wrong | n, p), summed in logs so thousands of answers do not underflow.
  const tail = (p: number): number => {
    let logPmf = n * Math.log1p(-p), sum = Math.exp(logPmf);
    for (let i = 0; i < wrong; i++) { logPmf += Math.log((n - i) / (i + 1)) + Math.log(p) - Math.log1p(-p); sum += Math.exp(logPmf); }
    return sum;
  };
  let lo = wrong / n, hi = 1;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (tail(mid) > 1 - confidence) lo = mid; else hi = mid; }
  return hi;
}
/**
 * The threshold for a bound from the labelled counts: the loosest level that passes twice, on the cards at that level or above
 * together and on its own cards alone, each with an exact upper limit at or under the bound. The RULE_LEVELS levels are tested
 * together, so each is held to 1 - 0.05 / RULE_LEVELS confidence (Bonferroni): whichever level is chosen, the chance that its true
 * wrong rate is over the bound stays at most 5%. A level whose own cards were wrong more often than the bound stops the search: no
 * level at or below it is the threshold, however clean the levels around it. Null when no level passes: nothing is approved. A level
 * with no answered card of its own is never the threshold. Never a hand-set number.
 */
export function ruleThreshold(counts: RuleCounts, bound: number): number | null {
  if (!RULE_BOUNDS.includes(bound as never)) return null;
  if (!Array.isArray(counts) || counts.length !== RULE_LEVELS) return null;
  for (const c of counts) if (!c || !Number.isInteger(c[0]) || !Number.isInteger(c[1]) || c[0] < 0 || c[1] < 0 || c[1] > c[0]) return null;
  const confidence = 1 - 0.05 / RULE_LEVELS;
  let n = 0, wrong = 0, chosen: number | null = null;
  for (let level = RULE_LEVELS; level >= 1; level--) {
    const c = counts[level - 1];
    n += c[0]; wrong += c[1];
    // A level shown worse than the bound by its own cards: neither it nor any looser level is certified through the cleaner ones.
    if (c[0] > 0 && c[1] / c[0] > bound) break;
    // Never a level the person has not answered a single card at, nor one whose own cards are too few: what was never seen is not
    // certified by what was.
    if (c[0] > 0 && upperLimit(c[1], c[0], confidence) <= bound && upperLimit(wrong, n, confidence) <= bound) chosen = level;
  }
  return chosen;
}
/**
 * How sure a suggestion is, 1 to RULE_LEVELS, or 0 when the rule may never approve it. Each signal can only lower it: no guard mark
 * (0); the sorter's second guess, asked after its first was turned down (1); the sorter's runner-up scoring 0.25 or more (2), 0.15
 * or more (3); no neighbouring sentence of the note with the same first guess (4). Unknown evidence counts as the lower level.
 */
export function ruleLevel(c: { single: boolean; second: boolean; runnerUp: number | null; neighbourAgrees: boolean }): number {
  if (c.single !== true) return 0;
  if (c.second) return 1;
  if (c.runnerUp === null || !(c.runnerUp < 0.25)) return 2;
  if (!(c.runnerUp < 0.15)) return 3;
  return c.neighbourAgrees ? 5 : 4;
}

const at = (root: string | undefined) => path.join(homePaths(root).root, RULE_FILE);
const isLink = (f: string): boolean => {
  try { const st = fs.lstatSync(f); return st.isSymbolicLink() || st.nlink > 1; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false; throw e; }
};
const locked = <R>(root: string | undefined, fn: () => R): R => withFileLock(`${at(root)}.lock`, fn, 'the helper\'s standing rules are busy in another Shrugbit process; try again');
const isDate = (x: unknown): x is string => typeof x === 'string' && x.length <= 40 && Number.isFinite(Date.parse(x));
/** An encrypted vault, open, whole, and not part-way through turning encryption on or off. Anything unreadable is not. */
const encryptedVault = (root: string | undefined): boolean => {
  try { const st = vaultStatus(homePaths(root).root); return st.encrypted && st.unlocked && !st.damaged && st.state === 'ready'; } catch { return false; }
};
/** The keyed code over the whole store, tied to this vault's encryption: a store sealed in a plain vault does not count once it is encrypted. */
const sealOf = (root: string | undefined, body: string): string => {
  const st = vaultStatus(homePaths(root).root);
  return vaultCode(root, 'helper-rule-store-v1', `${st.encrypted ? `encrypted:${st.id}` : 'plain'}\u0000${body}`);
};
const bodyOf = (v: { grants?: unknown; recent?: unknown; never?: unknown; cal?: unknown; calU?: unknown }): string => JSON.stringify({ v: 1, grants: v.grants, recent: v.recent, never: v.never, cal: v.cal, calU: v.calU });
const sealed = (root: string | undefined, v: { grants?: unknown; recent?: unknown; never?: unknown; cal?: unknown; seal?: unknown }): boolean => {
  if (typeof v.seal !== 'string') return false;
  const want = Buffer.from(sealOf(root, bodyOf(v)));
  const got = Buffer.from(v.seal);
  return got.length === want.length && timingSafeEqual(got, want);
};

/** The stored rules; anything unreadable, a link or of another shape is no rule at all. */
function read(root?: string): Store {
  try {
    const f = at(root);
    if (isLink(f) || isLink(physicalPath(f))) return EMPTY();
    const raw = readTextIfExists(f);
    if (raw === null) return EMPTY();
    const v = JSON.parse(raw) as (Partial<Store> & { seal?: unknown }) | null;
    if (!v || v.v !== 1 || !v.grants || typeof v.grants !== 'object' || Array.isArray(v.grants) || !Array.isArray(v.recent) || !Array.isArray(v.never)) return EMPTY();
    // A store without its keyed code, or whose code does not match, holds no grant and no counts. Its never list and approvals are
    // kept: the first only stops approvals, the second only lists what can be taken back.
    const ok = sealed(root, v);
    const grants: Record<string, RuleGrant> = {};
    if (ok) for (const [k, g] of Object.entries(v.grants)) if (g && isDate(g.at) && isDate(g.until) && typeof g.code === 'string' && (g.paused === undefined || isDate(g.paused)) && RULE_BOUNDS.includes(g.bound as never)) grants[k] = g;
    // Counts that cannot be read are no counts: nothing is certified from them.
    const counts = (x: unknown): RuleCounts => (ok && Array.isArray(x) && x.length === RULE_LEVELS && x.every(c => Array.isArray(c) && c.length === 2 && Number.isInteger(c[0]) && Number.isInteger(c[1]) && c[0] >= 0 && c[1] >= 0 && c[1] <= c[0]) ? x.map(c => [c[0], c[1]] as [number, number]) : noCounts());
    const cal = counts(v.cal);
    return { v: 1, cal, calU: counts((v as { calU?: unknown }).calU), grants, recent: v.recent.filter(a => a && typeof a.fileId === 'string' && typeof a.key === 'string' && typeof a.tag === 'string' && isDate(a.at)), never: v.never.filter(k => typeof k === 'string') };
  } catch { return EMPTY(); }
}
const write = (root: string | undefined, s: Store): void => {
  const out = { v: 1 as const, grants: s.grants, recent: s.recent.slice(-RULE_KEPT), never: s.never.slice(-5 * RULE_KEPT), cal: s.cal, calU: s.calU };
  writePrivate(at(root), `${JSON.stringify({ ...out, seal: sealOf(root, bodyOf(out)) })}\n`);
};

const codeOf = (root: string | undefined, tag: Tag, g: Pick<RuleGrant, 'at' | 'until' | 'bound'>): string => vaultCode(root, 'helper-rule', `${tag.id}\u0000${tag.silo ?? ''}\u0000${g.at}\u0000${g.until}\u0000${g.bound}`).slice(0, 48);
/** A tag the rule may ever cover: one the person made, filed in an everyday area. The locked-areas switch never widens this. */
const mayCover = (t: Tag | undefined): boolean => !!t && offerable(t, false);

/** The live grant for a tag at this moment, or null. Every condition is checked every time; any error is null. */
export function helperRuleLive(root?: string, now: Date = new Date(), env: NodeJS.ProcessEnv = process.env): (tagId: string) => RuleGrant | null {
  let s: Store;
  let tags: Map<string, Tag>;
  try {
    if (!helperOn(root, env) || !endpoint(env).local || !encryptedVault(root)) return () => null;
    s = read(root);
    tags = new Map(listTags(root).map(t => [t.id, t]));
  } catch { return () => null; }
  return tagId => {
    try {
      const g = Object.prototype.hasOwnProperty.call(s.grants, tagId) ? s.grants[tagId] : null;
      const t = tags.get(tagId);
      if (!g || !t || !mayCover(t) || g.paused) return null;
      if (g.code !== codeOf(root, t, g)) return null;
      const t0 = Date.parse(g.at), t1 = Date.parse(g.until);
      // Never longer than the stated period, whatever the file says.
      if (!(t0 <= now.getTime() && now.getTime() < t1) || t1 - t0 > RULE_DAYS * 86_400_000 + 1000) return null;
      return g;
    } catch { return null; }
  };
}

/** The person turns the rule on for one of their everyday tags. Throws, in words, when it may not be. */
export function grantHelperRule(tagId: string, root?: string, now: Date = new Date(), env: NodeJS.ProcessEnv = process.env, bound: number = RULE_DEFAULT_BOUND): RuleGrant {
  if (!RULE_BOUNDS.includes(bound as never)) throw new Error(`Choose a bound of ${RULE_BOUNDS.map(b => `${b * 100}`).join(', ')} wrong in 100.`);
  // Without encryption the counts and the grant lie open to any program of this account, which could certify the rule for itself.
  if (!encryptedVault(root)) throw new Error(RULE_NEEDS_ENCRYPTION);
  if (!helperOn(root, env)) throw new Error('The helper is off. Turn it on first; the rule approves only what the helper suggests.');
  if (!endpoint(env).local) throw new Error('The rule works only with the model server on this computer.');
  const t = listTags(root).find(x => x.id === tagId);
  if (!t) throw new Error('no such tag');
  if (!mayCover(t)) throw new Error(`${t.name} is ${t.custom ? 'filed in a locked area' : 'a built-in tag'}. The rule is only for everyday tags you made; this one keeps waiting for your own tap.`);
  const g: RuleGrant = { at: now.toISOString(), until: new Date(now.getTime() + RULE_DAYS * 86_400_000).toISOString(), code: '', bound };
  g.code = codeOf(root, t, g);
  locked(root, () => { const s = read(root); s.grants[tagId] = g; write(root, s); });
  appendDecisionRecord(root, RULE_LOG.grant, { tag: tagId, until: g.until, bound }, now);
  return g;
}

/** Ends the rule for one tag, or for every tag (null). Returns how many ended. Never throws for a missing rule. */
export function endHelperRule(tagId: string | null, root?: string, now: Date = new Date()): number {
  const ended = locked(root, () => {
    const s = read(root);
    const ids = Object.keys(s.grants).filter(k => tagId === null || k === tagId);
    for (const k of ids) delete s.grants[k];
    // Written even when nothing was read: a file that could not be read is replaced by one that grants nothing.
    if (ids.length || tagId === null) write(root, s);
    return ids;
  });
  for (const tag of ended) { try { appendDecisionRecord(root, RULE_LOG.end, { tag }, now); } catch { /* the log is sealed with the vault */ } }
  return ended.length;
}

const sameTags = (a: readonly string[] | undefined, tag: string): boolean => Array.isArray(a) && a.length === 1 && a[0] === tag;

/**
 * Counts, once each, the rule's approvals the person has since changed (filed otherwise or kept private) as wrong cards at their
 * level. True when any was counted. Called with the store held.
 */
function countChanged(root: string | undefined, s: Store, now: Date): boolean {
  const user = loadState(root).state.user;
  let any = false;
  for (const a of s.recent) {
    if (a.undone || a.changed) continue;
    if (sameTags(user[a.key]?.tags, a.tag) && user[a.key]?.hold !== true) continue;
    a.changed = now.toISOString();
    if (Number.isInteger(a.level) && a.level! >= 1 && a.level! <= RULE_LEVELS) { const cal = a.unsure ? s.calU : s.cal; cal[a.level! - 1][0]++; cal[a.level! - 1][1]++; }
    any = true;
  }
  return any;
}

/** Pauses every tag whose last approvals the person took back or changed too often. Called with the store held. */
function pauseWhereNeeded(root: string | undefined, s: Store, now: Date): string[] {
  const user = loadState(root).state.user;
  const paused: string[] = [];
  for (const [tag, g] of Object.entries(s.grants)) {
    if (g.paused) continue;
    // Only approvals made under this grant count against it.
    const last = s.recent.filter(a => a.tag === tag && a.at >= g.at).slice(-RULE_PAUSE_WINDOW);
    const bad = last.filter(a => a.undone || !sameTags(user[a.key]?.tags, tag) || user[a.key]?.hold === true).length;
    if (bad >= RULE_PAUSE_AT) { g.paused = now.toISOString(); paused.push(tag); }
  }
  return paused;
}

/** One suggestion the Review page would hold on a one-tap card right now, with the time its agreement was made and whether it passed the two-topic guard. */
export interface RuleCandidate { fileId: string; key: string; tag: string; agreedAt: string; single: boolean; /** ruleLevel of the suggestion. */ level: number; /** The sentence waits on an unsure filing: judged by the record of such cards only. Anything but false counts as true. */ unsure?: boolean }

/**
 * Approves, as the person's tap would, each candidate whose tag has a live rule, whose agreement was made after the grant and passed
 * the two-topic guard, and which the person never took back. Returns what it approved. Nothing else is touched.
 */
export function approveByHelperRule(root: string | undefined, candidates: readonly RuleCandidate[], now: Date = new Date(), env: NodeJS.ProcessEnv = process.env): RuleApproval[] {
  if (!candidates.length) return [];
  // Strict filing (sentinel/strict-filing.ts): no line is filed to an everyday tag without the person's tap, so a standing rule approves
  // nothing while it is on (and an approval made while it was off counts for nothing while it is on: analyze.ts).
  if (strictFilingOn(root)) return [];
  return locked(root, () => {
    const s = read(root);
    if (!Object.keys(s.grants).length) return [];
    const counted = countChanged(root, s, now);
    const paused = pauseWhereNeeded(root, s, now);
    if (paused.length || counted) write(root, s);
    if (paused.length) { for (const tag of paused) appendDecisionRecord(root, RULE_LOG.pause, { tag }, now); }
    const live = helperRuleLive(root, now, env);
    const never = new Set(s.never);
    const seen = new Set<string>();
    const user = loadState(root).state.user;
    let picked = candidates.filter(c => {
      const g = live(c.tag);
      if (!g || c.single !== true || !isDate(c.agreedAt) || !(Date.parse(c.agreedAt) > Date.parse(g.at))) return false;
      // Risk control: only at or above the level the person's own answers certify for the bound they chose. None certified: nothing.
      // A card for an unsure filing is held to its own record, never to the other one; an unknown mark counts as unsure.
      const threshold = ruleThreshold(c.unsure === false ? s.cal : s.calU, g.bound);
      if (threshold === null || !Number.isInteger(c.level) || c.level < threshold || c.level > RULE_LEVELS) return false;
      // Never a sentence the person took back, one they already answered, or the same one twice.
      if (never.has(c.key) || seen.has(c.key) || user[c.key]) return false;
      seen.add(c.key);
      return true;
    });
    // Never a sentence whose words appear again in its note with a copy that may be private; the person answers it.
    const dupOut = refusedAnswers(root, picked.map(c => ({ fileId: c.fileId, key: c.key, d: { tags: [c.tag] } })));
    if (dupOut.size) picked = picked.filter((_, i) => !dupOut.has(i));
    if (!picked.length) return [];
    const done: RuleApproval[] = picked.map(c => ({ fileId: c.fileId, key: c.key, tag: c.tag, at: now.toISOString(), level: c.level, ...(c.unsure === false ? {} : { unsure: true as const }) }));
    // The list is saved first: an approval is never made that the person could not see and take back.
    s.recent.push(...done);
    write(root, s);
    try { recordAnswers(root, picked.map(c => ({ fileId: c.fileId, key: c.key, d: { tags: [c.tag], rule: true as const } })), { refuse: 'all', now }); } catch (e) {
      const keys = new Set(done.map(d => d.key));
      s.recent = s.recent.filter(a => !(keys.has(a.key) && a.at === done[0].at));
      write(root, s);
      throw e;
    }
    for (const d of done) appendDecisionRecord(root, RULE_LOG.approve, { tag: d.tag, fileId: d.fileId, key: d.key }, now);
    return done;
  });
}

/**
 * A note put back from the Trash under another name (context/vault.ts restoreItem) carries its decisions to that name
 * (sentinel/state.ts carryDecisions), the rule's own approvals among them. The rule's list follows them: an
 * approval still standing now names the line where its filing lives, so Undo takes that filing back, and a sentence the rule must
 * never approve again stays so under the new name. Only ever points an approval at the carried copy and adds to the never list.
 * Throws when the rules cannot be saved: the caller keeps the note in the Trash.
 */
export function carryRuleApprovals(root: string | undefined, fromId: string, toId: string, texts: string[], now: Date = new Date()): number {
  if (fromId === toId || !texts.length) return 0;
  if (readTextIfExists(at(root)) === null) return 0;
  return locked(root, () => {
    const s = read(root);
    const map = new Map<string, string>();
    for (const t of new Set(texts)) map.set(spanKey(fromId, t), spanKey(toId, t));
    let moved = 0;
    for (const a of s.recent) {
      const to = a.fileId === fromId ? map.get(a.key) : undefined;
      if (!to) continue;
      a.fileId = toId; a.key = to; moved++;
    }
    let held = 0;
    for (const k of [...s.never]) { const to = map.get(k); if (to && !s.never.includes(to)) { s.never.push(to); held++; } }
    if (!moved && !held) return 0;
    write(root, s);
    appendDecisionRecord(root, RULE_LOG.carry, { from: fromId, to: toId, approvals: moved, never: held }, now);
    return moved;
  });
}

/** One tap takes an approval back: the sentence waits again, and the rule never approves it again. False when there is nothing to take back. */
export function undoHelperRule(fileId: string, key: string, root?: string, now: Date = new Date()): boolean {
  return locked(root, () => {
    const s = read(root);
    const a = [...s.recent].reverse().find(x => x.fileId === fileId && x.key === key && !x.undone);
    if (!a) return false;
    // Only the rule's own answer is taken back; an answer the person gave since stays theirs.
    const cur = loadState(root).state.user[key];
    if (cur && sameTags(cur.tags, a.tag) && cur.hold !== true) {
      try { recordUser(root, fileId, key, null, now, c => !!c && sameTags(c.tags, a.tag) && c.hold !== true); } catch { /* the person answered it meanwhile: their answer stays */ }
    }
    a.undone = now.toISOString();
    if (!s.never.includes(key)) s.never.push(key);
    // An approval taken back is a wrong card at its level, unless it was already counted as changed: the threshold is worked out
    // again from the counts at the next approval. A card for an unsure filing counts in its own record.
    countChanged(root, s, now);
    if (!a.changed && Number.isInteger(a.level) && a.level! >= 1 && a.level! <= RULE_LEVELS) { const cal = a.unsure ? s.calU : s.cal; cal[a.level! - 1][0]++; cal[a.level! - 1][1]++; }
    const paused = pauseWhereNeeded(root, s, now);
    write(root, s);
    appendDecisionRecord(root, RULE_LOG.undo, { tag: a.tag, fileId, key }, now);
    for (const tag of paused) appendDecisionRecord(root, RULE_LOG.pause, { tag }, now);
    return true;
  });
}

/**
 * The person answered helper cards on the Review page: each is one labelled card for the calibration (right when they filed it under
 * exactly the suggested tag, wrong otherwise). Counts only, per level; never a sentence. Never throws.
 */
export function noteHelperCards(root: string | undefined, cards: ReadonlyArray<{ level: number; right: boolean; unsure?: boolean }>): void {
  const use = cards.filter(c => Number.isInteger(c.level) && c.level >= 1 && c.level <= RULE_LEVELS);
  if (!use.length) return;
  try {
    locked(root, () => {
      const s = read(root);
      for (const c of use) { const cal = c.unsure ? s.calU : s.cal; cal[c.level - 1][0]++; if (c.right !== true) cal[c.level - 1][1]++; }
      write(root, s);
    });
  } catch { /* a card not counted only keeps the rule stricter */ }
}

export interface RuleView {
  days: number; label: string; note: string;
  /** The person's everyday tags, each with its rule's state. */
  tags: Array<{ id: string; name: string; on: boolean; until: string | null; paused: boolean; bound: number | null; /** The level certified for the bound now, or null: nothing is approved yet. */ threshold: number | null }>;
  bounds: number[];
  /** The person's own answers to helper cards so far (counted, and how many were not as suggested). */
  answered: { cards: number; wrong: number };
  /** The same for cards of sentences that waited on an unsure filing (their own record). */
  answeredUnsure: { cards: number; wrong: number };
  /** The latest approvals not taken back, newest first. */
  recent: Array<{ fileId: string; key: string; tag: string; name: string; at: string }>;
}
/** For the person's own page. Never throws: anything unreadable shows as no rule. */
export function helperRuleView(root?: string, now: Date = new Date(), env: NodeJS.ProcessEnv = process.env): RuleView {
  const out: RuleView = { days: RULE_DAYS, label: RULE_LABEL, note: RULE_NOTE, tags: [], recent: [], bounds: [...RULE_BOUNDS], answered: { cards: 0, wrong: 0 }, answeredUnsure: { cards: 0, wrong: 0 } };
  try {
    const s = read(root);
    const live = helperRuleLive(root, now, env);
    const tags = listTags(root);
    const name = new Map(tags.map(t => [t.id, t.name]));
    out.answered = { cards: s.cal.reduce((n, c) => n + c[0], 0), wrong: s.cal.reduce((n, c) => n + c[1], 0) };
    out.answeredUnsure = { cards: s.calU.reduce((n, c) => n + c[0], 0), wrong: s.calU.reduce((n, c) => n + c[1], 0) };
    out.tags = tags.filter(mayCover).map(t => { const g = live(t.id); return { id: t.id, name: t.name, on: !!g, until: g?.until ?? null, paused: !!s.grants[t.id]?.paused, bound: g?.bound ?? null, threshold: g ? ruleThreshold(s.cal, g.bound) : null }; });
    out.recent = s.recent.filter(a => !a.undone).slice(-50).reverse().map(a => ({ fileId: a.fileId, key: a.key, tag: a.tag, name: name.get(a.tag) ?? a.tag, at: a.at }));
  } catch { /* shown as no rule */ }
  return out;
}

/**
 * `shrugbit helper rule on TAG`: a loosening, so it needs a person at a terminal who types yes (as `shrugbit helper locked on`).
 * `off` never asks. TAG is a tag's name or id; `off` with no tag ends every rule.
 */
export async function commandHelperRule(on: boolean, tagWord: string, io: { tty: boolean; ask: (prompt: string) => Promise<string> }, root?: string): Promise<{ ok: boolean; message: string }> {
  const t = listTags(root).find(x => x.id === tagWord || x.name.toLowerCase() === tagWord.trim().toLowerCase());
  if (!on) {
    if (tagWord && !t) return { ok: false, message: 'No such tag. Nothing changed.' };
    const n = endHelperRule(t ? t.id : null, root);
    return { ok: true, message: n ? `Ended ${n} standing rule${n === 1 ? '' : 's'}. Those tags wait for your own tap again.` : 'No standing rule was on. Nothing changed.' };
  }
  if (!t) return { ok: false, message: 'Name one of your own everyday tags: shrugbit helper rule on "TAG". Nothing changed.' };
  if (!io.tty) return { ok: false, message: 'Turning a standing rule on needs your yes at a terminal. Nothing changed.' };
  const answer = (await io.ask(`The helper's suggestions for "${t.name}" would be approved without your tap and reach the apps you gave that tag, for ${RULE_DAYS} days. Type yes to allow it, anything else to stop: `)).trim().toLowerCase();
  if (answer !== 'yes') return { ok: false, message: 'Stopped. Nothing changed.' };
  try { const g = grantHelperRule(t.id, root); return { ok: true, message: `The helper's suggestions for "${t.name}" are approved for you until ${g.until.slice(0, 10)}. Each one is listed on the Review page with Undo.` }; } catch (e) { return { ok: false, message: `${(e as Error).message} Nothing changed.` }; }
}
