// Audit 2026-11-19: TRP-3 (a line with no letters or digits read "waiting for the local AI" for ever), TRP-5 (a typed profile line
// about sending money every month passed the Profile checks with no warning), TRP-6 (a money sentence hard-wrapped by an email
// client was not locked as Money). Made-up data only; the stand-in model server answers locally.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { viewFor } from '../src/sentinel/policy.js';
import { recordModel } from '../src/sentinel/state.js';
import { needsModel, sweep } from '../src/sentinel/sweep.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { moneyMovement, wrapsInto } from '../src/context/silo.js';
import { segment } from '../src/sentinel/segment.js';
import { compileProfile } from '../src/profile/compile.js';
import { cleanVerdict, sensitiveTopic } from '../src/profile/clean.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-trp356-${tag}-`)); made.push(d); return d; };
const analysisOf = (root: string, id: string) => analyzeVault(root).find(a => a.file.id === id)!;
const spansOf = (root: string, id: string) => analysisOf(root, id).spans;
const spanWith = (root: string, id: string, frag: string) => spansOf(root, id).find(s => s.text.includes(frag))!;
const everyday = (root: string) => createGrant({ vendor: 'Everyday app', kinds: [...KINDS], shares: ['personal'] }, root).grant;

let fake: FakeOllama;
beforeAll(async () => { fake = await startFakeOllama(['granite4:tiny-h']); });
afterAll(async () => { await fake.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('TRP-3: a line with nothing to sort says so, and does not wait for the AI', () => {
  it('after a sweep, no line is left "waiting for the local AI" that no sweep will pick up; the lines with no words are left out and say why', async () => {
    const root = tmp('nowords');
    const n = addItem({ kind: 'note', text: 'I love long walks by the river.\n⭐⭐⭐⭐⭐\n— — —\n\u{1F64F}\u{1F64F}\u{1F64F}\n\u{1F382}\u{1F388}\n* * * * *', share: 'personal' }, root);
    await sweep(root, { ep: { url: fake.url, local: true, remoteAllowed: false }, embed: false, batch: 8 });
    const spans = spansOf(root, n.id);
    expect(spans.filter(s => s.state === 'pending' && !needsModel(s)).map(s => s.text), 'pending for ever').toEqual([]);
    const empty = spans.filter(s => !/[\p{L}\p{N}]/u.test(s.text));
    expect(empty.length, 'control: the note has lines with no words').toBeGreaterThan(0);
    expect(empty.filter(s => /no words/.test(s.why)).length, 'the lines that read "waiting for the local AI" now say why they are left out').toBeGreaterThan(0);
    for (const s of empty) {
      expect(s.state, s.text).toBe('dropped');
      // Some (a rule line) were already left out by the noise rules with their own reason; the rest now say "no words".
      expect(s.why, s.text).toMatch(/no words|no lasting information/);
      expect(s.why).not.toMatch(/waiting for the local AI/);
    }
    expect(spanWith(root, n.id, 'river').state, 'control: the line with words is sorted').toBe('shareable');
    expect(viewFor(everyday(root), analysisOf(root, n.id)).delivered.map(x => x.text).join('\n'), 'nothing with no words is shared').not.toMatch(/⭐|—|\*/u);
  });

  it('before any sweep, a line with words still says it waits for the AI (control), and a line with digits is not "no words"', () => {
    const root = tmp('control');
    const n = addItem({ kind: 'note', text: 'Plant the tulips.\n2026\n⭐⭐', share: 'personal' }, root);
    expect(spanWith(root, n.id, 'tulips').why).toMatch(/waiting for the local AI/);
    expect(spanWith(root, n.id, '2026').why).toMatch(/waiting for the local AI/);
    expect(spanWith(root, n.id, '⭐').state).toBe('dropped');
  });
});

describe('TRP-5: a profile line about money moving every month is held', () => {
  const LINES = [
    'I send 600 dollars every month by Wise to Recife.',
    'I send my mother 300 euros every month.',
    'Every week I transfer 50 pounds to my sister by Remitly.',
  ];
  for (const line of LINES) {
    it(`"${line}" names a sensitive topic and is held before the model reads it`, async () => {
      expect(sensitiveTopic(line)).toBe(true);
      expect(cleanVerdict(line)).not.toBeNull();
      const root = tmp('profile');
      fake.received.length = 0;
      const out = await compileProfile(`I prefer British spelling.\n${line}`, root, { model: 'granite4:tiny-h', ep: { url: fake.url, local: true, remoteAllowed: false } });
      expect(out.draft.held.some(h => h.text === line), 'listed as left out').toBe(true);
      expect(Object.values(out.files).join('\n')).not.toContain(line.slice(0, 20));
      expect(fake.received.join('\n'), 'the model never read it').not.toContain(line.slice(0, 20));
      expect(Object.values(out.files).join('\n'), 'control: the plain line is kept').toMatch(/British spelling/);
    });
  }

  it('a plain line with a number and no money moving is not held for money (control)', () => {
    expect(moneyMovement('I prefer answers under 300 words.')).toEqual([]);
    expect(sensitiveTopic('I prefer answers under 300 words.')).toBe(false);
  });
});

describe('TRP-6: a money sentence wrapped across two lines is locked as Money', () => {
  const ONE = 'The extra shifts mean the money I send home each month by Wise to my brother in Recife is 300 dollars now, and he says thanks.';
  const WRAPPED = 'The extra shifts mean the money I send home each month by Wise\nto my brother in Recife is 300 dollars now, and he says thanks.';

  it('the rule finds the wrapped sentence, over the same range as the note\'s own sentence', () => {
    expect(moneyMovement(ONE).length, 'control: one line').toBe(1);
    const hits = moneyMovement(`Notes\n${WRAPPED}`);
    expect(hits.length).toBe(1);
    expect(`Notes\n${WRAPPED}`.slice(hits[0].start, hits[0].end)).toContain('Wise\nto my brother');
  });

  it('wrapped at 62 columns, the sentence is Money even when the model says Family, and an everyday app gets neither half', () => {
    const root = tmp('wrapped');
    const n = addItem({ kind: 'note', text: `Notes\n${WRAPPED}`, share: 'personal' }, root);
    expect(spansOf(root, n.id).filter(x => /Wise|Recife/.test(x.text)), 'the note reads it as one sentence').toHaveLength(1);
    recordModel(root, n.id, spansOf(root, n.id).map(x => ({ key: x.key, silo: 'family' as const, sub: 'relatives', flag: 'ok' as const, margin: 0.5 })), { model: 'embed:test', prompt: 'embed-v1' });
    expect(spanWith(root, n.id, 'Recife').silo).toBe('money');
    expect(viewFor(everyday(root), analysisOf(root, n.id)).delivered.map(x => x.text).join('\n')).not.toMatch(/Wise|Recife|300 dollars/);
  });

  it('a blank line still ends a sentence: an amount in one paragraph and "Wise" in the next are not joined (control)', () => {
    expect(moneyMovement('The bike cost 300 dollars\n\nWise words from my brother today')).toEqual([]);
  });

  it('guard: the money rule\'s copy of the wrap rule (silo.ts wrapsInto) joins two lines exactly when the note\'s splitter does', () => {
    const firsts = [
      'The extra shifts mean the money I send home each month by Wise',
      'The extra shifts mean the money I send home each month by Wise.',
      'The extra shifts mean the money I send home each month by Wise:',
      'The extra shifts mean the money I send home each month by Wise)',
      'Short line by Wise',
      'Fifty-nine characters exactly in this line, then one more',
      'Sixty characters exactly in this line here, then two more x',
      'The extra shifts mean the money I send home each month by Wise   ',
      '- a list item that is long enough to be wrapped by an email client',
      '# A heading that is long enough to be wrapped by an email client ok',
      '| a table row that is long enough to be wrapped by an email client',
      '\u{1F4B8} Sent 250 pounds to my sister by Wise before the shift \u{1F64F}',
      'Ünïcödé line that is long enough to be wrapped by an email client ok',
    ];
    const seconds = ['to my brother is 300 dollars now.', 'To my brother is 300 dollars now.', '  to my brother, indented.', '- to a list item', '# to a heading', '| to | a row |', '```', '\u00e9t\u00e9 \u00e0 Recife.', '300 dollars now.', ''];
    let pairs = 0;
    for (const a of firsts) for (const b of seconds) {
      if (!b) continue;
      const body = `${a}\n${b}`;
      const joined = segment(body).some(p => p.start < a.length && p.end > a.length + 1);
      expect(wrapsInto(a, b), JSON.stringify([a, b])).toBe(joined);
      pairs++;
    }
    expect(pairs).toBe(firsts.length * (seconds.length - 1));
    expect(wrapsInto(firsts[0], seconds[0]), 'control: the wrapped pair joins').toBe(true);
  });

  it('Windows line ends (CRLF) wrap the same way, over the same range', () => {
    const crlf = WRAPPED.replace('\n', '\r\n');
    const hits = moneyMovement(crlf);
    expect(hits.length).toBe(1);
    expect(crlf.slice(hits[0].start, hits[0].end)).toContain('Wise\r\nto my brother');
  });

  it('only a wrapped line is joined, as the note splits it: a short line, or a line followed by one in capitals, still ends the sentence (no over-lock)', () => {
    // A money line with no full stop, then an everyday line: the note reads two sentences, and only the first is Money.
    const nurse = '\u{1F4B8} Sent 250 pounds to my sister by Wise before the shift \u{1F64F}\nThe break room fridge has 3 yoghurts and a lonely apple.';
    const hits = moneyMovement(nurse);
    expect(hits.length).toBe(1);
    expect(nurse.slice(hits[0].start, hits[0].end)).not.toContain('fridge');
    const root = tmp('nurse');
    const n = addItem({ kind: 'note', text: nurse, share: 'personal' }, root);
    recordModel(root, n.id, spansOf(root, n.id).map(x => ({ key: x.key, silo: 'work' as const, sub: 'role', flag: 'ok' as const, margin: 0.5 })), { model: 'embed:test', prompt: 'embed-v1' });
    expect(spanWith(root, n.id, 'Wise').silo).toBe('money');
    expect(spanWith(root, n.id, 'fridge').silo, 'the everyday line beside it is not locked').toBe('work');
    // A short first line (under 60 characters) is its own line for the splitter, so for the money rule too.
    expect(moneyMovement('I send home each month by Wise\nto my brother 300 dollars')).toEqual([]);
  });
});
