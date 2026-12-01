// Secrecy said in words (2026-11-26): a sentence that says only a few people know something, that nobody else knows, that
// someone must not be told, or that asks for it to be kept secret, is held for the person's OK, and in a short note so is
// every sentence of the note (src/sentinel/secrecy.ts, used by src/sentinel/analyze.ts). Before, with the sentence filed in an
// everyday area, it reached every app that had that area. Stricter only. Every example here is made up for this test.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { closedAreas } from '../src/context/closed.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { composeExport } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { headingCue, secrecyCue } from '../src/sentinel/secrecy.js';

const CUED = [
  'Only my brother knows about the loan from the credit union.',
  'Only Teodora and I know the shop is closing in March.',
  'Nobody else knows yet.',
  'No one knows about it but Kofi.',
  "Don't tell anyone about the interview at the port authority.",
  'Do not tell Grandad until after the harvest.',
  'Please keep this secret until Friday.',
  'Keep it a secret from the neighbours.',
  'Between you and me, the contract will not be renewed.',
  'This stays between us.',
  "It's a surprise party for Lindiwe, don't say a word.",
  "Don't let Marguerite know I booked the tickets.",
];
const ORDINARY = [
  'Only the bakery on Cole Street sells rye on Sundays.',
  'Only if the verifier knows the key can it check the proof.',
  'Nobody knows the answer to the riddle in chapter four.',
  'Tell me what you think of the draft.',
  "Don't tell me the ending of the film!",
  'What a surprise to see snow in April.',
  'The surprise was the price of the ferry.',
  'Keep it simple and keep the receipts.',
  'The distance between us and the coast is 40 km.',
  'Only 12 seats were left on the bus.',
  'Please keep it private is the label on the button.',
];

describe('the cue', () => {
  it('finds every made-up secrecy sentence', () => {
    expect(CUED.filter(t => !secrecyCue(t))).toEqual([]);
  });
  it('leaves the made-up look-alikes alone', () => {
    expect(ORDINARY.filter(t => secrecyCue(t))).toEqual([]);
  });
  it('holds "only God knows" like any other secret, and leaves questions of fact alone', () => {
    const held = ['Only God knows.', 'Only God knows!', 'Only God knows why.', 'Only Heaven knows how the cat got in.', 'Only Goodness knows what the weather will do.', 'Only God knows'];
    expect(held.filter(t => !secrecyCue(t))).toEqual([]);
    const ordinary = ['Nobody knows why.', 'Who knows?', 'No one knows how it started.', 'God knows why.', 'Goodness knows what happened.'];
    expect(ordinary.filter(t => secrecyCue(t))).toEqual([]);
  });
  it('still holds real secrets that name God or ask why', () => {
    const real = [
      'Only God and my sister know.', 'Only my sister and God know.', 'Only God, my sister and I know.', 'Only God and Teodora know why.', 'Only you and I know.',
      'Only God knows about the baby.', 'Only God knows that I left.', 'Only God knows what I did with the money.', 'Only God knows why we moved.',
      'Only God knows, and my sister.', 'Only my brother knows why.', 'Only God knows why, but only my sister knows where.', 'Nobody knows about it.', 'Nobody else knows yet.',
    ];
    expect(real.filter(t => !secrecyCue(t))).toEqual([]);
  });
  it('reads a heading without its marks', () => {
    for (const t of ['## Between us, the move', '### Nobody knows ###', "# **Don't tell Mum**", '## Only my sister knows']) expect(headingCue(t), t).toBeTruthy();
    for (const t of ['## Between us and the coast', '# Nobody knows the logarithm']) expect(headingCue(t), t).toBeNull();
    expect(headingCue('## Only God knows why')).toBeTruthy();
  });
  it('reads 100,000 characters of hostile text in linear time', () => {
    const big = (u: string, n: number) => u.repeat(Math.ceil(n / u.length)).slice(0, n);
    for (const u of ['only God knows why ', 'Only Ab, ', 'only my a and my b ', 'only God knows ', '# ', '*', 'only my ', 'Only Ab ', 'nobody else ', "don't tell ", 'keep this ', 'between ', 'surprise for ', ' ', 'a', 'Only ']) {
      const t0 = performance.now(); secrecyCue(big(u, 25_000)); const a = performance.now() - t0;
      const t1 = performance.now(); secrecyCue(big(u, 100_000)); const b = performance.now() - t1;
      expect(b, u).toBeLessThan(Math.max(200, 10 * a));
      const t2 = performance.now(); headingCue(`## ${big(u, 100_000)}x`); expect(performance.now() - t2, u).toBeLessThan(Math.max(400, 20 * a));
    }
  });
});

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('through the sorter, a connected app and the export', () => {
  // A short note: the cue holds the whole note. A long note: only the cued sentence.
  const SHORT = 'The clinic called about the second scan. Only my sister knows.';
  const KEPT_LINE = 'The clinic called about the second scan.';
  const LONG = [
    'We met the architect on Monday and went through the plans.', 'The kitchen moves to the north side.', 'The stairs stay where they are.',
    'The budget for the windows went up again.', 'Don\'t tell anyone the house is going on the market.', 'The roof is fine for another ten years.',
    'The garden wall needs repointing.', 'We chose the green tiles for the bathroom.', 'The builder starts in May.',
  ].join(' ');
  const OK = 'The corner bakery on Wexley Road opens at seven.';
  let root = ''; let G: Grant;
  beforeAll(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-secrecy-'));
    made.push(dir);
    root = path.join(dir, 'vault');
    for (const t of [SHORT, LONG, OK, ...CUED, ...ORDINARY]) addItem({ kind: 'note', text: t, share: 'personal' }, root);
    // The worst case: the person (or the sorter) files every sentence as an everyday one.
    for (const a of analyzeVault(root)) for (const s of a.spans) if (s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: 'other', sub: 'misc' });
    const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS] }, root).grant;
    G = loadGrants(root).find(x => x.id === g.id)! as Grant;
  });

  it('a cued sentence waits for the person; in a short note the other sentence waits too; in a long note only the cued one', () => {
    const spans = analyzeVault(root).flatMap(a => a.spans).filter(s => s.unit !== 'heading');
    const st = (t: string) => spans.filter(s => s.text === t).map(s => s.state);
    for (const t of CUED) expect(spans.filter(s => t.includes(s.text) || s.text.includes(t)).map(s => s.state), t).not.toContain('shareable');
    expect(st(KEPT_LINE)).toEqual(['pending']);
    expect(st('Don\'t tell anyone the house is going on the market.')).toEqual(['pending']);
    expect(st('The builder starts in May.')).toEqual(['shareable']);
    for (const t of [OK, ...ORDINARY]) expect(st(t), t).toEqual(['shareable']);
  });

  it('nothing held reaches an app (get_context, fetch) or the export; the ordinary lines do', async () => {
    const call = (name: string, args: Record<string, unknown>) => { resetRateLimits(); return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: G, surface: 'mcp-stdio' }).then(r => JSON.stringify(r)); };
    const ctx = await call('get_context', { max_tokens: 50_000 });
    const listing = await call('search', { query: '' });
    const ids = [...listing.matchAll(/"id\\?":\\?"([^"\\]+)/g)].map(m => m[1]);
    const fetched = (await Promise.all(ids.map(id => call('fetch', { id })))).join('\n');
    const { markdown } = composeExport(analyzeVault(root), 'shareable', { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) });
    const needles = [KEPT_LINE, 'second scan', 'going on the market', ...CUED.map(t => t.split(/\s+/).slice(0, 4).join(' ').replace(/[\\"]/g, ''))];
    for (const [where, text] of [['get_context', ctx], ['fetch', fetched], ['export', markdown]] as const) {
      expect(needles.filter(n => text.includes(n)), where).toEqual([]);
      expect(text, where).toContain(OK);
      expect(text, where).toContain('The builder starts in May.');
    }
  });
});

describe('a cue in a heading or a title', () => {
  const SECTIONS = [
    '# Week notes', 'The library opens late on Thursdays.',
    "## Don't tell Priyanka", 'The venue is booked for June.', '### Money', 'The deposit was four hundred.', '- The caterer is paid.',
    '## Errands', 'The ferry timetable changed.', 'The market moved to Saturdays.', 'The bike shop is on Alder Row.', 'The pool closes in August.',
    'Nobody else knows', '---', 'The adoption papers arrived.',
  ].join('\n');
  const TITLED = ['The scan is booked.', 'The ward is on the third floor.', ...Array.from({ length: 8 }, (_, i) => `Filler line number ${i + 1} about the allotment.`)].join('\n');
  // A heading takes the area most of its section is in; a line held by the cue must still count, or the heading loosens.
  const CLINIC = ['## Clinic visit', 'The bus stop moved.', "Don't tell anyone about the biopsy.", 'The biopsy is on Tuesday.',
    '## Other', ...Array.from({ length: 8 }, (_, i) => `Spare line number ${i + 1} about the shed.`)].join('\n');
  let root = '';
  beforeAll(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-secrecy-head-'));
    made.push(dir);
    root = path.join(dir, 'vault');
    addItem({ kind: 'note', title: 'Week notes', text: SECTIONS, share: 'personal' }, root);
    addItem({ kind: 'note', title: 'Between us, the ward', text: TITLED, share: 'personal' }, root);
    addItem({ kind: 'note', title: 'Spring list', text: CLINIC, share: 'personal' }, root);
    for (const a of analyzeVault(root)) for (const s of a.spans) {
      if (s.unit !== 'heading') recordUser(root, a.file.id, s.key, /biopsy/.test(s.text) ? { silo: 'health', sub: 'medication' } : { silo: 'other', sub: 'misc' });
    }
  });
  const state = (t: string) => analyzeVault(root).flatMap(a => a.spans).filter(s => s.text.includes(t)).map(s => s.state);

  it('holds the section under the heading, to the next heading of the same or a higher level', () => {
    for (const t of ["Don't tell Priyanka", 'venue is booked', '## Money', 'deposit was', 'caterer is paid', 'adoption papers']) expect(state(t), t).toEqual(['pending']);
    for (const t of ['library opens', 'ferry timetable', 'pool closes']) expect(state(t), t).toEqual(['shareable']);
  });
  it('holds every line of a note whose title says it', () => {
    for (const t of ['The scan is booked.', 'third floor', 'Filler line number 8']) expect(state(t), t).toEqual(['pending']);
  });
  it('reads a title taken from a long first heading as that heading only', () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-secrecy-long-'));
    made.push(other);
    const v = path.join(other, 'vault');
    const text = [`## Don't tell anyone about the very long plan for the garden shed, the fence and the gate ${'and so on '.repeat(3)}`, 'The shed is ordered.', '## Public', ...Array.from({ length: 8 }, (_, i) => `Open line number ${i + 1} about the pond.`)].join('\n');
    addItem({ kind: 'note', text, share: 'personal' }, v);
    const spans = analyzeVault(v).flatMap(a => a.spans);
    expect(spans.find(s => s.text === 'The shed is ordered.')!.why).toContain('the heading above says');
    expect(spans.find(s => s.text === 'Open line number 8 about the pond.')!.why).not.toContain('waits for your OK before');
  });
  it('keeps the area a heading takes from its section when the cue holds a line of it', () => {
    const h = analyzeVault(root).flatMap(a => a.spans).find(s => s.text === '## Clinic visit')!;
    expect(h.silo).toBe('health');
  });
  it('sends none of the held text to an app or the export', async () => {
    const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['other'] }, root).grant;
    const grant = loadGrants(root).find(x => x.id === g.id)! as Grant;
    const call = (name: string, args: Record<string, unknown>) => { resetRateLimits(); return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant, surface: 'mcp-stdio' }).then(r => JSON.stringify(r)); };
    const ctx = await call('get_context', { max_tokens: 50_000 });
    const listing = await call('search', { query: '' });
    const ids = [...listing.matchAll(/"id\\?":\\?"([^"\\]+)/g)].map(m => m[1]);
    const fetched = (await Promise.all(ids.map(id => call('fetch', { id })))).join('\n');
    const { markdown } = composeExport(analyzeVault(root), 'shareable', { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) });
    for (const [where, text] of [['get_context', ctx], ['search', listing], ['fetch', fetched], ['export', markdown]] as const) {
      expect(['Priyanka', 'venue is booked', 'deposit was', 'caterer', 'adoption', 'scan is booked', 'third floor', 'Between us', 'biopsy'].filter(n => text.includes(n)), where).toEqual([]);
    }
    expect(ctx).toContain('ferry timetable');
    expect(ctx).not.toContain('Clinic visit');
  });
});
