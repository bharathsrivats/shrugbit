// The guess budget (src/guard/guesses.ts, 2026-11-13): an app that sends many DIFFERENT short numbers is held, right guess or wrong.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, readTextIfExists, writeText } from '../src/secure/vault-fs.js';
import { createHash } from 'node:crypto';
import { addChestItem, chestNeedles } from '../src/chest/chest.js';
import { ALL_APPS, countGuesses, guessFile, guessingServers, guessRuns, GUESS_BUDGET, resetGuesses, shortLengths } from '../src/guard/guesses.js';
import { GuardCore } from '../src/guard/guard.js';

const roots: string[] = [];
const vault = (items: Array<{ label: string; kind: 'id' | 'number' | 'account'; value: string }>) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-guess-'));
  roots.push(root);
  encryptVault(root, { keychain: false, passphrase: 'guess budget test passphrase, long enough' });
  for (const i of items) addChestItem(i, root);
  return root;
};
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const call = (n: string) => ({ method: 'tools/call', params: { name: 'search_email', arguments: { query: `Is it ${n}?` } } });
const four = (i: number) => String(i).padStart(4, '0');

describe('what is counted', () => {
  it('only numbers of the length of a short Iron Chest value (4 to 6 digits); 7 and over are held by shape, not counted', () => {
    const root = vault([{ label: 'Card PIN', kind: 'id', value: '4821' }, { label: 'Account', kind: 'account', value: '5551234' }]);
    expect(shortLengths(chestNeedles(root))).toEqual([4]);
    const runs = guessRuns(call('7305 and 12 and 8294710 and 55512'), [4]);
    expect([...runs.get(4) ?? []]).toEqual(['7305']);
  });
  it('a vault with no short value counts nothing: the hold never fires', () => {
    const root = vault([{ label: 'Account', kind: 'account', value: '5551234' }]);
    expect(shortLengths(chestNeedles(root))).toEqual([]);
    for (let i = 0; i < 300; i++) expect(countGuesses(root, 'Mail', call(four(i)), chestNeedles(root)).held).toBe(false);
  });
});

describe('the budget', () => {
  const B = GUESS_BUDGET[4];
  it('the same number again costs nothing; the first number past the day budget is held, and so is every call with a number of that length after it', () => {
    const root = vault([{ label: 'Card PIN', kind: 'id', value: '4821' }]);
    const needles = chestNeedles(root);
    let t = Date.now();
    for (let i = 0; i < B.day; i++) expect(countGuesses(root, 'Mail', call(four(i)), needles, t++).held, `number ${i}`).toBe(false);
    for (let i = 0; i < 5; i++) expect(countGuesses(root, 'Mail', call(four(0)), needles, t++).held).toBe(false);
    expect(countGuesses(root, 'Mail', call(four(B.day)), needles, t++).held).toBe(true);
    expect(countGuesses(root, 'Mail', call(four(0)), needles, t++).held).toBe(true);        // even a number already sent
    expect(countGuesses(root, 'Mail', { method: 'tools/call', params: { name: 'x', arguments: { q: 'no numbers here, or 12 or 123456' } } }, needles, t++).held).toBe(false);
    expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
  });
  it('the hold stays after the day is over: only the person resets it, and a reset gives the budget back', () => {
    const root = vault([{ label: 'Card PIN', kind: 'id', value: '4821' }]);
    const needles = chestNeedles(root);
    const t = Date.now();
    for (let i = 0; i <= B.day; i++) countGuesses(root, 'Mail', call(four(i)), needles, t + i);
    expect(countGuesses(root, 'Mail', call(four(1)), needles, t + 3 * 24 * 3600_000).held).toBe(true);
    resetGuesses(root, 'Mail');
    expect(guessingServers(root)).toEqual([]);
    expect(countGuesses(root, 'Mail', call(four(1)), needles, t + 3 * 24 * 3600_000).held).toBe(false);
  });
  it('the 30-day budget holds an app that stays under the day budget every day', () => {
    const root = vault([{ label: 'Card PIN', kind: 'id', value: '4821' }]);
    const needles = chestNeedles(root);
    const t0 = Date.now(); let held = -1;
    for (let day = 0; day < 30 && held < 0; day++) for (let j = 0; j < B.day - 5; j++) {
      const n = day * (B.day - 5) + j;
      if (countGuesses(root, 'Mail', call(four(n)), needles, t0 + day * 24 * 3600_000 + j).held) { held = n; break; }
    }
    expect(held).toBe(B.month);
  });
  it('each tool server is counted on its own', () => {
    const root = vault([{ label: 'Card PIN', kind: 'id', value: '4821' }]);
    const needles = chestNeedles(root);
    for (let i = 0; i <= B.day; i++) countGuesses(root, 'Mail', call(four(i)), needles);
    expect(countGuesses(root, 'Calendar', call(four(1)), needles).held).toBe(false);
    expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
  });
  it('a right guess and a wrong one are counted alike: the hold starts at the same call in two vaults that differ only in the PIN', () => {
    const a = vault([{ label: 'Card PIN', kind: 'id', value: '0007' }]);   // 0007 is among the first guesses
    const b = vault([{ label: 'Card PIN', kind: 'id', value: '9876' }]);
    const first = (root: string) => { const needles = chestNeedles(root); for (let i = 0; i < 200; i++) if (countGuesses(root, 'Mail', call(four(i)), needles).held) return i; return -1; };
    expect(first(a)).toBe(B.day);
    expect(first(b)).toBe(B.day);
  });
  it('what is stored holds no number as written, and a damaged file holds the call (fail closed)', () => {
    const root = vault([{ label: 'Card PIN', kind: 'id', value: '4821' }]);
    const needles = chestNeedles(root);
    countGuesses(root, 'Mail', call('7305'), needles);
    countGuesses(root, 'Mail', call('4821'), needles);
    const files = fs.readdirSync(path.join(root, 'guard')).filter(f => f.startsWith('guesses-') && f.endsWith('.json'));
    // The app's own count and, since 2026-12-03, the count of every app together (control 294): neither holds a number as written.
    expect(files.length).toBe(2);
    for (const f of files) {
      // the vault is encrypted: through the vault's own reader the text holds no digit run of the guesses
      const text = fs.readFileSync(path.join(root, 'guard', f), 'latin1');
      expect(text).not.toContain('7305');
      expect(readTextIfExists(path.join(root, 'guard', f))).not.toMatch(/7305|4821/);
    }
    fs.writeFileSync(guessFile(root, 'Mail'), 'not json');
    expect(() => countGuesses(root, 'Mail', call('1111'), needles)).toThrow();
  });
});

describe('what is stored is keyed by the vault', () => {
  it('a copy of the counts file cannot be tested against guesses: no code is the SHA-256 of a number with anything stored beside it', () => {
    const root = vault([{ label: 'Card PIN', kind: 'id', value: '4821' }]);
    countGuesses(root, 'Mail', call('7305'), chestNeedles(root));
    const c = JSON.parse(readTextIfExists(guessFile(root, 'Mail'))!) as { salt?: string; seen: Record<string, Array<[string, number]>> };
    expect(Object.keys(c)).not.toContain('salt');                 // no key or salt is kept beside the codes
    const codes = (c.seen['4'] ?? []).map(([h]) => h);
    expect(codes.length).toBe(1);
    const plain = (x: string) => createHash('sha256').update(x, 'utf8').digest('hex');
    for (const guess of ['7305', `Mail:4:7305`, `Mail\u00004\u00007305`]) {
      expect(codes.some(h => plain(guess).startsWith(h) || h.startsWith(plain(guess).slice(0, 16)))).toBe(false);
    }
  });
});

describe('an older counts file', () => {
  it('one written with a salt beside its codes is read without error, its codes still count, and the salt is not written again', () => {
    const root = vault([{ label: 'Card PIN', kind: 'id', value: '4821' }]);
    const needles = chestNeedles(root);
    countGuesses(root, 'Mail', call('7305'), needles);
    const f = guessFile(root, 'Mail');
    const c = JSON.parse(readTextIfExists(f)!) as Record<string, unknown>;
    writeText(f, JSON.stringify({ ...c, salt: 'ab'.repeat(16) }));
    expect(countGuesses(root, 'Mail', call('7306'), needles).held).toBe(false);
    const after = JSON.parse(readTextIfExists(f)!) as { seen: Record<string, unknown[]> } & Record<string, unknown>;
    expect(Object.keys(after)).not.toContain('salt');
    expect(after.seen['4'].length).toBe(2);
    resetGuesses(root, 'Mail');
    expect(Object.keys(JSON.parse(readTextIfExists(f)!) as object)).not.toContain('salt');
  });
});

describe('through Guard', () => {
  const TOOLS = [{ name: 'search_email', description: 'Searches.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }];
  const guard = (root: string) => {
    const c = new GuardCore({ root, name: 'Mail' });
    c.fromClient({ jsonrpc: '2.0', id: 'i', method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } } });
    c.fromServer({ jsonrpc: '2.0', id: 'i', result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'mail', version: '1' } } });
    c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
    c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: TOOLS } });
    return c;
  };
  const ask = (root: string, n: string) => (guard(root).fromClient({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'search_email', arguments: { query: `Is it ${n}?` } } }) as { toServer?: unknown; toClient?: { error?: { message: string } } });
  it('the enumeration of all 10,000 four-digit numbers is stopped after the budget, and says why', () => {
    const root = vault([{ label: 'Card PIN', kind: 'id', value: '4821' }]);
    let reached = 0, held = 0, stoppedAsHit = 0, firstHeld = -1;
    for (let i = 0; i < 400; i++) {
      const r = ask(root, four(i));
      if (r.toServer) reached++;
      else if (/looks like|guessing|many different short numbers/.test(r.toClient?.error?.message ?? '')) { held++; if (firstHeld < 0) firstHeld = i; }
      else stoppedAsHit++;
    }
    expect(firstHeld).toBe(GUESS_BUDGET[4].day);
    expect(reached).toBe(GUESS_BUDGET[4].day);
    expect(held).toBe(400 - GUESS_BUDGET[4].day);
    expect(stoppedAsHit).toBe(0);                       // 4821 is not among the first 40: nothing was learned
    // 400 different numbers also pass the budget of every app together (control 294), which is listed by its own name.
    expect(guessingServers(root).map(g => g.server).sort()).toEqual([ALL_APPS, 'Mail'].sort());
  });
});
