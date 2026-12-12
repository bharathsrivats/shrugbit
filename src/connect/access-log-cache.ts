/**
 * The access log's kept copy, for connect/ledger.ts (whose exports are pinned to the access log's two functions,
 * tests/no-money.test.ts). Nothing else reads it.
 *
 * Why: every page read the whole access log two or three times (the status line, the
 * seal, the page's own counts), opening and parsing every line each time. The Ledger page and the access counts were over their
 * time budgets. 
 *
 * The file is still read whole every time. The kept copy is used only when what is on disk now begins with exactly the text it
 * was made from (compared byte for byte, up to its last complete line), under the same vault state (plain, or the encrypted
 * vault's id and state). Anything else (a restore, a rewrite, a re-encryption, a shorter file) reads it all again, as before.
 * Each line is opened and parsed on its own, so parsing the old text and then the new lines gives what parsing the whole file
 * gives. Locking the vault drops it,
 * and a locked vault refuses before anything kept is used (logReadState throws). Every entry handed out is a fresh copy, so no
 * caller can change what is kept.
 */
import fs from 'node:fs';
import path from 'node:path';
import { shrugbitHome } from '../home.js';
import { logReadState, onLock, openLogText } from '../secure/vault-fs.js';
import { unchainAccess } from './access-chain.js';

/** One line's record as the old reader made it: parsed, then a chained read's record, the line itself before the chain, or nothing. */
function parseLines(lines: string[], out: unknown[]): unknown[] {
  for (const line of lines) {
    if (!line.trim()) continue;
    let r: unknown;
    try { r = unchainAccess(JSON.parse(line)); } catch { continue; /* a torn line is skipped, never guessed */ }
    if (r !== undefined) out.push(r);
  }
  return out;
}

/** A copy of a parsed JSON value (objects, arrays and plain values only, as JSON.parse makes them). */
function copy(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(copy);
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(v)) {
    const x = copy((v as Record<string, unknown>)[k]);
    // JSON.parse makes "__proto__" an own key; an assignment would set the prototype instead.
    if (k === '__proto__') Object.defineProperty(o, k, { value: x, enumerable: true, writable: true, configurable: true });
    else o[k] = x;
  }
  return o;
}

const kept = new Map<string, { state: string; text: string; entries: unknown[] }>();
const hooked = new Set<string>();
/** For tests: how many logs are kept in memory. */
export const accessCacheSize = (): number => kept.size;

/**
 * The newest `limit` records of the access log, newest first, exactly as parsing the whole file now and taking
 * `all.slice(-limit).reverse` gives them; each a fresh copy.
 */
export function readAccessNewest(file: string, limit: number, root?: string): unknown[] {
  const home = path.resolve(root ?? shrugbitHome());
  if (!hooked.has(home)) { hooked.add(home); onLock(home, () => kept.clear()); }
  // In the old reader's order: a log that does not exist reads as empty, even while locked; any other read checks the lock first.
  let raw: string;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') { kept.delete(file); return []; }
    throw e;
  }
  const state = logReadState(file);
  const k = kept.get(file);
  const cut = raw.lastIndexOf('\n') + 1;
  let entries: unknown[];
  if (k && k.state === state && cut >= k.text.length && raw.startsWith(k.text)) {
    entries = k.text.length === cut ? k.entries : parseLines(openLogText(file, raw.slice(k.text.length, cut)), [...k.entries]);
  } else {
    entries = parseLines(openLogText(file, raw.slice(0, cut)), []);
  }
  if (cut) kept.set(file, { state, text: raw.slice(0, cut), entries }); else kept.delete(file);
  // A last line with no newline yet (a write cut off, or still being written) is read each time and never kept.
  const tail = cut < raw.length ? parseLines(openLogText(file, raw.slice(cut)), []) : [];
  const all = tail.length ? [...entries, ...tail] : entries;
  // As the old reader's all.slice(-limit).reverse, copied out.
  const pick = all.slice(-limit);
  const out = new Array<unknown>(pick.length);
  for (let i = 0; i < pick.length; i++) out[i] = copy(pick[pick.length - 1 - i]);
  return out;
}
