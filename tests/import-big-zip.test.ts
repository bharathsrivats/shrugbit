// Big exports are made small in the browser before they are sent (2026-10-03): the page sent a whole ChatGPT export, so past
// 256 MB (an export with images is often gigabytes) the person saw "request too large" or a dropped connection. The page's own
// code (src/ui/slim-zip.ts) runs here in Node: it keeps only the files the importer reads, and the import of the small zip
// matches the import of the whole one. Exports over 4 GB use ZIP64, built here by hand from a small zip.
import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { SLIM_ZIP_JS } from '../src/ui/slim-zip.js';
import { writeZip, type VirtualFile } from '../src/import/zip.js';
import { prepareImport } from '../src/import/report.js';

type Slim = (f: Blob) => Promise<{ blob: Blob; kept: string[]; skipped: number; bytes: number }>;
const slimZip = new Function(`${SLIM_ZIP_JS}; return slimZip;`)() as Slim;
/** The page's code with a DecompressionStream that counts every byte it unzips, to prove unzipping stops early. */
function countingSlim(): { slim: Slim; unzipped: () => number } {
  let n = 0;
  class Counting {
    readonly writable: WritableStream<Uint8Array>;
    readonly readable: ReadableStream<Uint8Array>;
    constructor(format: CompressionFormat) {
      const ds = new DecompressionStream(format);
      const count = new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, c) { n += chunk.length; c.enqueue(chunk); } });
      ds.readable.pipeTo(count.writable).catch(() => {});
      this.writable = ds.writable as WritableStream<Uint8Array>;
      this.readable = count.readable;
    }
  }
  const slim = new Function('DecompressionStream', `${SLIM_ZIP_JS}; return slimZip;`)(Counting) as Slim;
  return { slim, unzipped: () => n };
}
/** Set the unzipped size the zip's index declares for one entry (the index is what the page trusts). */
function declareSize(zip: Uint8Array, name: string, size: number): Uint8Array {
  const out = zip.slice();
  const v = new DataView(out.buffer);
  let e = out.length - 22;
  while (v.getUint32(e, true) !== 0x06054b50) e--;
  const count = v.getUint16(e + 10, true);
  for (let p = v.getUint32(e + 16, true), i = 0; i < count; i++) {
    const nlen = v.getUint16(p + 28, true);
    if (new TextDecoder().decode(out.subarray(p + 46, p + 46 + nlen)) === name) v.setUint32(p + 24, size, true);
    p += 46 + nlen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}
const enc = (s: string) => new TextEncoder().encode(s);

const chat = (title: string, words: string) => ({ title, create_time: 1727000000, mapping: {
  a: { id: 'a', message: { author: { role: 'user' }, content: { content_type: 'text', parts: [words] }, create_time: 1727000000 }, parent: null, children: ['b'] },
  b: { id: 'b', message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: ['A reply.'] }, create_time: 1727000001 }, parent: 'a', children: [] },
} });
const CHATGPT: VirtualFile[] = [
  { path: 'conversations.json', data: enc(JSON.stringify([chat('Sourdough', 'How often should I feed a sourdough starter kept in the fridge?'), chat('Bike', 'Which tyre pressure suits a gravel ride?')])) },
  { path: 'user.json', data: enc(JSON.stringify({ email: 'someone@example.com', phone_number: '+15550100' })) },
  { path: 'chat.html', data: enc('<html><body>the same chats as a page</body></html>') },
  { path: 'file-AbC123-photo.png', data: new Uint8Array(randomBytes(2 * 1024 * 1024)) },
];

/** The same zip with ZIP64 records: the end record says "see ZIP64", and every entry's sizes and offset sit in its extra field. */
function asZip64(zip: Uint8Array): Uint8Array {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let e = zip.length - 22;
  while (v.getUint32(e, true) !== 0x06054b50) e--;
  const count = v.getUint16(e + 10, true); const cdSize = v.getUint32(e + 12, true); const cdOff = v.getUint32(e + 16, true);
  const entries: Uint8Array[] = [];
  for (let p = cdOff, n = 0; n < count; n++) {
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const head = zip.slice(p, p + 46); const hv = new DataView(head.buffer);
    const csize = hv.getUint32(20, true), usize = hv.getUint32(24, true), off = hv.getUint32(42, true);
    hv.setUint32(20, 0xffffffff, true); hv.setUint32(24, 0xffffffff, true); hv.setUint32(42, 0xffffffff, true); hv.setUint16(30, 28, true);
    const extra = new DataView(new ArrayBuffer(28));
    extra.setUint16(0, 1, true); extra.setUint16(2, 24, true);
    extra.setBigUint64(4, BigInt(usize), true); extra.setBigUint64(12, BigInt(csize), true); extra.setBigUint64(20, BigInt(off), true);
    entries.push(head, zip.slice(p + 46, p + 46 + nlen), new Uint8Array(extra.buffer));
    p += 46 + nlen + xlen + clen;
  }
  const cd = new Uint8Array(entries.reduce((n, x) => n + x.length, 0));
  entries.reduce((at, x) => { cd.set(x, at); return at + x.length; }, 0);
  const rec = new DataView(new ArrayBuffer(56));
  rec.setUint32(0, 0x06064b50, true); rec.setBigUint64(4, 44n, true); rec.setUint16(12, 45, true); rec.setUint16(14, 45, true);
  rec.setBigUint64(24, BigInt(count), true); rec.setBigUint64(32, BigInt(count), true); rec.setBigUint64(40, BigInt(cd.length), true); rec.setBigUint64(48, BigInt(cdOff), true);
  const loc = new DataView(new ArrayBuffer(20));
  loc.setUint32(0, 0x07064b50, true); loc.setBigUint64(8, BigInt(cdOff + cd.length), true); loc.setUint32(16, 1, true);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, 0xffff, true); end.setUint16(10, 0xffff, true); end.setUint32(12, 0xffffffff, true); end.setUint32(16, 0xffffffff, true);
  void cdSize;
  const parts = [zip.slice(0, cdOff), cd, new Uint8Array(rec.buffer), new Uint8Array(loc.buffer), new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  parts.reduce((at, x) => { out.set(x, at); return at + x.length; }, 0);
  return out;
}

const imported = (zip: Uint8Array) => { const r = prepareImport({ zip }).report as unknown as { format: string; docs: number; tokens: { imported: number } }; return { format: r.format, docs: r.docs, tokens: r.tokens.imported }; };

describe('a big export, made small in the browser', () => {
  it('keeps only what the importer reads, and imports the same as the whole zip', async () => {
    const whole = writeZip(CHATGPT, { level: 6 });
    const s = await slimZip(new Blob([whole]));
    expect(s.kept).toEqual(['conversations.json']);
    expect(s.skipped).toBe(3);
    const small = new Uint8Array(await s.blob.arrayBuffer());
    expect(small.length).toBeLessThan(whole.length / 10);
    expect(imported(small)).toEqual(imported(whole));
    expect(imported(small).format).toBe('chatgpt');
  });
  it('keeps a Claude export\'s conversations and memories, not the account details', async () => {
    const claude = writeZip([
      { path: 'conversations.json', data: enc(JSON.stringify([{ uuid: 'c1', name: 'Garden', chat_messages: [{ sender: 'human', text: 'Which tomatoes grow well on a balcony?', created_at: '2026-05-01T10:00:00Z' }] }])) },
      { path: 'memories.json', data: enc(JSON.stringify([{ conversations_memory: 'Grows tomatoes on a balcony.', project_memories: {} }])) },
      { path: 'users.json', data: enc(JSON.stringify([{ email_address: 'someone@example.com' }])) },
    ], { level: 6 });
    const s = await slimZip(new Blob([claude]));
    expect(s.kept.sort()).toEqual(['conversations.json', 'memories.json']);
  });
  it('reads an export over 4 GB (ZIP64)', async () => {
    const whole = writeZip(CHATGPT, { level: 0 });
    const s = await slimZip(new Blob([asZip64(whole)]));
    expect(s.kept).toEqual(['conversations.json']);
    expect(imported(new Uint8Array(await s.blob.arrayBuffer()))).toEqual(imported(whole));
  });
  // A hostile zip (2026-10-21): the page unzipped each file whole before checking its size, so a file that says it holds
  // 1 KB but unzips to gigabytes filled the tab's memory. Unzipping now stops at the first byte past the declared size.
  it('stops unzipping a file at the first byte past the size the zip declares', async () => {
    const bomb = writeZip([{ path: 'conversations.json', data: new Uint8Array(64 * 1024 * 1024).fill(0x20) }], { level: 9 });
    const { slim, unzipped } = countingSlim();
    const err = await slim(new Blob([declareSize(bomb, 'conversations.json', 1024)])).then(() => null, (e: Error) => e);
    expect(unzipped()).toBeLessThan(4 * 1024 * 1024);
    expect(err?.message).toBe('"conversations.json" holds more data than the zip says it does, so the zip was refused.');
  });
  it('refuses a file that says it is over the limit before unzipping any of it', async () => {
    const zip = writeZip([{ path: 'conversations.json', data: enc('[]') }], { level: 6 });
    const { slim, unzipped } = countingSlim();
    const err = await slim(new Blob([declareSize(zip, 'conversations.json', 300 * 1024 * 1024)])).then(() => null, (e: Error) => e);
    expect(unzipped()).toBe(0);
    expect(err?.message).toBe('"conversations.json" is 300 MB when unzipped, more than the 256 MB Shrugbit reads in one import.');
  });
  it('refuses a stored file whose two sizes differ before reading it', async () => {
    // writeZip deflates every file with content; the page's own output is a zip of stored files, so use that.
    const deflated = writeZip([{ path: 'conversations.json', data: new Uint8Array(8 * 1024 * 1024).fill(0x20) }], { level: 6 });
    const stored = new Uint8Array(await (await slimZip(new Blob([deflated]))).blob.arrayBuffer());
    expect(new DataView(stored.buffer).getUint16(8, true)).toBe(0);
    let asked = 0;
    const whole = new Blob([declareSize(stored, 'conversations.json', 16)]);
    const file = { size: whole.size, slice: (a: number, b: number) => { asked = Math.max(asked, b - a); return whole.slice(a, b); } };
    const err = await slimZip(file as unknown as Blob).then(() => null, (e: Error) => e);
    expect(asked).toBeLessThan(1024 * 1024);
    expect(err?.message).toBe('"conversations.json" is damaged: its size does not match.');
  });
  it('says plainly when a file is not a zip it can read', async () => {
    await expect(slimZip(new Blob([randomBytes(4096)]))).rejects.toThrow(/damaged or not a zip/);
  });
});
