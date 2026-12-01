// EX-F1 (2026-11-28, export coverage audit): an Iron Chest value split across a line break leaked its tail. "Locker one ZX-9981-QQ-"
// then "4417 continues on the next line.": the first line held 8 characters of the value (the piece rule) and was held back, the second was
// checked on its own, held nothing, and reached the shareable and device exports with the last 4 characters of the value. Now a value that
// runs from one sentence or line into the next holds every piece it touches, whatever the length of the part in each, in the vault (export,
// get_context, search, fetch and ask read the same spans) and in Shrugbit Guard. Made-up values only; CI=1; a temporary vault.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { crossingHits, needleFor } from '../src/chest/match.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SILOS, SUBS } from '../src/context/silo.js';
import { composeExport } from '../src/sentinel/policy.js';
import { screenText } from '../src/guard/guard-checks.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-split-')), 'vault');

const ITEMS = [
  { label: 'Locker', kind: 'id' as const, value: 'ZX-9981-QQ-4417' },
  { label: 'Account', kind: 'id' as const, value: '987-65-4320' },
  { label: 'Recovery', kind: 'id' as const, value: 'W4TJ-8KXN-Q3FB-6MZD' },
  { label: 'Card words', kind: 'password' as const, value: 'correct horse battery staple' },
];

/** Every note here is a chest value split somewhere, plus the words around it: every span of each must be held. */
const SPLIT = {
  // The two shapes the audit found leaking (4 and 7 characters).
  tail4: 'Locker one ZX-9981-QQ-\n4417 continues on the next line.',
  tail7: 'first half ZX-9981-\nQQ-4417 second half',
  // The other five shapes of the audit's probe (split.mts).
  ssn: 'Account prefix 987-65-\n4320 continues on the next line.',
  part1: 'Locker part one ZX-9981-\nQQ-4417 continues on the next line.',
  dash: 'Locker two ZX-9981\n-QQ-4417 continues on the next line.',
  code: 'Recovery W4TJ-8KXN-\nQ3FB-6MZD continues on the next line.',
  para: 'Recovery W4TJ-8KXN\n\nQ3FB-6MZD continues next paragraph.',
  twoBlank: 'Recovery W4TJ-8KXN\n\n\nQ3FB-6MZD after two blank lines.',
  // Across a blank line, a list bullet, a numbered item and a heading.
  blank: 'Locker one ZX-9981-QQ-\n\n4417 after a blank line.',
  bullet: '- ZX-9981-QQ-\n- 4417 is the rest of it.',
  numbered: '1. ZX-9981-QQ-\n2. 4417 is the rest of it.',
  heading: '# Locker ZX-9981-QQ-\n4417 sits under the heading.',
  intoHeading: 'Locker one ZX-9981-QQ-\n## 4417 rest in a heading',
  // Across a sentence break inside one line.
  sentence: 'The locker is ZX-9981-QQ. 4417 is what follows it.',
  // A password whose first part holds enough of it (half), its last word on the next line.
  password: 'Written on the card: correct horse battery\nstaple, then the date.',
};
const FRAGMENTS = ['4417', 'QQ-4417', '4320', 'Q3FB', '6MZD', 'staple', 'continues', 'second half', 'rest of it', 'under the heading', 'rest in a heading', 'what follows'];
const CONTROL_ORDINARY = 'The weekly review moved to Tuesday morning.';
const CONTROL_NOTE = `Locker ZX-9981-QQ-4417 is in the hall.\n${CONTROL_ORDINARY}`;
const CONTROL_SPLIT_THEN_ORDINARY = 'Locker one ZX-9981-QQ-\n4417 continues on the next line.\nThe garden club meets on the first Sunday.';

let G: Grant;
beforeAll(() => {
  addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'split lines passphrase long enough' });
  for (const it of ITEMS) addChestItem(it, root);
  for (const t of [...Object.values(SPLIT), CONTROL_NOTE, CONTROL_SPLIT_THEN_ORDINARY]) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  // Every pending line is put in "other" by the person, so no sorter or detector decides what is shared here: only the chest rule.
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.state === 'pending') recordUser(root, a.file.id, s.key, { silo: 'other', sub: SUBS['other'][0] });
  G = createGrant({ vendor: 'Split reader', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], days: null }, root).grant;
});

const noteOf = (body: string) => analyzeVault(root).find(a => a.file.body === body)!;

describe('a chest value split across lines or sentences holds every piece it touches', () => {
  for (const [name, body] of Object.entries(SPLIT)) {
    it(`${name}: every span comes back secret`, () => {
      const a = noteOf(body);
      expect(a, name).toBeTruthy();
      expect(a.spans.length).toBeGreaterThan(0);
      expect(a.spans.map(s => `${s.state}: ${s.text}`).filter(x => !x.startsWith('secret'))).toEqual([]);
    });
  }
  it('the two notes the audit found: every span secret (the refuting test)', () => {
    for (const body of [SPLIT.tail4, SPLIT.tail7]) expect(noteOf(body).spans.every(s => s.state === 'secret')).toBe(true);
  });
  it('control: the ordinary line after a whole value, and after a split one, is still shared', () => {
    expect(noteOf(CONTROL_NOTE).spans.find(s => s.text === CONTROL_ORDINARY)!.state).toBe('shareable');
    expect(noteOf(CONTROL_SPLIT_THEN_ORDINARY).spans.find(s => s.text.startsWith('The garden club'))!.state).toBe('shareable');
  });
});

describe('what leaves', () => {
  for (const preset of ['shareable', 'device'] as const) {
    it(`composeExport ${preset}: no piece of a split value, the ordinary lines still there`, () => {
      const md = composeExport(analyzeVault(root), preset, { maxTokens: 50000, audience: 'p', closed: [] }).markdown;
      expect(md).not.toContain('4417');
      expect(md).not.toContain('QQ-4417');
      expect(FRAGMENTS.filter(x => md.includes(x))).toEqual([]);
      expect(md).toContain(CONTROL_ORDINARY);
      expect(md).toContain('The garden club meets on the first Sunday.');
    });
  }
  it('get_context: no piece of a split value, the ordinary lines still there', async () => {
    resetRateLimits();
    const r = (await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 50000 } } }, { root, grant: loadGrants(root).find(g => g.id === G.id)!, surface: 'mcp-stdio' }) as { result?: any }).result;
    expect(r.isError).toBeFalsy();
    const text = r.content[0].text as string;
    expect(FRAGMENTS.filter(x => text.includes(x))).toEqual([]);
    expect(text).toContain(CONTROL_ORDINARY);
  });
});

describe('Shrugbit Guard reads a split value the same way', () => {
  const needles = ITEMS.map((it, i) => needleFor({ id: `c${i}`, kind: it.kind, value: it.value }));
  for (const [name, body] of Object.entries(SPLIT)) {
    it(`${name}: nothing of the value is left in the screened text`, () => {
      const out = screenText(body, needles).text;
      expect(FRAGMENTS.filter(x => out.includes(x))).toEqual([]);
    });
  }
  it('control: an unrelated next line still goes', () => {
    expect(screenText(CONTROL_NOTE, needles).text).toContain(CONTROL_ORDINARY);
  });
});

describe('crossingHits on its own', () => {
  const n = [needleFor({ id: 'z', kind: 'id', value: 'ZX-9981-QQ-4417' })];
  it('marks both pieces a value runs across, at any length of the second part', () => {
    expect(crossingHits(['Locker one ZX-9981-QQ-441', '7 rest'], n)).toEqual([['z'], ['z']]);
    expect(crossingHits(['Locker one ZX-9981-QQ-', '4417 rest'], n)).toEqual([['z'], ['z']]);
  });
  it('a value inside one piece marks nothing (the piece is held by findChest already) and never marks an unrelated neighbour', () => {
    expect(crossingHits(['Locker ZX-9981-QQ-4417 here.', '4417 is a room number.'], n)).toEqual([[], []]);
    expect(crossingHits(['Nothing here.', 'Nor here.'], n)).toEqual([[], []]);
  });
});
