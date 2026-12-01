/**
 * ZIP reading and writing for imports in the app, entirely in memory: nothing here ever touches the disk.
 *
 * Every check lives in zip-read.ts, which needs no Node so a browser page can run the same checks; this file adds
 * Node's zlib (inflate with a hard output limit, CRC-32, deflate for writing).
 */
import { Buffer } from 'node:buffer';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { cleanZipPath, FLAG_UTF8, inflateErrors, MAX_32, openZipWith, quote, SIG, ZipError, type VirtualFile, type ZipLimits, type ZipListing } from './zip-read.js';

export { cleanZipPath, ZipError, ZIP_LIMITS, type PathCheck, type VirtualFile, type ZipEntry, type ZipLimits, type ZipListing } from './zip-read.js';

function inflate(raw: Uint8Array, size: number, q: string): Uint8Array {
  let out: Buffer;
  try {
    // maxOutputLength makes zlib stop at the first chunk past the declared size.
    out = inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw inflateErrors.tooBig(q);
    throw inflateErrors.damaged(q);
  }
  if (out.length !== size) throw inflateErrors.size(q);
  // Small outputs are views into a larger zlib chunk; copy those so each file owns exactly its bytes.
  return out.byteOffset === 0 && out.byteLength === out.buffer.byteLength ? new Uint8Array(out.buffer, 0, out.length) : new Uint8Array(out);
}

/**
 * List a zip's files without unzipping them. Structure is checked now; each entry's contents are
 * checked when `read()` is called, so an import can leave large photos and videos compressed.
 */
export function openZip(data: Uint8Array, limits: Partial<ZipLimits> = {}): ZipListing {
  return openZipWith(data, limits, inflate, crc32);
}

/** Unzip every file. Throws ZipError with a plain-English message when the zip is unsafe or damaged. */
export function readZip(data: Uint8Array, limits?: Partial<ZipLimits>): VirtualFile[] {
  return openZip(data, limits).entries.map(e => ({ path: e.path, data: e.read() }));
}

/** DOS date and time, taken in UTC so the same date gives the same bytes on every machine. */
function dosDateTime(d: Date): { time: number; date: number } {
  const y = d.getUTCFullYear();
  if (y < 1980) return { time: 0, date: (1 << 5) | 1 };
  if (y > 2107) return { time: (23 << 11) | (59 << 5) | 29, date: (127 << 9) | (12 << 5) | 31 };
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
    date: ((y - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

/**
 * Build a zip: deflate for files with content, stored for empty ones. Names must already be clean
 * relative paths, so anything written here reads back unchanged through readZip. No ZIP64: the whole
 * archive must stay under 4 GB and 65,535 files.
 */
export function writeZip(files: VirtualFile[], opts: { level?: number; date?: Date } = {}): Uint8Array {
  const level = opts.level ?? 6;
  if (!Number.isInteger(level) || level < 0 || level > 9) throw new ZipError('The compression level must be a whole number from 0 to 9.');
  const when = opts.date ?? new Date();
  if (!(when instanceof Date) || Number.isNaN(when.getTime())) throw new ZipError('The zip date is not a valid date.');
  if (files.length > 0xfffe) throw new ZipError('Too many files for one zip (the limit is 65,534).');
  const { time, date } = dosDateTime(when);

  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  const seen = new Set<string>();
  let offset = 0;
  for (const f of files) {
    const name = String(f.path).normalize('NFC');
    const c = cleanZipPath(name);
    if (!('path' in c) || c.path !== name) {
      throw new ZipError(`Cannot put ${quote(name)} in a zip: ${'skip' in c ? c.skip : 'use a plain relative path such as folder/file.md'}.`);
    }
    if (seen.has(name)) throw new ZipError(`Two files are both named ${quote(name)}.`);
    seen.add(name);
    if (!(f.data instanceof Uint8Array)) throw new ZipError(`${quote(name)} has no file data.`);

    const nameBytes = Buffer.from(name, 'utf8');
    const stored = f.data.length === 0;
    const body = stored ? new Uint8Array(0) : deflateRawSync(f.data, { level });
    if (f.data.length >= MAX_32 || body.length >= MAX_32 || offset + 30 + nameBytes.length + body.length >= MAX_32) {
      throw new ZipError('These files are too large to write as one zip (over 4 GB).');
    }
    const flags = /[^\x00-\x7f]/.test(name) ? FLAG_UTF8 : 0;
    const crc = crc32(f.data);

    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(SIG.local, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(local, 30);

    const cen = Buffer.alloc(46 + nameBytes.length);
    cen.writeUInt32LE(SIG.central, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(flags, 8);
    cen.writeUInt16LE(stored ? 0 : 8, 10);
    cen.writeUInt16LE(time, 12);
    cen.writeUInt16LE(date, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(nameBytes.length, 28);
    cen.writeUInt32LE(offset, 42);
    nameBytes.copy(cen, 46);

    parts.push(local, body);
    central.push(cen);
    offset += local.length + body.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  if (offset + cdSize >= MAX_32) throw new ZipError('These files are too large to write as one zip (over 4 GB).');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(SIG.end, 0);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(cdSize, 12);
  end.writeUInt32LE(offset, 16);

  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of all) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
