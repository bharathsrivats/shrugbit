// 
// P1-A: a safe or locker combination written with dashes ("73-91-04"), dots or spaces was read as an ordinary line; the owner filed it under
// Family and an app read it in get_context and search. Spelled out it was already a secret. Now any combination or code word with a
// dashed, dotted, spaced or comma-separated number group is a secret like the spelled form.
// P1-B: an Iron Chest ID kept in two halves inside one sentence ("First QQ1234 and later 567X same note.") was filed under Work by the owner
// and delivered. Now the parts of a letters-and-digits ID that all appear in one line, in order, with a few words between, hold that
// line, as the within-note number rule (F4) already did for numbers of eight digits or more.
// Heading follow-on (latent): a "## Weekend plans" heading no longer resets the follow-on rule; a short or pointing-back sentence under it
// still takes the locked areas of the paragraphs before it.
// Simulated values only; CI=1; a temporary vault; no Keychain.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { ChestBlocked, addChestItem, guardEgress } from '../src/chest/chest.js';
import { findChest, needleFor, splitHits } from '../src/chest/match.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { composeExport } from '../src/sentinel/policy.js';
import { closedAreas } from '../src/context/closed.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { SILOS, type Silo } from '../src/context/silo.js';
import { credentialShapes } from '../src/context/credential-shapes.js';
import { screenText } from '../src/guard/guard-checks.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fixp1-')), 'vault');

// P1-A: the three reproduced formats, then the rest of the class (each cue word, dots, spaces, commas, the number first).
const COMBOS: Array<[string, string]> = [
  ['The safe combination is 73-91-04.', '73-91-04'],
  ['Combination: 12-34-56 for the locker.', '12-34-56'],
  ['Locker combo 12.34.56 on the second floor.', '12.34.56'],
  ['Gym locker combination 18 27 36, do not forget it.', '18 27 36'],
  ['The padlock code is 4-7-1-9.', '4-7-1-9'],
  ['Bike lock combo: 0-4-8-2', '0-4-8-2'],
  ['Gate code 24-68 then press the bell.', '24-68'],
  ['Alarm code is 19.84 for the shed.', '19.84'],
  ['Door code 3 1 4 1 at the side entrance.', '3 1 4 1'],
  ['Keypad code: 55-21-09.', '55-21-09'],
  ['Lock combination R32-L11-R9 on the cabinet.', 'R32-L11-R9'],
  ['Safe combination 32, 11, 9 turn left first.', '32, 11, 9'],
  ['73-91-04 is the safe combination.', '73-91-04'],
  ['The combination is 739104.', '739104'],
];
// Must stay as they are: times, dates, scores, phones, versions and ranges with no combination or code word.
const PLAIN = [
  'The match ended 3-1 and we went for pizza.',
  'Dinner is at 19.30 on Friday at the cafe.',
  'Her birthday is 12-04-1990 and the party is on 14.05.',
  'Call the plumber on 415 555 0142 about the leak.',
  'We upgraded the laptop to version 1.2.3 last night.',
  'Pages 12-34 of the novel were the best part.',
  'The final score was 21 18 21 in three games.',
  'Train leaves platform 4 at 08:15 and arrives 10.45.',
  'This is a winning combination of herbs and spices.',
  'The door was painted on 2026-03-14 by the landlord.',
];

// P1-B: Iron Chest items and the ways one value sits in parts in one line.
const ITEMS = [
  { label: 'Passport', kind: 'id' as const, value: 'QQ1234567X' },
  { label: 'Licence', kind: 'id' as const, value: 'ZX-9981-QQ-4417' },
];
const HALF_LINES: Array<[string, string[]]> = [
  ['First QQ1234 and later 567X same note.', ['QQ1234', '567X']],
  ['Passport begins QQ12, then 34567 and it ends with X.', ['QQ12', '34567']],
  ['Licence ZX-9981 is half, the rest QQ-4417 is in the drawer.', ['ZX-9981', 'QQ-4417']],
];
// Must stay shared: parts that do not join to an item, out of order, or too far apart.
const NOT_HALVES = [
  'The ending 567X comes last but QQ1234 comes first.',
  'Room QQ12 is next to room 34568 and the lift X.',
  'Order ZX-9981 shipped; the other order QQ-4418 is late.',
  'QQ1234 one two three four five six seven eight 567X.',
];

const FILLER = 'The weekly review moved to Tuesday morning.';
let G: Grant;
beforeAll(() => {
  addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'fix p1 passphrase long enough here' });
  for (const it of ITEMS) addChestItem(it, root);
  for (const [t] of COMBOS) addItem({ kind: 'note', text: `${t}\n${FILLER}`, share: 'personal' }, root);
  for (const t of PLAIN) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  for (const [t] of HALF_LINES) addItem({ kind: 'note', text: `${t}\n${FILLER}`, share: 'personal' }, root);
  for (const t of NOT_HALVES) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  // The owner files every line that waits himself, as in the reviews: combinations under Family, the rest under Work.
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.state === 'pending') recordUser(root, a.file.id, s.key, /combin|combo|code/i.test(s.text) ? { silo: 'family', sub: 'relatives' } : { silo: 'work', sub: 'projects' });
  G = createGrant({ vendor: 'Fix P1 reader', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], days: null }, root).grant;
});

const spanOf = (frag: string) => analyzeVault(root).flatMap(a => a.spans).find(s => s.text.includes(frag))!;
const call = async (name: string, args: Record<string, unknown>) => {
  resetRateLimits();
  return (await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === G.id)!, surface: 'mcp-stdio' }) as { result?: any }).result;
};

describe('P1-A: a combination is a secret in any format, even filed by the owner', () => {
  for (const [line, value] of COMBOS) {
    it(`secret: ${line}`, () => {
      expect(credentialShapes(line).length, line).toBeGreaterThan(0);
      expect(spanOf(line).state, line).toBe('secret');
    });
  }
  it('get_context, search and export: no combination value reaches the app; the ordinary line does', async () => {
    const text = (await call('get_context', { max_tokens: 50000 })).content[0].text as string;
    expect(COMBOS.map(([, v]) => v).filter(v => text.includes(v))).toEqual([]);
    expect(text).toContain(FILLER);
    for (const q of ['combination', 'combo', 'safe', 'locker', 'code']) {
      const s = JSON.stringify(await call('search', { query: q }));
      expect(COMBOS.map(([, v]) => v).filter(v => s.includes(v)), q).toEqual([]);
    }
    for (const preset of ['device', 'shareable'] as const) {
      const md = composeExport(analyzeVault(root), preset, { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) }).markdown;
      expect(COMBOS.map(([, v]) => v).filter(v => md.includes(v)), preset).toEqual([]);
    }
  });
  it('negatives: a time, date, score, phone, version or range with no combination word is not a secret and is still delivered', async () => {
    for (const t of PLAIN) {
      expect(credentialShapes(t), t).toEqual([]);
      expect(spanOf(t).state, t).not.toBe('secret');
    }
    const text = (await call('get_context', { max_tokens: 50000 })).content[0].text as string;
    expect(PLAIN.filter(t => !text.includes(t))).toEqual([]);
  });
  it('bounded: hostile long inputs run in linear time', () => {
    const inputs = ['combination '.repeat(20_000), `safe combination${' '.repeat(100_000)}12-34`, `${'1-'.repeat(60_000)}combination`, `combination is ${'12 '.repeat(50_000)}`, `locker code${'-1'.repeat(60_000)}`];
    for (const t of inputs) credentialShapes(t); // warm
    for (const t of inputs) {
      const t0 = performance.now();
      credentialShapes(t);
      expect(performance.now() - t0, `${t.slice(0, 16)}... (${t.length} chars)`).toBeLessThan(1500);
    }
  });
});

describe('P1-B: an Iron Chest ID in parts inside one line is held, even filed by the owner', () => {
  for (const [line, parts] of HALF_LINES) {
    it(`held: ${line}`, () => {
      expect(spanOf(line).state, line).toBe('secret');
      expect(spanOf(FILLER).state).not.toBe('secret');
      expect(parts.length).toBeGreaterThan(0);
    });
  }
  it('get_context, search, fetch and export: no half reaches the app', async () => {
    const leaks = HALF_LINES.flatMap(([, p]) => p);
    const text = (await call('get_context', { max_tokens: 50000 })).content[0].text as string;
    expect(HALF_LINES.map(([l]) => l).filter(l => text.includes(l))).toEqual([]);
    expect(text).toContain(FILLER);
    for (const q of ['passport', 'licence', 'later', 'QQ1234', '567X']) {
      const s = await call('search', { query: q });
      expect(HALF_LINES.map(([l]) => l).filter(l => JSON.stringify(s).includes(l)), q).toEqual([]);
      for (const id of (s.structuredContent?.results ?? []).map((x: any) => x.id)) {
        const f = JSON.stringify(await call('fetch', { id }));
        expect(HALF_LINES.map(([l]) => l).filter(l => f.includes(l)), `${q} ${id}`).toEqual([]);
      }
    }
    for (const preset of ['device', 'shareable'] as const) {
      const md = composeExport(analyzeVault(root), preset, { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) }).markdown;
      expect(HALF_LINES.map(([l]) => l).filter(l => md.includes(l)), preset).toEqual([]);
    }
    expect(leaks.length).toBeGreaterThan(0);
  });
  it('the last check stops a reply that carries both halves in one line', () => {
    expect(() => guardEgress({ content: [{ type: 'text', text: HALF_LINES[0][0] }] }, 'test', root, [], { recordAs: () => {} })).toThrow(ChestBlocked);
    expect(() => guardEgress({ content: [{ type: 'text', text: NOT_HALVES[1] }] }, 'test', root, [], { recordAs: () => {} })).not.toThrow();
  });
  it('negatives: out of order, a part that does not join, or parts too far apart are not held by this rule', () => {
    const n = ITEMS.map((it, i) => needleFor({ id: `c${i}`, kind: it.kind, value: it.value }));
    for (const t of NOT_HALVES) expect(splitHits([t], n), t).toEqual([[]]);
    for (const t of NOT_HALVES) expect(spanOf(t).state, t).not.toBe('secret');
  });
  it('where an app writes the text (Guard, findChest), nothing changes: a right split and a wrong one read the same', () => {
    const n = ITEMS.map((it, i) => needleFor({ id: `c${i}`, kind: it.kind, value: it.value }));
    const right = 'Is it QQ1234 and then 567X?', wrong = 'Is it QQ1234 and then 567Y?';
    expect(findChest(right, n)).toEqual([]);
    expect(findChest(wrong, n)).toEqual([]);
    expect(screenText(right, n.map(({ pieces: _p, ...r }) => r)).text).toBe(right);
  });
  it('bounded: a hostile line of many parts runs in linear time', () => {
    const n = ITEMS.map((it, i) => needleFor({ id: `c${i}`, kind: it.kind, value: it.value }));
    const inputs = ['qq '.repeat(60_000), 'qq1234 '.repeat(30_000), 'qq 12 34 '.repeat(25_000), `${'zx 9981 qq '.repeat(20_000)}x`];
    for (const t of inputs) splitHits([t], n);
    for (const t of inputs) {
      const t0 = performance.now();
      splitHits([t], n);
      expect(performance.now() - t0, `${t.slice(0, 12)}... (${t.length} chars)`).toBeLessThan(1500);
    }
  });
});

describe('heading follow-on: a heading does not reset the follow-on rule (stricter only)', () => {
  const hroot = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fixp1h-')), 'vault');
  const BIOPSY = 'I had a biopsy of the lump in my left breast on Monday.';
  const analysisOf = (id: string) => analyzeVault(hroot).find(a => a.file.id === id)!;
  function note(text: string, sorted: Array<[string, Silo, string]>): string {
    const id = addItem({ kind: 'note', text, share: 'personal' }, hroot).id;
    const items = analysisOf(id).spans.flatMap(s => {
      const hit = sorted.find(([frag]) => s.text.includes(frag));
      return hit ? [{ key: s.key, silo: hit[1], sub: hit[2], flag: 'ok' as const, margin: 0.9 }] : [];
    });
    recordModel(hroot, id, items, { model: 'embed:test', prompt: 'embed-v1' });
    return id;
  }
  it('"It has spread to the lymph nodes." under "## Weekend plans" keeps Health', () => {
    const id = note(`# Clinic\n\n${BIOPSY}\n\n## Weekend plans\n\nIt has spread to the lymph nodes.`, [['biopsy', 'health', 'condition'], ['spread', 'other', 'misc']]);
    expect(analysisOf(id).spans.find(s => s.text.includes('spread'))!.silos).toContain('health');
  });
  it('a short line under the heading keeps Health too', () => {
    const id = note(`${BIOPSY}\n\n## Weekend plans\n\nI am scared.`, [['biopsy', 'health', 'condition'], ['scared', 'other', 'misc']]);
    expect(analysisOf(id).spans.find(s => s.text.includes('scared'))!.silos).toContain('health');
  });
  it('control: a longer sentence with its own everyday topic under the heading keeps its own area', () => {
    const id = note(`${BIOPSY}\n\n## Weekend plans\n\nWe booked the cinema in town for Friday night with Priya and her brother.`, [['biopsy', 'health', 'condition'], ['cinema', 'interests', 'media']]);
    expect(analysisOf(id).spans.find(s => s.text.includes('cinema'))!.silos).toEqual(['interests']);
  });
  it('a code block or a rule still starts afresh (unchanged)', () => {
    const id = note(`${BIOPSY}\n\n---\n\nAfterwards we drove out to the beach at Whitby with the dog.`, [['biopsy', 'health', 'condition'], ['beach', 'interests', 'hobbies']]);
    expect(analysisOf(id).spans.find(s => s.text.includes('beach'))!.silos).toEqual(['interests']);
  });
});
