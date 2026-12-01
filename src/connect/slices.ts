/**
 * Slices: the one writable note a connected app may keep about you.
 *
 * - One slice per connection, stored under slices/<grantId>/, never inside your notes folder,
 *   so it is not indexed, not searched, and not readable by any other connection.
 * - Every write is a numbered version you can read and revert.
 * - Content is untrusted: sanitized, size-capped, rate-limited, and shown with the app's name
 *   wherever it appears. It only reaches your own notes if you promote lines yourself.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ensureHome, writePrivate } from '../home.js';
import { appendLine, exists, readLines, readTextIfExists, writeText } from '../secure/vault-fs.js';
import { withFileLock } from '../sentinel/chain.js';
import type { Grant } from './grants.js';

/**
 * `versions`: an app's writes stop at this many kept versions (about 8 MB at 16 KB each). History is never pruned, so nothing
 * is lost; without a ceiling one app could grow the disk by 2 MB an hour for ever (an independent red-team, 2026-10-20).
 * The person's own reverts and clears are not counted against it.
 */
export const SLICE_LIMITS = { bytes: 16 * 1024, lines: 400, lineChars: 2000, writesPerHour: 120, versions: 500 };

export interface SliceVersion {
  v: number;
  ts: string;
  bytes: number;
  sha256: string;
  by: 'app' | 'user';
  action: 'update' | 'append' | 'revert' | 'clear';
}

export interface SliceState {
  grantId: string;
  version: number;
  content: string;
  bytes: number;
  updated: string | null;
  versions: number;
}

const ID_RE = /^g_[0-9a-f]{12}$/;

/**
 * Characters a person cannot see and a model still reads. The same set the proposal inbox refuses (inbox.ts UNSEEN_RE, with the
 * property test beside it), kept here as a copy because inbox.ts is not edited from this module; tests/slice-unseen-chars.test.ts
 * reads the inbox's own expression and fails when the two drift. Tab and newline are kept by the caller.
 */
export const SLICE_UNSEEN_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u180E\u200B-\u200F\u202A-\u202E\u2028\u2029\u2060-\u2064\u2066-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
const SLICE_UNSEEN_PROP_RE = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Zl}\p{Zp}]/gu;

function dirFor(grantId: string, root?: string): string {
  if (!ID_RE.test(grantId)) throw new Error('not found');
  return path.join(ensureHome(root).root, 'slices', grantId);
}

const DAMAGED = 'This connection\'s slice is damaged: its saved text does not match its record. Nothing was changed. Restore the slices folder from a backup, or end this connection and connect the app again.';

function ensureDir(dir: string): void {
  fs.mkdirSync(path.join(dir, 'v'), { recursive: true, mode: 0o700 });
}

/** Text only: normalize newlines, drop control characters, cap the shape. Throws when a limit is exceeded. */
export function sanitizeSlice(input: unknown): string {
  if (typeof input !== 'string') throw new Error('content must be text');
  let s = input.normalize('NFC').replace(/\r\n?/g, '\n');
  // Keep tab and newline; drop other control characters, zero-width and bidi override characters.
  s = s.replace(SLICE_UNSEEN_RE, '').replace(SLICE_UNSEEN_PROP_RE, '');
  s = s.split('\n').map(l => l.replace(/[ \t]+$/g, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const lines = s.split('\n');
  if (lines.length > SLICE_LIMITS.lines) throw new Error(`a slice is limited to ${SLICE_LIMITS.lines} lines`);
  if (lines.some(l => l.length > SLICE_LIMITS.lineChars)) throw new Error(`a line is longer than ${SLICE_LIMITS.lineChars} characters`);
  if (Buffer.byteLength(s, 'utf8') > SLICE_LIMITS.bytes) throw new Error(`a slice is limited to ${SLICE_LIMITS.bytes / 1024} KB`);
  return s;
}

function readVersions(dir: string): SliceVersion[] {
  const file = path.join(dir, 'versions.jsonl');
  const out: SliceVersion[] = [];
  for (const line of readLines(file)) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line) as SliceVersion); } catch { /* a torn line is skipped */ }
  }
  return out;
}

export function sliceVersions(grantId: string, root?: string): SliceVersion[] {
  return readVersions(dirFor(grantId, root)).sort((a, b) => b.v - a.v);
}

export function readSlice(grantId: string, root?: string): SliceState | null {
  const dir = dirFor(grantId, root);
  const versions = readVersions(dir);
  if (versions.length === 0) return null;
  const latest = versions.reduce((a, b) => (b.v > a.v ? b : a));
  // The content of the version on record, from its own numbered file, which is written before anything else (2026-11-07, launch
  // audit): current.md is written before the version is recorded, so after a crash between the two it ran ahead of the number
  // reported with it. current.md stays the fallback for a slice older than the numbered files.
  const numbered = readTextIfExists(path.join(dir, 'v', `${String(latest.v).padStart(6, '0')}.md`));
  const found = numbered ?? readTextIfExists(path.join(dir, 'current.md'));
  // The recorded fingerprint is checked (2026-11-28, slice audit F2): a missing or changed file is damage, never an empty slice
  // that the next append would build on and so lose what was there.
  if (found === null || createHash('sha256').update(found).digest('hex') !== latest.sha256) throw new Error(DAMAGED);
  const content = found;
  return { grantId, version: latest.v, content, bytes: Buffer.byteLength(content, 'utf8'), updated: latest.ts, versions: versions.length };
}

/**
 * Every change to one connection's slice is read, checked and committed under one lock (2026-11-28, audit G2-1): two Shrugbit
 * processes (the window and the phone door, or two windows) appending at once each read the same version, each built its
 * text from it, and one append replaced the other while both answered "Saved" (2 x 50 appends left about half). The lock is the
 * one every other shared file uses (`withFileLock`), per connection, beside its folder. Nested calls in one process share the
 * lock they hold. Not taken within 5 s: an error, so the app is told to try again and nothing is claimed saved.
 */
const heldSliceLocks = new Set<string>();
function lockedSlice<R>(grantId: string, root: string | undefined, fn: () => R): R {
  const dir = dirFor(grantId, root);
  if (heldSliceLocks.has(dir)) return fn();
  heldSliceLocks.add(dir);
  try { return withFileLock(`${dir}.lock`, fn, 'this connection\'s slice is busy in another Shrugbit process; try again'); } finally { heldSliceLocks.delete(dir); }
}

function commit(grantId: string, content: string, by: SliceVersion['by'], action: SliceVersion['action'], root?: string, now = new Date()): SliceState {
  const dir = dirFor(grantId, root);
  ensureDir(dir);
  const existing = readVersions(dir);
  let v = existing.reduce((m, x) => Math.max(m, x.v), 0) + 1;
  // Exclusive create: two writers can never claim the same version number.
  for (;; v++) {
    try {
      writeText(path.join(dir, 'v', `${String(v).padStart(6, '0')}.md`), content, { exclusive: true });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  const entry: SliceVersion = { v, ts: now.toISOString(), bytes: Buffer.byteLength(content, 'utf8'), sha256: createHash('sha256').update(content).digest('hex'), by, action };
  writePrivate(path.join(dir, 'current.md'), content);
  appendLine(path.join(dir, 'versions.jsonl'), JSON.stringify(entry));
  return readSlice(grantId, root)!;
}

function checkRate(grantId: string, root?: string, now = new Date()): void {
  const since = now.getTime() - 3_600_000;
  const all = readVersions(dirFor(grantId, root));
  if (all.length >= SLICE_LIMITS.versions) throw new Error(`This app has written ${SLICE_LIMITS.versions} versions of its slice, the most Shrugbit keeps for one connection. Its history stays for you to read and revert; connecting the app again on the Share page starts a new slice.`);
  const recent = all.filter(x => x.by === 'app' && new Date(x.ts).getTime() > since).length;
  if (recent >= SLICE_LIMITS.writesPerHour) throw new Error('This app has written to its slice too often this hour. Try again later.');
}

function requireSliceGrant(g: Grant): void {
  if (!g.allowSlice) throw new Error('This connection may not keep a slice.');
}

/** Replace the whole slice. `baseVersion` makes a stale write fail instead of erasing newer content. */
export function writeSlice(g: Grant, input: { content: unknown; baseVersion?: unknown }, root?: string, now = new Date()): SliceState {
  requireSliceGrant(g);
  const content = sanitizeSlice(input.content);
  return lockedSlice(g.id, root, () => {
  const cur = readSlice(g.id, root);
  if (input.baseVersion !== undefined && input.baseVersion !== null) {
    if (!Number.isInteger(input.baseVersion)) throw new Error('base_version must be a whole number');
    if (input.baseVersion !== (cur?.version ?? 0)) throw new Error(`conflict: the slice is at version ${cur?.version ?? 0}. Read it again before writing.`);
  }
  checkRate(g.id, root, now);
  if (cur && cur.content === content) return cur;
  return commit(g.id, content, 'app', 'update', root, now);
  });
}

export function appendSlice(g: Grant, text: unknown, root?: string, now = new Date()): SliceState {
  requireSliceGrant(g);
  const addition = sanitizeSlice(text);
  if (!addition) throw new Error('nothing to append');
  return lockedSlice(g.id, root, () => {
  const cur = readSlice(g.id, root);
  const combined = sanitizeSlice(cur?.content ? `${cur.content}\n${addition}` : addition);
  checkRate(g.id, root, now);
  return commit(g.id, combined, 'app', 'append', root, now);
  });
}

/** You put an older version back. It becomes a new version. A version whose text was deleted (clearSlice) cannot come back. */
export function revertSlice(grantId: string, version: number, root?: string, now = new Date()): SliceState {
  const dir = dirFor(grantId, root);
  if (!Number.isInteger(version) || version < 1) throw new Error('unknown version');
  const file = path.join(dir, 'v', `${String(version).padStart(6, '0')}.md`);
  return lockedSlice(grantId, root, () => {
  const old = readTextIfExists(file);
  if (old === null) throw new Error('unknown version');
  return commit(grantId, old, 'user', 'revert', root, now);
  });
}

/**
 * You empty the slice. The text of every earlier version is deleted too (2026-11-28, slice audit F3): clearing used to leave
 * every numbered file, so a cleared slice still held its old text on disk. The version records stay (number, time, size,
 * who, what), without text.
 */
export function clearSlice(grantId: string, root?: string, now = new Date()): SliceState | null {
  return lockedSlice(grantId, root, () => {
  if (!readSlice(grantId, root)) return null;
  const st = commit(grantId, '', 'user', 'clear', root, now);
  const vdir = path.join(dirFor(grantId, root), 'v');
  const keep = `${String(st.version).padStart(6, '0')}.md`;
  for (const f of fs.readdirSync(vdir)) if (f !== keep) fs.rmSync(path.join(vdir, f), { force: true });
  return st;
  });
}

/**
 * Remove everything an app's slice holds when its connection is revoked or deleted: text, versions and records. The revoke path
 * (grants.ts) must call this; nothing here calls it by itself.
 */
/** True when an error is the damaged-slice refusal (saved text does not match its record). Callers show it as damaged and share nothing from it. */
export function isSliceDamaged(e: unknown): boolean { return e instanceof Error && e.message === DAMAGED; }

/** The owner removes a damaged slice (its folder, versions and records). Refused for a slice that reads correctly: that one is emptied or restored instead. */
export function removeDamagedSlice(grantId: string, root?: string): void {
  try { readSlice(grantId, root); } catch (e) { if (isSliceDamaged(e)) { deleteSliceFor(grantId, root); return; } throw e; }
  throw new Error('This notebook is not damaged. Empty it, or restore a version, instead.');
}

export function deleteSliceFor(grantId: string, root?: string): void {
  lockedSlice(grantId, root, () => { fs.rmSync(dirFor(grantId, root), { recursive: true, force: true }); });
}

export function versionContent(grantId: string, version: number, root?: string): string | null {
  const dir = dirFor(grantId, root);
  if (!Number.isInteger(version) || version < 1) return null;
  const file = path.join(dir, 'v', `${String(version).padStart(6, '0')}.md`);
  return exists(file) ? readTextIfExists(file) : null;
}
