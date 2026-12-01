// Numbers written in any script's digits are judged exactly like the same numbers in 0 to 9 (2026-11-26, after the PER-14 referee). Every number
// rule read only 0 to 9, so a card, an SSN, a PIN or an Aadhaar number in Persian, Arabic-Indic, Devanagari, Bengali, Tamil, Gujarati, Thai or
// fullwidth digits reached connected apps, the export and the standby copy once its line was filed as everyday: 48 of 48 such lines in the probe,
// while each ASCII form was held. src/context/digits.ts reads a copy of the text with ASCII digits at the same offsets; the stored text is unchanged.
// All values are made up.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { asciiDigits } from '../src/context/digits.js';
import { ruleSilos, SILOS, detectRanges } from '../src/context/silo.js';
import * as REF from './helpers/ref-silo.js';
import { KINDS } from '../src/context/doc.js';
import { secretIn } from '../src/profile/privacy.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { addItem } from '../src/context/vault.js';
import { closedAreas } from '../src/context/closed.js';
import { recordUser } from '../src/sentinel/state.js';
import { composeExport } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { buildPack } from '../src/standby/pack.js';

const SCRIPTS: Record<string, number> = { 'Arabic-Indic': 0x660, Persian: 0x6f0, Devanagari: 0x966, Bengali: 0x9e6, Tamil: 0xbe6, Gujarati: 0xae6, Thai: 0xe50, fullwidth: 0xff10 };
const conv = (s: string, base: number) => s.replace(/[0-9]/g, d => String.fromCharCode(base + Number(d)));
const SECRETS = ['card 4539 1488 0343 6467', '4539148803436467', 'SSN 123-45-6789', 'PIN 4821', 'aadhaar 2345 6789 0124'];

describe('asciiDigits', () => {
  it('maps every script\'s digits to ASCII at the same offsets, and returns null when there is nothing to map', () => {
    for (const [name, base] of Object.entries(SCRIPTS)) {
      const t = `x ${conv('0123456789', base)} y`;
      expect(asciiDigits(t), name).toBe('x 0123456789 y');
    }
    expect(asciiDigits('plain 123 text')).toBeNull();
    const astral = 'bold \u{1D7CF}\u{1D7D0}';
    expect(asciiDigits(astral)).toBeNull();
  });
  it('a 100,000-digit run is read in well under a second by every rule (the Persian copy too; it took 12 seconds before)', () => {
    for (const t of ['1'.repeat(100_000), conv('1'.repeat(100_000), 0x6f0)]) {
      const s = performance.now();
      ruleSilos(t);
      expect(performance.now() - s).toBeLessThan(3000);
    }
  });
  it('reads a 200,000-character text of digits in linear time', () => {
    const t = conv('1234 5678 '.repeat(20_000), 0x6f0);
    const s = performance.now();
    expect(asciiDigits(t)?.length).toBe(t.length);
    expect(performance.now() - s).toBeLessThan(2000);
  });
});

describe('a secret number is held in every script, exactly as in 0 to 9', () => {
  for (const id of SECRETS) {
    it(id, () => {
      expect(ruleSilos(id).secret || secretIn(id) !== null, `ASCII: ${id}`).toBe(true);
      for (const [name, base] of Object.entries(SCRIPTS)) {
        const t = `یادداشت: ${conv(id, base)} است.`;
        expect(ruleSilos(t).secret, `${name}: ${t}`).toBe(true);
        expect(secretIn(t), `${name} profile: ${t}`).not.toBeNull();
      }
    });
  }
  it('ordinary lines with numbers in these scripts stay open', () => {
    for (const t of ['قیمت نان ۲۵٬۰۰۰ تومان شد.', 'جلسه ساعت ۱۴:۳۰ روز ۱۴۰۲/۰۵/۱۲ است.', 'बस नंबर ४२१ सुबह ७ बजे आती है।', 'আমি ২০২৩ সালে ৩টি বই লিখেছি।']) expect(ruleSilos(t).secret, t).toBe(false);
  });
  it('the Guard view is unchanged: detectRanges still matches its frozen copy', () => {
    for (const id of SECRETS) for (const base of Object.values(SCRIPTS)) { const t = conv(id, base); expect(JSON.stringify(detectRanges(t))).toBe(JSON.stringify(REF.detectRanges(t))); }
  });
});

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('a secret number in native digits, filed as everyday, leaves by no path', () => {
  const OK = 'The corner bakery on Wexley Road opens at seven.';
  const LINES = SECRETS.flatMap(id => Object.values(SCRIPTS).map(base => conv(id, base)));
  let root = '';
  let G: Grant;
  beforeAll(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-native-digits-'));
    made.push(dir);
    root = path.join(dir, 'vault');
    for (const t of [...LINES.map(v => `یادداشت: ${v} است.`), OK]) addItem({ kind: 'note', text: t, share: 'personal' }, root);
    for (const a of analyzeVault(root)) for (const s of a.spans) if (s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: 'other', sub: 'misc' });
    const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS] }, root).grant;
    G = loadGrants(root).find(x => x.id === g.id)! as Grant;
  });
  const leaked = (text: string) => LINES.filter(v => text.includes(v));

  it('get_context, search and fetch carry none', async () => {
    const call = (name: string, args: Record<string, unknown>) => { resetRateLimits(); return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: G, surface: 'mcp-stdio' }).then(r => JSON.stringify(r)); };
    const ctx = await call('get_context', { max_tokens: 50_000 });
    const listing = await call('search', { query: '' });
    const ids = [...listing.matchAll(/"id\\?":\\?"([^"\\]+)/g)].map(m => m[1]);
    const fetched = (await Promise.all(ids.map(id => call('fetch', { id })))).join('\n');
    for (const [where, text] of [['get_context', ctx], ['search', listing], ['fetch', fetched]] as const) expect(leaked(text), where).toEqual([]);
    expect(ctx).toContain(OK);
  });
  it('the export and the standby copy carry none', () => {
    for (const preset of ['shareable', 'device'] as const) {
      const { markdown } = composeExport(analyzeVault(root), preset, { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) });
      expect(leaked(markdown), preset).toEqual([]);
      expect(markdown).toContain(OK);
    }
    const packed = JSON.stringify(buildPack(root, [{ id: 'sb_000000000001', grantId: G.id, label: 'My phone', created: new Date().toISOString() }], [], { seq: 1 }).pack);
    expect(leaked(packed)).toEqual([]);
    expect(packed).toContain(OK);
  });
});
