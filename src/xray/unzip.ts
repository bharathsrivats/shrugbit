/**
 * Opening a zip in a browser page with the app's own checks (src/import/zip-read.ts): the index is trusted only after every
 * local header agrees with it, every file is limited in size and growth before it is unzipped, unzipping stops at the first
 * byte past the size the zip declares, and each file's CRC-32 is checked.
 *
 * Two things differ from the app, both because a browser is not Node:
 * - The file is read in parts. A ChatGPT export with images is often several gigabytes, more than a browser will hold in
 *   one piece, so only the end of the file, its index, the local headers and the text files the parsers read are loaded.
 * - Unzipping is asynchronous (DecompressionStream), while the parsers read files synchronously. So the text files are
 *   unzipped first, then handed to the parsers through the same listing the app uses; a file that was not unzipped
 *   cannot be read, and saying so stops the reading with a plain message (fail closed, never a silent gap).
 */
import {
  afterRead, beforeRead, crc32, inflateErrors, safeU64, storedCopy, zipCentral, zipEnd, zipIndex, zipLimits, zipNames, ZipError,
  type RawEntry, type ZipBytes, type ZipEntry, type ZipLimits, type ZipListing,
} from '../import/zip-read.js';

/** A file the person chose, read in parts. In the page it wraps a File; in tests, bytes in memory. */
export interface XrayFile {
  name: string;
  size: number;
  read(start: number, end: number): Promise<Uint8Array | ArrayBuffer>;
}

/** Thrown by SparseBytes when a range was not loaded yet: the caller loads it and tries again. */
export class NeedBytes {
  constructor(readonly at: number, readonly length: number) {}
}

/** Bytes from another realm or an ArrayBuffer, as this realm's Uint8Array (no copy). */
export function asBytes(x: Uint8Array | ArrayBuffer): Uint8Array {
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  if (Object.prototype.toString.call(x) === '[object ArrayBuffer]') return new Uint8Array(x as ArrayBuffer);
  throw new ZipError('The file could not be read.');
}

/** The parts of a large file read so far. Ranges never overlap: a new part that touches others is merged with them. */
export class SparseBytes implements ZipBytes {
  private parts: Array<{ at: number; data: Uint8Array; view: DataView }> = [];
  constructor(readonly length: number) {}

  covered(at: number, n: number): boolean {
    return this.find(at, n) !== null;
  }

  add(at: number, data: Uint8Array): void {
    let start = at;
    let end = at + data.length;
    const keep: typeof this.parts = [];
    const merge: typeof this.parts = [];
    for (const p of this.parts) {
      if (p.at + p.data.length < start || p.at > end) keep.push(p);
      else { merge.push(p); start = Math.min(start, p.at); end = Math.max(end, p.at + p.data.length); }
    }
    let out = data;
    if (merge.length) {
      out = new Uint8Array(end - start);
      for (const p of merge) out.set(p.data, p.at - start);
      out.set(data, at - start);
    }
    keep.push({ at: start, data: out, view: new DataView(out.buffer, out.byteOffset, out.byteLength) });
    keep.sort((a, b) => a.at - b.at);
    this.parts = keep;
  }

  private find(o: number, n: number): { data: Uint8Array; view: DataView; off: number } | null {
    let lo = 0;
    let hi = this.parts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.parts[mid].at <= o) lo = mid + 1;
      else hi = mid - 1;
    }
    const p = this.parts[hi];
    if (!p || o + n > p.at + p.data.length) return null;
    return { data: p.data, view: p.view, off: o - p.at };
  }

  private need(o: number, n: number): { data: Uint8Array; view: DataView; off: number } {
    const hit = this.find(o, n);
    if (!hit) throw new NeedBytes(o, n);
    return hit;
  }

  has(offset: number, length: number): boolean {
    return offset >= 0 && length >= 0 && offset + length <= this.length;
  }
  u16(o: number): number { const h = this.need(o, 2); return h.view.getUint16(h.off, true); }
  u32(o: number): number { const h = this.need(o, 4); return h.view.getUint32(h.off, true); }
  u64(o: number): number { const h = this.need(o, 8); return safeU64(h.view.getBigUint64(h.off, true)); }
  bytes(offset: number, length: number): Uint8Array {
    if (length === 0) return new Uint8Array(0);
    const h = this.need(offset, length);
    return h.data.subarray(h.off, h.off + length);
  }
}

/** Below this size the whole file is read at once. */
export const WHOLE_FILE_BYTES = 64 * 1024 * 1024;
/** The end record with the longest comment, the ZIP64 locator before it, and room to spare. */
const TAIL_BYTES = 22 + 0xffff + 20 + 1024;
/** The zip's index is read in one piece: 20,000 entries take about 2 MB, so this is generous. */
const MAX_INDEX_BYTES = 64 * 1024 * 1024;

/**
 * Unzip raw deflate data to exactly `size` bytes with the browser's DecompressionStream, stopping at the first byte past it.
 * Messages match the app's (zip.ts).
 */
export async function inflateAsync(raw: Uint8Array, size: number, q: string): Promise<Uint8Array> {
  const cap = Math.max(1, size);
  const out = new Uint8Array(cap);
  let n = 0;
  let tooBig = false;
  let ds: DecompressionStream;
  try { ds = new DecompressionStream('deflate-raw'); } catch { throw new ZipError('This browser cannot unzip files. Try a recent Chrome, Edge, Firefox or Safari, or drop the conversations.json from inside the zip.'); }
  const writer = ds.writable.getWriter();
  // Errors surface on the reading side; these promises would otherwise reject with nobody listening.
  writer.write(raw as Uint8Array<ArrayBuffer>).catch(() => {});
  writer.close().catch(() => {});
  const reader = ds.readable.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = asBytes(value);
      if (n + chunk.length > cap) { tooBig = true; break; }
      out.set(chunk, n);
      n += chunk.length;
    }
  } catch {
    throw inflateErrors.damaged(q);
  } finally {
    if (tooBig) reader.cancel().catch(() => {});
  }
  if (tooBig) throw inflateErrors.tooBig(q);
  if (n !== size) throw inflateErrors.size(q);
  return size === cap ? out : out.subarray(0, 0);
}

/** Which files of a zip the parsers can read (formats-core.ts): data files by name, notes, and Gemini's activity page. */
export function parserMayRead(path: string, files: number): boolean {
  const base = path.slice(path.lastIndexOf('/') + 1);
  if (files === 1) return true;
  if (/\.(md|markdown|txt)$/i.test(base)) return true;
  if (/\.json$/i.test(base)) return /conversations|activity|memories/i.test(base) || base.toLowerCase() === 'projects.json';
  if (/\.html?$/i.test(base)) return /activity/i.test(base);
  return false;
}

async function load(file: XrayFile, sparse: SparseBytes, at: number, n: number): Promise<void> {
  const a = Math.max(0, Math.min(at, file.size));
  const e = Math.max(a, Math.min(file.size, at + n));
  if (e <= a || sparse.covered(a, e - a)) return;
  const got = asBytes(await file.read(a, e));
  if (got.length !== e - a) throw new ZipError('The file could not be read completely. If it is still downloading, wait for it to finish.');
  sparse.add(a, got);
}

/** Run a parse over loaded parts, loading what it asks for, at most `tries` times. */
async function withParts<T>(file: XrayFile, sparse: SparseBytes, tries: number, fn: () => T): Promise<T> {
  for (let i = 0; i < tries; i++) {
    try {
      return fn();
    } catch (e) {
      if (!(e instanceof NeedBytes)) throw e;
      if (e.length > MAX_INDEX_BYTES) throw new ZipError('This zip\'s index is too large to read here.');
      await load(file, sparse, e.at, Math.max(e.length, 64 * 1024));
    }
  }
  throw new ZipError('This zip is laid out in a way this page cannot read. Drop the conversations.json from inside it instead.');
}

export interface OpenedZip {
  /** The listing the parsers read through, as in the app: read() makes the same checks and counts the same total. */
  open: (data: Uint8Array, limits: Partial<ZipLimits>) => ZipListing;
  /** How many files the zip holds and how many were unzipped for the parsers. */
  files: number;
  unzipped: number;
}

/**
 * Read a zip's index with every structural check, then unzip the files the parsers can read, with every size, growth and
 * checksum check. `limits` must be the ones the parsers will open the zip with (IMPORT_ZIP_LIMITS).
 */
export async function openZipFile(file: XrayFile, limits: Partial<ZipLimits>, opts: { wholeFileBytes?: number } = {}): Promise<OpenedZip> {
  const lim = zipLimits(limits);
  const sparse = new SparseBytes(file.size);
  if (file.size <= (opts.wholeFileBytes ?? WHOLE_FILE_BYTES)) await load(file, sparse, 0, file.size);
  else await load(file, sparse, file.size - TAIL_BYTES, TAIL_BYTES);

  // The index, then every local header it points to, in one pass each.
  const end = await withParts(file, sparse, 4, () => zipEnd(sparse));
  if (end.cdSize > MAX_INDEX_BYTES) throw new ZipError('This zip\'s index is too large to read here.');
  if (end.count <= lim.maxEntries) {
    await load(file, sparse, end.cdOffset, end.cdSize);
    const central = await withParts(file, sparse, 4, () => zipCentral(sparse, end));
    for (let i = 0; i < central.length; i += 16) {
      await Promise.all(central.slice(i, i + 16).map(r => load(file, sparse, r.localOffset, 30 + r.nameBytes.length + 1024)));
    }
  }
  const raws: RawEntry[] = await withParts(file, sparse, 64, () => zipIndex(sparse, lim));
  const { files, skipped } = zipNames(raws);

  // Unzip what the parsers can read. Errors are kept and raised only if a parser reads that file, as in the app.
  const unzipped = new Map<string, Uint8Array | ZipError>();
  const budget = { used: 0 };
  for (const { path, raw: r } of files) {
    if (!parserMayRead(path, files.length)) continue;
    try {
      const q = beforeRead(r, path, lim, budget);
      await load(file, sparse, r.dataStart, r.compSize);
      const packed = sparse.bytes(r.dataStart, r.compSize);
      unzipped.set(path, afterRead(r.method === 0 ? storedCopy(r, packed, q) : await inflateAsync(packed, r.size, q), r, q, crc32));
    } catch (e) {
      unzipped.set(path, e instanceof ZipError ? e : new ZipError(`"${path}" could not be read.`));
    }
  }

  const open = (_data: Uint8Array, parserLimits: Partial<ZipLimits>): ZipListing => {
    // The files were unzipped with `limits`; parsing with any other limits would skip a check, so it is refused.
    const asked = zipLimits(parserLimits);
    if ((Object.keys(lim) as Array<keyof ZipLimits>).some(k => asked[k] !== lim[k])) throw new ZipError('This zip was opened with different limits than it is read with.');
    const readBudget = { used: 0 };
    const entries: ZipEntry[] = files.map(({ path, raw: r }) => ({
      path,
      size: r.size,
      compressedSize: r.compSize,
      read: () => {
        const q = beforeRead(r, path, lim, readBudget);
        const got = unzipped.get(path);
        if (got === undefined) throw new ZipError(`${q} could not be read in this page.`);
        if (got instanceof ZipError) throw got;
        return got;
      },
    }));
    return { entries, skipped };
  };
  return { open, files: files.length, unzipped: [...unzipped.values()].filter(v => !(v instanceof ZipError)).length };
}
