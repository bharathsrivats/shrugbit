/**
 * The short memory of recent sends, shared by every Guard on one vault (2026-11-28, coverage audit G1 and G6).
 *
 * Each Guard (each chat window of an AI app starts its own, a restart starts a new one, and a Guard reached through the vault starts a
 * new one when its session is dropped) remembered the last 8 messages of the last 10 minutes in its own memory only. A value from the
 * Iron Chest sent in two halves, one through each Guard, was never joined: both halves passed.
 *
 * Now each Guard also records, in a file in the vault, which part of which Iron Chest value each message held: a keyed code of the value
 * (HMAC-SHA-256 under the vault's own secret, cut to 128 bits, so the file never holds a value and cannot be tested against a guess) and
 * the start and end of the part, never the text. A message whose part, with the parts recorded in the last 10 minutes (the last 8
 * messages), covers the whole value is stopped, whichever Guard sent the other parts. The file is read and written under a lock; a file
 * that cannot be read, a lock that stays busy, or a vault secret that cannot be read holds the message (fail closed, rule 2).
 *
 * Scope, stated: only values with at least four digits and eight letters or digits in all (account numbers, card numbers, IDs, phone
 * numbers, codes); a name or a sentence kept in the Iron Chest is joined only inside one Guard, as before, because common words would
 * make parts of names meet by chance. A part counts from four letters or digits (or a quarter of the value, if longer), compared on the
 * letters and digits of the message after the matcher's own folding (case, look-alikes, accents); an encoded half (base64, hex) is not
 * read here.
 */
import path from 'node:path';
import { ensureHome } from '../home.js';
import { alnumOf, base, type Needle } from '../chest/match.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { vaultCode } from '../secure/vault-secret.js';
import { withFileLock } from '../sentinel/chain.js';

export const SHARED_WINDOW_MS = 10 * 60_000;
export const SHARED_MESSAGES = 8;
type Way = 'out' | 'in';
interface Part { at: number; m: string; h: string; s: number; e: number }
interface Memory { v: 1; out: Part[]; in: Part[] }

const dir = (root?: string) => path.join(ensureHome(root).root, 'guard');
export const sharedFile = (root?: string) => path.join(dir(root), 'recent-parts.json');
const lockOf = (root?: string) => path.join(dir(root), 'recent-parts.lock');

/** The letters and digits a value is compared on, when it is a value this memory joins; else null. */
function targetOf(n: Needle): string | null {
  const t = n.alnum ?? n.digits?.value ?? '';
  if (t.length < 8 || t.length > 128) return null;
  let digits = 0;
  for (const c of t) if (c >= '0' && c <= '9') digits++;
  return digits >= 4 ? t : null;
}
const minPart = (L: number) => Math.max(4, Math.ceil(L / 4));

/** The parts of `t` that appear in `a`, each as long as it can be, at least `min` long, merged. */
function partsIn(t: string, a: string, min: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i + min <= t.length; i++) {
    if (!a.includes(t.slice(i, i + min))) continue;
    let j = i + min;
    while (j < t.length && a.includes(t.slice(i, j + 1))) j++;
    out.push([i, j]);
  }
  return merge(out);
}
function merge(xs: Array<[number, number]>): Array<[number, number]> {
  const s = [...xs].sort((x, y) => x[0] - y[0]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of s) { const last = out[out.length - 1]; if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]); }
  return out;
}
const covers = (xs: Array<[number, number]>, L: number) => { const m = merge(xs); return m.length === 1 && m[0][0] === 0 && m[0][1] >= L; };

function readMemory(root?: string): Memory {
  const raw = readTextIfExists(sharedFile(root));
  if (raw === null) return { v: 1, out: [], in: [] };
  const j = JSON.parse(raw) as Memory;   // throws on damage: the caller holds the message
  const ok = (xs: unknown) => Array.isArray(xs) && xs.every(p => p && typeof p === 'object' && typeof (p as Part).h === 'string' && Number.isFinite((p as Part).s) && Number.isFinite((p as Part).e) && Number.isFinite((p as Part).at) && typeof (p as Part).m === 'string');
  if (!j || j.v !== 1 || !ok(j.out) || !ok(j.in)) throw new Error('the shared memory of recent sends is damaged');
  return j;
}
function recent(parts: Part[], now: number): Part[] {
  const fresh = parts.filter(p => now - p.at < SHARED_WINDOW_MS && p.at <= now + 60_000);
  const ids: string[] = [];
  for (let i = fresh.length - 1; i >= 0 && ids.length < SHARED_MESSAGES; i--) if (!ids.includes(fresh[i].m)) ids.push(fresh[i].m);
  return fresh.filter(p => ids.includes(p.m));
}

/**
 * The Iron Chest items this message completes with the parts other messages (through any Guard on this vault) held in the last
 * 10 minutes; an empty list when none, and then its own parts are recorded. Throws when the memory cannot be read or written, or the
 * vault's secret cannot be read: the caller holds the message.
 */
export function sharedJoinHits(root: string | undefined, way: Way, text: string, needles: Needle[], msgId: string, now = Date.now()): string[] {
  const wanted = needles.map(n => ({ n, t: targetOf(n) })).filter((x): x is { n: Needle; t: string } => x.t !== null);
  if (!wanted.length || !text) return [];
  const a = alnumOf(base(text));
  const mine: Array<{ item: string; h: string; t: string; parts: Array<[number, number]> }> = [];
  for (const { n, t } of wanted) {
    const parts = partsIn(t, a, minPart(t.length));
    if (parts.length) mine.push({ item: n.item, h: vaultCode(root, 'guard-recent-part-v1', t).slice(0, 32), t, parts });
  }
  if (!mine.length) return [];
  return withFileLock(lockOf(root), () => {
    const mem = readMemory(root);
    const before = recent(mem[way], now);
    const hits: string[] = [];
    for (const x of mine) {
      const theirs = before.filter(p => p.h === x.h).map(p => [p.s, p.e] as [number, number]);
      if (theirs.length && covers([...theirs, ...x.parts], x.t.length)) hits.push(x.item);
    }
    if (hits.length) return [...new Set(hits)];
    const added: Part[] = mine.flatMap(x => x.parts.map(([s, e]) => ({ at: now, m: msgId, h: x.h, s, e })));
    const next: Memory = { v: 1, out: recent(mem.out, now), in: recent(mem.in, now) };
    next[way] = [...recent(mem[way], now), ...added].slice(-SHARED_MESSAGES * 16);
    writeText(sharedFile(root), JSON.stringify(next));
    return [];
  }, 'the shared memory of recent sends is busy in another Shrugbit process');
}
