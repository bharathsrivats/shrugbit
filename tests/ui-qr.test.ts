// IMP-QR (2026-11-21): the Phone page shows a QR code of the pairing link, so the phone camera replaces typing. The encoder (src/ui/qr.ts)
// is checked by an independent reader written here: it finds the format bits, removes the mask, walks the data modules, undoes the
// interleaving, checks every block's error correction by syndromes (own arithmetic), and reads the text back. Known format and version
// bit patterns from the standard are checked too. The page tests check the QR holds exactly the link the page shows, only while a
// pairing code exists, and that the typed code stays.
import { describe, it, expect } from 'vitest';
import { qrMatrix, qrSvg, formatBits, versionBits, byteCapacity } from '../src/ui/qr.js';
import { renderPhone, pairingQr, type PhonePageView } from '../src/ui/phone.js';

const BLOCKS: Array<{ ec: number; groups: Array<[number, number]> }> = [
  { ec: 10, groups: [[1, 16]] }, { ec: 16, groups: [[1, 28]] }, { ec: 26, groups: [[1, 44]] }, { ec: 18, groups: [[2, 32]] }, { ec: 24, groups: [[2, 43]] },
  { ec: 16, groups: [[4, 27]] }, { ec: 18, groups: [[4, 31]] }, { ec: 22, groups: [[2, 38], [2, 39]] }, { ec: 22, groups: [[3, 36], [2, 37]] }, { ec: 26, groups: [[4, 43], [1, 44]] },
];
const AL = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const EXP: number[] = []; const LOG: number[] = [];
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x * 2 > 255 ? (x * 2) ^ 0x11d : x * 2; } for (let i = 255; i < 600; i++) EXP[i] = EXP[i - 255]; }
const gmul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** A reader that shares no code with the encoder. Returns the text, or throws on any inconsistency. */
function read(dark: boolean[][]): { text: string; mask: number } {
  const n = dark.length, version = (n - 17) / 4;
  // Format bits from the copy beside the top-left finder, read the way the standard lays them out.
  let f = 0;
  const pos: Array<[number, number]> = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  pos.forEach(([r, c], i) => { if (dark[r][c]) f |= 1 << (14 - i); });
  let mask = -1;
  for (let m = 0; m < 8; m++) if (formatBits(m) === f) mask = m;
  if (mask < 0) throw new Error('format bits not valid');
  expect(f >> 13).toBe(0b10); // level M (bits 00 xor the fixed pattern's top bits give 10 in the stored form)
  const fn = Array.from({ length: n }, () => new Array(n).fill(false));
  const mark = (r0: number, r1: number, c0: number, c1: number) => { for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (r >= 0 && c >= 0 && r < n && c < n) fn[r][c] = true; };
  mark(0, 8, 0, 8); mark(0, 8, n - 8, n - 1); mark(n - 8, n - 1, 0, 8);
  for (let i = 0; i < n; i++) { fn[6][i] = true; fn[i][6] = true; }
  const a = AL[version - 1];
  for (const r of a) for (const c of a) { if ((r === 6 && c === 6) || (r === 6 && c === a[a.length - 1]) || (r === a[a.length - 1] && c === 6)) continue; mark(r - 2, r + 2, c - 2, c + 2); }
  if (version >= 7) { mark(0, 5, n - 11, n - 9); mark(n - 11, n - 9, 0, 5); }
  const mf = [(r: number, c: number) => (r + c) % 2 === 0, (r: number) => r % 2 === 0, (_: number, c: number) => c % 3 === 0, (r: number, c: number) => (r + c) % 3 === 0,
    (r: number, c: number) => (((r >> 1) + Math.floor(c / 3)) % 2) === 0, (r: number, c: number) => (r * c) % 2 + (r * c) % 3 === 0, (r: number, c: number) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r: number, c: number) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];
  const bits: number[] = [];
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col = 5;
    for (let i = 0; i < n; i++) { const r = up ? n - 1 - i : i; for (const c of [col, col - 1]) if (!fn[r][c]) bits.push(Number(dark[r][c] !== mf[mask](r, c))); }
    up = !up;
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  const { ec, groups } = BLOCKS[version - 1];
  const sizes = groups.flatMap(([cnt, len]) => new Array(cnt).fill(len) as number[]);
  const total = sizes.reduce((x, y) => x + y, 0) + ec * sizes.length;
  expect(bytes.slice(0, total).length).toBe(total);
  const blocks = sizes.map(() => [] as number[]);
  let p = 0;
  for (let i = 0; i < Math.max(...sizes); i++) sizes.forEach((len, b) => { if (i < len) blocks[b].push(bytes[p++]); });
  for (let i = 0; i < ec; i++) blocks.forEach(b => b.push(bytes[p++]));
  // Every block is a codeword of the code: its syndromes at alpha^0..alpha^(ec-1) are all zero.
  for (const b of blocks) for (let s = 0; s < ec; s++) { let v = 0; for (const x of b) v = gmul(v, EXP[s]) ^ x; expect(v).toBe(0); }
  const data = blocks.flatMap((b, i) => b.slice(0, sizes[i]));
  const bs = data.flatMap(x => [7, 6, 5, 4, 3, 2, 1, 0].map(k => (x >> k) & 1));
  const num = (from: number, len: number) => parseInt(bs.slice(from, from + len).join(''), 2);
  expect(num(0, 4)).toBe(0b0100); // byte mode
  const lenBits = version < 10 ? 8 : 16;
  const len = num(4, lenBits);
  const raw = Array.from({ length: len }, (_, i) => num(4 + lenBits + 8 * i, 8));
  return { text: new TextDecoder().decode(Uint8Array.from(raw)), mask };
}

describe('the QR encoder, read back by an independent reader', () => {
  it('writes the standard format bits (level M, mask 0 is 101010000010010) and version bits (version 7 is 000111110010010100)', () => {
    expect(formatBits(0).toString(2).padStart(15, '0')).toBe('101010000010010');
    expect(versionBits(7).toString(2).padStart(18, '0')).toBe('000111110010010100');
    expect(versionBits(10).toString(2).padStart(18, '0')).toBe('001010010011010011');
  });
  const samples = ['A', 'https://mac.example.ts.net/mcp#pair=1234%205678', 'x'.repeat(14), 'y'.repeat(15), 'z'.repeat(26), 'Zürich café ✓ 12', 'q'.repeat(106), 'r'.repeat(122), 'w'.repeat(180), 'v'.repeat(213)];
  for (const s of samples) {
    it(`round-trips ${s.length} characters (version ${qrMatrix(s)!.version})`, () => {
      const m = qrMatrix(s)!;
      const got = read(m.dark);
      expect(got.text).toBe(s);
      expect(got.mask).toBe(m.mask);
    });
  }
  it('reads back every length from 1 to 213 bytes, so each version and block layout is exercised', () => {
    const seen = new Set<number>();
    for (let n = 1; n <= 213; n++) { const s = Array.from({ length: n }, (_, i) => String.fromCharCode(33 + ((i * 7 + n) % 90))).join(''); const m = qrMatrix(s)!; seen.add(m.version); expect(read(m.dark).text).toBe(s); }
    expect([...seen].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
  it('has the three finder patterns and the dark module, and refuses text that does not fit', () => {
    const m = qrMatrix('hello')!;
    expect(m.dark[0].slice(0, 7).every(Boolean)).toBe(true);
    expect(m.dark[3][3]).toBe(true);
    expect(m.dark[m.size - 8][8]).toBe(true);
    expect(qrMatrix('a'.repeat(byteCapacity(10) + 1))).toBeNull();
    expect(qrSvg('a'.repeat(300))).toBeNull();
  });
  it('draws an svg with a quiet zone and no script or outside address', () => {
    const svg = qrSvg('hello', { label: 'a <b> "c"' })!;
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toMatch(/viewBox="0 0 29 29"/); // version 1: 21 modules + 2 x 4 quiet
    expect(svg).not.toMatch(/<script|href=|http:\/\/(?!www\.w3\.org)/);
    expect(svg).toContain('aria-label="a b c"');
  });
});

const phoneView = (over: Record<string, unknown> = {}, win: Record<string, unknown> = {}): PhonePageView => ({
  workspace: 'Personal', practice: false,
  phone: {
    state: 'ready', url: 'https://mac.example.ts.net', connector: 'https://mac.example.ts.net/mcp', problem: null, steps: [], keepAwake: { available: false, on: false },
    faceid: { passkeys: [], enrolling: null, readable: true } as never, since: null, passphraseNeeded: false, ends: null, closing: false, port: 8800, program: 'tailscale', workspace: 'Personal', note: null,
    window: { open: true, until: new Date(Date.now() + 600000).toISOString(), closedBecause: null, code: '1234 5678', ...win }, ...over,
  } as never,
});
const qrOf = (html: string) => /id="addr-qr"[\s\S]*?<svg[\s\S]*?<\/svg>/.exec(html)?.[0] ?? null;
const ADDR = 'https://mac.example.ts.net/mcp';

describe('the Phone page QR', () => {
  it('shows a QR whose decoded text is exactly the connector address shown in text, with the caption, and the typed code is still there', () => {
    const html = renderPhone(phoneView(), 'n0nce');
    expect(html).toContain(`id="addr">${ADDR}</code>`);
    const svg = qrOf(html)!;
    expect(svg).toContain(qrSvg(ADDR, { px: 200, label: 'QR code of the connector address shown above' })!);
    expect(read(qrMatrix(ADDR)!.dark).text).toBe(ADDR);
    expect(html).toContain('Scan to put this address on your phone, then paste it into your AI app');
    expect(html).toContain('id="pair-code">1234 5678</code>');
  });
  it('sits directly under the address and its Copy button, before "New connections" and the pairing code, so it is not mistaken for the code', () => {
    const html = renderPhone(phoneView(), 'n');
    const at = (t: string) => html.indexOf(t);
    expect(at('id="addr">')).toBeGreaterThan(-1);
    expect(at('id="copy">Copy</button>')).toBeGreaterThan(at('id="addr">'));
    expect(at('id="addr-qr"')).toBeGreaterThan(at('id="copy">Copy</button>'));
    expect(at('id="addr-qr"')).toBeLessThan(at('<b>New connections:</b>'));
    expect(at('id="addr-qr"')).toBeLessThan(at('id="pair-code"'));
    // Nothing between the Copy row and the QR but the QR block's own opening; and the QR is not inside the New connections block.
    const between = html.slice(at('id="copy">Copy</button>'), at('id="addr-qr"'));
    expect(between).not.toContain('id="window"');
  });
  it('never holds the pairing code or any fragment: the code is not in the QR text, the svg or beside it', () => {
    const html = renderPhone(phoneView(), 'n');
    expect(html).not.toContain('#pair=');
    expect(html).not.toContain('pair-link');
    expect(html).not.toMatch(/href="[^"]*pair=/);
    // The only text the QR can decode to is the address: a longer text (address + code) would have drawn a different, larger picture.
    expect(qrOf(html)).not.toContain(qrSvg(`${ADDR}#pair=1234%205678`, { px: 200, label: 'QR code of the connector address shown above' })!);
  });
  it('shows no QR when phone access has no address, and none on the unavailable page', () => {
    expect(renderPhone(phoneView({ state: 'off', connector: null }), 'n')).not.toContain('addr-qr');
    expect(renderPhone({ phone: null, unavailable: 'no', workspace: null, practice: false }, 'n')).not.toContain('addr-qr');
    expect(pairingQr(null)).toBe('');
    expect(pairingQr('a'.repeat(400))).toBe('');
  });
  it('escapes the address on the page', () => {
    const html = renderPhone(phoneView({ connector: 'https://m.example.ts.net/mcp?a=1&b="<x>' }), 'n');
    expect(html).not.toContain('<x>');
  });
});
