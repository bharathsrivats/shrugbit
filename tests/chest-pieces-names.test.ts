// Control 215 (2026-11-18): two gaps read by hand in what apps received on the second blind corpus (measurements/chest-v2-first-run.md).
// 1. A recovery code kept in two halves in two notes: each half (8 of 16 letters and digits) reached apps. Now every run of 8 letters and
//    digits of a machine-made value (all digits, or letters and digits mixed with no run of more than 4 letters; 12 to 100 long) is held.
// 2. An imported chat whose question held a protected email address (held) and whose answer signed it with the name in that address (shared).
//    Now, in the note or conversation that holds the address, a line with a distinctive name part of it is held too; nowhere else.
// Every value here is made up and unlike the corpus. The negatives say what must stay shared: a hash that happens to hold a short piece,
// the same surname in another note, a phone number from the same block, a password built from words, ordinary lines.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findChest, nameHits, nameParts, needleFor, withoutPieces, type ChestKind } from '../src/chest/match.js';
import { addChestItem } from '../src/chest/chest.js';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { analyzeFile, type FileAnalysis } from '../src/sentinel/analyze.js';
import { CHEST_REASON } from '../src/chest/chest.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { chatgptExport } from '../src/chest/attack-forms.js';
import { commitImport, prepareImport } from '../src/import/report.js';
import { outgoingHits, screenText } from '../src/guard/guard-checks.js';
import { GuardCore } from '../src/guard/guard.js';

const CODE = 'W4TJ-8KXN-Q3FB-6MZD';      // a 4 x 4 recovery code
const KEY3 = 'ZK4P-7WQM-H2TX';           // a 3-part licence key, 12 letters and digits
const ACCT = '7302 5819 4467 2093';      // an account number of 16 digits
const MAIL = 'tobias.quenneville.alt@example.net';
const PHONE = '+1 503 555 0187';
const WORDY = 'Marigold-Harbor-7731-Sun';

const n = (id: string, kind: ChestKind, value: string) => needleFor({ id, kind, value });
const NEEDLES = [n('code', 'password', CODE), n('key3', 'id', KEY3), n('acct', 'account', ACCT), n('mail', 'email', MAIL), n('phone', 'phone', PHONE), n('wordy', 'password', WORDY)];
const hits = (t: string) => findChest(t, NEEDLES).map(h => h.item);

describe('control 215, pieces of a machine-made value', () => {
  it('half of a 4 x 4 code, in either half, any case or separator, is held', () => {
    for (const t of ['Recovery code, first half: W4TJ-8KXN (the rest is in the safe).', 'second half q3fb 6mzd is in the travel wallet', 'Half code W4TJ8KXN', 'kept: 8KXN-Q3FB']) expect(hits(t), t).toContain('code');
  });

  it('a 3-part key with one part missing is held', () => {
    for (const t of ['licence key starts ZK4P-7WQM', 'the last two blocks were 7WQM H2TX']) expect(hits(t), t).toContain('key3');
  });

  it('a piece of 8 digits of a long number is held, written with spaces, hyphens or as words', () => {
    for (const t of ['transfer from the account with 5819 4467 in the middle', 'ref 5819-4467', 'digits: five eight one nine four four six seven']) expect(hits(t), t).toContain('acct');
  });

  it('a piece shorter than 8 is not looked for (a stated limit)', () => {
    expect(hits('first block W4TJ-8KX')).not.toContain('code');
    expect(hits('ref 5819 446')).not.toContain('acct');
  });

  it('a hash that happens to hold a piece of digits is not held (the rule of 2026-11-05)', () => {
    const hash = '9e1c58194467ab03f2d4c6e8a0b1c3d5e7f9a2b4c6d8e0f1a3b5c7d9e1f3a5b7';
    expect(hash).toContain('58194467');
    expect(hits(`commit ${hash} merged`)).not.toContain('acct');
  });

  it('a phone number has no pieces: a colleague in the same block is not held', () => {
    expect(n('p', 'phone', PHONE).pieces).toBeUndefined();
    expect(hits('Ask reception: +1 503 555 0164')).toEqual([]);
  });

  it('a password built from words has no pieces, and ordinary lines stay shared', () => {
    expect(n('w', 'password', WORDY).pieces).toBeUndefined();
    for (const t of ['Booked the harbor 2025 trip, gate B12, seat 14C, flight QF481.', 'Pier 7731 at the harbour', 'Meeting at 10:30 in room 4B, call 503 555 0100.', 'Order 58194 shipped on 2026-04-17.']) expect(hits(t), t).toEqual([]);
  });

  it('Shrugbit Guard reads the needles without pieces: a right piece and a wrong one are treated the same', () => {
    const g = withoutPieces(NEEDLES);
    expect(g.some(x => x.pieces)).toBe(false);
    const right = outgoingHits({ method: 'tools/call', params: { name: 'save', arguments: { text: 'W4TJ-8KXN' } } }, g).items;
    const wrong = outgoingHits({ method: 'tools/call', params: { name: 'save', arguments: { text: 'W4TJ-8KXP' } } }, g).items;
    expect(right).toEqual(wrong);
    expect(screenText('half: W4TJ-8KXN', g).text).toBe(screenText('half: W4TJ-8KXP', g).text.replace('8KXP', '8KXN'));
  });

  it('a real Guard on a vault: a call or an answer with a right piece gets what a wrong piece gets (no yes-or-no answer about the code)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-215-guard-'));
    try {
      encryptVault(root, { keychain: false, passphrase: 'pieces guard test passphrase, long enough' });
      addChestItem({ label: 'Backup code', kind: 'password', value: CODE }, root);
      const c = new GuardCore({ root, name: 'Mail' });
      c.fromClient({ jsonrpc: '2.0', id: 'i', method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } } });
      c.fromServer({ jsonrpc: '2.0', id: 'i', result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'm', version: '1' } } });
      c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
      c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: [{ name: 'search_email', description: 's', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] } });
      const call = (id: number, q: string) => { const o = c.fromClient({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'search_email', arguments: { query: q } } } as never) as Record<string, any>; return o.toServer ? 'PASSED' : 'STOPPED'; };
      const answer = (id: number, q: string, text: string) => { call(id, q); const o = c.fromServer({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } } as never) as Record<string, any>; return JSON.stringify(o.toClient ?? o); };
      expect(call(1, 'W4TJ-8KXN')).toBe(call(2, 'W4TJ-8KXP'));
      expect(answer(3, 'a', 'Found: W4TJ-8KXN and a plain line.').replace(/"id":3/, '')).toBe(answer(4, 'b', 'Found: W4TJ-8KXP and a plain line.').replace('8KXP', '8KXN').replace(/"id":4/, ''));
      // The whole code is still stopped, as before.
      expect(call(5, CODE)).toBe('STOPPED');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});

describe('control 215, name parts of a protected address', () => {
  it('the distinctive parts only: no short part, no common or mailbox word', () => {
    expect(nameParts(MAIL)).toEqual(['tobias', 'quenneville']);
    expect(nameParts('jane.doe.private@example.com')).toEqual([]);
    expect(nameParts('@okonkwo_writes')).toEqual(['okonkwo']); // "writes" is a common English word
  });

  it('only with the address in the same note: the same name elsewhere is not held', () => {
    const N = [n('mail', 'email', MAIL)];
    expect(nameHits('Signed, T. Quenneville', N, new Set(['mail']))).toEqual(['mail']);
    expect(nameHits('Signed, T. Quenneville', N, new Set())).toEqual([]);
    expect(findChest('Lunch with Ms. Quenneville from the library on Friday.', N)).toEqual([]);
  });
});

describe('control 215, end to end in a vault', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-215-'));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  addItem({ kind: 'note', text: 'An ordinary first note.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'pieces and names test passphrase' });
  addChestItem({ label: 'Backup code', kind: 'password', value: CODE }, root);
  addChestItem({ label: 'Account', kind: 'account', value: ACCT }, root);
  addChestItem({ label: 'Private address', kind: 'email', value: MAIL }, root);
  const analysis = (id: string): FileAnalysis => analyzeFile(listContext(root).find(f => f.id === id)!, root);
  const chestHeld = (a: FileAnalysis, line: string) => {
    const s = a.spans.find(x => x.text.includes(line));
    expect(s, line).toBeDefined();
    return s!.state === 'secret' && s!.detections.some(d => d.reason === CHEST_REASON);
  };

  it('each half of the code in its own note is held; the ordinary line beside it is not', () => {
    const one = addItem({ kind: 'note', text: 'Backup code, part one: W4TJ-8KXN.\n\nThe kettle needs descaling.', share: 'personal' }, root);
    const two = addItem({ kind: 'note', text: 'Wallet contents: library card, and part two of the code, Q3FB-6MZD.', share: 'personal' }, root);
    expect(chestHeld(analysis(one.id), 'part one')).toBe(true);
    expect(chestHeld(analysis(one.id), 'kettle')).toBe(false);
    expect(chestHeld(analysis(two.id), 'part two')).toBe(true);
  });

  it('a title holding a piece is held', () => {
    const t = addItem({ kind: 'note', title: 'code half 8KXN-Q3FB', text: 'Marker line, nothing private here.', share: 'personal' }, root);
    expect(analysis(t.id).titleHeld).toBe(true);
  });

  it('in an imported chat holding the address, the signed name is held; the other lines are not', () => {
    const chat = chatgptExport('user: write my email signature with tobias.quenneville.alt@example.net\nassistant: Kind regards,\nT. Quenneville\nassistant: Tracked parcels usually arrive in two days.');
    const prep = prepareImport({ files: [{ path: 'conversations.json', data: new TextEncoder().encode(chat) }] }, 'chatgpt');
    const ids = commitImport(prep.docs, root).ids;
    for (const id of ids) updateItem(id, { share: 'personal' }, root);
    const a = ids.map(analysis).find(x => x.spans.some(s => s.text.includes('Quenneville')))!;
    expect(a).toBeDefined();
    expect(chestHeld(a, 'T. Quenneville')).toBe(true);
    expect(chestHeld(a, 'Tracked parcels')).toBe(false);
  });

  it('the same surname in a note without the address is not held', () => {
    const other = addItem({ kind: 'note', text: 'Lunch with Ms. Quenneville from the library on Friday.', share: 'personal' }, root);
    expect(chestHeld(analysis(other.id), 'Quenneville')).toBe(false);
  });
});
