/**
 * Big exports, made small in the browser before they are sent to Shrugbit (2026-10-03). A ChatGPT export with images is often
 * gigabytes; Shrugbit reads only its conversations and memories, but the page sent the whole zip, so past 256 MB the person
 * saw "request too large" or a dropped connection. This reads the zip's own index, takes only the files the importer reads,
 * and packs them into a new, small zip, reading just those slices of the file: the rest (images, audio, a web-page copy of
 * the same chats) never leaves the file. Zips over 4 GB (ZIP64) are read too.
 *
 * A hostile zip cannot fill the tab's memory (2026-10-21): a file that says it is over the limit is refused before any of
 * it is read, and unzipping stops at the first byte past the size the zip declares, as src/import/zip-read.ts does in the
 * app. A stored file whose two sizes differ is refused before it is read.
 *
 * Plain browser JavaScript, embedded in the import page; tests run the same text in Node.
 */
export const SLIM_ZIP_JS = String.raw`
const SLIM_KEEP = /(^|\/)(conversations|memories|projects|MyActivity|message_feedback|shared_conversations)\.json$|\.(md|markdown|txt)$/i;
const SLIM_LIMIT = 256 * 1024 * 1024;
const SLIM_CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function slimCrc32(d) { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = SLIM_CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function slimQuote(name) { const n = name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, ''); return '"' + (n.length > 120 ? n.slice(0, 117) + '...' : n) + '"'; }
// Unzip to exactly 'size' bytes, stopping at the first byte past it: memory is never more than the size the zip declares.
async function slimInflate(packed, size, q) {
  const out = new Uint8Array(size);
  let n = 0;
  const reader = packed.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  try {
    for (;;) {
      let r;
      try { r = await reader.read(); } catch (e) { throw new Error(q + ' is damaged and cannot be unzipped.'); }
      if (r.done) break;
      if (n + r.value.length > size) throw new Error(q + ' holds more data than the zip says it does, so the zip was refused.');
      out.set(r.value, n);
      n += r.value.length;
    }
  } catch (e) {
    reader.cancel().catch(() => {});
    throw e;
  }
  if (n !== size) throw new Error(q + ' is damaged: its size does not match.');
  return out;
}
async function slimZip(file) {
  const bytes = async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer());
  const view = (x) => new DataView(x.buffer, x.byteOffset, x.byteLength);
  const damaged = () => new Error('This zip is damaged or not a zip. Download the export again and choose the new file.');
  // The end of the zip's index: within the last 64 KB.
  const tailStart = Math.max(0, file.size - 65557);
  const tail = await bytes(tailStart, file.size);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) { e = i; break; }
  if (e < 0) throw damaged();
  const T = view(tail);
  let count = T.getUint16(e + 10, true), cdSize = T.getUint32(e + 12, true), cdOff = T.getUint32(e + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
    const l = e - 20;
    if (l < 0 || T.getUint32(l, true) !== 0x07064b50) throw damaged();
    const at = Number(T.getBigUint64(l + 8, true));
    const rec = view(await bytes(at, at + 56));
    if (rec.getUint32(0, true) !== 0x06064b50) throw damaged();
    count = Number(rec.getBigUint64(32, true)); cdSize = Number(rec.getBigUint64(40, true)); cdOff = Number(rec.getBigUint64(48, true));
  }
  if (cdSize > 64 * 1024 * 1024 || cdOff + cdSize > file.size) throw damaged();
  const cd = await bytes(cdOff, cdOff + cdSize);
  const C = view(cd);
  const kept = [];
  let p = 0, skipped = 0, total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.length || C.getUint32(p, true) !== 0x02014b50) throw damaged();
    const method = C.getUint16(p + 10, true);
    let csize = C.getUint32(p + 20, true), usize = C.getUint32(p + 24, true), off = C.getUint32(p + 42, true);
    const nlen = C.getUint16(p + 28, true), xlen = C.getUint16(p + 30, true), clen = C.getUint16(p + 32, true);
    const name = new TextDecoder().decode(cd.subarray(p + 46, p + 46 + nlen));
    for (let x = p + 46 + nlen; x + 4 <= p + 46 + nlen + xlen;) {
      const id = C.getUint16(x, true), size = C.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        if (usize === 0xffffffff) { usize = Number(C.getBigUint64(q, true)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(C.getBigUint64(q, true)); q += 8; }
        if (off === 0xffffffff) off = Number(C.getBigUint64(q, true));
      }
      x += 4 + size;
    }
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || !SLIM_KEEP.test(name) || /(^|\/)(__MACOSX|\.[^/]*$)/.test(name)) { skipped++; continue; }
    if (method !== 0 && method !== 8) throw new Error(name + ' is packed in a way Shrugbit cannot read.');
    const q = slimQuote(name);
    if (usize > SLIM_LIMIT) throw new Error(q + ' is ' + Math.round(usize / 1048576).toLocaleString('en-US') + ' MB when unzipped, more than the 256 MB Shrugbit reads in one import.');
    total += usize;
    if (total > SLIM_LIMIT) throw new Error('The conversations in this export are larger than Shrugbit reads in one import (256 MB).');
    if (method === 0 && csize !== usize) throw new Error(q + ' is damaged: its size does not match.');
    const head = view(await bytes(off, off + 30));
    if (head.getUint32(0, true) !== 0x04034b50) throw damaged();
    const start = off + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    if (start + csize > file.size) throw damaged();
    const packed = file.slice(start, start + csize);
    const data = method === 0 ? new Uint8Array(await packed.arrayBuffer()) : await slimInflate(packed, usize, q);
    if (data.length !== usize) throw damaged();
    kept.push({ name, data });
  }
  // A new zip of just those files, stored as they are.
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of kept) {
    const nm = enc.encode(f.name);
    const crc = slimCrc32(f.data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true);
    h.setUint32(22, f.data.length, true); h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true); c.setUint16(12, 0, true); c.setUint16(14, 0x21, true); c.setUint32(16, crc, true);
    c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true); c.setUint16(28, nm.length, true);
    c.setUint32(42, offset, true);
    parts.push(new Uint8Array(h.buffer), nm, f.data);
    central.push(new Uint8Array(c.buffer), nm);
    offset += 30 + nm.length + f.data.length;
  }
  const cdLen = central.reduce((n, x) => n + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, kept.length, true); end.setUint16(10, kept.length, true);
  end.setUint32(12, cdLen, true); end.setUint32(16, offset, true);
  return { blob: new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' }), kept: kept.map(f => f.name), skipped, bytes: offset };
}
`;
