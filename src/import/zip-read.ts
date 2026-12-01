/**
 * ZIP reading for imports, entirely in memory: nothing here ever touches the disk, and nothing here needs Node, so the same
 * checks run in the app (src/import/zip.ts adds Node's inflate) and in a browser page (src/xray/unzip.ts adds the browser's).
 *
 * - Trusts the central directory (the zip's own index) and checks every local header against it.
 * - Stored and deflate only. Encrypted entries and other methods are refused in plain English.
 * - Each read checks size and CRC-32, and inflation stops at the first byte past a limit,
 *   so a zip bomb costs milliseconds instead of gigabytes.
 * - Unsafe names (absolute, drive letters, "..") are skipped and reported; folders and macOS clutter are ignored.
 */

export interface VirtualFile { path: string; data: Uint8Array }

export interface ZipLimits {
  /** Most entries one zip may list. */
  maxEntries: number;
  /** Most bytes all entries read from one zip may add up to once unzipped. */
  maxTotalBytes: number;
  /** Most bytes one entry may hold once unzipped. */
  maxEntryBytes: number;
  /** Most an entry may grow when unzipped (unzipped size / zipped size). Real text rarely passes 20. */
  maxRatio: number;
}

export const ZIP_LIMITS: ZipLimits = {
  maxEntries: 20_000,
  maxTotalBytes: 512 * 1024 * 1024,
  maxEntryBytes: 256 * 1024 * 1024,
  maxRatio: 200,
};

/** The ratio guard starts above this size: a small file of repeated spaces can pass 200x and is harmless. */
const RATIO_FLOOR = 1024 * 1024;

export class ZipError extends Error {}

export interface ZipEntry {
  path: string;
  /** Size once unzipped, as the zip declares it. `read()` refuses the entry if the truth differs. */
  size: number;
  compressedSize: number;
  /** Unzip this entry: limits are checked before inflating, size and CRC-32 after. */
  read(): Uint8Array;
}

export interface ZipListing {
  entries: ZipEntry[];
  /** Entries refused for their name or type. Folders and macOS clutter are left out without a note. */
  skipped: Array<{ path: string; reason: string }>;
}

export const SIG = { local: 0x04034b50, central: 0x02014b50, end: 0x06054b50, end64: 0x06064b50, locator64: 0x07064b50 };
const FLAG_ENCRYPTED = 0x0001 | 0x0040 | 0x2000;
export const FLAG_UTF8 = 0x0800;
const METHOD_NAMES: Record<number, string> = { 1: 'Shrink', 6: 'Implode', 9: 'Deflate64', 12: 'bzip2', 14: 'LZMA', 93: 'Zstandard', 95: 'XZ', 98: 'PPMd' };
export const MAX_32 = 0xffffffff;

const utf8 = new TextDecoder('utf-8', { fatal: true });
const lossy = new TextDecoder('utf-8');
// IBM PC code page 437, bytes 0x80 to 0xFF: the zip default when a name is not UTF-8.
const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

/** One entry as the zip's index describes it. `dataStart` and `localFlags` are filled in from its local header. */
export interface RawEntry {
  nameBytes: Uint8Array;
  flags: number;
  method: number;
  crc: number;
  compSize: number;
  size: number;
  localOffset: number;
  madeBy: number;
  extAttr: number;
  dataStart: number;
  localFlags: number;
}

export interface ZipEnd { count: number; cdOffset: number; cdSize: number }

function damaged(detail: string): ZipError {
  return new ZipError(`This zip file is damaged: ${detail}.`);
}

function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

export function sizeText(n: number): string {
  if (n >= 1024 * 1024) return `${fmt(Math.round(n / 1024 / 1024))} MB`;
  if (n >= 1024) return `${fmt(Math.round(n / 1024))} KB`;
  return `${fmt(n)} bytes`;
}

/** A name as it may appear inside a message: no control or invisible characters, bounded length. */
export function quote(name: string): string {
  const shown = name.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁩﻿]|[\u{e0000}-\u{e007f}]/gu, '');
  return `"${shown.length > 120 ? `${shown.slice(0, 117)}...` : shown}"`;
}

/**
 * Random access to a zip's bytes, little-endian. `has` answers whether a range lies inside the file; reading a range
 * that was not loaded is up to the implementation (in memory, everything is loaded; in a browser page, parts of a large
 * file are read on demand).
 */
export interface ZipBytes {
  readonly length: number;
  has(offset: number, length: number): boolean;
  u16(o: number): number;
  u32(o: number): number;
  u64(o: number): number;
  /** `length` bytes starting at `offset`, as a view: copy before keeping. */
  bytes(offset: number, length: number): Uint8Array;
}

/** A 64-bit size or offset as a number, refused when JavaScript cannot hold it exactly. */
export function safeU64(v: bigint): number {
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new ZipError('This zip is too large to import.');
  return Number(v);
}

/** The whole zip in memory. */
export class MemoryBytes implements ZipBytes {
  readonly view: DataView;
  constructor(readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  get length(): number { return this.data.length; }
  has(offset: number, length: number): boolean {
    return offset >= 0 && length >= 0 && offset + length <= this.data.length;
  }
  u16(o: number): number { return this.view.getUint16(o, true); }
  u32(o: number): number { return this.view.getUint32(o, true); }
  u64(o: number): number { return safeU64(this.view.getBigUint64(o, true)); }
  bytes(offset: number, length: number): Uint8Array { return this.data.subarray(offset, offset + length); }
}

/** The end record sits in the last 64 KB (it may carry a comment), so scan backwards for its signature. */
function findEnd(b: ZipBytes): number {
  const last = b.length - 22;
  for (let o = last; o >= 0 && o >= last - 0xffff; o--) {
    if (b.u32(o) === SIG.end && o + 22 + b.u16(o + 20) <= b.length) return o;
  }
  throw new ZipError('This file is not a zip file, or the zip is incomplete.');
}

function splitError(): ZipError {
  return new ZipError('This zip is split into several parts. Join the parts into one zip and try again.');
}

function readEnd(b: ZipBytes, e: number): ZipEnd {
  let count = b.u16(e + 10);
  let cdSize = b.u32(e + 12);
  let cdOffset = b.u32(e + 16);
  let limit = e;
  const loc = e - 20;
  if (loc >= 0 && b.u32(loc) === SIG.locator64) {
    // ZIP64: sizes and offsets live in a second end record that the locator points to.
    const at = b.u64(loc + 8);
    if (!b.has(at, 56) || at > loc || b.u32(at) !== SIG.end64) throw damaged('its large-zip (ZIP64) record is missing');
    if (b.u32(loc + 4) !== 0 || b.u32(loc + 16) > 1 || b.u32(at + 16) !== 0 || b.u32(at + 20) !== 0) throw splitError();
    count = b.u64(at + 32);
    if (b.u64(at + 24) !== count) throw splitError();
    cdSize = b.u64(at + 40);
    cdOffset = b.u64(at + 48);
    limit = at;
  } else if (count === 0xffff || cdSize === MAX_32 || cdOffset === MAX_32) {
    throw damaged('it claims to be a large (ZIP64) zip but has no ZIP64 record');
  } else if (b.u16(e + 4) !== 0 || b.u16(e + 6) !== 0 || b.u16(e + 8) !== count) {
    throw splitError();
  }
  if (cdOffset + cdSize > limit) throw damaged('its index is cut off');
  return { count, cdOffset, cdSize };
}

/** The ZIP64 extra field (id 0x0001) holds the real values of any size or offset stored as 0xFFFFFFFF. */
function zip64Field(b: ZipBytes, start: number, length: number): { at: number; end: number } | null {
  let q = start;
  const stop = start + length;
  while (q + 4 <= stop) {
    const id = b.u16(q);
    const len = b.u16(q + 2);
    if (q + 4 + len > stop) return null;
    if (id === 0x0001) return { at: q + 4, end: q + 4 + len };
    q += 4 + len;
  }
  return null;
}

function readCentral(b: ZipBytes, end: ZipEnd): RawEntry[] {
  const out: RawEntry[] = [];
  const stop = end.cdOffset + end.cdSize;
  let p = end.cdOffset;
  for (let i = 0; i < end.count; i++) {
    if (p + 46 > stop || !b.has(p, 46) || b.u32(p) !== SIG.central) throw damaged('its index is unreadable');
    const nameLen = b.u16(p + 28);
    const extraLen = b.u16(p + 30);
    const next = p + 46 + nameLen + extraLen + b.u16(p + 32);
    if (next > stop) throw damaged('its index is unreadable');
    let compSize = b.u32(p + 20);
    let size = b.u32(p + 24);
    let localOffset = b.u32(p + 42);
    let disk = b.u16(p + 34);
    if (size === MAX_32 || compSize === MAX_32 || localOffset === MAX_32 || disk === 0xffff) {
      const z = zip64Field(b, p + 46 + nameLen, extraLen);
      if (!z) throw damaged('a large (ZIP64) entry is missing its sizes');
      let q = z.at;
      const take = (bytes: 4 | 8): number => {
        if (q + bytes > z.end) throw damaged('a large (ZIP64) entry is missing its sizes');
        const v = bytes === 8 ? b.u64(q) : b.u32(q);
        q += bytes;
        return v;
      };
      if (size === MAX_32) size = take(8);
      if (compSize === MAX_32) compSize = take(8);
      if (localOffset === MAX_32) localOffset = take(8);
      if (disk === 0xffff) disk = take(4);
    }
    if (disk !== 0) throw splitError();
    out.push({
      nameBytes: b.bytes(p + 46, nameLen),
      flags: b.u16(p + 8),
      method: b.u16(p + 10),
      crc: b.u32(p + 16),
      compSize,
      size,
      localOffset,
      madeBy: b.u16(p + 4),
      extAttr: b.u32(p + 38),
      dataStart: 0,
      localFlags: 0,
    });
    p = next;
  }
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Every entry must have a local header that agrees with the index, its data must end before the
 * index starts, and no two entries may share bytes: overlapping entries are the "better zip bomb" trick.
 */
function checkLocals(b: ZipBytes, raws: RawEntry[], end: ZipEnd): void {
  for (const r of raws) {
    const o = r.localOffset;
    if (!b.has(o, 30) || b.u32(o) !== SIG.local) throw damaged('a file entry points to the wrong place');
    const nameLen = b.u16(o + 26);
    r.dataStart = o + 30 + nameLen + b.u16(o + 28);
    r.localFlags = b.u16(o + 6);
    if (r.dataStart + r.compSize > end.cdOffset) throw damaged('a file runs past the end of its data');
    if (!sameBytes(b.bytes(o + 30, nameLen), r.nameBytes)) throw damaged('a file name differs between the index and the file');
  }
  const sorted = [...raws].sort((x, y) => x.localOffset - y.localOffset);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    if (sorted[i].localOffset < prev.dataStart + prev.compSize) throw damaged('two files overlap, a trick used by zip bombs');
  }
}

/** UTF-8 when it decodes cleanly (macOS and Info-ZIP write UTF-8 without setting the flag), else code page 437. */
function decodeName(bytes: Uint8Array, flags: number): string | null {
  try {
    return utf8.decode(bytes).normalize('NFC');
  } catch {
    if (flags & FLAG_UTF8) return null;
    let s = '';
    for (const c of bytes) s += c < 0x80 ? String.fromCharCode(c) : CP437_HIGH[c - 0x80];
    return s.normalize('NFC');
  }
}

export type PathCheck = { path: string } | { skip: string; quiet: boolean };

/**
 * A clean relative path ("folder/file.md"), or why the name is refused. `quiet` marks folders and
 * macOS clutter (__MACOSX, .DS_Store, ._ files), which are dropped without a note.
 */
export function cleanZipPath(name: string): PathCheck {
  if (/[\u0000-\u001f\u007f]/.test(name)) return { skip: 'the name contains control characters', quiet: false };
  const p = name.replace(/\\/g, '/');
  if (p.endsWith('/')) return { skip: 'a folder', quiet: true };
  if (p.startsWith('/')) return { skip: 'the name is an absolute path', quiet: false };
  if (/^[A-Za-z]:/.test(p)) return { skip: 'the name starts with a drive letter', quiet: false };
  const segs = p.split('/').filter(s => s !== '' && s !== '.');
  if (segs.some(s => /^[. ]+$/.test(s))) return { skip: 'the name uses ".." to point outside its folder', quiet: false };
  if (segs.length === 0) return { skip: 'an empty name', quiet: true };
  const base = segs[segs.length - 1];
  if (segs.includes('__MACOSX') || base === '.DS_Store' || base.startsWith('._')) return { skip: 'macOS metadata', quiet: true };
  return { path: segs.join('/').normalize('NFC') };
}

/**
 * A symbolic link: the file type in the upper half of the external attributes says so, whatever system the zip names as
 * its maker. Until 2026-10-27 only host 3 (Unix) counted, so a link from a Mac tool (host 19, OS X) became a note holding
 * the link's target (S8-5). A tool that leaves those bits empty (MS-DOS, Windows) is unaffected; one that fills them with
 * a link's type is skipped, which can only hold back, never let through.
 */
function isSymlink(r: RawEntry): boolean {
  return ((r.extAttr >>> 16) & 0o170000) === 0o120000;
}

/** Inflate raw deflate data to exactly `size` bytes, stopping at the first byte past it. Throws ZipError. */
export type SyncInflate = (raw: Uint8Array, size: number, q: string) => Uint8Array;

/** The messages an inflater gives, so the app and the browser page say the same thing. */
export const inflateErrors = {
  tooBig: (q: string) => new ZipError(`${q} holds more data than the zip says it does, so the zip was refused.`),
  damaged: (q: string) => new ZipError(`${q} is damaged and cannot be unzipped.`),
  size: (q: string) => new ZipError(`${q} is damaged: its size does not match.`),
};

/**
 * Every check made before an entry is unzipped: password, method, size, growth ratio and the zip's total. Counts the
 * entry against `budget`. Returns the entry's name as it may appear in a message.
 */
export function beforeRead(r: RawEntry, path: string, lim: ZipLimits, budget: { used: number }): string {
  const q = quote(path);
  if ((r.flags | r.localFlags) & FLAG_ENCRYPTED) throw new ZipError(`${q} is password-protected. Remove the password and try again.`);
  if (r.method !== 0 && r.method !== 8) {
    throw new ZipError(`${q} uses a compression method this app cannot read (${METHOD_NAMES[r.method] ?? `method ${r.method}`}). Zip it again with standard compression.`);
  }
  if (r.size > lim.maxEntryBytes) throw new ZipError(`${q} is ${sizeText(r.size)} when unzipped, more than the ${sizeText(lim.maxEntryBytes)} limit for one file.`);
  if (r.method === 8 && r.compSize > 0 && r.size > RATIO_FLOOR && r.size / r.compSize > lim.maxRatio) {
    throw new ZipError(`${q} would grow from ${sizeText(r.compSize)} to ${sizeText(r.size)} when unzipped. That is how zip bombs work, so this zip was refused.`);
  }
  if (budget.used + r.size > lim.maxTotalBytes) throw new ZipError(`The files in this zip add up to more than ${sizeText(lim.maxTotalBytes)} when unzipped.`);
  budget.used += r.size;
  return q;
}

/** A stored (uncompressed) entry: its two sizes must agree. Returns a copy the caller owns. */
export function storedCopy(r: RawEntry, raw: Uint8Array, q: string): Uint8Array {
  if (r.compSize !== r.size) throw inflateErrors.size(q);
  return new Uint8Array(raw);
}

/** The check made after an entry is unzipped: its CRC-32. */
export function afterRead(out: Uint8Array, r: RawEntry, q: string, crc: (d: Uint8Array) => number): Uint8Array {
  if (crc(out) !== r.crc) throw new ZipError(`${q} is damaged: its checksum does not match.`);
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (the zip and PNG checksum) without Node. The app uses zlib's; tests check the two agree. */
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The zip's end record, read from its last 64 KB. */
export function zipEnd(b: ZipBytes): ZipEnd {
  return readEnd(b, findEnd(b));
}

/** The index of every entry, with each local header checked against it. */
export function zipIndex(b: ZipBytes, lim: ZipLimits): RawEntry[] {
  const end = zipEnd(b);
  if (end.count > lim.maxEntries) {
    throw new ZipError(`This zip holds ${fmt(end.count)} files, more than the ${fmt(lim.maxEntries)} that can be read at once.`);
  }
  const raws = readCentral(b, end);
  checkLocals(b, raws, end);
  return raws;
}

/** The index alone, before the local headers are checked: a browser page uses it to know which parts of a file to read. */
export function zipCentral(b: ZipBytes, end: ZipEnd): RawEntry[] {
  return readCentral(b, end);
}

/** Which entries are files that may be read, by clean name; the rest are listed as skipped, or quietly dropped. */
export function zipNames(raws: RawEntry[]): { files: Array<{ path: string; raw: RawEntry }>; skipped: ZipListing['skipped'] } {
  const files: Array<{ path: string; raw: RawEntry }> = [];
  const skipped: ZipListing['skipped'] = [];
  const seen = new Set<string>();
  for (const r of raws) {
    const name = decodeName(r.nameBytes, r.flags);
    if (name === null) {
      skipped.push({ path: lossy.decode(r.nameBytes), reason: 'the file name is not readable text' });
      continue;
    }
    const c = cleanZipPath(name);
    if ('skip' in c) {
      if (!c.quiet) skipped.push({ path: name, reason: c.skip });
      continue;
    }
    if (isSymlink(r)) {
      skipped.push({ path: c.path, reason: 'a link to another file, not a file' });
      continue;
    }
    if (seen.has(c.path)) {
      skipped.push({ path: c.path, reason: 'another file in the zip has the same name' });
      continue;
    }
    seen.add(c.path);
    files.push({ path: c.path, raw: r });
  }
  return { files, skipped };
}

/** Limits with the defaults filled in. */
export function zipLimits(limits: Partial<ZipLimits> = {}): ZipLimits {
  return { ...ZIP_LIMITS, ...limits };
}

/**
 * List a zip's files without unzipping them. Structure is checked now; each entry's contents are
 * checked when `read()` is called, so an import can leave large photos and videos compressed.
 * `inflate` and `crc` come from the platform: Node's zlib in the app (src/import/zip.ts).
 */
export function openZipWith(data: Uint8Array, limits: Partial<ZipLimits>, inflate: SyncInflate, crc: (d: Uint8Array) => number = crc32): ZipListing {
  if (!(data instanceof Uint8Array)) throw new ZipError('This is not zip file data.');
  const lim = zipLimits(limits);
  const b = new MemoryBytes(data);
  const raws = zipIndex(b, lim);
  const { files, skipped } = zipNames(raws);
  const budget = { used: 0 };
  const entries: ZipEntry[] = files.map(({ path, raw: r }) => ({
    path,
    size: r.size,
    compressedSize: r.compSize,
    read: () => {
      const q = beforeRead(r, path, lim, budget);
      const raw = b.bytes(r.dataStart, r.compSize);
      return afterRead(r.method === 0 ? storedCopy(r, raw, q) : inflate(raw, r.size, q), r, q, crc);
    },
  }));
  return { entries, skipped };
}
