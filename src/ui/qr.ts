/**
 * A small QR code encoder (2026-11-21, IMP-QR), so the phone pairing page can show a code the phone camera reads instead of making the
 * person type. Byte mode, error correction level M, versions 1 to 10 (up to 213 bytes), drawn as an inline SVG. It has no dependency
 * and no network: the text goes in, a picture comes out, and nothing else is read or sent. Text too long for version 10 returns null
 * and the page then shows only the typed path.
 */

/** Data bytes per block, as [blocks, data codewords] groups, and error correction codewords per block, for level M (ISO 18004 table 9). */
const M_TABLE: Array<{ ec: number; groups: Array<[number, number]> }> = [
  { ec: 10, groups: [[1, 16]] },
  { ec: 16, groups: [[1, 28]] },
  { ec: 26, groups: [[1, 44]] },
  { ec: 18, groups: [[2, 32]] },
  { ec: 24, groups: [[2, 43]] },
  { ec: 16, groups: [[4, 27]] },
  { ec: 18, groups: [[4, 31]] },
  { ec: 22, groups: [[2, 38], [2, 39]] },
  { ec: 22, groups: [[3, 36], [2, 37]] },
  { ec: 26, groups: [[4, 43], [1, 44]] },
];
const ALIGN: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

export const dataCapacity = (version: number): number => M_TABLE[version - 1].groups.reduce((n, [b, d]) => n + b * d, 0);
/** The most bytes of text a version holds in byte mode: data codewords less the 4-bit mode, the length field and the 4-bit terminator, in whole bytes. */
export const byteCapacity = (version: number): number => dataCapacity(version) - (version < 10 ? 2 : 3);

// Galois field GF(256), polynomial 0x11D.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function rsRemainder(data: number[], ecLen: number): number[] {
  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) { next[j] ^= gen[j]; next[j + 1] ^= mul(gen[j], EXP[i]); }
    gen = next;
  }
  const rem = new Array(ecLen).fill(0);
  for (const b of data) {
    const f = b ^ rem.shift()!;
    rem.push(0);
    for (let i = 0; i < ecLen; i++) rem[i] ^= mul(gen[i + 1], f);
  }
  return rem;
}

/** The 15 format bits for level M and a mask (BCH(15,5), then the fixed XOR). Mask 0 is 101010000010010. */
export function formatBits(mask: number): number {
  const d = (0b00 << 3) | mask;
  let r = d << 10;
  for (let i = 4; i >= 0; i--) if ((r >> (i + 10)) & 1) r ^= 0x537 << i;
  return ((d << 10) | r) ^ 0x5412;
}
/** The 18 version bits for versions 7 and up (Golay(18,6)). Version 7 is 000111110010010100. */
export function versionBits(version: number): number {
  let r = version << 12;
  for (let i = 5; i >= 0; i--) if ((r >> (i + 12)) & 1) r ^= 0x1f25 << i;
  return (version << 12) | r;
}

export interface QrMatrix { version: number; size: number; mask: number; dark: boolean[][] }

const maskFn = [
  (r: number, c: number) => (r + c) % 2 === 0,
  (r: number) => r % 2 === 0,
  (_r: number, c: number) => c % 3 === 0,
  (r: number, c: number) => (r + c) % 3 === 0,
  (r: number, c: number) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r: number, c: number) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r: number, c: number) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r: number, c: number) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function penalty(m: boolean[][]): number {
  const n = m.length;
  let p = 0;
  const line = (get: (i: number) => boolean) => {
    let run = 1;
    for (let i = 1; i < n; i++) { if (get(i) === get(i - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; }
  };
  for (let a = 0; a < n; a++) { line(i => m[a][i]); line(i => m[i][a]); }
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) if (m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) p += 3;
  const pat = [true, false, true, true, true, false, true];
  const hit = (get: (i: number) => boolean, i: number) => {
    if (!pat.every((v, k) => get(i + k) === v)) return 0;
    const before = [1, 2, 3, 4].every(k => i - k >= 0 && !get(i - k));
    const after = [7, 8, 9, 10].every(k => i + k < n && !get(i + k));
    return (before ? 40 : 0) + (after ? 40 : 0);
  };
  for (let a = 0; a < n; a++) for (let i = 0; i + 7 <= n; i++) { p += hit(k => m[a][k], i); p += hit(k => m[k][a], i); }
  let dark = 0;
  for (const row of m) for (const v of row) if (v) dark++;
  p += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
  return p;
}

/** The module matrix for a text (UTF-8 bytes), or null when it does not fit version 10 at level M. */
export function qrMatrix(text: string): QrMatrix | null {
  const bytes = [...new TextEncoder().encode(text)];
  let version = 0;
  for (let v = 1; v <= 10; v++) if (bytes.length <= byteCapacity(v)) { version = v; break; }
  if (!version) return null;
  const { ec, groups } = M_TABLE[version - 1];
  const cap = dataCapacity(version);

  const bits: number[] = [];
  const put = (val: number, len: number) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  put(0b0100, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, cap * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < cap; pad = pad === 0xec ? 0x11 : 0xec) data.push(pad);

  const blocks: Array<{ d: number[]; e: number[] }> = [];
  let at = 0;
  for (const [count, len] of groups) for (let i = 0; i < count; i++) { const d = data.slice(at, at + len); at += len; blocks.push({ d, e: rsRemainder(d, ec) }); }
  const out: number[] = [];
  const longest = Math.max(...blocks.map(b => b.d.length));
  for (let i = 0; i < longest; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
  for (let i = 0; i < ec; i++) for (const b of blocks) out.push(b.e[i]);

  const size = 17 + 4 * version;
  const dark: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (r: number, c: number, v: boolean) => { dark[r][c] = v; fixed[r][c] = true; };
  const finder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const rr = r0 + r, cc = c0 + c;
      if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(rr, cc, r >= 0 && r <= 6 && c >= 0 && c <= 6 && ring !== 2);
    }
  };
  finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const al = ALIGN[version - 1];
  for (const r of al) for (const c of al) {
    if ((r === 6 && c === 6) || (r === 6 && c === al[al.length - 1]) || (r === al[al.length - 1] && c === 6)) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  }
  const reserve = (r: number, c: number) => { fixed[r][c] = true; };
  for (let i = 0; i < 9; i++) { reserve(8, i); reserve(i, 8); }
  for (let i = 0; i < 8; i++) { reserve(8, size - 1 - i); reserve(size - 1 - i, 8); }
  set(size - 8, 8, true);
  if (version >= 7) for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { reserve(i, size - 11 + j); reserve(size - 11 + j, i); }

  // Data, in the zigzag order of two-column strips from the right, skipping the vertical timing column.
  const stream: boolean[] = [];
  for (const b of out) for (let i = 7; i >= 0; i--) stream.push(((b >> i) & 1) === 1);
  let k = 0;
  for (let right = size - 1, up = true; right >= 1; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) if (!fixed[r][c]) dark[r][c] = k < stream.length ? stream[k++] : false;
    }
  }

  const build = (mask: number) => {
    const m = dark.map(row => row.slice());
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!fixed[r][c] && maskFn[mask](r, c)) m[r][c] = !m[r][c];
    const f = formatBits(mask);
    const bit = (i: number) => ((f >> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) m[i][8] = bit(i);
    m[7][8] = bit(6); m[8][8] = bit(7); m[8][7] = bit(8);
    for (let i = 9; i < 15; i++) m[8][14 - i] = bit(i);
    for (let i = 0; i < 8; i++) m[8][size - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) m[size - 15 + i][8] = bit(i);
    m[size - 8][8] = true;
    if (version >= 7) {
      const v = versionBits(version);
      for (let i = 0; i < 18; i++) { const b = ((v >> i) & 1) === 1; const a = Math.floor(i / 3), c = size - 11 + (i % 3); m[a][c] = b; m[c][a] = b; }
    }
    return m;
  };
  let best = 0, bestP = Infinity, bestM = build(0);
  for (let mask = 0; mask < 8; mask++) { const m = build(mask); const p = penalty(m); if (p < bestP) { bestP = p; best = mask; bestM = m; } }
  return { version, size, mask: best, dark: bestM };
}

/** An inline SVG of the code with the four-module quiet zone, dark modules as one path; null when the text does not fit. */
export function qrSvg(text: string, opts: { px?: number; label?: string } = {}): string | null {
  const q = qrMatrix(text);
  if (!q) return null;
  const quiet = 4, n = q.size + quiet * 2;
  let d = '';
  for (let r = 0; r < q.size; r++) {
    let c = 0;
    while (c < q.size) {
      if (!q.dark[r][c]) { c++; continue; }
      let e = c; while (e < q.size && q.dark[r][e]) e++;
      d += `M${c + quiet} ${r + quiet}h${e - c}v1h${-(e - c)}z`;
      c = e;
    }
  }
  const px = opts.px ?? 220;
  const label = (opts.label ?? 'QR code').replace(/[<>&"]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${px}" height="${px}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
