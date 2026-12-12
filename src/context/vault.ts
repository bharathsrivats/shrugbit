import path from 'node:path';
import { ensureHome, writePrivate } from '../home.js';
import { exists, fileInfo, listNames, move, onLock, readText } from '../secure/vault-fs.js';
import {
  KINDS, SHARES, STANCES, inferKind, parseDoc, serializeDoc, toContextFile,
  type ContextFile, type ContextKind, type Share, type Stance,
} from './doc.js';
import { SUBS, isSilo, mayAssign, type Silo, type SiloBy } from './silo.js';
import { carryDecisions, holdEarlierDecisions, holdLaterDecisions, holdStaleTagFilings } from '../sentinel/state.js';
import { segment } from '../sentinel/segment.js';
import { newNoteId } from './note-ids.js';
import { pruneIndexTo } from '../understand/store.js';
import { forgetLessonsOf, listTags, retiredTags } from './tags.js';
import { carryRuleApprovals } from '../connect/helper-rule.js';

export const LIMITS = {
  fileBytes: 512 * 1024,
  totalBytes: 5 * 1024 * 1024,
  files: 50,
  pasteChars: 100_000,
  typedChars: 2_000,
  splitItems: 200,
};

const EXT_RE = /\.(md|markdown|txt)$/i;

export function slugify(s: string, max = 50): string {
  const slug = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return slug || 'item';
}

/**
 * The next free "base", "base-2", "base-3"... in this folder. Each name remembers where its count reached: starting from
 * 2 every time checked every taken name again, so an import whose chats share one title ("New chat") cost 501,500 file
 * checks at 1,000 notes. Every name is still checked before it is used.
 */
const nextFree = new Map<string, number>();
function uniqueId(dir: string, base: string): string {
  if (!exists(path.join(dir, `${base}.md`))) return base;
  const key = `${dir}\u0000${base}`;
  let n = nextFree.get(key) ?? 2;
  while (exists(path.join(dir, `${base}-${n}.md`))) n++;
  if (nextFree.size > 50_000) nextFree.clear();
  nextFree.set(key, n + 1);
  return `${base}-${n}`;
}

// Parsed notes by path, reused while the text is unchanged: parsing and the detectors cost about 1.5 ms
// per note, which a 2,000-note vault would pay on every page and every app request. Cleared on lock, so
// no note text stays in memory while the vault is locked.
const parsed = new Map<string, { raw: string; size: number; mtimeMs: number; readAt: number; file: ContextFile }>();
const hooked = new Set<string>();

/** How many parsed notes of this vault are held in memory (for tests of what locking clears). */
export function parsedCount(root?: string): number {
  const dir = ensureHome(root).context;
  return [...parsed.keys()].filter(k => k.startsWith(`${dir}${path.sep}`)).length;
}

/** Drop parsed notes from memory (all vaults, or one), so the next listing reads and parses again. */
export function forgetParsed(root?: string): void {
  if (root === undefined) { parsed.clear(); return; }
  const dir = ensureHome(root).context;
  for (const k of [...parsed.keys()]) if (k.startsWith(`${dir}${path.sep}`)) parsed.delete(k);
}

/** Every *.md / *.markdown / *.txt regular file in the context folder, sorted by name. */
function hookLock(p: { root: string; context: string }): void {
  if (hooked.has(p.root)) return;
  hooked.add(p.root);
  onLock(p.root, () => { for (const k of [...parsed.keys()]) if (k.startsWith(`${p.context}${path.sep}`)) parsed.delete(k); });
}

/** What the owner is told about a note whose file is not valid UTF-8. */
export const DAMAGED_NOTE = 'one note could not be read: its file is damaged; not used';
/** The decoder's error for bytes that are not valid UTF-8 (TextDecoder with fatal: true). */
const notUtf8 = (e: unknown) => e instanceof TypeError && (e as NodeJS.ErrnoException).code === 'ERR_ENCODING_INVALID_ENCODED_DATA';

/** One note as the listing gives it: from memory while its file is unchanged, read again otherwise. null: not a file. */
function noteAt(context: string, name: string): ContextFile | null {
  const full = path.join(context, name);
  const info = fileInfo(full);
  if (!info?.isFile) return null; // symlinks and folders are never followed
  // Same size and modification time as last read: the stored file has not been rewritten. Unless it was read within two
  // seconds of being written: on disks that keep whole seconds (HFS+, FAT, some sync tools), a same-length edit in that
  // second looks unchanged, and a replaced sentence kept being served. Such a file is
  // read again until it has been still for two seconds, as git does with "racily clean" files.
  const seen = parsed.get(full);
  if (seen && seen.size === info.size && seen.mtimeMs === info.mtimeMs && seen.readAt - info.mtimeMs >= 2000) return seen.file;
  // Sealed files carry about 50 bytes of overhead; the exact size is checked after reading.
  let raw: string | null;
  try {
    raw = info.size > LIMITS.fileBytes + 2048 ? null : readText(full);
  } catch (e) {
    if (!notUtf8(e)) throw e; // a sealed file that will not open, a permissions fault: not ours to swallow
    // Not valid UTF-8 (a character cut in half by a bad copy or a sync conflict): the whole read failed, so every app got "Internal error" and the Notes page a blank 500. The note is left out of
    // every read with no text at all (its bytes are never guessed at in another encoding), and the owner sees it named on the
    // Notes page with a plain message. Not kept in memory: a repaired file is read again on the next listing.
    const f = toContextFile(name, '');
    f.warnings.push(DAMAGED_NOTE);
    return f;
  }
  if (raw === null || Buffer.byteLength(raw, 'utf8') > LIMITS.fileBytes) {
    const f = toContextFile(name, '');
    f.warnings.push(`too large (${Math.round(info.size / 1024)} KB); not used`);
    return f;
  }
  const hit = parsed.get(full);
  const file = hit && hit.raw === raw ? hit.file : toContextFile(name, raw);
  if (parsed.size > 50_000) parsed.clear();
  parsed.set(full, { raw, size: info.size, mtimeMs: info.mtimeMs, readAt: Date.now(), file });
  return file;
}

const noteNames = (context: string) => listNames(context).names.filter(n => EXT_RE.test(n) && !n.startsWith('.'));

export function listContext(root?: string): ContextFile[] {
  const p = ensureHome(root);
  hookLock(p);
  const names = noteNames(p.context);
  const live = new Set(names.map(n => path.join(p.context, n)));
  for (const k of [...parsed.keys()]) if (k.startsWith(`${p.context}${path.sep}`) && !live.has(k)) parsed.delete(k);
  const out: ContextFile[] = [];
  for (const name of names) { const f = noteAt(p.context, name); if (f) out.push(f); }
  return out;
}

/**
 * Read the notes the next listing would read again, one at a time with `pause` between them. After an import the first
 * listing read every new note in one go, about half a millisecond a note, and nothing else ran meanwhile; the background
 * sort calls this first, so its listings find them read.
 */
export async function warmNotes(root: string | undefined, pause: () => Promise<void>): Promise<void> {
  const p = ensureHome(root);
  hookLock(p);
  for (const name of noteNames(p.context)) { noteAt(p.context, name); await pause(); }
}

/** Lookup by id only among names the folder listing returned, so an id can never become a path. */
export function getContext(id: string, root?: string): ContextFile | null {
  return listContext(root).find(f => f.id === id) ?? null;
}

export interface AddInput {
  kind: ContextKind;
  text: string;
  share: Share;
  stance?: Stance | null;
  title?: string;
  priority?: number;
  tags?: string[];
  source?: string;
  maxChars?: number;
  now?: string;
  /** When the text was first written, if the source says (imports). Defaults to now. */
  created?: string;
  /** false: written without waiting for the disk; the caller makes it durable before saying it is saved (imports). */
  durable?: boolean;
}

function firstLine(text: string): string {
  const line = text.split('\n').map(l => l.replace(/^\s*(?:[-*•+]|\d+[.)])\s+/, '').replace(/^#+\s*/, '').trim()).find(Boolean) ?? '';
  return line.length > 80 ? `${line.slice(0, 77)}...` : line;
}

export function addItem(input: AddInput, root?: string): ContextFile {
  if (!KINDS.includes(input.kind)) throw new Error(`unknown kind: ${input.kind}`);
  if (!SHARES.includes(input.share)) throw new Error(`unknown sharing level: ${input.share}`);
  const text = input.text.replace(/\r\n?/g, '\n').trim();
  if (!text) throw new Error('text is empty');
  const max = input.maxChars ?? LIMITS.typedChars;
  if (text.length > max) throw new Error(`text is longer than ${max} characters`);
  if (input.stance && !STANCES.includes(input.stance)) throw new Error(`unknown stance: ${input.stance}`);

  const p = ensureHome(root);
  const now = input.now ?? new Date().toISOString();
  const title = (input.title ?? firstLine(text)).slice(0, 120);
  // A stance is stored only when the user chose it ("Show me more", "I avoid"). Pasted text keeps its own wording.
  const stance = input.kind === 'preference' && input.stance ? input.stance : null;
  const priority = input.priority && input.priority >= 1 && input.priority <= 5 ? Math.round(input.priority) : 3;

  const meta: Record<string, unknown> = {
    title,
    shrugbit: {
      kind: input.kind,
      ...(stance ? { stance } : {}),
      share: input.share,
      priority,
      source: input.source ?? 'typed',
      created: input.created && !Number.isNaN(Date.parse(input.created)) ? input.created : now,
      updated: now,
    },
  };
  if (input.tags?.length) meta.tags = [...new Set(input.tags.map(t => t.trim().toLowerCase()).filter(Boolean))].sort();

  // A title that is itself a secret (a note whose first line is a key or a number) must not become the file's name, its link or its
  // address in the browser's history: such a note is called "untitled".
  // A title or first sentence that holds an Iron Chest item (or a piece of one) is not the id either: the id is printed in the Notes page's
  // source and used in the owner's own screens, so such a note gets a neutral id.
  const id = newNoteId(p.context, input.kind, title, slugify(title), root, base => uniqueId(p.context, base));
  const content = serializeDoc(meta, text);
  holdEarlierDecisions(root, id, sentencesOf(`${id}.md`, content)); // before an app could reach it; if it fails, the note is not added
  writePrivate(path.join(p.context, `${id}.md`), content, { durable: input.durable !== false });
  return toContextFile(`${id}.md`, content);
}

/** Split a pasted list (ChatGPT memories, bullet notes) into one item per line. */
export function splitItems(text: string): string[] {
  return splitReport(text).items;
}

/**
 * The split with a count of every line it did not keep, so the person is told. Lines past the
 * first LIMITS.splitItems items, repeats (the same words in any case), lines under 2 characters and heading lines ("#...").
 */
export function splitReport(text: string): { items: string[]; lines: number; overCap: number; repeats: number; short: number; headings: number } {
  const bullet = /^(?:[-*•+]|\d+[.)]|\[[ xX]\])\s+/;
  const seen = new Set<string>();
  const items: string[] = [];
  let lines = 0, overCap = 0, repeats = 0, short = 0, headings = 0;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw.trim()) continue;
    lines++;
    const line = raw.trim().replace(bullet, '').trim();
    if (/^#+\s/.test(line)) { headings++; continue; }
    if (line.length < 2) { short++; continue; }
    const key = line.toLowerCase();
    if (seen.has(key)) { repeats++; continue; }
    seen.add(key);
    if (items.length >= LIMITS.splitItems) { overCap++; continue; }
    items.push(line);
  }
  return { items, lines, overCap, repeats, short, headings };
}

const n = (x: number) => x.toLocaleString('en-US');
/** The one sentence a paste split into items answers with when it kept fewer lines than were pasted; null when it kept every one. */
export function splitNotice(r: ReturnType<typeof splitReport>): string | null {
  if (r.items.length === r.lines) return null;
  const why: string[] = [];
  if (r.overCap) why.push(`${n(r.overCap)} past the first ${n(LIMITS.splitItems)} (at most ${n(LIMITS.splitItems)} are saved at a time: paste the rest again)`);
  if (r.repeats) why.push(`${n(r.repeats)} repeated ${r.repeats === 1 ? 'line' : 'lines'}`);
  if (r.short) why.push(`${n(r.short)} ${r.short === 1 ? 'line' : 'lines'} under 2 characters`);
  if (r.headings) why.push(`${n(r.headings)} heading ${r.headings === 1 ? 'line' : 'lines'}`);
  return `Saved ${n(r.items.length)} of ${n(r.lines)} lines. Not saved: ${why.join('; ')}.`;
}

export interface PasteInput {
  text: string;
  share: Share;
  split: boolean;
  kind?: ContextKind;
  now?: string;
}

export function addPaste(input: PasteInput, root?: string): ContextFile[] {
  const text = input.text.replace(/\r\n?/g, '\n').trim();
  if (!text) throw new Error('nothing was pasted');
  if (text.length > LIMITS.pasteChars) throw new Error(`paste is longer than ${LIMITS.pasteChars} characters`);
  if (input.split) {
    const items = splitItems(text);
    if (items.length === 0) throw new Error('no list items found to split');
    return items.map(item => addItem({
      kind: input.kind ?? inferKind('', {}, item),
      text: item,
      share: input.share,
      source: 'paste',
      maxChars: LIMITS.pasteChars,
      now: input.now,
    }, root));
  }
  return [addItem({
    kind: input.kind ?? inferKind('', {}, text),
    text,
    share: input.share,
    source: 'paste',
    maxChars: LIMITS.pasteChars,
    now: input.now,
  }, root)];
}

export interface UploadFile {
  name: string;
  data: Uint8Array;
}

export interface ImportResult {
  added: ContextFile[];
  rejected: Array<{ name: string; reason: string }>;
}

/**
 * Import uploaded files. Uploads always land as private and unreviewed unless
 * `trustShare` is set (restoring the user's own sealed backup): a sharing level
 * written inside a file by someone else is kept only as a suggestion.
 */
export function importFiles(files: UploadFile[], opts: { trustShare?: boolean; now?: string } = {}, root?: string): ImportResult {
  const p = ensureHome(root);
  const now = opts.now ?? new Date().toISOString();
  const result: ImportResult = { added: [], rejected: [] };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0;

  files.forEach((f, i) => {
    const baseName = (f.name.split(/[\\/]/).pop() ?? '').trim() || `file-${i + 1}`;
    const reject = (reason: string) => result.rejected.push({ name: baseName, reason });
    if (i >= LIMITS.files) return reject(`more than ${LIMITS.files} files in one upload`);
    if (!EXT_RE.test(baseName)) return reject('only .md, .markdown or .txt files are accepted');
    if (f.data.length === 0) return reject('empty file');
    if (f.data.length > LIMITS.fileBytes) return reject(`larger than ${LIMITS.fileBytes / 1024} KB`);
    total += f.data.length;
    if (total > LIMITS.totalBytes) return reject(`upload is larger than ${LIMITS.totalBytes / 1024 / 1024} MB in total`);
    // A Notepad "Unicode" file is UTF-16: it holds zero bytes, so the byte-order mark is looked for first (the Import page says the same).
    if (f.data.length >= 2 && ((f.data[0] === 0xff && f.data[1] === 0xfe) || (f.data[0] === 0xfe && f.data[1] === 0xff))) return reject('saved as UTF-16 text; save it as UTF-8 and try again');
    if (f.data.includes(0)) return reject('binary content, not text');
    let raw: string;
    try {
      raw = decoder.decode(f.data);
    } catch {
      return reject('not UTF-8 text');
    }
    if (!raw.replace(/^﻿/, '').trim()) return reject('empty file');

    const doc = parseDoc(raw);
    const meta: Record<string, unknown> = { ...doc.meta };
    const prevShrugbit = (typeof meta.shrugbit === 'object' && meta.shrugbit !== null && !Array.isArray(meta.shrugbit))
      ? { ...(meta.shrugbit as Record<string, unknown>) } : {};
    const claimedShare = typeof prevShrugbit.share === 'string' ? prevShrugbit.share
      : typeof meta.share === 'string' ? meta.share : undefined;
    delete prevShrugbit.share;
    delete meta.share;
    // A file cannot arrive pre-sorted into a looser silo; the local model and the user decide.
    if (!opts.trustShare) { delete prevShrugbit.silo; delete prevShrugbit.silo_by; delete prevShrugbit.silo_reason; }

    const stem = baseName.replace(EXT_RE, '').replace(/\s[0-9a-f]{32}$/i, '');
    const kind = inferKind(baseName, doc.meta, doc.body);
    const shrugbit: Record<string, unknown> = {
      ...prevShrugbit,
      kind,
      source: typeof prevShrugbit.source === 'string' && opts.trustShare ? prevShrugbit.source : `upload:${baseName}`,
      created: typeof prevShrugbit.created === 'string' ? prevShrugbit.created : now,
      updated: now,
    };
    if (opts.trustShare && claimedShare && (SHARES as string[]).includes(claimedShare)) {
      shrugbit.share = claimedShare;
    } else if (claimedShare && (SHARES as string[]).includes(claimedShare)) {
      shrugbit.suggested_share = claimedShare;
    }
    meta.shrugbit = shrugbit;
    if (!meta.title && !meta.name && !/^#{1,6}\s/m.test(doc.body) && stem) meta.title = stem;

    const content = serializeDoc(meta, doc.body);
    // The note is stored with the header added, and a note over the limit is not read back. Checked as it will be stored, so nothing is
    // saved that cannot be read.
    if (Buffer.byteLength(content, 'utf8') > LIMITS.fileBytes) return reject(`larger than ${LIMITS.fileBytes / 1024} KB`);
    const id = newNoteId(p.context, null, stem, slugify(stem), root, base => uniqueId(p.context, base));
    holdEarlierDecisions(root, id, sentencesOf(`${id}.md`, content));
    // An import can write thousands of notes and can be run again from its file, so each note is not flushed one by one.
    writePrivate(path.join(p.context, `${id}.md`), content, { durable: false });
    const cf = toContextFile(`${id}.md`, content);
    cf.warnings.push(...doc.warnings);
    result.added.push(cf);
  });
  return result;
}

export interface UpdateInput {
  share?: Share;
  kind?: ContextKind;
  priority?: number;
  stance?: Stance;
  /** Set or clear (null) the silo. `siloBy` says who is asking; a model request is refused unless it only tightens. */
  silo?: Silo | null;
  siloBy?: SiloBy;
  siloReason?: string;
  now?: string;
}

export function updateItem(id: string, patch: UpdateInput, root?: string, known?: ContextFile): ContextFile {
  const p = ensureHome(root);
  // `known`: the note as the caller has just listed it (the sort, note after note), which spares listing the whole vault
  // for each one. Either way the decision below is made on the file as it is now, read here.
  const listed = known?.id === id ? known : getContext(id, root);
  if (!listed) throw new Error('not found');
  const full = path.join(p.context, listed.file);
  const raw = readText(full);
  const cf = toContextFile(listed.file, raw);
  const doc = parseDoc(raw);
  const meta: Record<string, unknown> = { ...doc.meta };
  const shrugbit: Record<string, unknown> = (typeof meta.shrugbit === 'object' && meta.shrugbit !== null && !Array.isArray(meta.shrugbit))
    ? { ...(meta.shrugbit as Record<string, unknown>) } : {};
  const snapshot = () => JSON.stringify({ shrugbit: { ...shrugbit, updated: null }, legacyShare: meta.share ?? null });
  const was = snapshot();

  if (patch.share !== undefined) {
    if (!SHARES.includes(patch.share)) throw new Error(`unknown sharing level: ${patch.share}`);
    shrugbit.share = patch.share;
    delete shrugbit.suggested_share;
    delete meta.share;
  }
  if (patch.kind !== undefined) {
    if (!KINDS.includes(patch.kind)) throw new Error(`unknown kind: ${patch.kind}`);
    shrugbit.kind = patch.kind;
  }
  if (patch.stance !== undefined) {
    if (!STANCES.includes(patch.stance)) throw new Error(`unknown stance: ${patch.stance}`);
    shrugbit.stance = patch.stance;
  }
  if (patch.priority !== undefined) {
    if (!Number.isInteger(patch.priority) || patch.priority < 1 || patch.priority > 5) throw new Error('priority must be 1 to 5');
    shrugbit.priority = patch.priority;
  }
  if (patch.silo !== undefined) {
    const by: SiloBy = patch.siloBy ?? 'user';
    if (patch.silo === null) {
      if (by !== 'user') throw new Error('only the user can clear a silo');
      delete shrugbit.silo; delete shrugbit.silo_by; delete shrugbit.silo_reason;
    } else {
      if (!isSilo(patch.silo)) throw new Error(`unknown silo: ${patch.silo}`);
      // Automation may only tighten. A refused model request is a no-op for this field, not an error.
      if (mayAssign({ silo: cf.silo, by: cf.siloBy }, patch.silo, by)) {
        shrugbit.silo = patch.silo;
        shrugbit.silo_by = by;
        if (patch.siloReason) shrugbit.silo_reason = patch.siloReason.slice(0, 80); else delete shrugbit.silo_reason;
      }
    }
  }
  // Nothing changed (a model's request refused, a value set to what it was): the note is not rewritten and keeps its
  // time. Before, every sort stamped the notes it touched, and that time reached apps.
  if (snapshot() === was) return cf;
  shrugbit.updated = patch.now ?? new Date().toISOString();
  meta.shrugbit = shrugbit;
  const content = serializeDoc(meta, doc.body);
  writePrivate(full, content);
  return toContextFile(cf.file, content);
}

/** Notes in the trash, newest first: the file name there, the note's title, and when it was moved (an ISO time, or ''). */
export function listTrash(root?: string): Array<{ name: string; title: string; moved: string }> {
  const p = ensureHome(root);
  return listNames(p.trash).names.filter(n => EXT_RE.test(n) && !n.startsWith('.')).sort().reverse().map(name => {
    let title = name;
    try { title = toContextFile(name.replace(/^\d{4}-\d{2}-\d{2}T[\d-]+Z-/, ''), readText(path.join(p.trash, name))).title; } catch { /* unreadable: its file name stands in */ }
    // The stamp is the moment it was moved, in UTC with ":" and "." written as "-": given back as a time the page shows locally.
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/.exec(name);
    return { name, title, moved: m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : '' };
  });
}

/**
 * The notes in the Trash as notes, each under the id it had, newest first; a file that cannot be read is counted, not returned.
 * For Shrugbit's own record of what left: a note moved to Trash after an app received it must still
 * be listed there. Read only; nothing here puts a note back where an app could reach it.
 */
export function trashedNotes(root?: string): { notes: ContextFile[]; unreadable: number } {
  const p = ensureHome(root);
  const notes: ContextFile[] = [];
  let unreadable = 0;
  for (const name of listNames(p.trash).names.filter(n => EXT_RE.test(n) && !n.startsWith('.')).sort().reverse()) {
    try { notes.push(toContextFile(name.replace(/^\d{4}-\d{2}-\d{2}T[\d-]+Z-/, ''), readText(path.join(p.trash, name)))); } catch { unreadable++; }
  }
  return { notes, unreadable };
}

/** Put a note back from the trash, under its old name (or the next free one). Returns its id, or null if it is not there. */
export function restoreItem(name: string, root?: string): string | null {
  const p = ensureHome(root);
  if (!listNames(p.trash).names.includes(name)) return null; // only a name the trash listing holds: never a path
  const base = name.replace(/^\d{4}-\d{2}-\d{2}T[\d-]+Z-/, '').replace(EXT_RE, '');
  const id = uniqueId(p.context, base);
  // Under another name (its own was taken meanwhile), what was decided about its sentences goes with it, before it is
  // back where a sort or an app could reach it; if that cannot be done, it stays in the Trash.
  if (id !== base) {
    const f = toContextFile(`${base}.md`, readText(path.join(p.trash, name)));
    const texts = segment(f.body).map(s => s.text);
    carryDecisions(root, base, id, texts);
    // And the standing rule's approvals with them, so its Undo reaches the line where the filing now is.
    carryRuleApprovals(root, base, id, texts);
  }
  // And what was decided under its name while it was away, about another note of that name, keeps its lines private.
  let away: string[] | null = null;
  try { away = sentencesOf(`${base}.md`, readText(path.join(p.trash, name))); } catch { /* unreadable: no app is given a note that cannot be read */ }
  if (away) holdLaterDecisions(root, base, id, away, stampTime(name));
  // And Put back never returns a line more open than the tags allow now: a line filed under a tag deleted or
  // moved to another area while the note was away is kept private. Tags that cannot be read: every filed line is (fail closed). If the
  // hold cannot be saved, the note stays in Trash.
  if (away) {
    let stale: (tag: string, u: { silo?: string }) => boolean;
    try {
      const all = listTags(root);
      const area = new Map(all.filter(t => t.custom).map(t => [t.id, t.silo as string]));
      const known = new Set([...all.map(t => t.id), ...Object.values(SUBS).flat()]);
      const gone = new Set(retiredTags(root));
      // A tag deleted, one in another area than the line was filed in, or a name that is neither a tag nor a subtopic now (a damaged
      // tags file reads as no tags of the person's own): stale.
      stale = (t, u) => gone.has(t) || !known.has(t) || (area.has(t) && u.silo !== undefined && u.silo !== area.get(t));
    } catch { stale = () => true; }
    holdStaleTagFilings(root, id, away, stampTime(name), stale);
  }
  move(path.join(p.trash, name), path.join(p.context, `${id}.md`));
  return id;
}

const sentencesOf = (file: string, content: string): string[] => segment(toContextFile(file, content).body).map(s => s.text);

/** The moment in a Trash file's name, as an ISO time; '' when it has none. */
const stampTime = (name: string): string => {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/.exec(name);
  return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : '';
};

/** Soft delete: the file moves to the trash folder and can be put back (listTrash, restoreItem). */
export function trashItem(id: string, root?: string): boolean {
  const p = ensureHome(root);
  const cf = getContext(id, root);
  if (!cf) return false;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  move(path.join(p.context, cf.file), path.join(p.trash, `${stamp}-${cf.file}`));
  // The lines a tap on this note taught the tag layer go with it. Restore does not bring them back.
  try { forgetLessonsOf(id, root); } catch { /* the note is in Trash either way */ }
  // Its passages leave the search index now, with no model. If this cannot run (a locked vault, say), the note is
  // still in Trash, and the prune at the next start or background check removes them; nothing is served from them meanwhile
  // because every answer re-checks passages against the live notes.
  try { pruneIndexTo(root, new Set(listContext(root).map(f => f.id))); } catch { /* retried at start and on each check */ }
  return true;
}
