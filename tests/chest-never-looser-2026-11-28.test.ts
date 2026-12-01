// The readings added for CH-1 and CH-2 only ever add (2026-11-28). Found by comparing Guard with its frozen reference on split values: cutting more
// pieces left a remainder that was no longer withheld whole, so text the reference withheld went out. B-2 (audit round 3): a value in angle
// brackets was taken out as a tag and its tail went. B-10: base64 halves in angle brackets. Work: the joins are bounded and fail closed.
// Made-up values only.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as NEW from '../src/guard/guard-checks.js';
import * as OLD from './helpers/ref-guard-checks.js';
import * as OM from './helpers/ref-match.js';
import * as NM from '../src/chest/match.js';
import { CHEST_ITEMS, form, generator } from './helpers/guard-fuzz.js';
import { answerVerdict, chestVerdict, outgoingVerdict, partsVerdict } from './helpers/stricter-only.js';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SILOS, SUBS } from '../src/context/silo.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

const needles = CHEST_ITEMS.map(i => NM.needleFor(i));
const SEP = ['\n', '\n', '. ', '<br>\n', '\n(see next)\n', ' | ', '\n- ', '&nbsp;\n', '\n\n', ' ', '<!-- c -->\n', '! ', '>\n<', ' <'];
const FILL = ['The garden club meets.', 'Code', 'Tuesday', 'password', 'ok', '4417', 'order 12', 'my secret is', 'hunter2', 'see the next line', '| a | b |'];
/** Values in plain or encoded form, cut at random places by line breaks, markup, tables and other words. */
function split(seed: number): { t: string; r: ReturnType<typeof generator> } {
  const r = generator(seed * 2654435761);
  const parts: string[] = [];
  for (let i = 1 + r(3); i > 0; i--) {
    if (r(2)) parts.push(FILL[r(FILL.length)]);
    let v: string = CHEST_ITEMS[r(CHEST_ITEMS.length)].value;
    const f = r(5);
    if (f === 0) v = form(r, v); else if (f === 1) v = Buffer.from(v).toString('base64');
    for (let n = r(3); n > 0; n--) { const at = 1 + r(v.length); v = v.slice(0, at) + SEP[r(SEP.length)] + v.slice(at); }
    parts.push(v);
    if (r(2)) parts.push(FILL[r(FILL.length)]);
  }
  return { t: parts.reduce((a, p, i) => a + (i ? SEP[r(SEP.length)] : '') + p, ''), r };
}

describe('never looser than the frozen reference on split values', () => {
  it('text the reference withholds whole stays withheld whole', () => {
    const t = "I'm seeing a divorce lawyer about leavin<br>\ng my  marriage! raven.quill. @\nexample.org | raven.quil\nl@example.o&nbsp;\nrg";
    expect(OLD.screenParts(t, needles as OM.Needle[], []).whole).toBe(true);
    expect(NEW.screenParts(t, needles, []).whole).toBe(true);
  });
  it('an answer the reference refuses stays refused', () => {
    const t = 'Y29ycmVjdCBob3JzZSBiYXR0ZXJ\n5IHN0YXBsZQ==';
    const v = { content: [{ type: 'text', text: t.slice(0, 16) }, { type: 'text', text: t.slice(16) }], structuredContent: { body: t } };
    const rules = { needles, areas: [], allowMedia: false };
    expect(OLD.checkAnswer(v, rules as never).ok).toBe(false);
    expect(NEW.checkAnswer(v, rules).ok).toBe(false);
  });
  it('400 seeded split values, as texts, answers and outgoing calls', () => {
    const bad: string[] = [];
    const count: Record<string, number> = {};
    const FROM = Number(process.env.NEVER_LOOSER_FROM ?? 1), N = Number(process.env.NEVER_LOOSER_N ?? 400);
    for (let seed = FROM; seed < FROM + N; seed++) {
      const { t, r } = split(seed);
      const nd = r(3) ? needles : [needles[r(needles.length)], needles[r(needles.length)]];
      const areas = r(2) ? NEW.GUARDED_AREAS : [];
      const at = r(t.length + 1);
      const v = { content: [{ type: 'text', text: t.slice(0, at) }, { type: 'text', text: t.slice(at) }], ...(r(2) ? { structuredContent: { body: t } } : {}) };
      const rules = { needles: nd, areas, allowMedia: false };
      const on = nd as OM.Needle[];
      const all = {
        parts: partsVerdict(t, nd, OLD.screenParts(t, on, areas) as ReturnType<typeof NEW.screenParts>, NEW.screenParts(t, nd, areas)),
        chest: chestVerdict(t, nd, OM.findChest(t, on) as NM.Hit[], NM.findChest(t, nd)),
        answer: answerVerdict(v, nd, areas, OLD.checkAnswer(v, rules as never) as NEW.AnswerCheck, NEW.checkAnswer(v, rules)),
        outgoing: outgoingVerdict(v, nd, [], OLD.outgoingHits(v, on, []), NEW.outgoingHits(v, nd, [])),
      };
      for (const [k, x] of Object.entries(all)) {
        count[`${k} ${x.verdict}`] = (count[`${k} ${x.verdict}`] ?? 0) + 1;
        if (x.verdict === 'LOOSER') bad.push(`seed ${seed} ${k} ${JSON.stringify(t)}: ${x.why}`);
        else if (x.verdict === 'other' && process.env.NEVER_LOOSER_SHOW) console.log(`seed ${seed} ${k} ${JSON.stringify(t)}: ${x.why}`);
      }
    }
    console.log(`split values: ${JSON.stringify(count)}`);
    expect(bad).toEqual([]);
  }, 10 * 60_000);
});

describe('B-2 and B-10: angle brackets around the value', () => {
  const n = [NM.needleFor({ id: 'z', kind: 'id', value: 'ZX-9981-QQ-4417' })];
  const b = Buffer.from('ZX-9981-QQ-4417').toString('base64');
  const SHAPES: string[][] = [
    ['Locker <ZX-9981-QQ->', '4417 is the rest'], ['Locker ZX-9981-', '<QQ-4417>'], ['<ZX-9981-QQ->', '<4417>'], ['Locker <b><ZX-9981-QQ-></b>', '4417<br>'],
    ['Locker <ZX-9981-QQ-<br>', '4417'], ['| Locker | <ZX-9981-QQ-> |', '| Code | 4417 |'], ['Locker <ZX-9981-QQ->', '(see next)', '4417'],
  ];
  for (const x of SHAPES) it(`held in both ends: ${JSON.stringify(x)}`, () => {
    const got = NM.crossingHits(x, n);
    expect([got[0], got[x.length - 1]]).toEqual([['z'], ['z']]);
    const out = NEW.screenText(x.join('\n\n'), n).text;
    expect(out.includes('4417') || out.includes('9981')).toBe(false);
  });
  it('base64 halves, each in angle brackets', () => {
    const x = [`<${b.slice(0, 12)}>`, `<${b.slice(12)}>`];
    expect(NM.crossingHits(x, n)).toEqual([['z'], ['z']]);
    expect(NM.findChest(x.join('\n'), n)).toHaveLength(1);
  });
  it('an ordinary tag and an ordinary address in brackets hold nothing', () => {
    expect(NM.crossingHits(['Write to <sam@home.example>', '<b>Tuesday</b>', 'The garden club <br>meets'], n)).toEqual([[], [], []]);
  });

  describe('through a vault', () => {
    const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bracket-')), 'vault');
    const body = 'Locker <ZX-9981-QQ->\n\n4417 is the rest\n\nThe garden club meets on Sunday.';
    beforeAll(() => {
      addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
      encryptVault(root, { keychain: false, passphrase: 'bracket test passphrase long enough' });
      addChestItem({ label: 'Locker', kind: 'id', value: 'ZX-9981-QQ-4417' }, root);
      addItem({ kind: 'note', text: body, share: 'personal' }, root);
      for (const a of analyzeVault(root)) for (const s of a.spans) if (s.state === 'pending') recordUser(root, a.file.id, s.key, { silo: 'other', sub: SUBS['other'][0] });
    });
    it('no span with the tail is shared, and get_context does not carry it', async () => {
      const a = analyzeVault(root).find(x => x.file.body === body)!;
      expect(a.spans.filter(s => s.text.includes('4417')).map(s => s.state)).toEqual(['secret']);
      expect(a.spans.find(s => s.text.startsWith('The garden'))!.state).toBe('shareable');
      const { grant } = createGrant({ vendor: 'Bracket reader', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], days: null }, root);
      resetRateLimits();
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 20000 } } }, { root, grant, surface: 'mcp-stdio' });
      const text = JSON.stringify(r);
      expect(text).toContain('garden club');
      expect(text).not.toContain('4417');
    });
  });
});

describe('the joins are bounded, and past the bound the text is held', () => {
  const n = [NM.needleFor({ id: 'z', kind: 'id', value: 'ZX-9981-QQ-4417' }), NM.needleFor({ id: 'y', kind: 'password', value: 'correct horse battery staple' })];
  const work = (t: string) => { const b = NM.joinBudget(); NM.encodedWindows(t.split('\n'), b); return b; };
  it('10 KB and 100 KB of "QUJD " do the same bounded number of joins', () => {
    for (const reps of [2000, 20_000]) { const b = work('QUJD '.repeat(reps)); expect(b.over).toBe(true); expect(b.joins).toBeLessThan(5_000); }
  });
  it('past the bound: held for every item, in the matcher, across pieces, in Guard and on the way out', () => {
    const t = 'QUJD '.repeat(2000);
    expect(NM.findChest(t, n).map(h => [h.item, h.how])).toEqual([['z', NM.JOINS_OVER], ['y', NM.JOINS_OVER]]);
    const pieces = Array.from({ length: 400 }, () => 'QUJD QUJD');
    expect(NM.crossingHits(pieces, n).every(x => x.length === 2)).toBe(true);
    expect(NEW.screenText(t, n).text).not.toContain('QUJD');
    expect(NEW.outgoingHits({ body: t }, n).items.length).toBe(2);
  });
  it('below the bound: ordinary text, a hex dump, a PEM-style block and wrapped text are read in full and hold nothing', () => {
    const r = generator(5);
    const bin = Buffer.from(Array.from({ length: 6000 }, () => r(256))).toString('base64').match(/.{1,64}/g)!.join('\n');
    const prose = 'The garden club meets on Sunday and the minutes are kept by Sam. '.repeat(200);
    const hex = Array.from({ length: 2000 }, () => r(256).toString(16).padStart(2, '0')).join(' ');
    const mime = Buffer.from('The garden club meets on Sunday.'.repeat(20)).toString('base64').match(/.{1,76}/g)!.join('\n');
    for (const t of [bin, prose, hex, mime]) { expect(work(t).over, t.slice(0, 30)).toBe(false); expect(NM.findChest(t, n)).toEqual([]); }
  });
});
