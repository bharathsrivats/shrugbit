// The Verify page in plain words (2026-10-10, found walking the page in a browser): the history showed each question as a
// code ("atLeast:balance_usd:6000"), the budget column counted answers but said "questions", a disabled Allow on a question
// over the limit said "Some statements cannot be proven", the fact's unit read "(usd)", and its times were UTC shown as local.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequest, newAppKey } from '../src/verify/protocol.js';
import { appRequest, assess, decide, getDemoCredentials, isRelayed, loadWallet, submitRequest, walletSummary } from '../src/verify/holder.js';
import { askedText, renderVerify } from '../src/ui/verify.js';

describe('the Verify page says what was asked, in words', () => {
  it('each kind of question, as its consent card said it at the time', () => {
    const at = '2026-10-10T12:00:00Z';
    expect(askedText('atLeast:balance_usd:6000', at)).toBe('Bank balance is at least $6,000');
    expect(askedText('atMost:birth_date:20051010', at)).toBe('Age is 21 or older (born on or before 10 October 2005)');
    expect(askedText('atMost:birth_year:2005', at)).toBe('Born in 2005 or earlier');
    expect(askedText('inSet:region:CA,US', at)).toBe('Region is one of CA, US');
    expect(askedText('signin', at)).toBe('Sign in (a private name that only this app sees)');
    expect(askedText('chest:annual income:atLeast:100000', at)).toBe('Your annual income is at least 100,000');
    // Anything unreadable is shown as recorded, never dropped.
    expect(askedText('atLeast:balance_usd:lots', at)).toBe('atLeast:balance_usd:lots');
  });

  it('the page: history in words, refusals counted in the month (2026-10-11), and a refusal over the limit explained', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-verify-words-'));
    getDemoCredentials(root, { balance: 5200 }, 8);
    const shop = newAppKey();
    const ask = (min: number) => submitRequest(root, createRequest({ rpId: 'https://ladder-shop.example', rpName: 'Ladder Shop', secretKeyHex: shop.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min }], purpose: 'Price check' }), 'web');
    for (const min of [9000, 8000, 7000, 6000]) decide(root, ask(min).id, 'allow');
    ask(5000);
    const w = loadWallet(root);
    const cards = Object.values(w.pending).filter(p => p.status === 'pending').map(p => ({ p, ...assess(root, p), via: isRelayed(p) ? 'an app' : null }));
    const page = renderVerify({ summary: walletSummary(root), cards, focus: null }, 'n');
    expect(page).toContain('Bank balance is at least $9,000');
    expect(page).not.toContain('atLeast:balance_usd');
    expect(page).toContain('allowed; not true, so the app saw a refusal');
    expect(page).toContain('4 of 4 asked this month');
    expect(page).toContain('already asked about bank balance (USD) 4 different ways');
    expect(page).toContain('disabled title="Over the limit on questions: allowing would be refused"');
    // Times are marked UTC on the page and shown in the viewer's own time by its script, as on every other page.
    expect(page).toMatch(/<time datetime="[^"]+Z">\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC<\/time>/);
  });
  it("an app's own question says the app receives the answer, not a site", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-verify-app-card-'));
    const p = appRequest(root, { id: 'g_0123456789ab', vendor: 'ShopBot' }, [{ type: 'atLeast', attr: 'budget_usd', min: 500 }], 'Deals');
    const page = renderVerify({ summary: walletSummary(root), cards: [{ p, ...assess(root, p), via: null }], focus: null }, 'n');
    expect(page).toContain('ShopBot receives only yes for each line');
    expect(page).not.toContain('The site receives');
  });
  it('a site question an app passed on says so in the history: that app received the answer', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-verify-via-'));
    getDemoCredentials(root, { balance: 5200 }, 4);
    const bank = newAppKey();
    const p = submitRequest(root, createRequest({ rpId: 'https://bank.example', rpName: 'Example Bank', secretKeyHex: bank.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min: 1000 }], purpose: 'Deposit' }), 'app', 'g_0123456789ab');
    expect(decide(root, p.id, 'allow').status).toBe('allowed');
    const page = renderVerify({ summary: walletSummary(root), cards: [], focus: null, vendors: { g_0123456789ab: 'Trip app' } }, 'n');
    expect(page).toContain('Example Bank <span class="muted">via Trip app</span>');
  });
});
