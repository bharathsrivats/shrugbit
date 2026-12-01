/**
 * Connections ended on this computer, kept where no restore can reach (2026-11-21, R2-RESTORE-1).
 *
 * A backup made with connections is a copy from the past: restored, it held an app the person ended after the backup as a live
 * connection, and that app's old token worked again. The list of connections is inside the vault, and a restore writes the
 * backup's copy of it. So every revoke also writes one line here, in a file in the home folder that is outside every vault
 * folder, never in a backup and never written by a restore: a token on this list is refused by every vault on this computer,
 * whatever its own list of connections says, and a restore marks the matching connection ended.
 *
 * What a line holds: the SHA-256 of the connection's stored token hash (itself a SHA-256 of the token) under a label of its own,
 * and the time. No app name, no connection id, nothing about the person: the file says only how many connections were ended
 * and when. A token cannot be worked out from it, and a token on it is one that no longer opens anything.
 *
 * Fail closed: a file that is there and cannot be read refuses every token (`revokedHere` throws, `authenticate` answers no).
 * A line that does not read makes the whole list unreadable, except a torn line (a cut append, shaped like the start of a record). If the line cannot be written, the
 * revoke inside the vault still stands; the person is told on the error stream.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { legacyAwarePath } from '../home.js';

export const revokedFile = (env: NodeJS.ProcessEnv = process.env): string =>
  env.SHRUGBIT_REVOKED_FILE ?? legacyAwarePath(slug => path.join(os.homedir(), `.${slug}-revoked-connections.jsonl`));

/** The value kept for a connection's stored token hash: its own label, so it is never the same string as anything in a vault. */
export const revokedMark = (tokenHash: string): string => createHash('sha256').update(`shrugbit-revoked\u0000${tokenHash}`, 'utf8').digest('hex');

/**
 * An area lent to a connection until a date, seen ended on this computer (2026-11-26, after fix-c change 2): the same file, a line
 * of its own (`a`), keyed by the connection, the area and the date it was lent until. Its own label, so it is never a connection's
 * mark: it ends that one lent area and nothing else, and a new yes for the same area (another date) is a new key.
 */
export const areaEndedMark = (tokenHash: string, silo: string, until: string): string => createHash('sha256').update(`shrugbit-area-ended\u0000${tokenHash}\u0000${silo}\u0000${until}`, 'utf8').digest('hex');

/** Per mark: was it written by a revoke (a line with no `k`), and when an end date was seen pass (`k: "expired"`). */
type How = { revoked: boolean; expiredAt: string | null };
let cache: { file: string; size: number; mtimeMs: number; marks: Set<string>; areas: Set<string>; how: Map<string, How> } | null = null;

/**
 * The exact shapes the writers below produce (referee 3 of 7357bf9): H a lower-case hex digit, D a decimal digit, anything else
 * itself. A line counts as an append cut short only when it is a strict prefix of one of these (so never with its closing brace,
 * and never with a byte the writer would not have written at that place); any other line that is not a record makes the list
 * unreadable. The time is `Date.toISOString()` for years 0 to 9999.
 */
const ISO_SHAPE = 'DDDD-DD-DDTDD:DD:DD.DDDZ';
const RECORD_SHAPES = [
  `{"m":"${'H'.repeat(64)}","at":"${ISO_SHAPE}"}`,
  `{"m":"${'H'.repeat(64)}","at":"${ISO_SHAPE}","k":"expired"}`,
  `{"a":"${'H'.repeat(64)}","at":"${ISO_SHAPE}"}`,
];
function cutRecord(line: string): boolean {
  return RECORD_SHAPES.some(t => {
    if (line.length >= t.length) return false;
    for (let i = 0; i < line.length; i++) {
      const c = line.charCodeAt(i); const want = t[i];
      if (want === 'H') { if (!((c >= 48 && c <= 57) || (c >= 97 && c <= 102))) return false; }
      else if (want === 'D') { if (!(c >= 48 && c <= 57)) return false; }
      else if (line[i] !== want) return false;
    }
    return true;
  });
}

/** The marks on the list, read again only when the file changed. Throws when the file is there and cannot be read. */
function read(): { marks: Set<string>; areas: Set<string>; how: Map<string, How> } {
  const file = revokedFile();
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') { cache = null; return { marks: new Set(), areas: new Set(), how: new Map() }; }
    throw new Error('the list of connections ended on this computer cannot be read; every app is refused until it is repaired');
  }
  if (cache && cache.file === file && cache.size === st.size && cache.mtimeMs === st.mtimeMs) return cache;
  let raw: string;
  try { raw = fs.readFileSync(file, 'utf8'); } catch {
    throw new Error('the list of connections ended on this computer cannot be read; every app is refused until it is repaired');
  }
  const out = new Set<string>();
  const how = new Map<string, How>();
  const areas = new Set<string>();
  const hex = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
  // A list that is there but corrupt is a list that cannot be read (referee of a78503e, 2026-11-26): garbage used to read as an
  // empty list, so a connection ended only on this list (a vault rolled back to before its revoke) went live again. A torn line, an
  // append a crash cut short, is skipped wherever it is only when it is a strict prefix of a record exactly as the writer writes it
  // (cutRecord). It was never reported as done: every end writes this line before the vault saves it (referee 2 of 7357bf9), and
  // the next append starts on a new line. Any other line that is not a record refuses all.
  const corrupt = () => new Error('the list of connections ended on this computer cannot be read (it is damaged); every app is refused until it is repaired');
  const lines = raw.split('\n');
  let good = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const tornTail = cutRecord(line);
    let o: { m?: unknown; a?: unknown; k?: unknown; at?: unknown };
    try { o = JSON.parse(line) as typeof o; } catch { if (tornTail) continue; throw corrupt(); }
    if (!o || typeof o !== 'object' || (!hex(o.m) && !hex(o.a))) { if (tornTail) continue; throw corrupt(); }
    good++;
    {
      if (hex(o.m)) {
        out.add(o.m);
        const h = how.get(o.m) ?? { revoked: false, expiredAt: null };
        if (o.k === 'expired') h.expiredAt ??= typeof o.at === 'string' ? o.at : null; else h.revoked = true;
        how.set(o.m, h);
      }
      if (hex(o.a)) areas.add(o.a);
    }
  }
  cache = { file, size: st.size, mtimeMs: st.mtimeMs, marks: out, areas, how };
  return cache;
}

/** Was the connection with this stored token hash ended on this computer? Throws when the list cannot be read (callers refuse). */
export function revokedHere(tokenHash: string): boolean {
  if (typeof tokenHash !== 'string' || !tokenHash) return false;
  return read().marks.has(revokedMark(tokenHash));
}

/**
 * How the connection with this stored token hash was ended on this computer: revoked (a revoke wrote it), or expired (its end date
 * was seen pass, with that time), or null. A revoke wins over an expiry. Throws when the list cannot be read. For the person's own
 * pages (Recall), so a connection that expired is not called disconnected (referee of fix-c 2d3aae6, Q1).
 */
export function endedHow(tokenHash: string): { how: 'revoked' | 'expired'; at: string | null } | null {
  if (typeof tokenHash !== 'string' || !tokenHash) return null;
  const h = read().how.get(revokedMark(tokenHash));
  if (!h) return null;
  return h.revoked ? { how: 'revoked', at: null } : { how: 'expired', at: h.expiredAt };
}

/** Was this lent area of this connection seen ended on this computer? Throws when the list cannot be read (callers hold the area closed). */
export function areaEndedHere(tokenHash: string, silo: string, until: string): boolean {
  if (typeof tokenHash !== 'string' || !tokenHash) return false;
  return read().areas.has(areaEndedMark(tokenHash, silo, until));
}

/** Record that this lent area ended. Never throws: the end is already recorded in the vault; the person is told on the error stream. */
export function recordAreaEnded(tokenHash: string, silo: string, until: string, now = new Date()): boolean {
  if (typeof tokenHash !== 'string' || !/^[0-9a-f]{64}$/.test(tokenHash) || typeof silo !== 'string' || typeof until !== 'string') return false;
  const file = revokedFile();
  try {
    appendLine(file, JSON.stringify({ a: areaEndedMark(tokenHash, silo, until), at: now.toISOString() }));
    return true;
  } catch (e) {
    console.error(`An area lent to an app has ended in this vault, but this computer's own list could not be written (${(e as Error).message}). A copy of the vault from before may lend it again.`);
    return false;
  }
}

/**
 * Appends one record as its own line (referee 2 of 7357bf9): when the file does not end in a line break (an append a crash cut
 * short), one is written first, so a torn tail never swallows the next record.
 */
function appendLine(file: string, line: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const fd = fs.openSync(file, 'a+', 0o600);
  try {
    const size = fs.fstatSync(fd).size;
    let lead = '';
    if (size > 0) { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, size - 1); if (b[0] !== 0x0a) lead = '\n'; }
    fs.writeSync(fd, `${lead}${line}\n`); fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

/** Record that the connection with this stored token hash was ended. Never throws: the vault's own list is written after it, or says why not. */
export function recordRevoked(tokenHash: string, now = new Date(), kind: 'revoked' | 'expired' = 'revoked'): boolean {
  if (typeof tokenHash !== 'string' || !/^[0-9a-f]{64}$/.test(tokenHash)) return false;
  const file = revokedFile();
  try {
    appendLine(file, JSON.stringify({ m: revokedMark(tokenHash), at: now.toISOString(), ...(kind === 'expired' ? { k: 'expired' } : {}) }));
    return true;
  } catch (e) {
    console.error(`This computer's own list of ended connections could not be written (${(e as Error).message}). The vault's list says whether the connection is ended, but a restore of an older backup with connections may not know it was ended.`);
    return false;
  }
}
