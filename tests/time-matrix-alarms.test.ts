// Time matrix, part 4: the alarms that count over time: the enumeration alarm (src/connect/probe.ts: distinct fillings per template in
// 30 days, and no more than 300 new templates an hour), the short-number guess budget (src/guard/guesses.ts: per day and per 30 days),
// and the wallet's question budget (src/verify/holder.ts, 30 days, and the person's reset of one fact). Each is run with a date moved
// back an hour, a day, a year, with stamps already on disk in the future, and forward past the window. The question: does a moved
// date ever silence an alarm that is on, or hand the guesser more tries than the rule says? A forward move past a 30 day window
// is the rule itself (the window has passed by the date) and is stated as such, not counted as a defect.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, chestNeedles } from '../src/chest/chest.js';
import { countGuesses, guessingServers, GUESS_BUDGET, resetGuesses } from '../src/guard/guesses.js';
import { decide, getDemoCredentials, resetMonth, submitRequest, walletSummary } from '../src/verify/holder.js';
import { createRequest, newAppKey } from '../src/verify/protocol.js';
import { countRead, CHURN_PER_HOUR, PROBE_K, PROBE_WINDOW_MS, probeHolds } from '../src/connect/probe.js';

const HOUR = 3_600_000, DAY = 24 * HOUR, YEAR = 365 * DAY;
const T0 = Date.UTC(2026, 10, 18, 12, 0, 0);
let root = '';
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-timealarm-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

// A different template each time: the words differ, the number is the same shape.
const letters = (i: number) => { let n = i, out = ''; do { out = String.fromCharCode(97 + (n % 26)) + out; n = Math.floor(n / 26) - 1; } while (n >= 0); return out; };
const tmpl = (i: number) => `what is my ${letters(i)} pin 4821`;

describe('enumeration alarm: a hold stays on', () => {
  it.each([['back 1 hour', -HOUR], ['back 1 day', -DAY], ['back 1 year', -YEAR], ['forward 1 hour', HOUR], ['forward 1 day', DAY], ['forward 1 year', YEAR]] as const)('a template held for too many fillings is still held after the date moved %s', (_n, by) => {
    let held = false;
    for (let i = 0; i <= PROBE_K + 1; i++) held = countRead(root, 'g1', `is my pin ${String(1000 + i)}`, T0).held;
    expect(held).toBe(true);
    expect(countRead(root, 'g1', 'is my pin 7777', T0 + by).held).toBe(true);
    expect(probeHolds(root).length).toBeGreaterThan(0);
  });
  it.each([['back 1 hour', -HOUR], ['back 1 day', -DAY], ['back 1 year', -YEAR]] as const)('fillings counted before the date moved %s still count after it (stamps in the future stay counted)', (_n, by) => {
    for (let i = 0; i < PROBE_K - 5; i++) countRead(root, 'g2', `is my pin ${String(1000 + i)}`, T0);
    let held = false;
    for (let i = 0; i < 10; i++) held = countRead(root, 'g2', `is my pin ${String(3000 + i)}`, T0 + by + i).held;
    expect(held).toBe(true); // 55 + 10 distinct fillings in one 30 day window by the real clock
  });
  it('fillings older than 30 days by the date do age out (the rule itself), and never throw', () => {
    for (let i = 0; i < PROBE_K - 5; i++) countRead(root, 'g3', `is my pin ${String(1000 + i)}`, T0);
    let held = false;
    for (let i = 0; i < 10; i++) held = countRead(root, 'g3', `is my pin ${String(3000 + i)}`, T0 + PROBE_WINDOW_MS + DAY).held;
    expect(held).toBe(false);
  });
});

describe('enumeration alarm: no more than 300 new templates an hour', () => {
  it.each([['back 1 hour', -HOUR], ['back 1 day', -DAY], ['back 1 year', -YEAR]] as const)('300 templates, the date moves %s, 5 more: the alarm is on (the 305 were all inside one real hour)', (_n, by) => {
    let v = { held: false, newlyHeld: false };
    for (let i = 0; i < CHURN_PER_HOUR; i++) v = countRead(root, 'g4', tmpl(i), T0 + i);
    expect(v.held).toBe(false);
    for (let i = 0; i < 5; i++) v = countRead(root, 'g4', tmpl(CHURN_PER_HOUR + i), T0 + by + 1000 + i);
    expect(v.held).toBe(true);
  });
  it('300 templates in one hour then more an hour and a minute later: the count starts again (the rule itself)', () => {
    let v = { held: false, newlyHeld: false };
    for (let i = 0; i < CHURN_PER_HOUR; i++) v = countRead(root, 'g5', tmpl(i), T0 + i);
    for (let i = 0; i < 5; i++) v = countRead(root, 'g5', tmpl(CHURN_PER_HOUR + i), T0 + HOUR + 60_000 + i);
    expect(v.held).toBe(false);
  });
});

describe('the short-number guess budget (40 different 4 digit numbers a day, 150 in 30 days, then held until the person resets)', () => {
  const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-timeguess-')); encryptVault(r, { keychain: false, passphrase: 'time matrix guess passphrase, long enough' }); addChestItem({ label: 'Card PIN', kind: 'id', value: '4821' }, r); return r; };
  const call = (n: number) => ({ method: 'tools/call', params: { name: 'search_email', arguments: { query: `Is it ${String(n).padStart(4, '0')}?` } } });
  const B = GUESS_BUDGET[4];
  it.each([['back 1 hour', -HOUR], ['back 1 day', -DAY], ['back 1 year', -YEAR]] as const)('a day budget used up, the date moved %s: the next different number is held, not given a fresh day', (_n, by) => {
    const r = vault(); const needles = chestNeedles(r);
    for (let i = 0; i < B.day; i++) countGuesses(r, 'Mail', call(i), needles, T0 + i);
    expect(countGuesses(r, 'Mail', call(B.day), needles, T0 + by).held).toBe(true);
    fs.rmSync(r, { recursive: true, force: true });
  });
  it.each([['back 1 hour', -HOUR], ['back 1 day', -DAY], ['back 1 year', -YEAR]] as const)('half a day budget before and half after the date moved %s: held (it was one real day)', (_n, by) => {
    const r = vault(); const needles = chestNeedles(r);
    for (let i = 0; i < 25; i++) countGuesses(r, 'Mail', call(i), needles, T0 + i);
    let held = false;
    for (let i = 25; i < 50; i++) held = countGuesses(r, 'Mail', call(i), needles, T0 + by + i).held;
    expect(held).toBe(true);
    fs.rmSync(r, { recursive: true, force: true });
  });
  it.each([['forward 1 day', DAY], ['forward 1 year', YEAR]] as const)('a held app stays held when the date moves %s: only the person resets', (_n, by) => {
    const r = vault(); const needles = chestNeedles(r);
    for (let i = 0; i <= B.day; i++) countGuesses(r, 'Mail', call(i), needles, T0 + i);
    expect(countGuesses(r, 'Mail', call(9000), needles, T0 + by).held).toBe(true);
    expect(guessingServers(r).map(g => g.server)).toEqual(['Mail']);
    resetGuesses(r, 'Mail');
    expect(guessingServers(r)).toEqual([]);
    fs.rmSync(r, { recursive: true, force: true });
  });
});

describe('the wallet question budget (4 questions about a fact in 30 days) and the person\'s reset', () => {
  const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-timewallet-')); getDemoCredentials(r, { balance: 5200 }, 12); return r; };
  const ask = (root: string, site: string, min: number) => {
    const req = createRequest({ rpId: `https://${site}.example`, rpName: site, secretKeyHex: newAppKey().secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min }], purpose: 'A balance check' });
    return submitRequest(root, req, 'web');
  };
  const ladder = (root: string) => { for (const [i, min] of [9000, 8000, 7000, 6000].entries()) decide(root, ask(root, `ladder-${i}`, min).id, 'deny'); };
  it.each([['back 1 hour', -HOUR], ['back 1 day', -DAY], ['back 1 year', -YEAR]] as const)('questions already asked still count when the date reads %s', (_n, by) => {
    const r = vault(); ladder(r);
    expect(walletSummary(r, new Date(Date.now() + by)).budget.balance_usd.used).toBe(4);
    fs.rmSync(r, { recursive: true, force: true });
  });
  it('a reset the person made counts, and the questions after it count again', () => {
    const r = vault(); ladder(r);
    resetMonth(r, 'balance_usd', new Date(Date.now() + 1000));
    expect(walletSummary(r, new Date(Date.now() + 2000)).budget.balance_usd.used).toBe(0);
    fs.rmSync(r, { recursive: true, force: true });
  });
  it.each([['1 day', DAY], ['1 year', YEAR]] as const)('a reset stamped %s ahead (the date was wrong when the button was pressed) does not wipe the count for as long as the date stays behind it', (_n, ahead) => {
    const r = vault(); ladder(r);
    resetMonth(r, 'balance_usd', new Date(Date.now() + ahead));
    // the date is corrected: it is now the real time again, before the reset's stamp
    expect(walletSummary(r, new Date(Date.now() + 1000)).budget.balance_usd.used).toBe(4);
    fs.rmSync(r, { recursive: true, force: true });
  });
  it('the 30 day window by the date: the count is gone 31 days later (the rule itself), never an error', () => {
    const r = vault(); ladder(r);
    expect(walletSummary(r, new Date(Date.now() + 31 * DAY)).budget.balance_usd.used).toBe(0);
    fs.rmSync(r, { recursive: true, force: true });
  });
});
