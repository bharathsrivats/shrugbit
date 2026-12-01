// The guess-budget file's NAME must not say which tool server it counts (2026-11-15, data-at-rest audit F3): the vault seals what a
// file holds, not its name, and `guesses-mail-<hash>.json` showed which AI tools Guard protects to anyone who could list the folder,
// before unlock. The name is now a keyed code; a file under the older name is read and moved at its next write, never lost.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { encryptVault, readTextIfExists, writeText } from '../src/secure/vault-fs.js';
import { addChestItem, chestNeedles } from '../src/chest/chest.js';
import { countGuesses, guessingServers, resetGuesses, GUESS_BUDGET } from '../src/guard/guesses.js';
import { listId } from '../src/guard/destinations.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-guess-name-'));
  roots.push(root);
  encryptVault(root, { keychain: false, passphrase: 'guess file name test passphrase, long enough' });
  addChestItem({ label: 'Card PIN', kind: 'id', value: '4821' }, root);
  return root;
}
const call = (n: string) => ({ method: 'tools/call', params: { name: 'search_email', arguments: { query: `x ${n}` } } });
const SERVERS = ['Mail', 'Google Drive', 'Acme Payroll'];
const guardFiles = (root: string) => fs.readdirSync(path.join(root, 'guard'));
const unkeyed = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('the guess file name says nothing about the tool server', () => {
  it('no file name in guard/ holds a server name, a slug of it, or its unkeyed hash', () => {
    const root = vault();
    const needles = chestNeedles(root);
    for (const s of SERVERS) countGuesses(root, s, call('7305'), needles);
    const names = guardFiles(root);
    expect(names.filter(n => n.startsWith('guesses-')).length).toBeGreaterThanOrEqual(SERVERS.length);
    for (const s of SERVERS) {
      for (const n of names) {
        expect(n.toLowerCase(), n).not.toContain(s.toLowerCase().split(' ')[0]);
        expect(n, n).not.toContain(listId(s));
        expect(n, n).not.toContain(unkeyed(s).slice(0, 12));
      }
    }
  });

  it('a file under the older name is read, counts on, and is moved at its next write; the held list still names the server', () => {
    const root = vault();
    const needles = chestNeedles(root);
    // An older version's file, as it wrote it: over the budget, under guesses-<slug>-<hash>.json.
    const legacy = path.join(root, 'guard', `guesses-${listId('Mail')}.json`);
    writeText(legacy, JSON.stringify({ server: 'Mail', seen: { 4: [['ab'.repeat(16), Date.now()]] }, over: { 4: Date.now() - 1000 } }));
    expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
    // Still held (its hold carried over), and counted into the new file.
    expect(countGuesses(root, 'Mail', call('7305'), needles).held).toBe(true);
    expect(readTextIfExists(legacy)).toBeNull();
    expect(guardFiles(root).some(n => n.includes(listId('Mail')))).toBe(false);
    expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
    // The reset reaches the moved file, and the hold is gone.
    resetGuesses(root, 'Mail');
    expect(guessingServers(root)).toEqual([]);
    expect(countGuesses(root, 'Mail', call('7306'), needles).held).toBe(false);
  });

  it('a stop between writing the new file and removing the old one lists the server once, from the new file', () => {
    const root = vault();
    const needles = chestNeedles(root);
    for (let i = 0; i <= GUESS_BUDGET[4].day + 1; i++) countGuesses(root, 'Mail', call(String(7000 + i)), needles);
    expect(guessingServers(root).length).toBe(1);
    const legacy = path.join(root, 'guard', `guesses-${listId('Mail')}.json`);
    writeText(legacy, JSON.stringify({ server: 'Mail', seen: {}, over: { 4: 1 } }));
    const listed = guessingServers(root);
    expect(listed.length).toBe(1);
    expect(listed[0].since).not.toBe(new Date(1).toISOString());
  });
});
