// An Iron Chest account 4402981177 written as "Wire the refund to account 44029." and
// "The rest of the account is 81177." passed the line check and the last check, so an app given both lines (the person filed them under
// Work) read the whole value. Now a number item of eight digits or more, in parts with words between them, holds every line that carries a
// part, in the vault (get_context, search, fetch) and at the last check; Shrugbit Guard and an app's question read exactly as before.
// Sample values only; CI=1; a temporary vault; no Keychain.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { ChestBlocked, addChestItem, guardEgress, guardModelInput } from '../src/chest/chest.js';
import { crossingHits, findChest, needleFor, splitHits, withoutPieces } from '../src/chest/match.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SILOS } from '../src/context/silo.js';
import { screenText } from '../src/guard/guard-checks.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-f4-')), 'vault');
const ITEMS = [
  { label: 'Refund account', kind: 'account' as const, value: '4402981177' },
  { label: 'Savings', kind: 'account' as const, value: '550318826644' },
  { label: 'Card', kind: 'number' as const, value: '6011839027715543' },
];
const F4 = 'Wire the refund to account 44029.\nThe rest of the account is 81177.';
// The review's shapes, with the digit lines that must be held. Values 10, 12 and 16 digits.
const SHAPES: Record<string, { body: string; parts: string[] }> = {
  A_whole: { body: 'Wire the refund to account 4402981177.', parts: ['4402981177'] },
  B_adjacent: { body: 'Wire the refund to account 44029\n81177', parts: ['44029', '81177'] },
  C_punct: { body: 'Pay the plumber to account 44029.\n81177.', parts: ['44029', '81177'] },
  D_f4: { body: F4, parts: ['44029', '81177'] },
  E_words_after: { body: 'Account 44029 is the start.\n81177', parts: ['44029', '81177'] },
  F_short_line: { body: 'Account 44029\nthen\n81177', parts: ['44029', '81177'] },
  G_spaced: { body: 'Account 4 4 0 2 9 8 1 1 7 7', parts: ['4 4 0 2 9'] },
  H_spaced_two: { body: 'Account 4 4 0 2 9\n8 1 1 7 7', parts: ['4 4 0 2 9', '8 1 1 7 7'] },
  I_three_adjacent: { body: 'Account 440\n298\n1177', parts: ['440', '298', '1177'] },
  J_three_words: { body: 'Account starts 440.\nNext comes 298.\nIt ends 1177.', parts: ['440', '298', '1177'] },
  K_one_line_words: { body: 'Account 44029 and then 81177.', parts: ['44029'] },
  L_reversed: { body: 'The rest of the account is 81177.\nWire the refund to account 44029.', parts: ['81177', '44029'] },
  M_twelve: { body: 'Move savings from account 550318.\nThe rest of that account is 826644.', parts: ['550318', '826644'] },
  N_sixteen: { body: 'The card starts 60118390.\nThe card ends 27715543.', parts: ['60118390', '27715543'] },
  O_digit_words: { body: 'Account four four zero two nine.\nThe rest is eight one one seven seven.', parts: ['four four zero', 'eight one one'] },
  P_digit_words_adjacent: { body: 'Account four four zero two nine\neight one one seven seven', parts: ['four four zero', 'eight one one'] },
  Q_blank: { body: 'Account 44029\n\n81177', parts: ['44029', '81177'] },
  R_list: { body: '- 44029\n- 81177', parts: ['44029', '81177'] },
  // Beyond the review: four parts with words, digits reversed, and a 10-digit value in a sentence between other numbers.
  S_four_parts: { body: 'The card starts 6011.\nThen comes 8390.\nAfter that 2771.\nIt ends 5543.', parts: ['6011', '8390', '2771', '5543'] },
  T_reverse_digits: { body: 'Backwards it reads 77118.\nAnd then 92044.', parts: ['77118', '92044'] },
};
// Must stay shared: numbers near each other that do not join to any item.
const NEGATIVE = [
  'Invoice 44029 was paid on 2026-03-14.\nOrder 81178 ships on Friday.',
  'Call the office on 415 555 0142 about invoice 3321.',
  'Room 440 is next to room 298, and the lift is at 1178.',
  'The meeting moved from 09:30 to 11:15 on 2026-04-02.',
];

const FILLER = 'The weekly review moved to Tuesday morning.';
let G: Grant;
beforeAll(() => {
  addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'split words passphrase long enough' });
  for (const it of ITEMS) addChestItem(it, root);
  for (const s of Object.values(SHAPES)) addItem({ kind: 'note', text: s.body, share: 'personal' }, root);
  for (const t of NEGATIVE) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  addItem({ kind: 'note', text: `${F4}\n${FILLER}`, share: 'personal' }, root);
  // The person files every pending line under Work themself, as in the audit's run8: only the chest decides what is held.
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.state === 'pending') recordUser(root, a.file.id, s.key, { silo: 'work', sub: 'projects' });
  G = createGrant({ vendor: 'Split words reader', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], days: null }, root).grant;
});

const noteOf = (body: string) => analyzeVault(root).find(a => a.file.body === body)!;
const call = async (name: string, args: Record<string, unknown>) => {
  resetRateLimits();
  return (await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === G.id)!, surface: 'mcp-stdio' }) as { result?: any }).result;
};
const LEAK = ['81177', 'refund to account 44029', 'rest of the account is'];

describe('F4 through the real path: the person files both lines under Work, an app reads', () => {
  it('both lines of the F4 note are held; the ordinary line after them is still shared', () => {
    const a = noteOf(`${F4}\n${FILLER}`);
    expect(a.spans.filter(s => /44029|81177/.test(s.text)).map(s => s.state)).toEqual(['secret', 'secret']);
    expect(a.spans.find(s => s.text === FILLER)!.state).toBe('shareable');
  });
  it('get_context: neither half reaches the app, the ordinary line does', async () => {
    const r = await call('get_context', { max_tokens: 50000 });
    const text = r.content[0].text as string;
    // 44029 also starts an unrelated invoice number in the negative set, which is rightly shared; the F4 lines and 81177 appear nowhere else.
    expect(LEAK.filter(x => text.includes(x))).toEqual([]);
    expect(text).toContain('Invoice 44029 was paid');
    expect(text).toContain(FILLER);
  });
  it('search and fetch of every hit: no reply carries a half of the value', async () => {
    for (const q of ['refund', 'account', '44029', '81177', 'rest']) {
      const s = await call('search', { query: q });
      expect(LEAK.filter(x => JSON.stringify(s).includes(x))).toEqual([]);
      const ids: string[] = (s.structuredContent?.results ?? []).map((x: any) => x.id);
      for (const id of ids) {
        const f = await call('fetch', { id });
        expect(LEAK.filter(x => JSON.stringify(f).includes(x)), `${q} ${id}`).toEqual([]);
      }
    }
  });
});

describe('every review shape holds the lines that carry a part', () => {
  for (const [name, s] of Object.entries(SHAPES)) {
    it(name, () => {
      const a = noteOf(s.body);
      expect(a, name).toBeTruthy();
      for (const p of s.parts) {
        const lines = a.spans.filter(sp => sp.text.toLowerCase().includes(p));
        expect(lines.length, `${name}: ${p}`).toBeGreaterThan(0);
        expect(lines.map(sp => `${sp.state}: ${sp.text}`).filter(x => !x.startsWith('secret')), name).toEqual([]);
      }
    });
  }
  it('negative set: numbers near each other that join to no item are still shared', () => {
    for (const body of NEGATIVE) expect(noteOf(body).spans.map(s => s.state).filter(x => x !== 'shareable'), body).toEqual([]);
  });
});

describe('splitHits on its own', () => {
  const n = ITEMS.map((it, i) => needleFor({ id: `c${i}`, kind: it.kind, value: it.value }));
  it('marks every text a part sits in, in order, in reverse order, digits reversed, and with digit words', () => {
    expect(splitHits(['Wire the refund to account 44029.', 'The rest of the account is 81177.'], n)).toEqual([['c0'], ['c0']]);
    expect(splitHits(['rest 81177', 'start 44029'], n)).toEqual([['c0'], ['c0']]);
    expect(splitHits(['77118 then 92044'], n)).toEqual([['c0']]);
    expect(splitHits(['four four zero two nine, then eight one one seven seven'], n)).toEqual([['c0']]);
  });
  it('needs 3+ digit groups that join exactly; 5 groups do not count; a value under 8 digits is never read this way', () => {
    expect(splitHits(['44029 and 81178'], n)).toEqual([[]]);
    expect(splitHits(['44 029 81 177'.replace(/ /g, ' x ')], n)).toEqual([[]]);
    expect(splitHits(['440 then 298 then 117 then 7 then 7'], n)).toEqual([[]]);
    const short = [needleFor({ id: 's', kind: 'account', value: '4402981' })];
    expect(splitHits(['4402 and 981'], short)).toEqual([[]]);
  });
});

describe('where an app writes the text, nothing changes (a hold would answer its guess)', () => {
  const needles = ITEMS.map((it, i) => needleFor({ id: `c${i}`, kind: it.kind, value: it.value }));
  const right = 'Is my account 44029 and then 81177?';
  const wrong = 'Is my account 44029 and then 81178?';
  it('findChest and crossingHits (Guard and a question use only these) do not read parts with words between', () => {
    for (const t of [right, wrong, F4]) expect(findChest(t, needles)).toEqual([]);
    expect(crossingHits(F4.split('\n'), needles)).toEqual([[], []]);
  });
  it('Shrugbit Guard: a right split and a wrong one come back the same way, untouched', () => {
    expect(screenText(right, withoutPieces(needles)).text).toBe(right);
    expect(screenText(wrong, withoutPieces(needles)).text).toBe(wrong);
    expect(screenText(F4, withoutPieces(needles)).text).toBe(F4);
  });
  it("an app's question: a right split and a wrong one both pass the model-input check", () => {
    expect(() => guardModelInput([right], 'question', root)).not.toThrow();
    expect(() => guardModelInput([wrong], 'question', root)).not.toThrow();
  });
  it('the last check stops a reply that carries the split value, as it stops the whole value', () => {
    expect(() => guardEgress({ content: [{ type: 'text', text: F4 }] }, 'test', root, [], { recordAs: () => {} })).toThrow(ChestBlocked);
    expect(() => guardEgress({ content: [{ type: 'text', text: 'account 4402981177' }] }, 'test', root, [], { recordAs: () => {} })).toThrow(ChestBlocked);
    expect(() => guardEgress({ content: [{ type: 'text', text: 'account 44029, rest 81178' }] }, 'test', root, [], { recordAs: () => {} })).not.toThrow();
  });
});
