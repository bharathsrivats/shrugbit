/**
 * Ask on demand. A waiting sentence becomes a question only after a connected app's read came back without it because the
 * sorter was unsure: withheld for 'tag-unsure' or 'pending' from an app that could read it once the person answers the way the
 * sorter guesses. Every other unsure sentence keeps waiting, unasked, and reaches no app, exactly as before.
 *
 * What is kept: per connection, the 24-character key of each such sentence and the day it was last refused. Never its text,
 * never the app's request. It lives with the sentinel state and is written through the vault's file layer, so it is encrypted
 * whenever the vault is. Bounded: at most MAX_PER_GRANT keys per connection (the most recent), and a key not refused again
 * within MAX_AGE_DAYS is forgotten.
 *
 * The record decides only which waiting sentences the review asks about first. No read path consults it, so a damaged, missing
 * or unreadable record cannot change what any app receives. An unreadable record makes the review list every waiting sentence
 * (readRefused returns null), never fewer.
 *
 * Keys are queued in memory when a reply has passed its last check and written later by a timer, for every queued reply at
 * once, so the time a reply takes does not depend on whether a sentence was withheld for being unsure. A queue lost when
 * Shrugbit stops loses some questions, never a protection; the review page can always show everything that is waiting.
 */
import path from 'node:path';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { areaOnlyDecision, sentinelPaths } from '../sentinel/state.js';
import type { GrantView } from '../sentinel/policy.js';
import { grantSilos, type Grant } from '../connect/grants.js';
import { SILO_INFO } from '../context/silo.js';
import { askedGuesses } from '../context/tags.js';
import { shrugbitHome } from '../home.js';

export const MAX_PER_GRANT = 2000;
export const MAX_AGE_DAYS = 30;
const MAX_QUEUED = 20_000;
const FLUSH_MS = 60_000;
const KEY = /^[0-9a-f]{24}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

interface Store { v: 1; grants: Record<string, Record<string, string>> }

const file = (root?: string) => path.join(sentinelPaths(root).dir, 'refused-unsure.json');
// One vault, however it is named: the app endpoint may name no folder (the default) and the review page its path.
const where = (root?: string) => path.resolve(root ?? shrugbitHome());
const today = (now: Date) => now.toISOString().slice(0, 10);
const ageDays = (day: string, now: Date) => (Date.parse(`${today(now)}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000;

/**
 * The sentences this reply came back without because the sorter was unsure, and that this app could read once answered the way
 * the sorter guesses: the app's tag among the guesses the sentence is asked under (askedGuesses: the first, and the second only after a built-in first), or (an app without tags) an area doubt inside the
 * app's areas. A heading, a secret, a sentence the person already answered, a private note, and anything in or touching a locked
 * area (identity, health, money, beliefs) is never recorded, so it is never put forward as an everyday question.
 */
export function unsureKeys(g: Grant, views: GrantView[]): string[] {
  const tags = g.scope.tags;
  const areas = grantSilos(g);
  const out = new Set<string>();
  for (const v of views) {
    if (v.analysis.file.share === 'private') continue;
    for (const { span: s, reason } of v.withheld) {
      if (reason !== 'tag-unsure' && reason !== 'pending' && reason !== 'model-placed') continue;
      if (s.unit === 'heading' || s.secret || (s.user && !areaOnlyDecision(s.user)) || s.state === 'secret') continue;
      if (SILO_INFO[s.silo].posture === 'locked' || s.silos.some(x => SILO_INFO[x].posture === 'locked')) continue;
      const tagDoubt = reason === 'tag-unsure' && !!tags && askedGuesses(s.tagTop, s.tagEvidence).some(t => tags.includes(t));
      const areaDoubt = reason === 'pending' && !tags && s.areaUnsure && !!s.model?.model.startsWith('embed:') && s.silos.every(x => areas.includes(x));
      // D-STEADY-HOLD: a line only the local model placed, in an area this app may read, waits for the person.
      const modelPlaced = reason === 'model-placed' && !tags && s.silos.every(x => areas.includes(x));
      if (tagDoubt || areaDoubt || modelPlaced) out.add(s.key);
    }
  }
  return [...out];
}

const queue: Array<{ root: string; grantId: string; keys: string[] }> = [];
let queued = 0;
let timer: NodeJS.Timeout | null = null;

/** Queues the keys one reply came back without. The same small step whatever they are; written later by flushRefused. */
export function noteRefused(root: string | undefined, grantId: string, keys: string[]): void {
  const ks = keys.filter(k => KEY.test(k));
  if (!ks.length) return;
  queue.push({ root: where(root), grantId, keys: ks });
  queued += ks.length;
  while (queued > MAX_QUEUED && queue.length > 1) queued -= queue.shift()!.keys.length;
  if (!timer) {
    timer = setTimeout(() => { timer = null; for (const r of new Set(queue.map(q => q.root))) flushRefused(r); }, FLUSH_MS);
    timer.unref?.();
  }
}

function parse(raw: string | null): Store | null {
  if (raw === null) return { v: 1, grants: {} };
  const j = JSON.parse(raw) as Store;
  if (!j || j.v !== 1 || typeof j.grants !== 'object' || j.grants === null || Array.isArray(j.grants)) throw new Error('not a record of refused sentences');
  return j;
}

/** Only keys and days, the newest MAX_PER_GRANT per connection, none older than MAX_AGE_DAYS. */
function bounded(grants: Store['grants'], now: Date): Store['grants'] {
  const out: Store['grants'] = {};
  for (const [id, keys] of Object.entries(grants)) {
    if (typeof keys !== 'object' || keys === null) continue;
    const kept = Object.entries(keys)
      .filter(([k, d]) => KEY.test(k) && typeof d === 'string' && DAY.test(d) && ageDays(d, now) <= MAX_AGE_DAYS && ageDays(d, now) >= 0)
      .sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : a[0] < b[0] ? -1 : 1))
      .slice(0, MAX_PER_GRANT);
    if (kept.length) out[id] = Object.fromEntries(kept);
  }
  return out;
}

/** Writes one vault's queued keys. Never throws: a locked vault or a failed write loses some questions, never a protection. */
export function flushRefused(root?: string, now = new Date()): void {
  const at = where(root);
  const mine = queue.filter(q => q.root === at);
  if (!mine.length) return;
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].root === at) { queued -= queue[i].keys.length; queue.splice(i, 1); }
  try {
    // A record that cannot be read is left as it is, never replaced by a smaller one: the review keeps listing every waiting
    // sentence (readRefused returns null) rather than quietly starting over with only the newest keys.
    const store = parse(readTextIfExists(file(root)))!;
    const d = today(now);
    for (const q of mine) {
      const g = (store.grants[q.grantId] ??= {});
      for (const k of q.keys) g[k] = d;
    }
    writeText(file(root), JSON.stringify({ v: 1, grants: bounded(store.grants, now) } satisfies Store));
  } catch { /* see above */ }
}

/**
 * Which waiting sentences some app's read came back without, by key, with the connections that were refused. Empty when no app
 * has been refused anything yet (no record). null when the record exists but cannot be read (damaged, or the vault is locked):
 * the caller then lists every waiting sentence.
 */
export function readRefused(root?: string, now = new Date()): Map<string, string[]> | null {
  let store: Store | null;
  try { store = parse(readTextIfExists(file(root))); } catch { return null; }
  const out = new Map<string, string[]>();
  for (const [id, keys] of Object.entries(bounded(store!.grants, now))) for (const k of Object.keys(keys)) out.set(k, [...(out.get(k) ?? []), id]);
  return out;
}

/** The record's file, for tests that check what is stored. */
export const refusedFile = file;
