/**
 * Import parsers: turn an export from another AI app or notes tool into Markdown documents in the
 * person's own words, with a ledger of everything left out.
 *
 * - Only what the person wrote is imported. AI replies, system text, tool output and agent settings
 *   are counted in `dropped` with a reason, never kept.
 * - Every parser is total: bad input becomes a `skippedFiles` entry, or an ImportError whose message
 *   is written for a person, never a stack trace.
 * - Invisible characters that can hide instructions are removed and reported in `notes`.
 * - Ledger: tokens imported + tokens dropped = tokens of the text considered, counted after invisible
 *   and control characters are removed. Titles, dates, JSON keys and IDs are labels and are not
 *   counted, and neither is text this module writes itself (the #tag line of an Obsidian note).
 * - Nothing here needs Node, so a browser page runs the same parsers (src/xray). The one platform part, opening a zip, is
 *   passed in: src/import/formats.ts gives the app's Node version and keeps the names everyone imports.
 */
import { countTokens } from '../sentinel/tokens.js';
import { cleanZipPath, ZipError, type VirtualFile, type ZipLimits, type ZipListing } from './zip-read.js';

export type ImportFormat = 'chatgpt' | 'claude' | 'gemini' | 'obsidian' | 'openclaw' | 'hermes' | 'markdown' | 'memory-text';
export type KindHint = 'about' | 'value' | 'preference' | 'skill' | 'memory' | 'note';

export interface ImportDoc {
  title: string;
  /** Markdown in the person's own words, at most 400 KB. */
  body: string;
  kindHint: KindHint;
  /** Where it came from, such as "chatgpt:conversations.json#<conversation id>". */
  source: string;
  /** ISO 8601, when the source says. */
  created?: string;
}

export interface DroppedPart { what: string; tokens: number; reason: string }

export interface ParsedImport {
  format: ImportFormat;
  docs: ImportDoc[];
  dropped: DroppedPart[];
  skippedFiles: Array<{ path: string; reason: string }>;
  notes: string[];
  /** The ledger in one place: considered = imported + dropped. */
  tokens: { considered: number; imported: number; dropped: number };
}

export type ImportInput = { files: VirtualFile[] } | { zip: Uint8Array } | { text: string };

/** Input that cannot be imported at all. The message is meant to be shown to the person as is. */
export class ImportError extends Error {}

export const FORMATS: ImportFormat[] = ['chatgpt', 'claude', 'gemini', 'obsidian', 'openclaw', 'hermes', 'markdown', 'memory-text'];

export const IMPORT_LIMITS = {
  docs: 5_000,
  docBytes: 400 * 1024,
  messageChars: 4_000,
  jsonBytes: 300 * 1024 * 1024,
  textBytes: 16 * 1024 * 1024,
};

export const LABEL: Record<ImportFormat, string> = {
  chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', obsidian: 'Obsidian', openclaw: 'OpenClaw',
  hermes: 'Hermes', markdown: 'Markdown', 'memory-text': 'pasted text',
};

// Zero-width, text-direction and Unicode tag characters: invisible to a reader, read by a model. Also the soft hyphen, the combining
// grapheme joiner, the Arabic letter mark, the Mongolian vowel separator, Hangul fillers that render as blank, deprecated format
// characters and variation selectors, which can carry hidden data in sequence (2026-11-15, red team). One emoji-style selector
// right after a pictograph ("\u2764\uFE0F") is how emoji are typed: it is kept, and not counted. A zero-width joiner is kept only directly between two
// emoji (a family, a person walking, a woman technologist), which is how those are built; anywhere else it is stripped as before (2026-11-19).
const HIDDEN_RE = /[\u00AD\u034F\u061C\u115F\u1160\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFE00-\uFE0D\uFEFF\uFFA0\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]|(?<!\p{Extended_Pictographic})(?<![0-9#*](?=\uFE0F\u20E3))[\uFE0E\uFE0F]|\u200D(?!(?<=[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}]\uFE0F?\u200D)(?=\p{Extended_Pictographic}))/gu;
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

const NOTE_EXT = /\.(md|markdown|txt)$/i;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Invisible characters in `text` that can hide instructions. A leading BOM is only an encoding mark and is not counted. */
export function hiddenCharCount(text: string): number {
  let n = 0;
  for (const _ of text.matchAll(HIDDEN_RE)) n++;
  return text.startsWith('﻿') ? n - 1 : n;
}

type DropKind =
  | 'ai' | 'system' | 'tool' | 'other' | 'hidden' | 'branch' | 'paste' | 'media' | 'attachment' | 'placeholder'
  | 'size' | 'docs' | 'frontmatter' | 'embed' | 'formatting' | 'duplicate' | 'heading' | 'activity' | 'product';

const DROPS: Record<DropKind, { what: string; unit: [string, string]; reason: string }> = {
  ai: { what: 'AI replies', unit: ['item', 'items'], reason: 'written by the AI, not by you' },
  system: { what: 'system messages', unit: ['message', 'messages'], reason: 'added by the app, not written by you' },
  tool: { what: 'tool output', unit: ['message', 'messages'], reason: 'produced by tools the AI used, not written by you' },
  other: { what: 'messages from other senders', unit: ['message', 'messages'], reason: 'not written by you' },
  hidden: { what: 'hidden app context', unit: ['message', 'messages'], reason: 'text the app adds behind the scenes, not something you typed' },
  branch: { what: 'earlier versions of your messages', unit: ['message', 'messages'], reason: 'you edited or regenerated these later; only the final version is kept' },
  paste: { what: 'the rest of long pastes', unit: ['paste', 'pastes'], reason: 'long paste, probably a document rather than something about you' },
  media: { what: 'images, recordings and files in your messages', unit: ['item', 'items'], reason: 'only typed text is imported; voice transcripts count here too' },
  attachment: { what: 'attached documents', unit: ['file', 'files'], reason: 'a document you attached, not something you wrote about yourself' },
  placeholder: { what: 'export placeholders', unit: ['message', 'messages'], reason: 'text the export put where it could not show a block' },
  size: { what: 'text past the 400 KB document limit', unit: ['document', 'documents'], reason: 'one document is limited to 400 KB' },
  docs: { what: 'documents past the 5,000 limit', unit: ['document', 'documents'], reason: 'one import is limited to 5,000 documents' },
  frontmatter: { what: 'note properties (frontmatter)', unit: ['note', 'notes'], reason: 'settings for the note, not its text; tags are kept as a #tag line' },
  embed: { what: 'embedded files and images', unit: ['embed', 'embeds'], reason: 'an embedded file or image, not text' },
  formatting: { what: 'formatting', unit: ['file', 'files'], reason: 'link brackets, hidden link targets, list markers and entry separators, not content' },
  duplicate: { what: 'duplicate lines', unit: ['line', 'lines'], reason: 'the same as an earlier line' },
  heading: { what: 'headings', unit: ['line', 'lines'], reason: 'a heading, not a fact' },
  activity: { what: 'other Gemini activity', unit: ['entry', 'entries'], reason: 'app activity, not a prompt you wrote' },
  product: { what: 'activity from other Google products', unit: ['entry', 'entries'], reason: 'not Gemini activity' },
};

interface Drop { what: string; unit?: [string, string]; n: number; tokens: number; reason: string }
interface Out { doc: ImportDoc; tokens: number }

interface Ctx {
  out: Out[];
  drops: Map<string, Drop>;
  skipped: Array<{ path: string; reason: string }>;
  notes: string[];
  hidden: Map<string, { chars: number; controls: number; items: Set<string> }>;
  considered: number;
  used: Set<string>;
  /** K-2: what these documents may still take (see docCost); reading stops once it is spent. No number: no limit here. */
  room?: number;
}

interface Source { path: string; size: number; read(): Uint8Array }
type Decoded = { text: string } | { error: string };
type JsonRead = { value: unknown } | { error: string };

interface Scan {
  sources: Source[];
  /** The folder every path shares, such as "Takeout" or "MyVault". */
  root: string;
  texts: Map<string, Decoded>;
  json: Map<string, JsonRead>;
}

function newCtx(): Ctx {
  return { out: [], drops: new Map(), skipped: [], notes: [], hidden: new Map(), considered: 0, used: new Set() };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

// Paths here are always clean relative paths (cleanZipPath): no trailing "/", no "//", never absolute.
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const stem = (p: string) => base(p).replace(/\.[^.]+$/, '');

function dirOf(p: string): string {
  const i = p.lastIndexOf('/');
  return i <= 0 ? '' : p.slice(0, i);
}

function under(root: string, p: string): string | null {
  if (!root) return p;
  return p.startsWith(`${root}/`) ? p.slice(root.length + 1) : null;
}

function commonDir(paths: string[]): string {
  if (!paths.length) return '';
  let parts = dirOf(paths[0]).split('/').filter(Boolean);
  for (const p of paths.slice(1)) {
    const q = dirOf(p).split('/');
    let i = 0;
    while (i < parts.length && parts[i] === q[i]) i++;
    parts = parts.slice(0, i);
    if (!parts.length) break;
  }
  return parts.join('/');
}

/** The first hidden part of a path (".obsidian", ".git", ".env"), which marks app state rather than notes. */
function hiddenPart(rel: string): { path: string; folder: boolean } | null {
  const segs = rel.split('/');
  const i = segs.findIndex(s => s.startsWith('.'));
  return i < 0 ? null : { path: segs.slice(0, i + 1).join('/'), folder: i < segs.length - 1 };
}

/** A name or path as shown to the person: no invisible or control characters. */
function shown(p: string): string {
  // Also the line breaks and the tab: CONTROL_RE leaves them for a note's body, but a name shown to a person has none (2026-11-19, IE-9).
  return p.replace(HIDDEN_RE, '').replace(CONTROL_RE, '').replace(/[\n\r\t]/g, '');
}

function skip(ctx: Ctx, p: string, reason: string): void {
  ctx.used.add(p);
  ctx.skipped.push({ path: shown(p), reason });
}

function drop(ctx: Ctx, kind: DropKind, tokens: number, n = 1): void {
  const d = DROPS[kind];
  const cur = ctx.drops.get(kind) ?? { what: d.what, unit: d.unit, reason: d.reason, n: 0, tokens: 0 };
  cur.n += n;
  cur.tokens += tokens;
  ctx.drops.set(kind, cur);
}

function dropFile(ctx: Ctx, p: string, tokens: number, reason: string): void {
  ctx.drops.set(`file:${p}`, { what: shown(p), n: 1, tokens, reason });
}

/**
 * Normalize newlines and remove what a reader cannot see: hidden characters, control characters
 * (terminal escapes can hide text too) and broken surrogate halves. Removals are recorded per file.
 */
function clean(ctx: Ctx, text: string, file: string, item?: string): string {
  let s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  s = s.replace(/\r\n?/g, '\n');
  let chars = 0;
  let controls = 0;
  s = s.replace(HIDDEN_RE, () => { chars++; return ''; });
  s = s.replace(CONTROL_RE, () => { controls++; return ''; });
  s = s.replace(LONE_SURROGATE_RE, '�');
  if (chars || controls) {
    const h = ctx.hidden.get(file) ?? { chars: 0, controls: 0, items: new Set<string>() };
    h.chars += chars;
    h.controls += controls;
    if (item) h.items.add(item);
    ctx.hidden.set(file, h);
  }
  return s;
}

/** The first `end` characters, backing off one when the cut falls between the two halves of a pair, so no emoji is split (2026-11-19, IE-6). */
function cutWhole(text: string, end: number): string {
  const e = end > 0 && end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end]) ? end - 1 : end;
  return text.slice(0, e);
}

function docTitle(ctx: Ctx, raw: unknown, fallback: string, file: string): string {
  const t = typeof raw === 'string' ? clean(ctx, raw, file).replace(/\s+/g, ' ').trim() : '';
  if (!t) return fallback;
  return t.length > 120 ? `${cutWhole(t, 117)}...` : t;
}

function shortTitle(text: string): string {
  const line = text.split('\n').map(l => l.trim()).find(Boolean) ?? '';
  return line.length > 80 ? `${cutWhole(line, 77)}...` : line;
}

const saneTime = (ms: number) => Number.isFinite(ms) && ms > Date.UTC(1990, 0, 1) && ms < Date.UTC(2100, 0, 1);

function isoSeconds(v: unknown): string | undefined {
  return typeof v === 'number' && saneTime(v * 1000) ? new Date(v * 1000).toISOString() : undefined;
}

function isoString(v: unknown): string | undefined {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return saneTime(ms) ? new Date(ms).toISOString() : undefined;
}

function sortTime(v: unknown): number {
  const ms = typeof v === 'string' ? Date.parse(v) : typeof v === 'number' ? v * 1000 : NaN;
  return Number.isFinite(ms) ? ms : Infinity;
}

function idOf(v: unknown, index: number): string {
  const id = typeof v === 'string' ? v.replace(/[^\w.-]/g, '').slice(0, 80) : '';
  return id || String(index + 1);
}

/** Back off to the last space before `end` (within 400 characters) so no word is cut in half. */
function cutAt(text: string, end: number): string {
  let e = end;
  if (e > 0 && e < text.length && /[\uD800-\uDBFF]/.test(text[e - 1])) e--;
  const from = Math.max(0, e - 400);
  const m = /\s\S*$/.exec(text.slice(from, e));
  if (m && from + m.index > 0) e = from + m.index;
  return text.slice(0, e).trimEnd();
}

/** Bytes of `text` in UTF-8, counted the way Node's Buffer.byteLength counts them (a lone surrogate is 3 bytes). */
export function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

function cutBytes(text: string, max: number): string {
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    const pair = c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00;
    const n = pair ? 4 : c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
    if (bytes + n > max) break;
    bytes += n;
    i += pair ? 2 : 1;
  }
  return cutAt(text, i);
}

/**
 * Keep a document if there is room. `suffix` is text this module writes (the #tag line): it is added
 * after the size cap and never counted as imported.
 */
/**
 * K-2 (2026-11-29): what one document counts toward an import's cap: its text, title and source name, and a fixed amount for the space it
 * takes in memory whatever it holds, so many near-empty documents reach the cap too.
 */
export const DOC_OVERHEAD = 500;
export const docCost = (d: ImportDoc): number => d.body.length + d.title.length + d.source.length + DOC_OVERHEAD;
/** What a whole import counts: its documents, and the files it lists as left out. */
export const importCost = (p: Pick<ParsedImport, 'docs' | 'skippedFiles'>): number =>
  p.docs.reduce((n, d) => n + docCost(d), 0) + p.skippedFiles.reduce((n, f) => n + f.path.length + f.reason.length + DOC_OVERHEAD / 10, 0);
export const TOO_LARGE_FOR_ONE = 'This import would be too large for one report. Import what you have first, then bring this file in a second import.';

function addDoc(ctx: Ctx, doc: ImportDoc, suffix = ''): void {
  let body = doc.body.trim();
  let tokens = countTokens(body);
  const room = IMPORT_LIMITS.docBytes - (suffix ? utf8Length(suffix) + 2 : 0);
  if (utf8Length(body) > room) {
    const head = cutBytes(body, room);
    const kept = countTokens(head);
    drop(ctx, 'size', tokens - kept);
    body = head;
    tokens = kept;
  }
  if (!body) return;
  if (ctx.out.length >= IMPORT_LIMITS.docs) {
    drop(ctx, 'docs', tokens);
    return;
  }
  const kept = { ...doc, body: suffix ? `${body}\n\n${suffix}` : body };
  // Before it is kept, not after the whole file: the rest of the file is not read.
  if (ctx.room !== undefined && (ctx.room -= docCost(kept)) < 0) throw new ImportError(TOO_LARGE_FOR_ONE);
  ctx.out.push({ doc: kept, tokens });
}

interface Part { text: string; tokens: number }

/** One document from a list of messages: long pastes are cut to their first 4,000 characters. */
function emitParts(ctx: Ctx, parts: Part[], doc: Omit<ImportDoc, 'body'>): void {
  const kept: string[] = [];
  for (const p of parts) {
    let text = p.text;
    if (text.length > IMPORT_LIMITS.messageChars) {
      text = cutAt(text, IMPORT_LIMITS.messageChars);
      drop(ctx, 'paste', p.tokens - countTokens(text));
    }
    if (text) kept.push(text);
  }
  if (kept.length) addDoc(ctx, { ...doc, body: kept.join('\n\n') });
}

function decodeBytes(data: Uint8Array): Decoded {
  if (data.length >= 2 && ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff))) {
    return { error: 'saved as UTF-16 text; save it as UTF-8 and try again' };
  }
  if (data.includes(0)) return { error: 'binary content, not text' };
  try {
    return { text: UTF8.decode(data) };
  } catch {
    return { error: 'not UTF-8 text; save it as UTF-8 and try again' };
  }
}

function readText(scan: Scan, src: Source, limit: number, cache = true): Decoded {
  const hit = scan.texts.get(src.path);
  if (hit) return hit;
  const r = src.size > limit ? { error: `larger than ${limit / 1024 / 1024} MB, too large to import` } : decodeBytes(src.read());
  if (cache) scan.texts.set(src.path, r);
  return r;
}

function readJson(scan: Scan, src: Source): JsonRead {
  const hit = scan.json.get(src.path);
  if (hit) return hit;
  const t = readText(scan, src, IMPORT_LIMITS.jsonBytes, false);
  let r: JsonRead;
  if ('error' in t) r = t;
  else if (!t.text.trim()) r = { error: 'an empty file' };
  else {
    try {
      r = { value: JSON.parse(t.text) };
    } catch {
      r = { error: 'not valid JSON (the file may be cut off or damaged)' };
    }
  }
  scan.json.set(src.path, r);
  return r;
}

/** Decode and clean one note. Unreadable and empty files are listed as skipped. */
function readNote(scan: Scan, ctx: Ctx, src: Source): string | null {
  ctx.used.add(src.path);
  const r = readText(scan, src, IMPORT_LIMITS.textBytes);
  if ('error' in r) {
    skip(ctx, src.path, r.error);
    return null;
  }
  const text = clean(ctx, r.text, src.path);
  if (!text.trim()) {
    skip(ctx, src.path, 'an empty file');
    return null;
  }
  return text;
}

/** A crash inside one file must not take down the whole import: the file is listed as skipped instead. */
function guard(ctx: Ctx, file: string, fn: () => void): void {
  try {
    fn();
  } catch (e) {
    if (e instanceof ZipError || e instanceof ImportError) throw e;
    skip(ctx, file, 'could not be read because of an unexpected problem');
  }
}

// Keys whose string values are text; everything else (ids, pointers, types, timestamps) is a label.
const TEXT_KEYS = new Set([
  'text', 'parts', 'result', 'summary', 'content', 'thoughts', 'thinking', 'user_profile', 'user_instructions',
  'model_set_context', 'snippet', 'title', 'extracted_content',
]);

/** Text inside an unknown JSON value, found without recursion so deep nesting cannot overflow the stack. */
function stringsIn(value: unknown): string[] {
  const out: string[] = [];
  // mode 0: labels, 1: text at this level, 2: everything below (tool inputs have arbitrary keys)
  const stack: Array<[unknown, number]> = [[value, 1]];
  while (stack.length && out.length < 10_000) {
    const [v, mode] = stack.pop()!;
    if (typeof v === 'string') {
      if (mode > 0 && v) out.push(v);
    } else if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) stack.push([v[i], mode]);
    } else if (isObj(v)) {
      const keys = Object.keys(v);
      for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i];
        stack.push([v[k], mode === 2 || k === 'input' ? 2 : TEXT_KEYS.has(k) ? 1 : 0]);
      }
    }
  }
  return out.reverse();
}

// ---------- Structure detection ----------

type Shape = 'chatgpt' | 'claude' | 'claude-memories' | 'gemini' | 'activity' | 'empty' | 'other';

/** ChatGPT writes either a list of conversations or {"conversations": [...]}. */
function listOf(v: unknown): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (isObj(v) && Array.isArray(v.conversations)) return v.conversations;
  return null;
}

function isGeminiActivity(e: Record<string, unknown>): boolean {
  const products = Array.isArray(e.products) ? e.products.filter((x): x is string => typeof x === 'string') : [];
  return /gemini|bard/i.test(typeof e.header === 'string' ? e.header : '') || products.some(p => /gemini|bard/i.test(p));
}

/** Three vendors ship unrelated files named conversations.json, so the shape decides, not the name. */
function jsonShape(v: unknown): Shape {
  const list = listOf(v);
  if (!list) return 'other';
  if (list.length === 0) return 'empty';
  const sample = list.slice(0, 50).filter(isObj);
  if (sample.some(c => isObj(c.mapping))) return 'chatgpt';
  if (sample.some(c => Array.isArray(c.chat_messages))) return 'claude';
  if (sample.some(c => typeof c.conversations_memory === 'string' || isObj(c.project_memories))) return 'claude-memories';
  const acts = sample.filter(e => typeof e.header === 'string' && typeof e.title === 'string');
  if (acts.length) return acts.some(isGeminiActivity) ? 'gemini' : 'activity';
  return 'other';
}

/** Export data files are named for what they hold; a lone JSON file is checked whatever its name. */
function jsonSources(scan: Scan): Source[] {
  const json = scan.sources.filter(s => /\.json$/i.test(s.path));
  const named = json.filter(s => /conversations|activity|memories/i.test(base(s.path)));
  if (named.length) return named;
  return scan.sources.length === 1 ? json : [];
}

function shapeOf(scan: Scan, src: Source): Shape | null {
  const j = readJson(scan, src);
  return 'value' in j ? jsonShape(j.value) : null;
}

function geminiHtmlSources(scan: Scan): Source[] {
  return scan.sources.filter(s => {
    if (!/\.html?$/i.test(s.path) || !/activity/i.test(base(s.path))) return false;
    const t = readText(scan, s, IMPORT_LIMITS.jsonBytes);
    return 'text' in t && htmlBlocks(t.text).some(b => /gemini|bard/i.test(b.header));
  });
}

function isHermesMemory(p: string): boolean {
  const segs = p.split('/');
  return segs.length >= 2 && segs[segs.length - 2].toLowerCase() === 'memories' && NOTE_EXT.test(p);
}

const AGENT_FILES = new Set(['AGENTS.MD', 'SOUL.MD', 'IDENTITY.MD', 'TOOLS.MD', 'BOOT.MD', 'BOOTSTRAP.MD', 'HEARTBEAT.MD']);
const DATED_MD = /^\d{4}-\d{2}-\d{2}\b.*\.md$/i;

/** Folders that look like an OpenClaw workspace: agent files beside the person's USER.md, MEMORY.md or daily memory notes. */
function openclawRoots(scan: Scan): string[] {
  const byDir = new Map<string, Set<string>>();
  for (const s of scan.sources) {
    const d = dirOf(s.path);
    const set = byDir.get(d) ?? new Set<string>();
    set.add(base(s.path).toUpperCase());
    byDir.set(d, set);
  }
  const roots: string[] = [];
  for (const [d, names] of byDir) {
    const dated = [...(byDir.get(d ? `${d}/memory` : 'memory') ?? [])].some(n => DATED_MD.test(n));
    const person = names.has('USER.MD') || names.has('MEMORY.MD');
    const strong = names.has('SOUL.MD') || names.has('IDENTITY.MD') || names.has('BOOTSTRAP.MD');
    const agents = names.has('AGENTS.MD') && (person || dated || names.has('TOOLS.MD') || names.has('HEARTBEAT.MD'));
    if (strong || agents || (dated && person)) roots.push(d);
  }
  return roots;
}

function noteSources(scan: Scan): Source[] {
  return scan.sources.filter(s => NOTE_EXT.test(s.path) && !hiddenPart(under(scan.root, s.path) ?? s.path));
}

function isObsidian(scan: Scan): boolean {
  if (scan.sources.some(s => s.path.split('/').includes('.obsidian'))) return true;
  return noteSources(scan).some(s => {
    const t = readText(scan, s, IMPORT_LIMITS.textBytes);
    return 'text' in t && /\[\[[^\]\n]+\]\]/.test(t.text);
  });
}

function detect(scan: Scan): ImportFormat | null {
  const shapes = new Set(jsonSources(scan).map(s => shapeOf(scan, s)));
  if (shapes.has('chatgpt')) return 'chatgpt';
  if (shapes.has('claude') || shapes.has('claude-memories')) return 'claude';
  if (shapes.has('gemini') || geminiHtmlSources(scan).length) return 'gemini';
  if (shapes.has('empty')) {
    // An empty conversation list has no shape; the files beside it tell whose export it is.
    const names = new Set(scan.sources.map(s => base(s.path).toLowerCase()));
    if (names.has('chat.html') || names.has('user.json') || names.has('message_feedback.json')) return 'chatgpt';
    if (names.has('users.json') || names.has('projects.json')) return 'claude';
  }
  if (scan.sources.some(s => isHermesMemory(s.path) && /^(memory|user)\.md$/i.test(base(s.path)))) return 'hermes';
  if (openclawRoots(scan).length) return 'openclaw';
  if (isObsidian(scan)) return 'obsidian';
  if (noteSources(scan).length) return 'markdown';
  return null;
}

// ---------- ChatGPT ----------

const ROLE_DROP: Record<string, DropKind> = { assistant: 'ai', system: 'system', tool: 'tool' };

function conversationLists(scan: Scan, ctx: Ctx, want: 'chatgpt' | 'claude'): Array<{ src: Source; list: unknown[] }> {
  const out: Array<{ src: Source; list: unknown[] }> = [];
  for (const src of jsonSources(scan)) {
    const j = readJson(scan, src);
    const shape = 'value' in j ? jsonShape(j.value) : null;
    if (shape === 'claude-memories') continue;
    if ('error' in j) {
      skip(ctx, src.path, j.error);
      continue;
    }
    ctx.used.add(src.path);
    if (shape === want) out.push({ src, list: listOf(j.value)! });
    else if (shape === 'empty') ctx.notes.push(`${shown(src.path)} has no conversations in it.`);
    else if (shape === 'chatgpt' || shape === 'claude') skip(ctx, src.path, `a ${LABEL[shape]} export, not a ${LABEL[want]} export`);
    else skip(ctx, src.path, `not a ${LABEL[want]} conversation list`);
  }
  if (!out.length && !ctx.notes.length) ctx.notes.push(`No ${LABEL[want]} conversations file was found.`);
  return out;
}

function brokenNote(ctx: Ctx, file: string, broken: number): void {
  if (broken) ctx.notes.push(`${fmt(broken)} ${broken === 1 ? 'conversation' : 'conversations'} in ${shown(file)} could not be read and ${broken === 1 ? 'was' : 'were'} skipped.`);
}

/** The branch the person last saw: walk from current_node up through parents. */
function mainBranch(mapping: Record<string, unknown>, current: unknown): string[] | null {
  if (typeof current !== 'string' || !Object.hasOwn(mapping, current)) return null;
  const ids: string[] = [];
  const seen = new Set<string>();
  let id: unknown = current;
  while (typeof id === 'string' && Object.hasOwn(mapping, id) && !seen.has(id)) {
    seen.add(id);
    ids.push(id);
    const node = mapping[id];
    id = isObj(node) ? node.parent : null;
  }
  return ids.reverse();
}

/** Only string parts are typed text. Objects in parts are images, files or recordings, even when they carry a transcript. */
function chatgptContent(content: unknown): { typed: string; other: string; media: number; hasParts: boolean } {
  if (!isObj(content)) return { typed: '', other: '', media: 0, hasParts: false };
  if (!Array.isArray(content.parts)) return { typed: '', other: stringsIn(content).join('\n\n'), media: 0, hasParts: false };
  const typed: string[] = [];
  const other: string[] = [];
  let media = 0;
  for (const p of content.parts) {
    if (typeof p === 'string') typed.push(p);
    else if (p !== null && p !== undefined) {
      media++;
      other.push(...stringsIn(p));
    }
  }
  return { typed: typed.join('\n\n'), other: other.join('\n\n'), media, hasParts: true };
}

function chatgptConversation(ctx: Ctx, file: string, conv: Record<string, unknown>, index: number): void {
  const mapping = conv.mapping as Record<string, unknown>;
  const title = docTitle(ctx, conv.title, 'Untitled conversation', file);
  const main = mainBranch(mapping, conv.current_node);
  const rank = new Map((main ?? []).map((id, i) => [id, i]));
  const mine: Array<Part & { sort: number; seq: number }> = [];
  for (const id of Object.keys(mapping)) {
    const node = mapping[id];
    if (!isObj(node) || !isObj(node.message)) continue;
    const msg = node.message;
    const role = isObj(msg.author) && typeof msg.author.role === 'string' ? msg.author.role : '';
    const c = chatgptContent(msg.content);
    const text = clean(ctx, c.typed, file, title).trim();
    const t = countTokens(text);
    const o = countTokens(clean(ctx, c.other, file, title));
    ctx.considered += t + o;
    if (role !== 'user') {
      drop(ctx, ROLE_DROP[role] ?? 'other', t + o);
      continue;
    }
    if ((isObj(msg.metadata) && msg.metadata.is_visually_hidden_from_conversation === true) || !c.hasParts) {
      drop(ctx, 'hidden', t + o);
      continue;
    }
    if (c.media) drop(ctx, 'media', o, c.media);
    if (main && !rank.has(id)) {
      drop(ctx, 'branch', t);
      continue;
    }
    if (!text) continue;
    mine.push({ text, tokens: t, sort: main ? rank.get(id)! : sortTime(msg.create_time), seq: mine.length });
  }
  mine.sort((a, b) => a.sort - b.sort || a.seq - b.seq);
  emitParts(ctx, mine, {
    title,
    kindHint: 'note',
    source: `chatgpt:${shown(file)}#${idOf(conv.conversation_id ?? conv.id, index)}`,
    created: isoSeconds(conv.create_time),
  });
}

function parseChatGPT(scan: Scan, ctx: Ctx): void {
  for (const { src, list } of conversationLists(scan, ctx, 'chatgpt')) {
    guard(ctx, src.path, () => {
      let broken = 0;
      list.forEach((conv, i) => {
        if (isObj(conv) && isObj(conv.mapping)) chatgptConversation(ctx, src.path, conv, i);
        else broken++;
      });
      brokenNote(ctx, src.path, broken);
    });
  }
}

// ---------- Claude ----------

const PLACEHOLDER_RE = /(?:```[ \t]*\n?)?This block is not supported on your current device yet\.?(?:[ \t]*\n?```)?/g;
const ROOT_UUID = /^0{8}-0{4}-[0-9a-f]{4}-[0-9a-f]{4}-0{12}$/i;

/** content[] is authoritative: the top-level text is a rendering of it and can hold placeholders. */
function claudeContent(m: Record<string, unknown>): { typed: string; other: string; attached: string[]; files: number } {
  let typed = '';
  const other: string[] = [];
  if (Array.isArray(m.content)) {
    const texts: string[] = [];
    for (const b of m.content) {
      if (isObj(b) && b.type === 'text' && typeof b.text === 'string') texts.push(b.text);
      else other.push(...stringsIn(b));
    }
    typed = texts.join('\n\n');
  } else if (typeof m.text === 'string') {
    typed = m.text;
  }
  const attached: string[] = [];
  let files = Array.isArray(m.files) ? m.files.length : 0;
  if (Array.isArray(m.attachments)) {
    for (const a of m.attachments) {
      if (isObj(a) && typeof a.extracted_content === 'string' && a.extracted_content.trim()) attached.push(a.extracted_content);
      else files++;
    }
  }
  return { typed, other: other.join('\n\n'), attached, files };
}

/**
 * Follow parent_message_uuid from the current leaf (or the newest message) to the root. A chain
 * that breaks before the all-zero root means the links cannot be trusted, so every message is kept.
 */
function claudeBranch(conv: Record<string, unknown>, msgs: Array<Record<string, unknown>>): string[] | null {
  if (!msgs.some(m => typeof m.parent_message_uuid === 'string')) return null;
  const byId = new Map<string, Record<string, unknown>>();
  for (const m of msgs) if (typeof m.uuid === 'string') byId.set(m.uuid, m);
  let leaf: string | null = typeof conv.current_leaf_message_uuid === 'string' && byId.has(conv.current_leaf_message_uuid)
    ? conv.current_leaf_message_uuid : null;
  if (!leaf) {
    let best = -Infinity;
    for (const m of msgs) {
      const t = sortTime(m.created_at);
      const at = Number.isFinite(t) ? t : -1;
      if (typeof m.uuid === 'string' && at >= best) { best = at; leaf = m.uuid; }
    }
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  let id: string | null = leaf;
  while (id !== null && byId.has(id) && !seen.has(id)) {
    seen.add(id);
    ids.push(id);
    const p = byId.get(id)!.parent_message_uuid;
    id = typeof p === 'string' ? p : null;
  }
  if (id !== null && (seen.has(id) || !ROOT_UUID.test(id))) return null;
  return ids.reverse();
}

function claudeConversation(ctx: Ctx, file: string, conv: Record<string, unknown>, index: number): void {
  const title = docTitle(ctx, conv.name, 'Untitled conversation', file);
  const msgs = (conv.chat_messages as unknown[]).filter(isObj);
  const summary = typeof conv.summary === 'string' ? countTokens(clean(ctx, conv.summary, file, title)) : 0;
  ctx.considered += summary;
  if (summary) drop(ctx, 'ai', summary);
  const main = claudeBranch(conv, msgs);
  const rank = new Map((main ?? []).map((id, i) => [id, i]));
  const mine: Array<Part & { sort: number; seq: number }> = [];
  msgs.forEach((m, seq) => {
    const c = claudeContent(m);
    const full = clean(ctx, c.typed, file, title);
    const text = full.replace(PLACEHOLDER_RE, '').trim();
    const t = countTokens(text);
    const p = countTokens(full) - t;
    const o = countTokens(clean(ctx, c.other, file, title));
    const a = c.attached.reduce((n, x) => n + countTokens(clean(ctx, x, file, title)), 0);
    ctx.considered += t + p + o + a;
    if (p) drop(ctx, 'placeholder', p);
    if (a) drop(ctx, 'attachment', a, c.attached.length);
    if (m.sender !== 'human') {
      drop(ctx, m.sender === 'assistant' ? 'ai' : 'other', t + o);
      return;
    }
    if (o) drop(ctx, 'other', o);
    if (c.files) drop(ctx, 'media', 0, c.files);
    const uuid = typeof m.uuid === 'string' ? m.uuid : '';
    if (main && !rank.has(uuid)) {
      drop(ctx, 'branch', t);
      return;
    }
    if (!text) return;
    mine.push({ text, tokens: t, sort: main ? rank.get(uuid)! : sortTime(m.created_at), seq });
  });
  mine.sort((a, b) => a.sort - b.sort || a.seq - b.seq);
  emitParts(ctx, mine, {
    title,
    kindHint: 'note',
    source: `claude:${shown(file)}#${idOf(conv.uuid, index)}`,
    created: isoString(conv.created_at),
  });
}

/** Project names from projects.json, only to title project memories. Nothing else in that file is read. */
function claudeProjectNames(scan: Scan): Map<string, string> {
  const names = new Map<string, string>();
  const src = scan.sources.find(s => base(s.path).toLowerCase() === 'projects.json');
  if (!src) return names;
  const j = readJson(scan, src);
  if ('value' in j && Array.isArray(j.value)) {
    for (const p of j.value) if (isObj(p) && typeof p.uuid === 'string' && typeof p.name === 'string') names.set(p.uuid, p.name);
  }
  return names;
}

/** memories.json: Claude's saved memory about the person, account-wide and per project. */
function claudeMemories(scan: Scan, ctx: Ctx, src: Source, list: unknown[]): void {
  const projects = claudeProjectNames(scan);
  const add = (text: string, title: string, kindHint: KindHint, key: string) => {
    const body = clean(ctx, text, src.path, title).trim();
    ctx.considered += countTokens(body);
    addDoc(ctx, { title, body, kindHint, source: `claude:${shown(src.path)}#${key}` });
  };
  for (const item of list) {
    if (!isObj(item)) continue;
    if (typeof item.conversations_memory === 'string') add(item.conversations_memory, 'Claude memory', 'about', 'conversations_memory');
    if (!isObj(item.project_memories)) continue;
    for (const [id, text] of Object.entries(item.project_memories)) {
      if (typeof text !== 'string') continue;
      const name = docTitle(ctx, projects.get(id), id.slice(0, 8), src.path);
      add(text, `Claude project memory: ${name}`, 'memory', `project-${idOf(id, 0)}`);
    }
  }
}

function parseClaude(scan: Scan, ctx: Ctx): void {
  for (const { src, list } of conversationLists(scan, ctx, 'claude')) {
    guard(ctx, src.path, () => {
      let broken = 0;
      list.forEach((conv, i) => {
        if (isObj(conv) && Array.isArray(conv.chat_messages)) claudeConversation(ctx, src.path, conv, i);
        else broken++;
      });
      brokenNote(ctx, src.path, broken);
    });
  }
  for (const src of jsonSources(scan)) {
    if (shapeOf(scan, src) !== 'claude-memories') continue;
    ctx.used.add(src.path);
    const j = readJson(scan, src);
    if ('value' in j) guard(ctx, src.path, () => claudeMemories(scan, ctx, src, listOf(j.value)!));
  }
}

// ---------- Gemini (Google Takeout, My Activity) ----------

interface Prompt extends Part { time: number; order: number; file: string }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ' };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
    const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '�';
  });
}

/** Visible text of an HTML fragment: line breaks kept, tags removed, entities decoded. */
function htmlText(html: string): string {
  return decodeEntities(
    html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|pre)>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  ).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Each activity in MyActivity.html is an outer-cell block: a header, content cells and a caption of links. */
function htmlBlocks(html: string): Array<{ header: string; cells: string[] }> {
  return html.split(/<div class="outer-cell\b/i).slice(1).map(block => {
    const header = /<div class="header-cell\b[^>]*>([\s\S]*?)<\/div>/i.exec(block);
    const cells = block.split(/<div class="content-cell\b/i).slice(1)
      .filter(c => !/^[^>]*mdl-typography--caption/i.test(c))
      .map(c => htmlText(c.slice(c.indexOf('>') + 1)));
    return { header: header ? htmlText(header[1]) : '', cells };
  });
}

/** "May 1, 2024, 12:34:56 PM PDT" read as written, so the calendar day is the one the person saw. */
function htmlDate(line: string): number {
  if (!/\b\d{4}\b/.test(line) || !/\d{1,2}:\d{2}/.test(line)) return NaN;
  const s = line.replace(/[  ]/g, ' ').replace(/\s+(?:[A-Z]{2,5}|GMT[+-]\d{1,2}(?::\d{2})?)$/, '');
  return Date.parse(`${s} UTC`);
}

function geminiEntry(ctx: Ctx, file: string, e: unknown, out: Prompt[], order: number): void {
  if (!isObj(e)) return;
  const title = typeof e.title === 'string' ? clean(ctx, e.title, file) : '';
  const items = Array.isArray(e.safeHtmlItem) ? e.safeHtmlItem : [];
  const reply = items.map(h => (isObj(h) && typeof h.html === 'string' ? htmlText(h.html) : '')).filter(Boolean).join('\n\n');
  const r = countTokens(clean(ctx, reply, file));
  ctx.considered += r;
  if (r) drop(ctx, 'ai', r, items.length);
  const prompted = /^Prompted\s+/.exec(title);
  if (!isGeminiActivity(e) || !prompted) {
    const t = countTokens(title);
    ctx.considered += t;
    drop(ctx, isGeminiActivity(e) ? 'activity' : 'product', t);
    return;
  }
  const text = title.slice(prompted[0].length).trim();
  const t = countTokens(text);
  ctx.considered += t;
  if (text) out.push({ text, tokens: t, time: typeof e.time === 'string' ? Date.parse(e.time) : NaN, order, file });
}

function geminiHtml(ctx: Ctx, file: string, html: string, out: Prompt[], start: number): number {
  let order = start;
  for (const { header, cells } of htmlBlocks(html)) {
    const [first = '', ...rest] = cells.map(c => clean(ctx, c, file));
    if (!/gemini|bard/i.test(header)) {
      const t = countTokens([first, ...rest].join('\n'));
      ctx.considered += t;
      drop(ctx, 'product', t);
      continue;
    }
    const lines = first.split('\n').map(l => l.trim()).filter(Boolean);
    const at = lines.findIndex((l, i) => i > 0 && Number.isFinite(htmlDate(l)));
    const head = (at > 0 ? lines.slice(0, at) : lines.slice(0, 1)).join('\n');
    const extra = countTokens([...(at > 0 ? lines.slice(at + 1) : lines.slice(1)), ...rest].join('\n'));
    ctx.considered += extra;
    if (extra) drop(ctx, 'ai', extra);
    const prompted = /^Prompted\s+/.exec(head);
    if (!prompted) {
      const t = countTokens(head);
      ctx.considered += t;
      drop(ctx, 'activity', t);
      continue;
    }
    const text = head.slice(prompted[0].length).trim();
    const t = countTokens(text);
    ctx.considered += t;
    if (text) out.push({ text, tokens: t, time: at > 0 ? htmlDate(lines[at]) : NaN, order: order++, file });
  }
  return order;
}

function parseGemini(scan: Scan, ctx: Ctx): void {
  const prompts: Prompt[] = [];
  let order = 0;
  let fromJson = false;
  for (const src of jsonSources(scan)) {
    const j = readJson(scan, src);
    if ('error' in j) {
      skip(ctx, src.path, j.error);
      continue;
    }
    const shape = jsonShape(j.value);
    if (shape !== 'gemini') {
      skip(ctx, src.path, shape === 'activity' ? 'activity from another Google product, not Gemini' : 'not a Gemini activity file');
      continue;
    }
    ctx.used.add(src.path);
    fromJson = true;
    guard(ctx, src.path, () => {
      for (const e of listOf(j.value)!) geminiEntry(ctx, src.path, e, prompts, order++);
    });
  }
  for (const src of geminiHtmlSources(scan)) {
    ctx.used.add(src.path);
    const t = readText(scan, src, IMPORT_LIMITS.jsonBytes);
    if ('text' in t) guard(ctx, src.path, () => { order = geminiHtml(ctx, src.path, t.text, prompts, order); });
  }
  // One document per calendar day. Entries are listed newest first, so equal timestamps keep reverse file order.
  const days = new Map<string, Prompt[]>();
  for (const p of prompts) {
    const day = saneTime(p.time) ? new Date(p.time).toISOString().slice(0, 10) : '';
    days.set(day, [...(days.get(day) ?? []), p]);
  }
  const keys = [...days.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  for (const day of keys) {
    const list = days.get(day)!.sort((a, b) => (day ? a.time - b.time : 0) || b.order - a.order);
    emitParts(ctx, list, {
      title: day ? `Gemini prompts, ${day}` : 'Gemini prompts, date unknown',
      kindHint: 'note',
      source: `gemini:${shown(list[0].file)}#${day || 'undated'}`,
      created: day ? new Date(list[0].time).toISOString() : undefined,
    });
  }
  if (fromJson && prompts.length) ctx.notes.push('Gemini prompts are grouped by calendar day in UTC, the time zone the export uses.');
}

// ---------- Obsidian ----------

const FM_RE = /^---[ \t]*\n(?:([\s\S]*?)\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/;
const EMBED_RE = /!\[\[[^\]\n]*\]\]/g;
const IMAGE_RE = /!\[[^\]\n]*\]\([^)\n]*\)/g;
const WIKILINK_RE = /\[\[([^\]|\n]*)(?:\|([^\]\n]*))?\]\]/g;

/** The tags property, in any of the forms Obsidian accepts: inline list, block list, or comma or space separated. */
function fmTags(yaml: string): string[] {
  const lines = yaml.split('\n');
  const i = lines.findIndex(l => /^tags?[ \t]*:/i.test(l));
  if (i < 0) return [];
  const inline = lines[i].replace(/^tags?[ \t]*:/i, '').trim();
  const raw: string[] = [];
  if (inline) raw.push(...inline.replace(/^\[|\]$/g, '').split(/[,\s]+/));
  else for (let j = i + 1; j < lines.length && /^[ \t]*-[ \t]+\S/.test(lines[j]); j++) raw.push(lines[j].replace(/^[ \t]*-[ \t]+/, ''));
  const out: string[] = [];
  for (const r of raw) {
    const t = r.trim().replace(/^["']|["']$/g, '').replace(/^#/, '');
    if (/^[\p{L}\p{N}_/-]+$/u.test(t) && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 50);
}

function frontmatter(text: string): { block: string; rest: string; tags: string[]; created?: string } {
  const m = FM_RE.exec(text);
  if (!m) return { block: '', rest: text, tags: [] };
  const yaml = m[1] ?? '';
  const small = yaml.length <= 64 * 1024;
  const date = small ? /^(?:created|date)[ \t]*:[ \t]*["']?([^"'\n]+?)["']?[ \t]*$/im.exec(yaml) : null;
  return { block: m[0], rest: text.slice(m[0].length), tags: small ? fmTags(yaml) : [], created: date ? isoString(date[1]) : undefined };
}

/** What a link shows: the alias, else the note name without heading or block anchors. */
function linkText(target: string): string {
  const t = target.trim();
  const page = t.split(/[#^]/)[0].trim().replace(/\.md$/i, '');
  return page || t.replace(/^[#^]+/, '').trim();
}

function kindFromName(name: string): KindHint {
  const s = name.toLowerCase();
  if (/(^|[^a-z])skills?([^a-z]|$)/.test(s)) return 'skill';
  if (/(^|[^a-z])(memory|memories|journal)([^a-z]|$)/.test(s)) return 'memory';
  if (/(^|[^a-z])(preferences?|prefs)([^a-z]|$)/.test(s)) return 'preference';
  if (/(^|[^a-z])values([^a-z]|$)/.test(s)) return 'value';
  if (/(^|[^a-z])(about|profile|bio)([^a-z]|$)/.test(s)) return 'about';
  return 'note';
}

function noteName(p: string): string {
  return stem(p).replace(/\s[0-9a-f]{32}$/i, ''); // Notion adds a 32-character id to exported names
}

function obsidianNote(scan: Scan, ctx: Ctx, src: Source): void {
  const text = readNote(scan, ctx, src);
  if (text === null) return;
  const total = countTokens(text);
  ctx.considered += total;
  const fm = frontmatter(text);
  const fmTokens = countTokens(fm.block);
  if (fm.block) drop(ctx, 'frontmatter', fmTokens);
  let embedTokens = 0;
  let embeds = 0;
  const removeEmbed = (m: string) => {
    embedTokens += countTokens(m);
    embeds++;
    return '';
  };
  let body = fm.rest.replace(EMBED_RE, removeEmbed).replace(IMAGE_RE, removeEmbed);
  if (embeds) drop(ctx, 'embed', embedTokens, embeds);
  body = body.replace(WIKILINK_RE, (_m, target: string, alias?: string) => alias?.trim() || linkText(target)).trim();
  // Whatever the conversions removed beyond frontmatter and embeds is link markup.
  const formatting = total - fmTokens - embedTokens - countTokens(body);
  if (formatting > 0) drop(ctx, 'formatting', formatting);
  const name = noteName(src.path);
  addDoc(ctx, {
    title: docTitle(ctx, name, 'Untitled note', src.path),
    body,
    kindHint: kindFromName(name),
    source: `obsidian:${shown(src.path)}`,
    created: fm.created,
  }, fm.tags.map(t => `#${t}`).join(' '));
}

function parseObsidian(scan: Scan, ctx: Ctx): void {
  for (const src of noteSources(scan)) guard(ctx, src.path, () => obsidianNote(scan, ctx, src));
}

// ---------- OpenClaw ----------

function openclawFile(scan: Scan, ctx: Ctx, src: Source, rel: string): void {
  const text = readNote(scan, ctx, src);
  if (text === null) return;
  const tokens = countTokens(text);
  ctx.considered += tokens;
  const upper = rel.toUpperCase();
  if (AGENT_FILES.has(upper) || upper.startsWith('SKILLS/')) {
    dropFile(ctx, src.path, tokens, 'describes the AI agent, not you');
    return;
  }
  const daily = upper.startsWith('MEMORY/');
  const day = daily ? /^\d{4}-\d{2}-\d{2}/.exec(base(rel))?.[0] : undefined;
  const kindHint: KindHint = upper === 'USER.MD' ? 'about' : upper === 'MEMORY.MD' || daily ? 'memory' : kindFromName(noteName(rel));
  const title = upper === 'USER.MD' || upper === 'MEMORY.MD' ? `OpenClaw ${base(rel)}`
    : day ? `OpenClaw memory, ${day}` : docTitle(ctx, noteName(rel), 'Untitled note', src.path);
  addDoc(ctx, { title, body: text, kindHint, source: `openclaw:${shown(src.path)}`, created: day ? isoString(day) : undefined });
}

function parseOpenClaw(scan: Scan, ctx: Ctx): void {
  const roots = openclawRoots(scan);
  if (!roots.length) roots.push(scan.root);
  for (const src of scan.sources) {
    const root = roots.filter(r => under(r, src.path) !== null).sort((a, b) => b.length - a.length)[0];
    if (root === undefined) continue;
    const rel = under(root, src.path)!;
    if (hiddenPart(rel) || !NOTE_EXT.test(rel)) continue;
    guard(ctx, src.path, () => openclawFile(scan, ctx, src, rel));
  }
}

// ---------- Hermes ----------

const BULLET_LINE = /^[ \t]*(?:[-*•+]|\d{1,3}[.)])[ \t]+(?=\S)/;
const SECTION_LINE = /^[ \t]*§[ \t]*$/m;

/** Hermes separates entries with a line holding only "§"; older or hand-made files use bullets or paragraphs. */
function hermesEntries(text: string): string[] {
  if (SECTION_LINE.test(text)) return text.split(/^[ \t]*§[ \t]*$/m).map(e => e.trim()).filter(Boolean);
  const lines = text.split('\n');
  if (!lines.some(l => BULLET_LINE.test(l))) return text.split(/\n[ \t]*\n/).map(e => e.trim()).filter(Boolean);
  const out: string[] = [];
  for (const l of lines) {
    if (BULLET_LINE.test(l)) out.push(l.replace(BULLET_LINE, ''));
    else if (l.trim() && out.length) out[out.length - 1] += `\n${l}`;
    else if (l.trim()) out.push(l);
  }
  return out.map(e => e.trim()).filter(Boolean);
}

function hermesFile(scan: Scan, ctx: Ctx, src: Source): void {
  const text = readNote(scan, ctx, src);
  if (text === null) return;
  const total = countTokens(text);
  ctx.considered += total;
  const entries = hermesEntries(text);
  const kept = entries.reduce((n, e) => n + countTokens(e), 0);
  if (total > kept) drop(ctx, 'formatting', total - kept);
  const kindHint: KindHint = /^user\.md$/i.test(base(src.path)) ? 'about' : 'memory';
  entries.forEach((e, i) => addDoc(ctx, { title: shortTitle(e), body: e, kindHint, source: `hermes:${shown(src.path)}#${i + 1}` }));
}

function parseHermes(scan: Scan, ctx: Ctx): void {
  for (const src of scan.sources) if (isHermesMemory(src.path)) guard(ctx, src.path, () => hermesFile(scan, ctx, src));
}

// ---------- Markdown and pasted memory lists ----------

function parseMarkdown(scan: Scan, ctx: Ctx): void {
  for (const src of noteSources(scan)) {
    guard(ctx, src.path, () => {
      const text = readNote(scan, ctx, src);
      if (text === null) return;
      ctx.considered += countTokens(text);
      const name = noteName(src.path);
      addDoc(ctx, { title: docTitle(ctx, name, 'Untitled note', src.path), body: text, kindHint: kindFromName(name), source: `markdown:${shown(src.path)}` });
    });
  }
}

const MARKER_RE = /^(?:[-*•+][ \t]+|\d{1,3}[.)][ \t]+)?(?:\[[ xX]\][ \t]+)?/;

/** Memory lists are written in the third person: "Is a product manager", "Prefers short answers". */
function memoryKind(line: string): KindHint {
  const s = line.replace(/^(?:the\s+)?user(?:'s|’s)?\s+/i, '');
  if (/^(prefers|likes|loves|enjoys|dislikes|hates|avoids|wants|would like|does not like|doesn['’]t like)\b/i.test(s)
    || /^i (prefer|like|love|enjoy|dislike|hate|avoid|want)\b/i.test(s)) return 'preference';
  if (/^(values|cares about|believes)\b/i.test(s)) return 'value';
  if (/^(is|lives|works|has|was|studied|grew up|speaks|owns|uses|name is)\b/i.test(s)
    || /^(i am|i['’]m|i live|i work|my name)\b/i.test(s)) return 'about';
  return 'note';
}

/** One document per line or bullet. `text` is already cleaned. */
function memoryLines(ctx: Ctx, text: string, source: string): void {
  const total = countTokens(text);
  ctx.considered += total;
  const seen = new Set<string>();
  let accounted = 0;
  let markers = 0;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^#{1,6}\s/.test(trimmed)) {
      const t = countTokens(trimmed);
      accounted += t;
      drop(ctx, 'heading', t);
      continue;
    }
    const marker = MARKER_RE.exec(trimmed)![0];
    if (marker) markers++;
    const item = trimmed.slice(marker.length).trim();
    if (!item) continue;
    const t = countTokens(item);
    accounted += t;
    const key = item.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) {
      drop(ctx, 'duplicate', t);
      continue;
    }
    seen.add(key);
    addDoc(ctx, { title: shortTitle(item), body: item, kindHint: memoryKind(item), source });
  }
  if (total > accounted) drop(ctx, 'formatting', total - accounted, markers);
}

function parseMemoryFiles(scan: Scan, ctx: Ctx): void {
  for (const src of noteSources(scan)) {
    guard(ctx, src.path, () => {
      const text = readNote(scan, ctx, src);
      if (text !== null) memoryLines(ctx, text, `memory-text:${shown(src.path)}`);
    });
  }
}

const PARSERS: Record<ImportFormat, (scan: Scan, ctx: Ctx) => void> = {
  chatgpt: parseChatGPT,
  claude: parseClaude,
  gemini: parseGemini,
  obsidian: parseObsidian,
  openclaw: parseOpenClaw,
  hermes: parseHermes,
  markdown: parseMarkdown,
  'memory-text': parseMemoryFiles,
};

// ---------- Input, files not used, and the result ----------

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|heic|heif|bmp|tiff?|svg|avif|ico)$/i;
const AV_EXT = /\.(mp3|m4a|wav|ogg|oga|opus|aac|flac|caf|mp4|m4v|mov|webm|avi|mkv)$/i;

function unusedReason(format: ImportFormat, p: string, inWorkspace: boolean): string {
  const name = base(p).toLowerCase();
  if (IMAGE_EXT.test(name)) return 'an image, not text';
  if (AV_EXT.test(name)) return 'audio or video, not text';
  if (name.endsWith('.pdf')) return 'a PDF; only text files are imported';
  if (name.endsWith('.zip')) return 'a zip inside the import; import it on its own';
  if (name === 'users.json' || name === 'user.json') return 'account details (name, email, phone); not imported';
  if (format === 'chatgpt' && name === 'chat.html') return 'a web-page copy of the same conversations';
  if (format === 'claude' && name === 'projects.json') return 'Claude projects are not imported';
  if (format === 'chatgpt' || format === 'claude' || format === 'gemini') return `not part of your ${LABEL[format]} messages`;
  if (format === 'hermes') return 'not a Hermes memory file';
  if (format === 'openclaw' && !inWorkspace) return 'outside the OpenClaw workspace folder';
  return 'not a text file';
}

function listUnused(scan: Scan, ctx: Ctx, format: ImportFormat): void {
  const roots = format === 'openclaw' ? openclawRoots(scan) : [];
  const folders = new Map<string, number>();
  for (const s of scan.sources) {
    if (ctx.used.has(s.path)) continue;
    const rel = under(scan.root, s.path) ?? s.path;
    const h = hiddenPart(rel);
    if (h?.folder) {
      const key = scan.root ? `${scan.root}/${h.path}/` : `${h.path}/`;
      folders.set(key, (folders.get(key) ?? 0) + 1);
      continue;
    }
    const reason = h ? 'a hidden file' : unusedReason(format, s.path, roots.some(r => under(r, s.path) !== null));
    ctx.skipped.push({ path: shown(s.path), reason });
  }
  for (const [p, n] of folders) {
    const what = /\/\.obsidian\/$|^\.obsidian\/$/.test(p) ? 'Obsidian settings' : /\/\.trash\/$|^\.trash\/$/.test(p) ? 'Obsidian trash' : 'a hidden folder';
    ctx.skipped.push({ path: shown(p), reason: `${what} (${fmt(n)} ${n === 1 ? 'file' : 'files'})` });
  }
}

function hiddenNotes(ctx: Ctx): void {
  for (const [file, h] of ctx.hidden) {
    const parts: string[] = [];
    if (h.chars) parts.push(`${fmt(h.chars)} hidden ${h.chars === 1 ? 'character' : 'characters'} (zero-width, text-direction or tag characters)`);
    if (h.controls) parts.push(`${fmt(h.controls)} control ${h.controls === 1 ? 'character' : 'characters'}`);
    const items = [...h.items];
    const where = items.length
      ? ` (in ${items.slice(0, 5).map(i => `"${i}"`).join(', ')}${items.length > 5 ? ` and ${fmt(items.length - 5)} more` : ''})`
      : '';
    ctx.notes.push(`Removed ${parts.join(' and ')} from ${shown(file)}${where}. Characters like these can hide instructions from a reader.`);
  }
}

function finish(ctx: Ctx, format: ImportFormat): ParsedImport {
  hiddenNotes(ctx);
  const dropped: DroppedPart[] = [...ctx.drops.values()].map(d => ({
    what: d.unit ? `${d.what} (${fmt(d.n)} ${d.n === 1 ? d.unit[0] : d.unit[1]})` : d.what,
    tokens: d.tokens,
    reason: d.reason,
  }));
  const imported = ctx.out.reduce((n, o) => n + o.tokens, 0);
  const droppedTokens = dropped.reduce((n, d) => n + d.tokens, 0);
  if (imported + droppedTokens !== ctx.considered) {
    ctx.notes.push(`The token ledger does not add up (considered ${fmt(ctx.considered)}, imported ${fmt(imported)}, dropped ${fmt(droppedTokens)}). Please report this.`);
  }
  if (!ctx.out.length) ctx.notes.push('Nothing was imported: no text written by you was found.');
  return {
    format,
    docs: ctx.out.map(o => o.doc),
    dropped,
    skippedFiles: ctx.skipped,
    notes: ctx.notes,
    tokens: { considered: ctx.considered, imported, dropped: droppedTokens },
  };
}

function scanOf(sources: Source[]): Scan {
  return { sources, root: commonDir(sources.map(s => s.path)), texts: new Map(), json: new Map() };
}

function isZipData(d: Uint8Array): boolean {
  return d.length >= 4 && d[0] === 0x50 && d[1] === 0x4b && ((d[2] === 3 && d[3] === 4) || (d[2] === 5 && d[3] === 6));
}

/** Opens a zip for reading: Node's in the app (zip.ts openZip), the browser's in the X-ray page. */
export type ZipOpener = (data: Uint8Array, limits: Partial<ZipLimits>) => ZipListing;

/** The limits an import opens a zip with: one JSON file may be as large as the JSON limit. */
export const IMPORT_ZIP_LIMITS: Partial<ZipLimits> = Object.freeze({ maxEntryBytes: IMPORT_LIMITS.jsonBytes });

function zipScan(ctx: Ctx, data: unknown, open: ZipOpener): Scan {
  if (!(data instanceof Uint8Array)) throw new ImportError('The zip file is missing.');
  if (data.length === 0) throw new ImportError('The zip file is empty.');
  const z = open(data, IMPORT_ZIP_LIMITS);
  for (const s of z.skipped) ctx.skipped.push({ path: shown(s.path), reason: s.reason });
  if (!z.entries.length) {
    if (!z.skipped.length) throw new ImportError('This zip has no files in it.');
    const shownSkips = z.skipped.slice(0, 3).map(s => `${shown(s.path)} (${s.reason})`).join('; ');
    throw new ImportError(`None of the files in this zip can be imported safely: ${shownSkips}.`);
  }
  return scanOf(z.entries.map(e => ({ path: e.path, size: e.size, read: () => e.read() })));
}

function filesScan(ctx: Ctx, files: unknown, open: ZipOpener): Scan {
  if (!Array.isArray(files) || files.length === 0) throw new ImportError('No files were given to import.');
  const only = files[0];
  if (files.length === 1 && isObj(only) && only.data instanceof Uint8Array && isZipData(only.data)) return zipScan(ctx, only.data, open);
  const sources: Source[] = [];
  const seen = new Set<string>();
  files.forEach((f, i) => {
    const name = isObj(f) && typeof f.path === 'string' ? f.path : `file ${i + 1}`;
    if (!isObj(f) || typeof f.path !== 'string' || !(f.data instanceof Uint8Array)) return skip(ctx, name, 'not a file');
    const c = cleanZipPath(f.path);
    if ('skip' in c) {
      if (!c.quiet) skip(ctx, name, c.skip);
      return;
    }
    if (seen.has(c.path)) return skip(ctx, c.path, 'another file has the same name');
    seen.add(c.path);
    const data = f.data;
    sources.push({ path: c.path, size: data.length, read: () => data });
  });
  if (!sources.length) throw new ImportError('None of the files can be imported.');
  return scanOf(sources);
}

const PASTE_PATH: Record<ImportFormat, string> = {
  chatgpt: 'conversations.json', claude: 'conversations.json', gemini: 'MyActivity.json', obsidian: 'pasted.md',
  openclaw: 'MEMORY.md', hermes: 'memories/MEMORY.md', markdown: 'pasted.md', 'memory-text': 'pasted.md',
};

function unknownMessage(scan: Scan): string {
  const broken = jsonSources(scan).map(s => [s, scan.json.get(s.path)] as const).find(([, j]) => j && 'error' in j);
  if (broken && broken[1] && 'error' in broken[1]) return `${shown(broken[0].path)} could not be read: ${broken[1].error}.`;
  return 'These files do not look like an export from ChatGPT, Claude, Gemini, Obsidian, OpenClaw or Hermes, and there are no Markdown or text files to import.';
}

function run(open: ZipOpener, input: ImportInput, forced?: ImportFormat, room?: number): ParsedImport {
  if (forced !== undefined && !FORMATS.includes(forced)) throw new ImportError(`"${String(forced)}" is not a format this app can import.`);
  if (!isObj(input)) throw new ImportError('Nothing was given to import.');
  const keys = ['files', 'zip', 'text'].filter(k => k in input);
  if (keys.length !== 1) throw new ImportError('Give one of files, a zip or pasted text.');
  const ctx = newCtx();
  ctx.room = room;
  if ('text' in input) {
    const text: unknown = input.text;
    if (typeof text !== 'string' || !text.replace(/^﻿/, '').trim()) throw new ImportError('Nothing was pasted.');
    if (utf8Length(text) > IMPORT_LIMITS.textBytes) throw new ImportError(`The pasted text is larger than ${IMPORT_LIMITS.textBytes / 1024 / 1024} MB.`);
    const format = forced ?? 'memory-text';
    if (format === 'memory-text') {
      memoryLines(ctx, clean(ctx, text, 'pasted text'), 'paste');
      return finish(ctx, format);
    }
    const data = new TextEncoder().encode(text);
    const scan = scanOf([{ path: PASTE_PATH[format], size: data.length, read: () => data }]);
    PARSERS[format](scan, ctx);
    listUnused(scan, ctx, format);
    return finish(ctx, format);
  }
  const scan = 'zip' in input ? zipScan(ctx, input.zip, open) : filesScan(ctx, input.files, open);
  const format = forced ?? detect(scan);
  if (!format) throw new ImportError(unknownMessage(scan));
  PARSERS[format](scan, ctx);
  listUnused(scan, ctx, format);
  return finish(ctx, format);
}

/**
 * Parse an export into documents, opening zips with `open`. Throws ImportError (plain English) when nothing can be
 * imported at all; problems with single files end up in `skippedFiles` instead. The app calls parseImport (formats.ts).
 */
export function parseImportWith(open: ZipOpener, input: ImportInput, format?: ImportFormat, room?: number): ParsedImport {
  try {
    return run(open, input, format, room);
  } catch (e) {
    if (e instanceof ImportError) throw e;
    if (e instanceof ZipError) throw new ImportError(e.message);
    throw new ImportError('This import could not be read because of an unexpected problem. Nothing was imported.', { cause: e });
  }
}

/** Which export these files are, judged by their structure. Null when no supported format fits. */
export function detectFormatWith(open: ZipOpener, files: VirtualFile[]): ImportFormat | null {
  try {
    return detect(filesScan(newCtx(), files, open));
  } catch {
    return null;
  }
}
