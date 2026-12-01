// S-3 (2026-11-28): Guard's guess budget counted on the raw date, so moving the Mac's date forward a month emptied the count and gave
// an app a fresh budget. The count now runs on the steady date plus the monotonic clock, like the sign-in counters: a forward jump of
// the date gives no number back.
import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, chestNeedles } from '../src/chest/chest.js';
import { countGuesses, GUESS_BUDGET } from '../src/guard/guesses.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
afterEach(() => { vi.restoreAllMocks(); });
const call = (n: string) => ({ method: 'tools/call', params: { name: 'search_email', arguments: { query: `Is it ${n}?` } } });
const four = (i: number) => String(i).padStart(4, '0');

describe('guess budget and a date moved forward (S-3)', () => {
  it('numbers counted before the date jumps 31 days forward still count after it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-guess-steady-'));
    roots.push(root);
    encryptVault(root, { keychain: false, passphrase: 'guess budget steady clock test passphrase' });
    addChestItem({ label: 'Card PIN', kind: 'id', value: '4821' }, root);
    const needles = chestNeedles(root);
    const B = GUESS_BUDGET[4];
    for (let i = 0; i < B.day; i++) expect(countGuesses(root, 'Mail', call(four(i)), needles).held, `number ${i}`).toBe(false);
    const real = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(real + 31 * 24 * 3600_000);
    // On the raw date the earlier numbers fall out of both windows and this new one is the first of a fresh day: not held.
    expect(countGuesses(root, 'Mail', call(four(B.day)), needles).held).toBe(true);
  });
});
