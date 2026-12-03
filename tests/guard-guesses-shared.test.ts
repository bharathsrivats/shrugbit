// The guess budget counted across every app together (2026-12-03, reviewer complaint R6 and R10 privacy): before, each tool server had
// its own count, so a person with N tools gave a guesser N budgets. Now a shared count, with its own budget, holds every app once the
// apps together have sent too many different short numbers.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, chestNeedles } from '../src/chest/chest.js';
import { ALL_APPS, countGuesses, guessFile, guessingServers, GUESS_BUDGET, knownGuessServer, resetGuesses, SHARED_GUESS_BUDGET } from '../src/guard/guesses.js';

const roots: string[] = [];
const vault = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-guess-shared-'));
  roots.push(root);
  encryptVault(root, { keychain: false, passphrase: 'shared guess budget test passphrase, long enough' });
  addChestItem({ label: 'Card PIN', kind: 'id', value: '4821' }, root);
  return root;
};
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const call = (n: string) => ({ method: 'tools/call', params: { name: 'search', arguments: { query: `Is it ${n}?` } } });
const four = (i: number) => String(i).padStart(4, '0');

describe('one budget for every app together', () => {
  it('the shared budget is above one app\'s and below what separate budgets summed over three apps give', () => {
    for (const L of [4, 5, 6]) {
      expect(SHARED_GUESS_BUDGET[L].day).toBeGreaterThan(GUESS_BUDGET[L].day);
      expect(SHARED_GUESS_BUDGET[L].day).toBeLessThan(3 * GUESS_BUDGET[L].day);
      expect(SHARED_GUESS_BUDGET[L].month).toBeLessThan(3 * GUESS_BUDGET[L].month);
    }
  });

  it('spreading guesses over several apps, each under its own budget, is held once the apps together pass the shared one', () => {
    const root = vault();
    const needles = chestNeedles(root);
    const per = GUESS_BUDGET[4].day;           // each app stays at its own day budget, never over it
    const shared = SHARED_GUESS_BUDGET[4].day;
    let t = Date.now();
    let n = 0;
    let firstHeld = -1;
    for (const app of ['Mail', 'Files', 'Calendar', 'Notes']) {
      for (let i = 0; i < per; i++) {
        const held = countGuesses(root, app, call(four(n)), needles, t++).held;
        if (held && firstHeld < 0) firstHeld = n;
        n++;
      }
    }
    // The control: before the shared count, 4 x 40 = 160 different numbers went out with no hold. Now the first number past the shared budget is held.
    expect(firstHeld).toBe(shared);
    // Every app is held for a number of that length now, including one that never sent a guess.
    expect(countGuesses(root, 'Fresh app', call(four(9000)), needles, t++).held).toBe(true);
    expect(guessingServers(root).map(g => g.server)).toContain(ALL_APPS);
  });

  it('a call with no number of a counted length is never held by the shared count', () => {
    const root = vault();
    const needles = chestNeedles(root);
    let t = Date.now();
    for (let i = 0; i <= SHARED_GUESS_BUDGET[4].day; i++) countGuesses(root, i % 2 ? 'Mail' : 'Files', call(four(i)), needles, t++);
    expect(countGuesses(root, 'Files', { method: 'tools/call', params: { name: 'x', arguments: { q: 'no numbers here, or 12 or 123456' } } }, needles, t++).held).toBe(false);
  });

  it('resetting one app does not clear the shared hold; only the shared reset does, and the person sees it by name', () => {
    const root = vault();
    const needles = chestNeedles(root);
    let t = Date.now();
    for (let i = 0; i <= SHARED_GUESS_BUDGET[4].day; i++) countGuesses(root, ['Mail', 'Files', 'Notes'][i % 3], call(four(i)), needles, t++);
    resetGuesses(root, 'Mail');
    expect(countGuesses(root, 'Mail', call(four(1)), needles, t++).held).toBe(true);
    expect(knownGuessServer(root, ALL_APPS)).toBe(true);
    resetGuesses(root, ALL_APPS);
    resetGuesses(root, 'Files'); resetGuesses(root, 'Notes');
    expect(countGuesses(root, 'Mail', call(four(1)), needles, t++).held).toBe(false);
  });

  it('a damaged shared count holds every call carrying a counted number (fail closed)', () => {
    const root = vault();
    const needles = chestNeedles(root);
    countGuesses(root, 'Mail', call(four(1)), needles);
    const file = guessFile(root, ALL_APPS);
    expect(fs.existsSync(file)).toBe(true);
    expect(file).not.toBe(guessFile(root, 'Mail'));
    fs.writeFileSync(file, 'not json');
    expect(() => countGuesses(root, 'Mail', call(four(2)), needles)).toThrow();
    // A call with no counted number reads no count at all, so it is not held by the damage.
    expect(countGuesses(root, 'Mail', { method: 'tools/call', params: { name: 'x', arguments: { q: 'nothing to count' } } }, needles).held).toBe(false);
  });
});
