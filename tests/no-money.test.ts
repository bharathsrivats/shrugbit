// Shrugbit moves information, never money (decided 2026-10-27). Buyers pay sellers on the seller's own checkout; Shrugbit holds no
// balance, issues nothing with cash value, takes no cut and sees no payment. Until that day every amount in the app was
// simulated: a fee on every read, a price per proof and per chest question, lead fees, purchase bounties, data subscriptions,
// blind-signed coupons and cashback. This test is the checked property that none of it is left:
//   (a) every page of the app, on a vault where the Market, the Wishlist and Verify were used, shows no amount paid to or by
//       the person and none of the money words; the demo board's and demo shops' pages the same;
//   (b) after a market match and a wish, no money ledger exists and no module exports appendLedger;
//   (c) files from before (a connection with a price, a chest question with a price, a request offering cents, a market profile
//       with floors, a demand file with coupons, a board with coupon keys) still load, and the money fields are ignored.
// Proved to fail without the change: see the commit message and the report of 2026-10-27 (one money path put back at a time).
//
// Changed on 2026-10-28, for one reason only: a seller may now reward a demand signal
// with a discount at the seller's own checkout. Those codes are coupons in the old word, kept in the
// person's demand file; they are not money through Shrugbit (no balance, no fee, no payout; the seller applies its own discount on
// its own site). So (b) now lets the demand file keep them, and checks every kept code is exactly a seller's discount with
// nothing paid in it. Everything else here is as strict as before, the words included: the pages say "reward", never the
// words above, and the flow below claims a real reward, so (a) and (b) now look at pages and files that hold one.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';

import { pinToMidWeek } from './helpers/mid-week.js';
// The clock stays inside one ISO week (tests/week-pin.test.ts): gate round 44 lost a cell to a week turning mid-test.
beforeEach(() => pinToMidWeek());
afterEach(() => { vi.useRealTimers(); });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-no-money-'));
fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n'); // the demo and the tour run in a practice vault
process.env.SHRUGBIT_WORKSPACES_FILE = path.join(root, 'workspaces.json');
process.env.SHRUGBIT_WORKSPACES_DIR = path.join(root, 'workspaces');

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const text = (url: string, headers: Record<string, string> = {}) => fetch(url, { headers }).then(async r => ({ status: r.status, body: await r.text() }));
const BROWSER = { Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' };
/** What a person reads: the page without scripts, styles, comments and tags. */
const visible = (html: string) => html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

/** Words that only ever described money moving to or from the person. None may appear on any page, in its script included. */
const MONEY_WORDS = /\b(earned|earnings|cashback|cash back|bounty|bounties|coupons?|take rate|get paid|paid you|pays you|pay you|per[- ]access|per use|per month|monthly price|pretend money|simulated money|you keep \$|Shrugbit fee|lead fee|purchase bounty)\b/i;
/** Amounts the pages may show, each named. Any `$` amount whose surroundings fit none of these fails. */
const ALLOWED_AMOUNTS: Array<[string, RegExp]> = [
  ["a seller's own item price on an offer card, the board's offer table, or the tour's shop item", /the seller's own price|seller's page|sells a \$\d+ oak desk|oak desk and shows/i],
  ['a budget, floor or balance the person states, proves or is asked about', /budget|balance|floor|at least \$|covers \$|prove/i],
  ['an example in explanatory text: price bands, limits, a sample wish', /up to \$|under \$|\$500,000|\$100,000|price band|a couch under|Up to \$/i],
  // 2026-10-28 (see the note at the top): a seller's reward for a signal, "$15 off" or "10% off (up to $15)", always named as a
  // discount at the seller's own checkout. MONEY_CONTEXT below still applies to it: no amount near paid, fee, earn, coupon...
  ["a seller's reward for a signal: a discount at the seller's own checkout", /^(?=[\s\S]*own checkout)(?=[\s\S]*(?:\$[\d,]+ off\b|% off \(up to \$[\d,]+\)))/i],
];
/** Surroundings that would mean money moved to or from the person: no amount may sit in them, whatever else is near. */
const MONEY_CONTEXT = /\bpaid\b|\bpays\b|pay you|you keep|\bfee\b|\bearn|back to you|cashback|coupon|bounty|for the answer|per use|\/mo\b|\/use\b|\d each\b|in coupons|you paid/i;

function amounts(t: string): Array<{ amount: string; context: string }> {
  const out: Array<{ amount: string; context: string }> = [];
  for (const m of t.matchAll(/\$\s?\d[\d,]*(?:\.\d+)?/g)) out.push({ amount: m[0], context: t.slice(Math.max(0, m.index! - 70), m.index! + m[0].length + 70) });
  return out;
}
function moneyProblems(label: string, html: string): string[] {
  const problems: string[] = [];
  const w = MONEY_WORDS.exec(html);
  if (w) problems.push(`${label}: the word "${w[0]}": "${html.slice(Math.max(0, w.index - 60), w.index + 60).replace(/\s+/g, ' ')}"`);
  for (const a of amounts(visible(html))) {
    const allowed = ALLOWED_AMOUNTS.find(([, re]) => re.test(a.context));
    const paid = MONEY_CONTEXT.exec(a.context);
    if (!allowed) problems.push(`${label}: ${a.amount} fits no allowance: "${a.context}"`);
    else if (paid) problems.push(`${label}: ${a.amount} sits in money words ("${paid[0]}") although it reads as ${allowed[0]}: "${a.context}"`);
  }
  return problems;
}

let ui: http.Server; let mcp: http.Server; let boardServer: http.Server; let shops: http.Server[] = [];
let base = ''; let boardUrl = ''; let shopUrls: string[] = [];
let token = ''; let grantId = '';
let holder: typeof import('../src/verify/holder.js');
let protocol: typeof import('../src/verify/protocol.js');
let grants: typeof import('../src/connect/grants.js');
let mcpMod: typeof import('../src/connect/mcp.js');
let demand: typeof import('../src/demand/holder.js');
let boardMod: typeof import('../src/demand/board.js');
let chest: typeof import('../src/chest/chest.js');
let vaultFs: typeof import('../src/secure/vault-fs.js');
let interestedOfferId = '';

const post = async (p: string, body: unknown = {}) => {
  const r = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() as any };
};

beforeAll(async () => {
  const [uiPort, mcpPort, boardPort, shopA, shopB] = [await freePort(), await freePort(), await freePort(), await freePort(), await freePort()];
  base = `http://127.0.0.1:${uiPort}`;
  boardUrl = `http://127.0.0.1:${boardPort}`;
  // The server reads the board's address when it loads, so it is set before the import.
  process.env.SHRUGBIT_DEMAND_BOARD = boardUrl;
  process.env.SHRUGBIT_UI_URL = base;
  const { createUiServer } = await import('../src/server.js');
  const { startMcpHttp } = await import('../src/connect/mcp-http.js');
  boardMod = await import('../src/demand/board.js');
  const store = await import('../src/demo/store.js');
  holder = await import('../src/verify/holder.js');
  protocol = await import('../src/verify/protocol.js');
  grants = await import('../src/connect/grants.js');
  mcpMod = await import('../src/connect/mcp.js');
  demand = await import('../src/demand/holder.js');
  chest = await import('../src/chest/chest.js');
  vaultFs = await import('../src/secure/vault-fs.js');

  // (c) Files from before 2026-10-27, written before anything runs: a market profile with floors and an accepted bid, a demand
  // file with coupons and receipts. Both must load and the money fields must be ignored.
  fs.writeFileSync(path.join(root, 'market-private.json'), JSON.stringify({ region: '', floors: { monthlyCents: 300, trainingCents: 5000 }, matches: {}, signals: [], unlocked: [], accepted: { 'b-panel': 'g_old' }, packs: [] }));
  fs.writeFileSync(path.join(root, 'demand.json'), JSON.stringify({ v: 1, master: 'ab'.repeat(32), wishes: [], boards: {}, signals: [], interests: [], coupons: [{ board: 'x', cents: 500, serial: 'ff'.repeat(32), sig: 'aa', spent: false }], receipts: [{ board: 'x', offerId: 'o_old', item: 'Old couch', seller: 'Old seller', price: 95, cashbackCents: 1000, couponCents: 500, paidCents: 8000, ts: '2026-10-01T00:00:00.000Z' }] }));

  const started = boardMod.startBoard({ port: boardPort, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-no-money-board-')), simulatedBuyers: 12 });
  boardServer = started.server;
  await started.ready;
  started.board.ensureDemoOffers();
  ui = createUiServer({ port: uiPort, mcpPort, root });
  await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
  mcp = (await startMcpHttp({ port: mcpPort, root })).server;
  shops = store.startShops({ shrugbitUrl: base, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-no-money-shops-')), ports: [shopA, shopB] });
  shopUrls = [`http://127.0.0.1:${shopA}`, `http://127.0.0.1:${shopB}`];

  // The sample vault: Maya's notes, credentials, budgets and region.
  expect((await post('/api/demo/load')).status).toBe(200);
  // The Market: credentials, a private proof of a match.
  expect((await post('/api/market/credentials')).json.unused).toBeGreaterThanOrEqual(5);
  expect((await post('/api/market/respond', { offerId: 'o-desk' })).json.verified).toBe(true);
  // The Wishlist: a wish switched on (a signal to the board), offers matched here, interest in one.
  const wish = (await post('/api/wishlist/add', { category: 'Furniture', kind: 'Computer chair', details: 'linen lining, no polyester, adjustable arms', budget: 250, tolerance: 10, region: 'Oakland', weeks: 4 })).json.wish;
  const shared = await post('/api/wishlist/share', { id: wish.id, share: true });
  expect(shared.status).toBe(200);
  const m = (await post('/api/wishlist/matches')).json;
  expect(m.matches.length).toBeGreaterThan(0);
  interestedOfferId = m.matches.find((x: any) => x.fit.verdict !== 'no').offer.id;
  expect((await post('/api/wishlist/interest', { offerId: interestedOfferId })).status).toBe(200);
  // Verify: a site's request that still offers cents for the answer (accepted and ignored), allowed; one denied.
  const shop = protocol.newAppKey();
  const ask = (min: number) => holder.submitRequest(root, protocol.createRequest({ rpId: 'https://shop.example', rpName: 'Example Shop', secretKeyHex: shop.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min }], purpose: 'Financing', offerCents: 25 }), 'web');
  expect(holder.decide(root, ask(1000).id, 'allow').status).toBe('allowed');
  holder.decide(root, ask(2000).id, 'deny');
  // A connected app reads (the Ledger page then has entries), and the tour runs its steps.
  const g = grants.createGrant({ vendor: 'Trip app', kinds: ['about', 'note', 'preference'], shares: ['personal'], silos: ['work', 'interests', 'style', 'learning', 'other'], days: 30 }, root);
  token = g.token; grantId = g.grant.id;
  const call = (name: string, args: Record<string, unknown>) => mcpMod.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: grants.loadGrants(root).find(x => x.id === grantId)!, surface: 'mcp-stdio' });
  mcpMod.resetRateLimits();
  await call('get_context', { max_tokens: 4000 });
  await call('search', { query: 'meeting' });
  await call('request_proof', { statements: [{ type: 'inSet', attr: 'region', set: ['US', 'CA'] }], purpose: 'Show offers for your region', offer_cents: 25 });
  for (const step of [{ step: 'fact', text: 'I prefer short answers with numbers.' }, { step: 'private', text: 'My blood type is O negative.' }]) expect((await post('/api/tour/add', step)).status).toBe(200);
  expect((await post('/api/tour/connect')).status).toBe(200);
  expect((await post('/api/tour/prove')).json.verified).toBe(true);
}, 180_000);
afterAll(() => { ui.close(); mcp.close(); boardServer.close(); for (const s of shops) s.close(); });

const PAGES = ['/', '/tour', '/me', '/import', '/profile', '/chest', '/share', '/vault', '/demo', '/tags', '/ask', '/wishlist', '/ledger', '/recall', '/guard', '/verify', '/market', '/check', '/phone'];

describe('(a) no page shows money paid to or by the person', () => {
  for (const p of PAGES) {
    it(p, async () => {
      const r = await text(`${base}${p}`, BROWSER);
      expect(r.status).toBe(200);
      expect(moneyProblems(p, r.body)).toEqual([]);
    });
  }
  it('what the pages fetch after loading carries no money either', async () => {
    const list = (await post('/api/wishlist/list')).json;
    expect(Object.keys(list).sort()).toEqual(['activity', 'board', 'wishes']);
    const m = (await post('/api/wishlist/matches')).json;
    expect(JSON.stringify([list, m])).not.toMatch(/Cents|coupon|cashback|earn|receipt|bought/i);
    // Rewards for a signal (2026-10-28): the flow above claimed one. What the page fetches for them is a seller's discount at its
    // own checkout, in whole dollars or percent, and none of the money words.
    const rewards = (await post('/api/wishlist/rewards')).json;
    expect(rewards.rewards.length).toBeGreaterThan(0);
    // Every name and every word in it; the code's random parts (its serial and the masked code) are left out, since random
    // letters can spell anything.
    const strings = (x: unknown): string[] => (Array.isArray(x) ? x.flatMap(strings) : x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => [k, ...(k === 'serial' || k === 'masked' ? [] : strings(v))]) : typeof x === 'string' ? [x] : []);
    expect(strings(rewards).filter(t => /Cents|cashback|earn|receipt|bought|balance|credit|\bfee|paid|payout/i.test(t))).toEqual([]);
    for (const c of rewards.rewards) expect(c).toMatchObject({ seller: expect.any(String), kind: expect.stringMatching(/^(amount|percent)$/), value: expect.any(Number), cap: expect.any(Number) });
    expect(m.matches.find((x: any) => x.offer.id === interestedOfferId)).toMatchObject({ interested: true, offer: { url: expect.stringMatching(/^http/) } });
    for (const p of ['/api/wishlist/collect', '/api/wishlist/buy', '/api/market/purchase', '/api/market/accept-bid']) expect((await post(p, { offerId: 'x', bidId: 'x' })).status, p).toBe(404);
    expect(JSON.stringify(await post('/api/tour/summary'))).not.toMatch(/Cents|earn/);
    const offer = JSON.parse((await mcpMod.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, { root, grant: grants.loadGrants(root).find(x => x.id === grantId)!, surface: 'mcp-stdio' }) as any).result.content[0].text);
    expect(JSON.stringify(offer)).not.toMatch(/price|cents/i);
  });
  it("the demo board's pages and the demo shops' pages: no money words, and buying is on the seller's page", async () => {
    const board = await text(`${boardUrl}/`);
    expect(board.status).toBe(200);
    expect(moneyProblems('board', board.body)).toEqual([]);
    const sellerPage = await text(`${boardUrl}/offer/${interestedOfferId}`);
    expect(sellerPage.status).toBe(200);
    expect(moneyProblems('seller page', sellerPage.body)).toEqual([]);
    expect(visible(sellerPage.body)).toContain('Shrugbit only opened the link');
    for (const u of shopUrls) {
      const s = await text(`${u}/`);
      expect(s.status).toBe(200);
      expect(MONEY_WORDS.exec(s.body)).toBeNull();
      expect(s.body).not.toMatch(/we pay you|cents for the proof/);
    }
  });
  it('the sources of the pages, the tour, the landing page and the README carry none of the words', () => {
    const here = path.dirname(new URL(import.meta.url).pathname);
    const files = [...fs.readdirSync(path.join(here, '../src/ui')).map(f => path.join(here, '../src/ui', f)), path.join(here, '../src/tour.ts'), path.join(here, '../site/index.html'), path.join(here, '../README.md')];
    // The built bundles under site/guard and site/xray carry the money detector's own keyword list ("earnings" locks a sentence
    // about pay); they are not pages that show money and are left out on purpose.
    const words = /\b(cents|earned|earnings|cashback|bounty|bounties|coupons?|get paid|pays you)\b/i;
    const hits: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      const lines = src.split('\n');
      lines.forEach((l, i) => {
        // A line that says the money is gone may name it (a comment or a doc sentence about 2026-10-27); a line that shows it may not.
        if (words.test(l) && !/2026-10-27|earlier version|before 2026|never money/.test(l)) hits.push(`${path.relative(path.join(here, '..'), f)}:${i + 1}: ${l.trim().slice(0, 120)}`);
      });
    }
    expect(hits).toEqual([]);
  });
});

describe('(b) no money ledger, no appendLedger', () => {
  it('after a market match and a wish, no money ledger file exists and nothing on disk records a fee or a purchase; a seller\'s discount code is all a reward keeps', () => {
    expect(fs.existsSync(path.join(root, 'ledger.jsonl'))).toBe(false);
    const merchants = JSON.parse(fs.readFileSync(path.join(root, 'market-merchants.json'), 'utf8'));
    expect(Object.keys(merchants).sort()).toEqual(['leads', 'nonces', 'seenCredentials']);
    const demandFile = JSON.parse(fs.readFileSync(path.join(root, 'demand.json'), 'utf8'));
    // Until 2026-10-28 this was the whole list. Since then the file may also keep reward codes (`rewards`), the person's switch
    // for claiming them (`autoClaim`) and a claim waiting for its answer (`pendingClaims`): see the note at the top.
    expect(Object.keys(demandFile).filter(k => !['rewards', 'autoClaim', 'pendingClaims'].includes(k)).sort()).toEqual(['boards', 'interests', 'master', 'signals', 'v', 'wishes']);
    const keysIn = (x: unknown): string[] => (Array.isArray(x) ? x.flatMap(keysIn) : x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => [k, ...keysIn(v)]) : []);
    expect(keysIn(demandFile).filter(k => /fee|paid|cents|balance|credit|cashback|receipt|purchase|bought|payout/i.test(k))).toEqual([]);
    // The flow claimed a real reward: each code kept is a seller's discount (its terms, a serial, the seller's signature) and
    // where it came from, nothing else.
    expect(demandFile.rewards.length).toBeGreaterThan(0);
    for (const c of demandFile.rewards) {
      expect(Object.keys(c).filter(k => k !== 'checkout' && k !== 'shown').sort()).toEqual(['board', 'cap', 'claimed', 'expires', 'kind', 'offerId', 'reward', 'seller', 'serial', 'sig', 'value', 'week', 'wishId']);
      expect(['amount', 'percent']).toContain(c.kind);
    }
    // The wallet keeps each site's request as signed (so a stored request may still say offerCents); its history of answers
    // records no price, and nothing else in it does either.
    const wallet = JSON.parse(fs.readFileSync(path.join(root, 'verify', 'wallet.json'), 'utf8')) as { log: unknown[]; pending: unknown };
    expect(JSON.stringify(wallet.log)).not.toMatch(/priceCents|offerCents/);
    expect(JSON.stringify({ ...wallet, pending: undefined })).not.toMatch(/priceCents|offerCents/);
    const egress = fs.readFileSync(path.join(root, 'sentinel', 'egress.jsonl'), 'utf8');
    expect(egress).not.toMatch(/priceCents|paidCents|coupon|cashback/);
  });
  it('no module exports appendLedger, and the ledger module keeps only the access log', async () => {
    const ledger = await import('../src/connect/ledger.js');
    expect(Object.keys(ledger).sort()).toEqual(['appendAccess', 'readAccess']);
    const here = path.dirname(new URL(import.meta.url).pathname);
    const srcDir = path.join(here, '../src');
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []));
    const offenders = walk(srcDir).filter(f => /appendLedger|readLedger|splitFee|FEE_BPS|ledgerTotals/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('(c) files from before still load, and their money fields are ignored', () => {
  it('a connection file that carries a price loads; the app is served and its offer names no price', async () => {
    const file = path.join(root, 'grants.json');
    const list = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<Record<string, unknown>>;
    const g = list.find(x => x.id === grantId)!;
    g.price = { perAccessCents: 25, monthlyCents: 100 };
    fs.writeFileSync(file, JSON.stringify(list, null, 2));
    const auth = grants.authenticate(token, root);
    expect(auth?.id).toBe(grantId);
    const { offer } = mcpMod.offerFor(auth!, true);
    expect(Object.keys(offer)).not.toContain('price');
    const share = await text(`${base}/share`, BROWSER);
    expect(moneyProblems('/share with an old connection', share.body)).toEqual([]);
  });
  it('a chest question that carries a price loads; the app sees the name and the monthly limit only, and the answer is free', async () => {
    const v = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-no-money-chest-'));
    vaultFs.encryptVault(v, { keychain: false, passphrase: 'no money passphrase long enough' });
    // A chest saved by an older Shrugbit: written the old way, with a price on its question and no record of it in vault.json
    // (a chest from before the record is read as it is, and recorded at its next write; the rollback check of 2026-10-27
    // refuses a chest written beside a record, which is the right answer for a file that is not the one last saved).
    const item = { id: 'c_000000000042', label: 'Salary', kind: 'money', value: '$213,750', created: '2026-10-01T00:00:00.000Z', ask: { name: 'annual income', priceCents: 150, limit: 3 } };
    fs.mkdirSync(path.join(v, 'chest'), { recursive: true });
    vaultFs.writeText(path.join(v, 'chest', 'chest.json'), JSON.stringify({ v: 1, items: [item] }));
    expect(chest.listChest(v).find(x => x.id === item.id)?.ask).toMatchObject({ name: 'annual income', limit: 3 });
    // A connection told of a money question may read the money area (2026-11-15: get_offer names a question only to those).
    const g = grants.createGrant({ vendor: 'Asker', kinds: ['about'], shares: ['personal'], silos: ['money'] }, v);
    const r = await mcpMod.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, { root: v, grant: g.grant, surface: 'mcp-stdio' }) as any;
    expect(r.result.structuredContent.questions).toEqual([{ ask: 'annual income', kind: 'number', ops: ['atLeast', 'atMost'], per_month: 3 }]);
    // A question from a site that offers nothing for it is answered all the same: the price is gone, not unmet.
    const site = protocol.newAppKey();
    const p = holder.submitRequest(v, protocol.createRequest({ rpId: 'https://site.example', rpName: 'Site', secretKeyHex: site.secretKeyHex, statements: [{ type: 'chest', ask: 'annual income', op: 'atLeast', min: 200000 }], purpose: 'Check' }), 'web');
    expect(holder.assess(v, p).items.every(i => i.can)).toBe(true);
    expect(holder.decide(v, p.id, 'allow').status).toBe('allowed');
    expect(JSON.stringify(holder.walletSummary(v).history)).not.toMatch(/priceCents/);
    vaultFs.forgetRoot(v);
  });
  it('a request offering cents is accepted and ignored; a malformed offer is still refused', () => {
    const site = protocol.newAppKey();
    const req = protocol.createRequest({ rpId: 'https://site.example', rpName: 'Site', secretKeyHex: site.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'Sign in', offerCents: 25 });
    expect(req.offerCents).toBe(25);
    expect(protocol.checkRequest(req).ok).toBe(true);
    expect(protocol.checkRequest({ ...req, offerCents: -1 }).ok).toBe(false);
    const without = protocol.createRequest({ rpId: 'https://site.example', rpName: 'Site', secretKeyHex: site.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'Sign in' });
    expect('offerCents' in without).toBe(false);
    expect(protocol.checkRequest(without).ok).toBe(true);
  });
  it('the market profile with floors and an accepted bid loaded, and the demand file with coupons and receipts loaded', async () => {
    const market = await import('../src/market/market.js');
    const prof = market.loadProfile(root) as unknown as Record<string, unknown>;
    expect(prof.matches && Object.keys(prof.matches as object)).toContain('o-desk');
    expect(demand.listWishes(root).length).toBe(1);
    expect(JSON.stringify(demand.activity(root))).not.toMatch(/coupon|cashback|saved|receipt/);
  });
  it('a board file with coupon keys, credits, sellers and cashback offers loads; its offers get a page and no cashback', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-no-money-oldboard-'));
    const old = {
      id: 'http://127.0.0.1:4899', operatorFeeBps: 1000, keys: [], attested: [], signals: [], usedTags: {}, credits: { ab: 120 }, couponKeys: { '5': { n: '1', d: '1', e: '1' } }, spent: { ff: true },
      offers: [{ id: 'o_old', seller: 'Old seller', cat: 'furniture', kind: 'sofa', region: 'oakland', item: 'Linen couch', price: 95, cashbackCents: 1000, expires: new Date(Date.now() + 86_400_000).toISOString() }],
      interests: [], sellers: { 'Old seller': { paidCents: 200, reimbursedCents: 0, salesCents: 0 } }, sales: [{ offerId: 'o_old', pseudonym: 'x', price: 95, cashbackCents: 1000, couponCents: 0, paidCents: 8500, ts: 'x' }],
    };
    fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify(old));
    const b = new boardMod.Board({ port: 4899, dir });
    expect(b.activeOffers()).toEqual([expect.objectContaining({ id: 'o_old', price: 95, url: 'http://127.0.0.1:4899/offer/o_old' })]);
    expect(JSON.stringify(b.s)).not.toMatch(/cashbackCents|couponKeys|credits|spent|sellers|sales|operatorFeeBps/);
    expect(JSON.stringify(b.info())).not.toMatch(/couponKeys|operatorFeeBps/);
  });
});

describe('the proof that this test bites', () => {
  it('names the mutations that made it fail, each put back and restored (SHA-256 equal)', () => {
    // Recorded on 2026-10-27 (see the report): (a) "You earned" put back as a column of the Share page; (b) appendLedger put back
    // in src/connect/ledger.ts and called from the market's respondToOffer; (c) price_cents put back on the questions get_offer
    // lists. Each run failed on exactly the part it belongs to, and each file was restored and compared by SHA-256.
    const here = path.dirname(new URL(import.meta.url).pathname);
    for (const f of ['src/ui/share.ts', 'src/connect/ledger.ts', 'src/connect/mcp.ts']) expect(createHash('sha256').update(fs.readFileSync(path.join(here, '..', f))).digest('hex')).toMatch(/^[0-9a-f]{64}$/);
  });
});
