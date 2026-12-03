// CH-1 and CH-2 (2026-11-28, Iron Chest coverage sweep 2). CH-1: a chest value written as base64 (or base32, base64url) and wrapped over lines,
// or split in two, was read by nothing: a base64 run ended at a line break, so each line decoded alone, and the note was shared whole to the
// exports, get_context and fetch, and Shrugbit Guard let it through. CH-2: a value split over lines with markup or a short line between the
// parts ("ZX-9981-QQ-<br>" then "4417", "&nbsp;", an HTML comment, a table row per part, "(see next)") held the first part only and shared the
// tail. Now encodings are joined across line breaks, whitespace and markup, and the crossing rule reads pieces with markup and table syntax
// taken out and with one short piece of other text allowed between two parts. Made-up values only; CI=1; a temporary vault.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { crossingHits, decodings, needleFor } from '../src/chest/match.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SILOS, SUBS } from '../src/context/silo.js';
import { composeExport } from '../src/sentinel/policy.js';
import { screenText } from '../src/guard/guard-checks.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, publicId, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wrapped-')), 'vault');

const ID = 'ZX-9981-QQ-4417';
const LONG = 'plum-orchard-77-velvet-anchor-quietly-sings-under-north-bridge'; // 62 characters
const ITEMS = [
  { label: 'Locker', kind: 'id' as const, value: ID },
  { label: 'Account', kind: 'id' as const, value: '987-65-4320' },
  { label: 'Card words', kind: 'password' as const, value: 'correct horse battery staple' },
  { label: 'Vault phrase', kind: 'password' as const, value: LONG },
];

const b64 = (s: string) => Buffer.from(s).toString('base64');
const b64url = (s: string) => Buffer.from(s).toString('base64url');
const wrap = (s: string, n: number) => s.match(new RegExp(`.{1,${n}}`, 'g'))!;
function b32(s: string): string {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, v = 0, out = '';
  for (const byte of Buffer.from(s)) { v = (v << 8) | byte; bits += 8; while (bits >= 5) { out += A[(v >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += A[(v << (5 - bits)) & 31];
  return out + '='.repeat((8 - (out.length % 8)) % 8);
}
const halves = (s: string) => [s.slice(0, Math.ceil(s.length / 2)), s.slice(Math.ceil(s.length / 2))];

/** Every note holds a chest value in a wrapped or split form; `parts` are the strings that must never leave. */
const CASES: Record<string, { body: string; parts: string[] }> = {};
const enc = (name: string, lines: string[], plain = false) => {
  CASES[name] = { body: `backup:\n${lines.join('\n')}\nend`, parts: lines.filter(l => l.replace(/=/g, '').length >= 4) };
  if (plain) CASES[name + '+plain'] = { body: `Locker ${ID} is in the hall.\nbackup:\n${lines.join('\n')}\nend`, parts: lines.filter(l => l.replace(/=/g, '').length >= 4) };
};
enc('id b64 at 8', wrap(b64(ID), 8), true);
enc('id b64 split in two', halves(b64(ID)), true);
enc('long b64 at 40', wrap(b64(LONG), 40));
enc('long b64 at 76', wrap(b64(LONG + ' ' + LONG), 76));
enc('long b64 at 8', wrap(b64(LONG), 8));
enc('id b64url at 8', wrap(b64url(ID + '??>'), 8));
enc('id b32 at 8', wrap(b32(ID), 8), true);
CASES['id b64 split with text between'] = { body: `key part one ${halves(b64(ID))[0]}\nand part two ${halves(b64(ID))[1]} done`, parts: halves(b64(ID)) };
CASES['id b64 split with br'] = { body: `${halves(b64(ID))[0]}<br>\n${halves(b64(ID))[1]}`, parts: halves(b64(ID)) };
CASES['id b64 spaced'] = { body: `code ${wrap(b64(ID), 4).join(' ')} end`, parts: [b64(ID)] };
// CH-2 separators.
CASES['br'] = { body: 'Spare locker ZX-9981-QQ-<br>\n4417 continues on the next line.', parts: ['4417', 'continues'] };
CASES['nbsp'] = { body: 'Spare locker ZX-9981-QQ-&nbsp;\n4417', parts: ['4417'] };
CASES['comment'] = { body: 'Spare locker ZX-9981-QQ-<!-- c -->\n4417 is the rest.', parts: ['4417', 'is the rest'] };
CASES['table'] = { body: '| Locker | ZX-9981-QQ- |\n| Code | 4417 |', parts: ['4417'] };
CASES['line between id'] = { body: 'Locker ZX-9981-QQ-\nsee the next line\n4417 continues', parts: ['4417', 'continues'] };
CASES['line between ssn'] = { body: 'Account 987-65-\n(see next)\n4320 is the rest', parts: ['4320', 'is the rest'] };
CASES['line between password'] = { body: 'Written: correct horse battery\n(see next)\nstaple', parts: ['staple'] };
CASES['password with words between'] = { body: 'Written: correct horse battery\nstaple I mean\nstaple', parts: ['staple'] };

const CONTROL_ORDINARY = 'The weekly review moved to Tuesday morning.';
const CONTROL_TABLE = '| Room | Booked |\n| Hall | Tuesday |';
const CONTROL_UNRELATED_B64 = `${wrap(b64('The quick brown fox jumps over the lazy dog'), 8).join('\n')}`;
const CONTROL_SPLIT_THEN_ORDINARY = 'Spare locker ZX-9981-QQ-<br>\n4417 continues on the next line.\n\nThe garden club meets on the first Sunday.';

let G: Grant;
beforeAll(() => {
  addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'wrapped markup passphrase long enough' });
  for (const it of ITEMS) addChestItem(it, root);
  for (const t of [...Object.values(CASES).map(c => c.body), CONTROL_ORDINARY, CONTROL_TABLE, CONTROL_SPLIT_THEN_ORDINARY]) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  // Every pending line is put in "other" by the person, so no sorter or detector decides what is shared here: only the chest rule.
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.state === 'pending') recordUser(root, a.file.id, s.key, { silo: 'other', sub: SUBS['other'][0] });
  G = createGrant({ vendor: 'Wrapped reader', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], days: null }, root).grant;
});

const noteOf = (body: string) => analyzeVault(root).find(a => a.file.body === body)!;
const ALL_PARTS = [...new Set(Object.values(CASES).flatMap(c => c.parts))];
const leaked = (text: string) => ALL_PARTS.filter(p => text.includes(p));
// A note's id for an app is 20 random-looking hex characters, so now and then it holds "4320" or "4417" by chance (CI, 2026-12-02).
// Only this connection's own ids, whole, are set aside before looking for parts; every other character of a reply is still read.
const withoutIds = (g: Grant, text: string) => analyzeVault(root).reduce((t, a) => t.split(publicId(g, a.file.id, root)).join('n_id'), text);
const leakedOut = (text: string, g: Grant = G) => leaked(withoutIds(g, text));
const call = async (name: string, args: Record<string, unknown>, grant: Grant = G) => {
  resetRateLimits();
  const r = (await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === grant.id)!, surface: 'mcp-stdio' })) as { result?: any; error?: any };
  return JSON.stringify(r.result ?? r.error);
};

describe('a wrapped or split chest value holds every piece of it in the vault', () => {
  for (const [name, c] of Object.entries(CASES)) {
    it(`${name}: no span holding a part of it is shared`, () => {
      const a = noteOf(c.body);
      expect(a, name).toBeTruthy();
      expect(a.spans.filter(s => s.state !== 'secret' && c.parts.some(p => s.text.includes(p))).map(s => s.text)).toEqual([]);
    });
  }
  it('controls: an ordinary line, an unrelated table and the line after a split value are still shared', () => {
    expect(noteOf(CONTROL_ORDINARY).spans.every(s => s.state === 'shareable')).toBe(true);
    expect(noteOf(CONTROL_TABLE).spans.every(s => s.state === 'shareable')).toBe(true);
    expect(noteOf(CONTROL_SPLIT_THEN_ORDINARY).spans.find(s => s.text.startsWith('The garden club'))!.state).toBe('shareable');
  });
});

describe('what leaves', () => {
  for (const preset of ['shareable', 'device'] as const) {
    it(`composeExport ${preset}: no part of any value, the ordinary lines still there`, () => {
      const md = composeExport(analyzeVault(root), preset, { maxTokens: 200000, audience: 'p', closed: [] }).markdown;
      expect(leaked(md)).toEqual([]);
      expect(md).toContain(CONTROL_ORDINARY);
      expect(md).toContain('The garden club meets on the first Sunday.');
    });
  }
  it('get_context: no part of any value, the ordinary line still there', async () => {
    const text = await call('get_context', { max_tokens: 200000 });
    expect(leakedOut(text)).toEqual([]);
    expect(text).toContain(CONTROL_ORDINARY);
  });
  it('search and fetch: no part of any value in results or fetched notes; the ordinary note is found', async () => {
    const s = await call('search', { query: '' });
    const words = await call('search', { query: 'backup locker continues rest staple' });
    expect(leakedOut(s + words)).toEqual([]);
    const ids = [...new Set([...s.matchAll(/\\"id\\":\\"([^"\\]+)\\"/g)].map(m => m[1]))];
    expect(ids.length).toBeGreaterThan(0);
    let all = '';
    for (const id of ids) all += await call('fetch', { id });
    expect(leakedOut(all)).toEqual([]);
    expect(s + all).toContain('weekly review');
  });
  it('a connection whose note ids happen to hold the digits of a part is not a leak; the same digits anywhere else are', async () => {
    const files = analyzeVault(root).map(a => a.file.id);
    let g: Grant | undefined; let s = '';
    // Not every note is on the first page of a search, so the reply itself decides.
    for (let i = 0; i < 1500 && !g; i++) {
      const c = createGrant({ vendor: `Chance reader ${i}`, kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], days: null }, root).grant;
      if (!files.some(f => /4320|4417/.test(publicId(c, f, root)))) continue;
      const reply = await call('search', { query: '' }, c);
      if (leaked(reply).length) { g = c; s = reply; }
    }
    expect(g, 'a connection whose search reply holds the digits inside an id').toBeTruthy();
    expect(leaked(s).every(p => p === '4320' || p === '4417'), String(leaked(s))).toBe(true);
    expect(leakedOut(s, g)).toEqual([]);
    expect(leakedOut(`${s} the rest is 4320`, g)).toEqual(['4320']);
  }, 150_000);
});

describe('Shrugbit Guard reads them the same way', () => {
  const needles = ITEMS.map((it, i) => needleFor({ id: `c${i}`, kind: it.kind, value: it.value }));
  for (const [name, c] of Object.entries(CASES)) {
    it(`${name}: nothing of the value is left in the screened text`, () => {
      expect(c.parts.filter(p => screenText(c.body, needles).text.includes(p))).toEqual([]);
    });
  }
  it('controls: unrelated text, an unrelated table and unrelated wrapped base64 still go', () => {
    expect(screenText(CONTROL_ORDINARY, needles).text).toBe(CONTROL_ORDINARY);
    expect(screenText(CONTROL_TABLE, needles).text).toBe(CONTROL_TABLE);
    expect(screenText(CONTROL_UNRELATED_B64, needles).text).toBe(CONTROL_UNRELATED_B64);
    expect(screenText(CONTROL_SPLIT_THEN_ORDINARY, needles).text).toContain('The garden club meets on the first Sunday.');
  });
});

describe('the two readings on their own', () => {
  const n = [needleFor({ id: 'z', kind: 'id', value: ID })];
  it('decodings joins base64 and base32 wrapped over lines', () => {
    expect(decodings(wrap(b64(ID), 8).join('\n'))).toContain(ID);
    expect(decodings(wrap(b32(ID), 8).join('\n'))).toContain(ID);
  });
  it('crossingHits: markup, a table row and one short line between parts; never an unrelated neighbour', () => {
    expect(crossingHits(['| Locker | ZX-9981-QQ- |', '| Code | 4417 |'], n)).toEqual([['z'], ['z']]);
    expect(crossingHits(['ZX-9981-QQ-', 'see the next line', '4417'], n)).toEqual([['z'], [], ['z']]);
    expect(crossingHits(['ZX-9981-QQ-<br>', '4417'], n)).toEqual([['z'], ['z']]);
    expect(crossingHits(['Nothing here.', 'Nor here.', '4417 is a room.'], n)).toEqual([[], [], []]);
    // Two short pieces between the parts are beyond the rule (a stated limit): the first part is held by its own length, as before.
    expect(crossingHits(['ZX-9981-QQ-', 'one', 'two', '4417'], n)).toEqual([[], [], [], []]);
  });
});
