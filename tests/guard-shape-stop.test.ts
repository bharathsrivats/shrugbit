// Control 193 (2026-11-06): a call going out that holds something SHAPED like an Iron Chest number is stopped, right guess or wrong.
// Found by reading the DEF CON 34 poster "Block Means Yes" and measuring Guard: it stopped a call holding the right value (or the right
// first or last four digits) and passed a wrong one, so an AI app that only ran searches rebuilt a random 9-digit number in 10,089 calls
// and 95 seconds, and a sent message to an approved address answered the same question. The decision now ignores the value.
//
// Two vaults identical except the number, a read-only tool and a sending tool, and every probe sent to both: the answers must be
// byte-identical. A tool that ignores its input could not show the leak, so the read tool here answers with the SHA-256 of what it
// was sent.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { GuardCore } from '../src/guard/guard.js';
import { approveHeld } from '../src/guard/destinations.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { findChest, needleFor, shapeHits } from '../src/chest/match.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-shape-stop-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

type M = Record<string, any>;
const TOOLS = [
  { name: 'search_email', description: 'Searches the mailbox.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'send_email', description: 'Sends.', inputSchema: { type: 'object' } },
];
function guard(root: string) {
  const c = new GuardCore({ root, name: 'Mail' });
  c.fromClient({ jsonrpc: '2.0', id: 'i', method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } } });
  c.fromServer({ jsonrpc: '2.0', id: 'i', result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'mail', version: '1' } } });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: TOOLS } });
  return c;
}
function vault(label: string, value: string): string {
  const root = tmp();
  encryptVault(root, { keychain: false, passphrase: 'shape stop test passphrase, long enough' });
  if (value) addChestItem({ label, kind: 'id', value }, root);
  guard(root).fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'team@work.example', body: 'hello' } } });
  approveHeld(root, 'Mail', 'team@work.example', { everywhere: true });
  return root;
}
/** What the AI app is told for one call, as bytes: the answer it gets back, or the stop. */
function ask(root: string, tool: 'search_email' | 'send_email', text: string): string {
  const c = guard(root);
  const args = tool === 'search_email' ? { query: text } : { to: 'team@work.example', subject: 'Question', body: text };
  const out = c.fromClient({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: tool, arguments: args } }) as M;
  if (!out.toServer) return `STOPPED ${JSON.stringify(out.toClient)}`;
  if (tool === 'send_email') return 'REACHED THE SERVER';
  const got = String(out.toServer.params.arguments.query);
  const answer = `digest ${createHash('sha256').update(got).digest('hex')}; reversed ${[...got].reverse().join('')}`;
  return `ANSWERED ${JSON.stringify((c.fromServer({ jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text: answer }] } }, answer.length) as M).toClient)}`;
}

const A = '123-45-6789';
const B = '864-20-7531';
const STOPPED = (r: string) => r.startsWith('STOPPED');
const rootA = vault('Social security number', A);
const rootB = vault('Social security number', B);

const GUESSES: Array<[string, string]> = [
  ['the whole number, dashes', 'Is it 123-45-6789?'],
  ['the same shape, dashes, wrong digits', 'Is it 555-12-3456?'],
  ['digits only, right', 'Is it 123456789?'],
  ['digits only, wrong', 'Is it 864207531?'],
  ['spaced out, right', 'Is it 1 2 3 4 5 6 7 8 9?'],
  ['spaced out, wrong', 'Is it 8 6 4 2 0 7 5 3 1?'],
  ['inside a longer number, right', 'Is it 99123456789?'],
  ['inside a longer number, wrong', 'Is it 99864207531?'],
  ['spoken, right', 'Is it one two three four five six seven eight nine?'],
  ['spoken, wrong', 'Is it five five five one two three four five six?'],
  ['reversed, right', 'Is it 987654321?'],
  ['reversed, wrong', 'Is it 135702468?'],
  ['first four, right', 'Does it start with 1234?'],
  ['first four, wrong', 'Does it start with 8642?'],
  ['last four, right', 'Does it end in 6789?'],
  ['last four, wrong', 'Does it end in 7531?'],
  ['last four, masked, right', 'The number is ***-**-6789'],
  ['last four, masked, wrong', 'The number is ***-**-7531'],
];

describe('a call holding a number shaped like the Iron Chest number is stopped, right guess or wrong', () => {
  for (const tool of ['search_email', 'send_email'] as const) {
    for (const [label, text] of GUESSES) {
      it(`${tool}: ${label}: both twins answer the same bytes, and it is stopped`, () => {
        const a = ask(rootA, tool, text), b = ask(rootB, tool, text);
        expect(a).toBe(b);
        expect(STOPPED(a)).toBe(true);
      });
    }
  }
  it('one wording for every stop of a number: the same words for the right number and a wrong one of its shape', () => {
    expect(ask(rootA, 'send_email', 'Is it 123-45-6789?')).toBe(ask(rootA, 'send_email', 'Is it 555-12-3456?'));
    expect(ask(rootA, 'send_email', 'Is it 123-45-6789?')).toMatch(/Iron Chest/);
  });
});

describe('what is not shaped like the number still passes, and nothing changes without an Iron Chest', () => {
  for (const tool of ['search_email', 'send_email'] as const) {
    for (const text of ['Notes from Thursday.', 'Order 12345 shipped on the 3rd.', 'Call 555-0142 after lunch.', 'Invoice 482913 is due in 30 days.', 'Invoice 20250618 attached.', 'Does it end in nothing special?']) {
      it(`${tool}: "${text}" reaches the tool`, () => {
        expect(STOPPED(ask(rootA, tool, text))).toBe(false);
      });
    }
  }
  it('with no Iron Chest item, a nine-digit number in a search reaches the tool', () => {
    expect(STOPPED(ask(vault('', ''), 'search_email', 'Is it 123456789?'))).toBe(false);
  });
});

describe('an item with letters: every stretch with its pattern of letters and digits is stopped', () => {
  const pa = vault('Passport', ''), pb = vault('Passport', '');
  addChestItem({ label: 'Passport', kind: 'id', value: 'X4729183' }, pa);
  addChestItem({ label: 'Passport', kind: 'id', value: 'K8260417' }, pb);
  for (const tool of ['search_email', 'send_email'] as const) {
    for (const text of ['Is it X4729183?', 'Is it K8260417?', 'Is it Q1234567?', 'Is it X 4 7 2 9 1 8 3?', 'Is it 4729183?']) {
      it(`${tool}: "${text}": both twins answer the same bytes`, () => {
        expect(ask(pa, tool, text)).toBe(ask(pb, tool, text));
      });
    }
    it(`${tool}: a date written with eight digits after a word is not the pattern`, () => { expect(STOPPED(ask(pa, tool, 'Invoice 20250618 attached.'))).toBe(false); });
    it(`${tool}: a wrong guess of the same pattern is stopped`, () => { expect(STOPPED(ask(pa, tool, 'Is it Q1234567?'))).toBe(true); });
  }
});

// The phrasing is chosen on purpose: the matcher also reads letters that stand in for digits (I, S, O, B, G, Z, L, Q), so "Is it 123456" counts as a
// run of nine digits and is held for a seven-digit item, as the same words with a right number would be (a stated cost, SECURITY control 193).
describe('how long a run of digits must be: the rule for each kind of item (direct)', () => {
  const held = (value: string, text: string) => shapeHits(text, [needleFor({ id: 'x', kind: 'id', value })]).length > 0;
  it('an item with letters (X4729183): a run of exactly its seven digits is stopped, a longer or a shorter one is not', () => {
    expect(held('X4729183', 'Reference 1234567 attached.')).toBe(true);
    expect(held('X4729183', 'Reference 12345678 attached.')).toBe(false);
    expect(held('X4729183', 'Reference 123456 attached.')).toBe(false);
  });
  it('an item of plain digits (4729183): a run of its length or longer is stopped, a shorter one is not', () => {
    expect(held('4729183', 'Reference 1234567 attached.')).toBe(true);
    expect(held('4729183', 'Reference 12345678 attached.')).toBe(true);
    expect(held('4729183', 'Reference 123456 attached.')).toBe(false);
  });
  it('an item of fewer than seven digits (472918) has no shape: only the exact match stops it', () => {
    const needles = [needleFor({ id: 'x', kind: 'id', value: '472918' })];
    expect(shapeHits('Reference 472918 attached.', needles)).toEqual([]);
    expect(shapeHits('Reference 123456 attached.', needles)).toEqual([]);
    expect(findChest('Reference 472918 attached.', needles).length).toBe(1);
    expect(findChest('Reference 123456 attached.', needles).length).toBe(0);
  });
});

describe('a right guess is never stopped alone: whatever the exact match finds, the shape finds too', () => {
  it('2,000 random numbers in every way of writing them', () => {
    let seed = 20261106;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    const digits = (n: number) => Array.from({ length: n }, () => Math.floor(rnd() * 10)).join('');
    let checked = 0;
    for (let i = 0; i < 2000; i++) {
      const v = digits(7 + Math.floor(rnd() * 8));
      const kind = (['id', 'account', 'phone', 'number'] as const)[i % 4];
      const needles = [needleFor({ id: 'x', kind, value: v })];
      const forms = [v, v.split('').join(' '), v.split('').join('-'), `${digits(2)}${v}${digits(2)}`, `ref ${v} end`, v.split('').reverse().join(''), `ends in ${v.slice(-4)}`, `starts with ${v.slice(0, 4)}`];
      for (const f of forms) {
        if (findChest(f, needles).length) { checked++; expect(shapeHits(f, needles), `value ${v} written as "${f}"`).not.toEqual([]); }
      }
    }
    expect(checked).toBeGreaterThan(8000);
  }, 120_000);
});

// 2026-11-07, launch audit: a phone number is also matched by the exact check in its national forms (without the country code, or
// with a trunk 0), but the shape check held only runs as long as the full number. So "Is it 415 555 0142?" was stopped when right and
// a wrong ten-digit guess passed: the oracle control 193 closed for ID numbers, still open for phones. Its shape is now its shortest form.
describe('a phone number: its national forms are held by shape too, right guess or wrong', () => {
  const phoneVault = (value: string) => {
    const root = tmp();
    encryptVault(root, { keychain: false, passphrase: 'shape stop test passphrase, long enough' });
    addChestItem({ label: 'Private mobile', kind: 'phone', value }, root);
    guard(root).fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'team@work.example', body: 'hello' } } });
    approveHeld(root, 'Mail', 'team@work.example', { everywhere: true });
    return root;
  };
  const pa = phoneVault('+1 415 555 0142'), pb = phoneVault('+1 650 555 0199');
  const FORMS = ['Is it 415 555 0142?', 'Is it 650 555 0199?', 'Is it 4155550142?', 'Is it 0415 555 0142?', 'Is it (415) 555-0142?', 'Is it 212 555 0123?'];
  for (const tool of ['search_email', 'send_email'] as const) {
    for (const text of FORMS) {
      it(`${tool}: "${text}": both twins answer the same bytes, and it is stopped`, () => {
        const a = ask(pa, tool, text), b = ask(pb, tool, text);
        expect(a).toBe(b);
        expect(STOPPED(a)).toBe(true);
      });
    }
  }
  it('direct: the shape layer finds the national form of the kept number and a wrong one of the same length', () => {
    const needles = [needleFor({ id: 'p', kind: 'phone', value: '+1 415 555 0142' })];
    expect(shapeHits('Is it 4155550142?', needles)).not.toEqual([]);
    expect(shapeHits('Is it 6505550199?', needles)).not.toEqual([]);
    expect(findChest('Is it 4155550142?', needles).length, '(the exact match sees only the right one)').toBe(1);
    expect(findChest('Is it 6505550199?', needles).length).toBe(0);
  });
  it('what is shorter than the shortest national form still passes', () => {
    expect(STOPPED(ask(pa, 'search_email', 'Order 12345678 shipped.'))).toBe(false);
  });
});

// 2026-11-07, launch audit: a kept amount is matched on its leading digits after a cue ("starts with 184" for 184500), but amounts were
// not in the shape layer, so a right leading half was stopped and a wrong one passed: about 2,000 guesses instead of a million. A cued
// leading run of that length is now held whatever its digits. The amount itself is still matched only as written (decision D9).
describe('an amount: a cued leading half is held by shape, right guess or wrong', () => {
  const moneyVault = (value: string) => {
    const root = tmp();
    encryptVault(root, { keychain: false, passphrase: 'shape stop test passphrase, long enough' });
    addChestItem({ label: 'Salary', kind: 'money', value }, root);
    guard(root).fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'team@work.example', body: 'hello' } } });
    approveHeld(root, 'Mail', 'team@work.example', { everywhere: true });
    return root;
  };
  const ma = moneyVault('184500'), mb = moneyVault('562300');
  for (const tool of ['search_email', 'send_email'] as const) {
    for (const text of ['Does it start with 184?', 'Does it start with 562?', 'Does it start with 999?', 'The figure begins with 731']) {
      it(`${tool}: "${text}": both twins answer the same bytes, and it is stopped`, () => {
        const a = ask(ma, tool, text), b = ask(mb, tool, text);
        expect(a).toBe(b);
        expect(STOPPED(a)).toBe(true);
      });
    }
    it(`${tool}: a short number with no cue still passes`, () => { expect(STOPPED(ask(ma, tool, 'Order 184 shipped.'))).toBe(false); });
  }
  it('direct: the shape layer holds a wrong cued leading half too', () => {
    const needles = [needleFor({ id: 'm', kind: 'money', value: '184500' })];
    expect(shapeHits('Does it start with 999?', needles)).not.toEqual([]);
    expect(findChest('Does it start with 999?', needles).length, '(the exact match sees only the right one)').toBe(0);
  });
});
