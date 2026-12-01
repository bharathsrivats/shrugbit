// One budget book (2026-10-11). The Market kept its own budgets by kind of thing (furniture, audio,
// outdoor) while Verify kept the overall shopping budget: two places for one kind of fact, so a budget stated on one page was
// not the one proven on the other. And a new vault was given made-up Market budgets ($450, $250, $150) the moment the Market
// was opened. Now every budget lives in the wallet, both pages show the same numbers, and a vault starts with none.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProfile, updateProfile, respondToOffer, postSignal, localMatch, OFFERS, issueCredentials } from '../src/market/market.js';
import { readBudgets, setCategoryBudgets, unusedCredentials, walletSummary } from '../src/verify/holder.js';
import { renderVerify } from '../src/ui/verify.js';
import { renderMarket } from '../src/ui/market.js';

const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-budget-book-'));
const desk = OFFERS.find(o => o.id === 'o-desk')!;

describe('one budget book', () => {
  it('a new vault states no budget for the person', () => {
    const root = fresh();
    loadProfile(root);
    expect(readBudgets(root).byCategory).toEqual({});
    expect(localMatch(loadProfile(root), desk, readBudgets(root).byCategory)).toMatchObject({ match: false, reasons: expect.arrayContaining(['you have not stated a furniture budget']) });
  });
  it('a budget set on the Market is the wallet\'s, and Verify shows it', () => {
    const root = fresh();
    updateProfile({ budgets: { furniture: 600 } }, root);
    expect(readBudgets(root).byCategory).toEqual({ furniture: 600 });
    expect(walletSummary(root).budgets).toEqual({ furniture: 600 });
    expect(renderVerify({ summary: walletSummary(root), cards: [], focus: null }, 'n')).toContain('furniture $600 (stated by you)');
    expect(fs.readFileSync(path.join(root, 'market-private.json'), 'utf8')).not.toContain('budgets');
  });
  it('the Market proves the wallet\'s budget, and with none stated sends nothing and spends no credential', () => {
    const root = fresh();
    updateProfile({ region: 'US' }, root);
    issueCredentials(2, root);
    const unused = () => unusedCredentials(root, 'region', loadProfile(root).region);
    expect(() => respondToOffer('o-desk', root)).toThrow(/not stated a furniture budget/);
    expect(() => postSignal('furniture', 200, root)).toThrow(/not stated a furniture budget/);
    expect(unused()).toBe(2);
    setCategoryBudgets(root, { furniture: 300 });
    expect(() => respondToOffer('o-desk', root)).toThrow(/below \$350/);
    expect(unused()).toBe(2);
    setCategoryBudgets(root, { furniture: 400 });
    expect(respondToOffer('o-desk', root).verified).toBe(true);
    expect(unused()).toBe(1);
  });
  it('budgets saved by an earlier version move into the wallet once; one the wallet already holds is kept', () => {
    const root = fresh();
    setCategoryBudgets(root, { furniture: 700 });
    const file = path.join(root, 'market-private.json');
    fs.writeFileSync(file, JSON.stringify({ budgets: { furniture: 500, audio: 200 }, region: 'US', floors: { monthlyCents: 300, trainingCents: 5000 }, matches: {}, signals: [], unlocked: [], accepted: {}, packs: [] }));
    loadProfile(root);
    expect(readBudgets(root).byCategory).toEqual({ furniture: 700, audio: 200 });
    expect(fs.readFileSync(file, 'utf8')).not.toContain('budgets');
  });
  it('the Market page offers every kind, empty until stated, and names the one book', () => {
    const root = fresh();
    const page = renderMarket(loadProfile(root), readBudgets(root), [], 0, 'n');
    for (const k of ['furniture', 'audio', 'outdoor']) expect(page).toContain(`name="b_${k}" min="0" max="16777215" value="" placeholder="not set"`);
    expect(page).toContain('kept in your Verify wallet');
  });
});

describe('one budget book on the Verify page (found walking the demo vault, 2026-10-11)', () => {
  it("an earlier version's Market budgets show on Verify before the Market page is ever opened", async () => {
    const { createUiServer } = await import('../src/server.js');
    const net = await import('node:net');
    const http = await import('node:http');
    const root = fresh();
    fs.writeFileSync(path.join(root, 'market-private.json'), JSON.stringify({ budgets: { furniture: 450, audio: 250 }, region: 'US', floors: { monthlyCents: 300, trainingCents: 5000 }, matches: {}, signals: [], unlocked: [], accepted: {}, packs: [] }));
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as import('node:net').AddressInfo).port; s.close(() => res(p)); }); });
    const server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    try {
      const page = await new Promise<string>((res, rej) => http.get({ host: '127.0.0.1', port, path: '/verify', headers: { Host: `127.0.0.1:${port}` } }, x => { let b = ''; x.on('data', d => { b += d; }); x.on('end', () => res(b)); }).on('error', rej));
      expect(page).toContain('audio $250, furniture $450 (stated by you)');
      // A vault with no earlier profile gets none written by looking at Verify.
      const other = fresh();
      const { migrateLegacyProfile } = await import('../src/market/market.js');
      migrateLegacyProfile(other);
      expect(fs.existsSync(path.join(other, 'market-private.json'))).toBe(false);
    } finally { server.close(); }
  });
});
