// Never charge more than offered (2026-11-27). A floor or the fair-asker rule used to write a price above what the asker offered
// (offer 5, floor 30, charged 30). Now such an Allow is refused, and no receipt ever carries a price above its offer. Graded on the
// receipts written to disk, through the real decide(). Made-up data only.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ed25519 } from '@noble/curves/ed25519.js';
import { describe, it, expect, afterAll } from 'vitest';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { addItem } from '../src/context/vault.js';
import { entryDigest, readChain, sha256 } from '../src/sentinel/chain.js';
import { createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';
import { decide, getDemoCredentials, loadWallet, submitRequest, walletSummary } from '../src/verify/holder.js';
import { setAgentRewards, AGENT_REWARDS_FILE } from '../src/demand/rewards-setting.js';
import { checkLedger, LEDGER_FILE, pricingState, receiptBytes, recordReceipt, rewardCounts, UNIT, verifyReceipt, type Receipt, type ReceiptBody } from '../src/demand/rewards-ledger.js';
import { fairPercentFor, minimumFor, pricedRight, PRICING_FILE, quote, readRules, setRules, loadRules } from '../src/demand/rewards-pricing.js';
import { checkExport, ledgerExport, makeStatement, verdictText } from '../src/demand/rewards-statement.js';
import { renderVerify, rewardsCard } from '../src/ui/verify.js';
import { elementsWith, press, runPage, stub } from './helpers/page-vm.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { encryptVault, forgetRoot } from '../src/secure/vault-fs.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rewards-over-offer-'));
  dirs.push(root);
  getDemoCredentials(root, { balance: 5273, region: 'US' }, 12);
  setAgentRewards(true, root);
  return root;
}
const key = newAppKey();
function ask(root: string, min: number, price: number, decision: 'allow' | 'deny' = 'allow') {
  const statements: Statement[] = [{ type: 'atLeast', attr: 'balance_usd', min }];
  const req = createRequest({ rpId: 'https://made-up-shop.example', rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements, purpose: 'Made-up check', priceCredits: price });
  const done = decide(root, submitRequest(root, req, 'web').id, decision);
  return { done, receipt: checkLedger(root).receipts.at(-1)! };
}

describe('never charge more than offered', () => {
  it('a floor above the offer: refused, and the receipt charges no more than the offer', () => {
    const root = vault();
    setRules({ floors: { money: 30 } }, root);
    const { done, receipt } = ask(root, 1000, 5);
    expect(receipt.price).toBeLessThanOrEqual(5);
    expect(receipt.decision).toBe('refused');
    expect(done.status).toBe('failed');
    expect(done.response).toBeUndefined();
  });
  it('the fair-asker rule never pushes a charge past the offer, answered or denied', () => {
    const root = vault();
    setRules({ floors: { money: 80 }, fairAsker: true }, root);
    for (const [i, decision] of (['deny', 'deny', 'allow', 'deny'] as const).entries()) {
      const { receipt } = ask(root, 1000 + i * 100, 100, decision);
      expect(receipt.price).toBeLessThanOrEqual(100);
    }
  });
});

// ------------------------------------------------------------------------------------------------------------------ adversarial

const BAL = (min: number): Statement => ({ type: 'atLeast', attr: 'balance_usd', min });
const SHOP = 'https://made-up-shop.example';
const signed = (min: number, price: unknown, rpId = SHOP) => createRequest({ rpId, rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements: [BAL(min)], purpose: 'Made-up check', ttlSeconds: 80_000, ...(price === undefined ? {} : { priceCredits: price as number }) });
const receipts = (root: string): Receipt[] => readChain<Receipt>(path.join(root, LEDGER_FILE)).entries.map(e => e.data);
const grantFor = (root: string): Grant => createGrant({ vendor: 'Made-up agent', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root).grant;
const rpc = async (root: string, g: Grant, method: string, params: Record<string, unknown> = {}) => {
  resetRateLimits();
  return await handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as any;
};
const call = (root: string, g: Grant, name: string, args: Record<string, unknown>) => rpc(root, g, 'tools/call', { name, arguments: args });
/** Everything in a receipt that does not differ by construction between two decisions. */
const shape = (r: Receipt) => ({ price: r.price, decision: r.decision, pricing: r.pricing, keys: Object.keys(r).sort() });

describe('every rule, every offer: the charge is never above the offer', () => {
  it('the whole cross-product of percent, floor, multiplier, questions, kind and offer', () => {
    let cells = 0;
    for (const proofPercent of [0, 1, 50, 99, 100]) for (const floor of [0, 1, 5, 30, 9999, 10_000]) for (const fairAsker of [false, true])
      for (const questions of [1, 2, 3, 9, 50]) for (const kind of ['proof', 'other'] as const) {
        let last = -1;
        for (const asked of [0, 1, 2, 4, 5, 6, 29, 30, 31, 37, 38, 90, 9999, 10_000]) {
          const rules = { proofPercent, floors: (floor ? { money: floor } : {}) as Record<string, number>, fairAsker };
          const q = quote(rules, asked, { kind, areas: ['money'], questions });
          const min = minimumFor(floor, fairAsker ? fairPercentFor(questions) : 100);
          const noFloor = quote({ ...rules, floors: {} }, asked, { kind, areas: ['money'], questions });
          expect(Number.isInteger(q.price) && q.price >= 0 && q.price <= asked, `${JSON.stringify(rules)} ${asked} ${q.price}`).toBe(true);
          expect(q.meets).toBe(asked >= min);
          expect(q.pricing ? pricedRight(q.price, q.pricing) : q.price === asked).toBe(true);
          // No rule changed the number: no record, the receipt is as it was before the rules.
          if (q.price === asked && !(q.pricing && 'floor' in q.pricing)) expect(q.pricing).toBeUndefined();
          expect(q.price).toBeGreaterThanOrEqual(last);
          // Below the floor: charged and recorded exactly as if there were no floor.
          if (!q.meets) expect([q.price, q.pricing]).toEqual([noFloor.price, noFloor.pricing]);
          else expect(q.price).toBeGreaterThanOrEqual(Math.min(min, asked));
          last = q.price; cells++;
        }
      }
    expect(cells).toBe(5 * 6 * 2 * 5 * 2 * 14);
  });
});

describe('prices that are not prices', () => {
  const BAD: unknown[] = [-1, -10_000, 2.5, 0.1, 10_001, Number.MAX_SAFE_INTEGER, 1e300, Number.NaN, Infinity, '5', null, true, [5], {}];
  it('negative, huge, non-integer and non-number prices are refused at both doors, with the floor set and nothing written', async () => {
    const root = vault();
    setRules({ floors: { money: 30 } }, root);
    const g = grantFor(root);
    for (const bad of BAD) {
      expect(() => submitRequest(root, signed(1000, bad), 'web'), String(bad)).toThrow();
      if (bad === null) continue; // an app's null price_credits is "no price" at the MCP door
      const r = (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up check', price_credits: bad })).result;
      // NaN and Infinity become null on a real wire; here they arrive as given and are refused.
      expect(r.isError, String(bad)).toBe(true);
    }
    expect(Object.keys(loadWallet(root).pending)).toEqual([]);
    expect(receipts(root)).toEqual([]);
  });
  it('bad rules are refused and the saved ones stay', () => {
    const root = vault();
    setRules({ proofPercent: 50, floors: { money: 30 }, fairAsker: true }, root);
    const saved = fs.readFileSync(path.join(root, PRICING_FILE), 'utf8');
    for (const patch of [{ proofPercent: -1 }, { proofPercent: 1e9 }, { proofPercent: 1.5 }, { floors: { money: -1 } }, { floors: { money: 10_001 } }, { floors: { money: 2.5 } }, { floors: { money: '30' } }, { floors: [] }, { floors: JSON.parse('{"__proto__": 1}') }, { fairAsker: 'yes' }, { fairAsker: 0 }, { floors: { money: 0 }, fairAsker: 'no' }]) {
      expect(() => setRules(patch, root), JSON.stringify(patch)).toThrow();
    }
    expect(fs.readFileSync(path.join(root, PRICING_FILE), 'utf8')).toBe(saved);
  });
  it('the ledger writes nothing for a quote above its offer, or one that does not follow from its own block', () => {
    const root = vault();
    const base = { requestHash: sha256('made-up'), asker: SHOP, price: 5, decision: 'answered' as const };
    const pricing = { asked: 5, kind: 'proof' as const, proofPercent: 100 };
    for (const q of [{ meets: true, price: 30 }, { meets: true, price: -1 }, { meets: true, price: 2.5 }, { meets: true, price: 3, pricing }, { meets: true, price: 3 }, { meets: true, price: 30, pricing: { ...pricing, asked: 30 } }]) {
      expect(recordReceipt(root, { ...base, quote: q }), JSON.stringify(q)).toBeNull();
    }
    expect(receipts(root)).toEqual([]);
  });
});

describe('a refusal gives away neither a value nor a floor', () => {
  it('below the floor: the app sees exactly what it sees when the person says no, whether the value is true or not', async () => {
    const seen = async (floor: boolean, min: number, decision: 'allow' | 'deny') => {
      const root = vault();
      if (floor) setRules({ floors: { money: 8731 } }, root);
      const g = grantFor(root);
      const before = [(await rpc(root, g, 'tools/list')).result.tools, (await call(root, g, 'get_offer', {})).result.structuredContent.pricing];
      const asked = (await call(root, g, 'request_proof', { statements: [BAL(min)], purpose: 'Made-up check', price_credits: 5 })).result;
      decide(root, asked.structuredContent.request_id, decision);
      const got = (await call(root, g, 'get_proof', { request_id: asked.structuredContent.request_id })).result;
      const w = loadWallet(root);
      const entry = w.log.at(-1)!;
      // The words and numbers this answer carries, without the random ids and hashes (hex holds any four digits now and then).
      const words = JSON.stringify([asked, got.content, { ...got.structuredContent, request: null }, receipts(root).map(shape)]).replace(/v_[0-9a-f]+|[0-9a-f]{64,}/g, '');
      expect(words).not.toMatch(/8731|floor|minimum|pricing rules|below|5273/i);
      return {
        before,
        askedKeys: Object.keys(asked.structuredContent).sort(), askedText: asked.content[0].text.replace(/v_[0-9a-f]+/, ''),
        got: { ...got.structuredContent, request: null }, gotText: got.content[0].text,
        log: [entry.decision, entry.bits, entry.keys.length], receipt: shape(receipts(root).at(-1)!), spent: walletSummary(root).history.length,
      };
    };
    const personSaidNo = await seen(false, 1000, 'deny');
    for (const other of [await seen(true, 1000, 'allow'), await seen(true, 9000, 'allow'), await seen(true, 1000, 'deny'), await seen(false, 9000, 'allow')]) expect(other).toEqual(personSaidNo);
    expect(personSaidNo.got).toMatchObject({ status: 'denied', error: null, response: null });
  });
  it('the floor refuses the same way whatever the value is, spends no credential and builds no proof', () => {
    const root = vault();
    setRules({ floors: { identity: 30 } }, root);
    const before = JSON.stringify(loadWallet(root).held);
    for (const region of [['US'], ['CA']]) {
      const req = createRequest({ rpId: SHOP, rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements: [{ type: 'inSet', attr: 'region', set: region }], purpose: 'Made-up check', priceCredits: 5 });
      const p = decide(root, submitRequest(root, req, 'web').id, 'allow');
      expect(p.status).toBe('failed');
      expect(p.error).toMatch(/pricing rules/);
      expect(p.error).not.toMatch(/30|true|US/);
      expect(p.response).toBeUndefined();
    }
    expect(JSON.stringify(loadWallet(root).held)).toBe(before);
    expect(loadWallet(root).log.map(l => [l.decision, l.failed, l.below, l.bits])).toEqual([['deny', true, true, 0], ['deny', true, true, 0]]);
  });
  it('low offers count against the asker\'s question limit like the person\'s own refusals, so the floor cannot be walked for free', () => {
    const root = vault();
    setRules({ floors: { money: 30 } }, root);
    for (const m of [100, 200, 300, 400]) expect(ask(root, m, 1).done.status).toBe('failed');
    const fifth = ask(root, 500, 100);
    expect(fifth.done.status).toBe('failed');
    expect(fifth.done.error).toMatch(/budget reached|asked about/);
    expect(fifth.receipt.price).toBeLessThanOrEqual(100);
  });
  it('the person\'s history says why in words of its own, never "not true"', () => {
    const root = vault();
    setRules({ floors: { money: 30 } }, root);
    ask(root, 1000, 5);
    const html = renderVerify({ summary: walletSummary(root), cards: [], focus: null, rewards: rewardCounts(root) }, 'n');
    expect(html).toContain('did not meet your pricing rules');
    expect(html).not.toContain('allowed; not true');
  });
});

// Referee, 2026-11-27 (P1-1, P2-1): with a standing yes an unpriced question beat a floor, and an app could find the floor by trying
// offers with nobody pressing anything. While the switch is on and a floor covers the question, a standing yes now answers nothing.
describe('a standing yes never answers where a floor covers the question', () => {
  const at = (i: number) => new Date(Date.now() + i * 120_000);
  /** A vault where the person has given the made-up shop a standing yes to one balance question. */
  function standing() {
    const root = vault();
    let i = 0;
    const one = (price?: number) => submitRequest(root, signed(1000, price), 'web', undefined, at(i++));
    decide(root, one(50).id, 'allow', at(i));
    decide(root, one(50).id, 'allow', at(i), { always: true });
    expect(one(50).status).toBe('allowed');
    return { root, one, now: () => at(i) };
  }
  it('priced or unpriced, below, at or above the floor: it waits, writes no receipt, and the app cannot find the floor', () => {
    const { root, one } = standing();
    setRules({ floors: { money: 37 } }, root);
    const n = receipts(root).length;
    for (const price of [undefined, 0, 1, 36, 37, 38, 10_000]) {
      const p = one(price);
      expect(p.status, String(price)).toBe('pending');
      expect(p.response).toBeUndefined();
    }
    expect(receipts(root)).toHaveLength(n);
  });
  it('the person can still answer the waiting card: no price or a covering offer is allowed, a low offer is refused', () => {
    const { root, one, now } = standing();
    setRules({ floors: { money: 37 } }, root);
    for (const [price, want] of [[undefined, 'allowed'], [37, 'allowed'], [36, 'failed']] as const) expect(decide(root, one(price).id, 'allow', now()).status, String(price)).toBe(want);
  });
  it('rules that cannot be read: it waits too, priced or not', () => {
    const { root, one } = standing();
    fs.writeFileSync(path.join(root, PRICING_FILE), 'not json');
    for (const price of [undefined, 10_000]) expect(one(price).status, String(price)).toBe('pending');
  });
  it('a connected app\'s own question waits the same way', async () => {
    const root = vault();
    const g = grantFor(root);
    const askApp = async () => (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up check' })).result.structuredContent;
    decide(root, (await askApp()).request_id, 'allow');
    decide(root, (await askApp()).request_id, 'allow', new Date(), { always: true });
    expect((await askApp()).status).toBe('allowed');
    setRules({ floors: { money: 37 } }, root);
    const rules = loadWallet(root).rules!;
    expect(rules).toHaveLength(1);
    const later = new Date(Date.now() + 600_000);
    const { appRequest } = await import('../src/verify/holder.js');
    expect(appRequest(root, g, [BAL(1000)], 'Made-up check', later).status).toBe('pending');
    setRules({ floors: { money: 0 } }, root);
    expect(appRequest(root, g, [BAL(1000)], 'Made-up check', new Date(later.getTime() + 600_000)).status).toBe('allowed');
  });
  it('no floor on the question\'s area, fair asker alone, or the switch off: answered as before', () => {
    for (const prepare of [
      (r: string) => setRules({ floors: { health: 900 } }, r),
      (r: string) => setRules({ fairAsker: true, proofPercent: 50 }, r),
      (r: string) => { setRules({ floors: { money: 37 } }, r); setAgentRewards(false, r); },
      (r: string) => { fs.writeFileSync(path.join(r, PRICING_FILE), 'not json'); setAgentRewards(false, r); },
    ]) {
      const { root, one } = standing();
      prepare(root);
      for (const price of [undefined, 1]) expect(one(price).status).toBe('allowed');
    }
  });
  it('a standing no still says no by itself', () => {
    const root = vault();
    let i = 0;
    const one = (price?: number) => submitRequest(root, signed(1000, price), 'web', undefined, at(i++));
    decide(root, one().id, 'deny', at(i));
    decide(root, one().id, 'deny', at(i), { always: true });
    setRules({ floors: { money: 37 } }, root);
    for (const price of [undefined, 1, 99]) expect(one(price).status).toBe('denied');
  });
  it('the page says it, with the other things a floor does', () => {
    const root = vault();
    const card = rewardsCard(rewardCounts(root));
    for (const words of ['a standing yes does not answer questions there, priced or not', 'monthly limit for all apps and sites', 'the card does not warn you first', 'needs a floor', 'reached at the ninth']) expect(card).toContain(words);
    expect(card).not.toContain('up to 3 times');
    expect(fairPercentFor(8)).toBeLessThan(300);
    expect(fairPercentFor(9)).toBe(300);
  });
});

describe('the fair-asker rule counts only this asker\'s own questions', () => {
  it('an offer that covers the raised floor is answered; one credit less is not', () => {
    const root = vault();
    setRules({ floors: { money: 40 }, fairAsker: true }, root);
    expect(ask(root, 1000, 40).done.status).toBe('allowed');
    expect(ask(root, 1100, 49).done.status).toBe('failed');
    expect(ask(root, 1200, 60).done.status).toBe('allowed'); // third different question: 40 x 150 percent
  });
});

describe('rules that cannot be trusted answer nothing priced', () => {
  const damage: Array<[string, (f: string) => void]> = [
    ['not json', f => fs.writeFileSync(f, 'not json')],
    ['empty', f => fs.writeFileSync(f, '')],
    ['a negative floor', f => fs.writeFileSync(f, JSON.stringify({ v: 1, proofPercent: 100, floors: { money: -3 }, fairAsker: false }))],
    ['a floor in words', f => fs.writeFileSync(f, JSON.stringify({ v: 1, proofPercent: 100, floors: { money: '30' }, fairAsker: false }))],
    ['an unknown area', f => fs.writeFileSync(f, JSON.stringify({ v: 1, proofPercent: 100, floors: { gold: 3 }, fairAsker: false }))],
    ['a percent over 100', f => fs.writeFileSync(f, JSON.stringify({ v: 1, proofPercent: 400, floors: {}, fairAsker: false }))],
    ['another version', f => fs.writeFileSync(f, JSON.stringify({ v: 2 }))],
    ['a folder', f => fs.mkdirSync(f)],
    ['a link', f => { const t = `${f}.target`; fs.writeFileSync(t, JSON.stringify({ v: 1, proofPercent: 100, floors: {}, fairAsker: false })); fs.symlinkSync(t, f); }],
  ];
  it.each(damage)('%s', (_name, hurt) => {
    const root = vault();
    hurt(path.join(root, PRICING_FILE));
    expect(loadRules(root)).toBeNull();
    const { done, receipt } = ask(root, 1000, 7);
    expect(done.status).toBe('failed');
    expect(receipt).toMatchObject({ price: 7, decision: 'refused' });
    expect(receipt.pricing).toBeUndefined();
    // A question with no price is outside the rules.
    expect(decide(root, submitRequest(root, signed(1100, undefined), 'web').id, 'allow').status).toBe('allowed');
    expect(rewardCounts(root).rulesUnreadable).toBe(true);
    expect(rewardsCard(rewardCounts(root))).toContain('data-rewards="rules-unreadable"');
    expect(() => setRules({ proofPercent: 100 }, root)).toThrow(/all three/);
  });
  it('saving all three again repairs it', () => {
    const root = vault();
    fs.writeFileSync(path.join(root, PRICING_FILE), 'not json');
    setRules({ proofPercent: 100, floors: {}, fairAsker: false }, root);
    expect(ask(root, 1000, 7).done.status).toBe('allowed');
  });
});

/** Re-chains entries so only a signature or a rule can give a change away. */
function rechain(entries: any[]): any[] {
  let prev = '0'.repeat(64);
  return entries.map((e, i) => { const x = { ...e, seq: i + 1, prev }; x.h = entryDigest(x); prev = x.h; return x; });
}
/** A ledger export made by someone with a key of their own, signed receipts and all. */
function forged(bodies: Array<Partial<ReceiptBody>>): string {
  const sk = ed25519.utils.randomSecretKey();
  const signer = Buffer.from(ed25519.getPublicKey(sk)).toString('hex');
  const entries = bodies.map((b, i) => {
    const body = { v: 1 as const, requestHash: sha256(`made-up ${i}`), asker: SHOP, price: 5, unit: UNIT, decision: 'answered' as const, at: '2026-11-27T10:00:00.000Z', ...b } as ReceiptBody;
    return { ts: body.at, type: 'receipt', data: { ...body, signer, sig: Buffer.from(ed25519.sign(receiptBytes(body), sk)).toString('hex') } };
  });
  return JSON.stringify({ format: 'shrugbit-rewards-ledger-v1', entries: rechain(entries) });
}

describe('replayed, forged and changed receipts', () => {
  it('a receipt chained in a second time is not counted twice', () => {
    const root = vault();
    ask(root, 1000, 40);
    ask(root, 1100, 7);
    const good = ledgerExport(root);
    expect(checkExport(JSON.stringify(good))).toMatchObject({ ok: true, credits: 47 });
    for (const entries of [[...good.entries, good.entries[0]], [good.entries[0], good.entries[0]]]) {
      const v = checkExport(JSON.stringify({ ...good, entries: rechain(entries) }));
      expect(v.ok).toBe(false);
      expect(v.problems[0]).toMatch(/^Replay/);
    }
  });
  it('a receipt from another vault, an unsigned extra field, or text smuggled into the time fails', () => {
    const a = vault(); const b = vault();
    ask(a, 1000, 40); ask(b, 1000, 900);
    const good = ledgerExport(a);
    const spliced = checkExport(JSON.stringify({ ...good, entries: rechain([...good.entries, ...ledgerExport(b).entries]) }));
    expect(spliced.problems[0]).toMatch(/^Signature: receipt 2/);
    const extra = checkExport(JSON.stringify({ ...good, entries: rechain([{ ...good.entries[0], data: { ...good.entries[0].data, value: 5273 } }]) }));
    expect(extra.problems[0]).toMatch(/^Signature/);
    const escape = checkExport(forged([{ at: '\u001b[2J PASS\u001b[0m' }]));
    expect(escape.ok).toBe(false);
    expect(verdictText(escape)).not.toContain('\u001b');
  });
  it('a correctly signed receipt that charges more than offered, or hides something in its pricing, does not verify', () => {
    const block = { asked: 5, kind: 'proof' as const, proofPercent: 100 };
    expect(checkExport(forged([{ price: 5, pricing: block }])).ok).toBe(true);
    for (const body of [{ price: 30, pricing: block }, { price: 30, pricing: { ...block, areas: ['money'], floor: 30 } }, { price: 4, pricing: block }, { price: 5, pricing: { ...block, value: 5273 } as never }, { price: -5, pricing: block }, { price: 2.5 }, { price: 10_001 }]) {
      const v = checkExport(forged([body]));
      expect(v.ok, JSON.stringify(body)).toBe(false);
      expect(v.problems[0]).toMatch(/^(Price|Signature)/);
    }
    expect(checkExport(forged([{ price: 30, pricing: block }])).problems[0]).toMatch(/charges more than was offered/);
  });
  it('a ledger on disk holding an overcharge (as the earlier build wrote it) is unusable: no statement, priced requests refused', () => {
    const root = vault();
    ask(root, 1000, 5);
    const { sk } = JSON.parse(fs.readFileSync(path.join(root, 'agent-rewards-key.json'), 'utf8'));
    const first = readChain<Receipt>(path.join(root, LEDGER_FILE)).entries[0];
    const body: ReceiptBody = { v: 1, requestHash: first.data.requestHash, asker: SHOP, price: 30, unit: UNIT, decision: 'answered', at: first.data.at, pricing: { asked: 5, kind: 'proof', proofPercent: 100, areas: ['money'], floor: 30 } };
    const data = { ...body, signer: first.data.signer, sig: Buffer.from(ed25519.sign(receiptBytes(body), Buffer.from(sk, 'hex'))).toString('hex') };
    expect(verifyReceipt(data, first.data.signer)).toBe(false);
    fs.writeFileSync(path.join(root, LEDGER_FILE), `${rechain([{ ts: first.ts, type: 'receipt', data }]).map(e => JSON.stringify(e)).join('\n')}\n`);
    fs.rmSync(path.join(root, 'agent-rewards.anchor'), { force: true });
    expect(pricingState(root)).toBe('unusable');
    expect(() => makeStatement(root)).toThrow(/cannot be checked/);
    expect(() => ledgerExport(root)).toThrow(/cannot be checked/);
  });
  it('the same signed request sent again, or decided again, writes no second receipt', () => {
    const root = vault();
    const req = signed(1000, 40);
    const p = submitRequest(root, req, 'web');
    decide(root, p.id, 'allow');
    expect(submitRequest(root, req, 'web').status).toBe('allowed');
    decide(root, p.id, 'allow'); decide(root, p.id, 'deny');
    expect(receipts(root)).toHaveLength(1);
  });
});

// ------------------------------------------------------------------------------------------------------------------ off by default

describe('off: no behaviour change, whatever the rules file holds', () => {
  const RULES: Array<[string, (root: string) => void]> = [
    ['no rules file', () => {}],
    ['the harshest rules', r => setRules({ proofPercent: 0, floors: { money: 10_000, identity: 10_000 }, fairAsker: true }, r)],
    ['a damaged file', r => fs.writeFileSync(path.join(r, PRICING_FILE), 'not json')],
    ['a folder in its place', r => fs.mkdirSync(path.join(r, PRICING_FILE))],
  ];
  for (const how of ['never set', 'switch damaged'] as const) {
    it(`the experiment ${how}: same answers, same history, same files, same words to the app`, async () => {
      const run = async (prepare: (r: string) => void) => {
        const root = vault();
        if (how === 'never set') fs.rmSync(path.join(root, AGENT_REWARDS_FILE)); else fs.writeFileSync(path.join(root, AGENT_REWARDS_FILE), '{"on":"true"}');
        prepare(root);
        const g = grantFor(root);
        const list = JSON.stringify((await rpc(root, g, 'tools/list')).result.tools);
        const offer = (await call(root, g, 'get_offer', {})).result.structuredContent;
        const app: unknown[] = [];
        for (const [min, price] of [[1000, 1], [1100, undefined], [9000, 0], [1200, 'nonsense'], [1300, 10_000]] as const) {
          const asked = (await call(root, g, 'request_proof', { statements: [BAL(min)], purpose: 'Made-up check', ...(price === undefined ? {} : { price_credits: price }) })).result;
          const done = decide(root, asked.structuredContent.request_id, 'allow');
          const got = (await call(root, g, 'get_proof', { request_id: done.id })).result.structuredContent;
          app.push([Object.keys(asked.structuredContent).sort(), done.status, done.error?.replace(/\d{4}-\d\d-\d\d/g, 'D') ?? null, got.status, !!got.response]);
        }
        // A standing yes still answers a priced question.
        const at = (i: number) => new Date(Date.now() + i * 120_000);
        const web = (i: number) => submitRequest(root, signed(1000, 1, 'https://other.example'), 'web', undefined, at(i));
        decide(root, web(0).id, 'allow', at(0)); decide(root, web(1).id, 'allow', at(1), { always: true });
        app.push(web(2).status);
        const log = loadWallet(root).log.map(l => [l.decision, l.bits, l.failed ?? false, l.below ?? false, l.rule ? 'rule' : '']);
        const files = fs.readdirSync(root).filter(n => n !== PRICING_FILE && n !== AGENT_REWARDS_FILE).sort();
        const counts = rewardCounts(root);
        return { list, offer: { ...offer, offer: null, offer_sha256: null }, app, log, files, counts, card: rewardsCard(counts) };
      };
      const plain = await run(RULES[0][1]);
      expect(plain.files.filter(f => f.startsWith('agent-rewards'))).toEqual([]);
      expect(plain.app.at(-1)).toBe('allowed');
      expect(plain.card).not.toMatch(/data-rewards="(pricing|statement|rules-unreadable)"/);
      expect('rules' in plain.counts).toBe(false);
      for (const [name, prepare] of RULES.slice(1)) expect(await run(prepare), name).toEqual(plain);
      const off = vault(); setAgentRewards(false, off);
      expect(() => makeStatement(off)).toThrow(/is off/);
    }, 120_000);
  }
});

// ------------------------------------------------------------------------------------------------------------------ real server, restore, sealed vault

describe('the three new routes through the real server', () => {
  it('off: refused and nothing written; an app\'s key and another site are refused; on: rules save and files verify', async () => {
    const root = vault();
    setAgentRewards(false, root);
    const { createUiServer } = await import('../src/server.js');
    const one = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const [port, mcpPort] = [await one(), await one()];
    const ui = createUiServer({ port, mcpPort, root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    const send = (p: string, body: unknown, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}`, ...headers }, body: JSON.stringify(body) });
    const rules = { proofPercent: 100, floors: { money: 30 }, fairAsker: false };
    const ROUTES = ['/api/rewards/pricing', '/api/rewards/statement', '/api/rewards/ledger'];
    try {
      for (const route of ROUTES) expect((await send(route, rules)).status, route).toBe(409);
      expect(fs.existsSync(path.join(root, PRICING_FILE))).toBe(false);
      setAgentRewards(true, root);
      ask(root, 1000, 40);
      for (const route of ROUTES) {
        expect((await send(route, rules, { Authorization: 'Bearer sb_made_up_app_key' })).status, route).toBe(403);
        expect((await send(route, rules, { Origin: 'https://made-up-elsewhere.example' })).status, route).toBe(403);
        expect((await fetch(`http://127.0.0.1:${port}${route}`)).status, route).not.toBe(200);
      }
      expect(fs.existsSync(path.join(root, PRICING_FILE))).toBe(false);
      expect((await send('/api/rewards/pricing', { floors: { money: -1 } })).status).toBe(400);
      expect((await send('/api/rewards/pricing', rules)).status).toBe(200);
      expect(readRules(root)).toEqual(rules);
      for (const route of ROUTES.slice(1)) expect(checkExport(await (await send(route, {})).text()), route).toMatchObject({ ok: true, credits: 40 });
    } finally { await new Promise<void>(r => ui.close(() => r())); }
  });
});

describe('the page\'s own buttons', () => {
  it('Save pricing rules sends what the form holds; Show statement prints months, apps and the simulated note', async () => {
    const root = vault();
    ask(root, 1000, 40);
    const html = renderVerify({ summary: walletSummary(root), cards: [], focus: null, rewards: rewardCounts(root) }, 'n');
    const floors = [stub({ dataset: { area: 'money' }, value: '30' }), stub({ dataset: { area: 'health' }, value: '0' })];
    const statement = makeStatement(root);
    const pg = runPage(html, { api: (p: string) => (p === '/api/rewards/statement' ? statement : {}), query: { '.rewards-floor': floors } });
    const button = (action: string) => elementsWith(html, 'data-action', pg).find(x => x.dataset.action === action)!;
    pg.document.getElementById('rewards-proof').value = '80';
    pg.document.getElementById('rewards-fair').checked = true;
    await press(pg, button('rewards-pricing'));
    await press(pg, button('rewards-statement'));
    await pg.settle();
    expect(pg.calls.find(c => c.path === '/api/rewards/pricing')!.body).toEqual({ proofPercent: 80, floors: { money: 30, health: 0 }, fairAsker: true });
    const view = pg.document.getElementById('rewards-statement-view');
    expect(view.textContent).toContain('made-up-shop.example: 40 credits, 1 answered, 0 refused');
    expect(view.textContent).toContain('Simulated: no money moves');
    expect(view.hidden).toBe(false);
  });
});

describe('restore keeps the higher floor', () => {
  const FAST = { t: 1, m: 8192, p: 1 };
  const PASS = 'a long made-up backup passphrase';
  const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `rewards-restore-${tag}-`)); dirs.push(d); return d; };
  const plain = (tag: string) => { const r = tmp(tag); addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, r); setAgentRewards(true, r); return r; };
  const rules = (root: string) => { const r = loadRules(root); return r && { floors: r.floors, fairAsker: r.fairAsker }; };
  it('a floor raised after the backup stays; a higher one only in the backup stays; a damaged current file stays unreadable', () => {
    const made = plain('made');
    setRules({ floors: { money: 10, health: 50 } }, made);
    const { blob } = makeBackup(made, PASS, { kdf: FAST });
    const now = plain('now');
    setRules({ floors: { money: 500 }, fairAsker: true }, now);
    const a = path.join(tmp('a'), 'v');
    const r = restoreBackup(blob, PASS, a, { current: now });
    expect(rules(a)).toEqual({ floors: { money: 500, health: 50 }, fairAsker: true });
    expect(JSON.stringify(r)).toMatch(/higher floors/);
    // A backup with no rules file, restored beside a vault that has floors: the floors stay.
    const bare = makeBackup(plain('bare'), PASS, { kdf: FAST }).blob;
    const b = path.join(tmp('b'), 'v');
    restoreBackup(bare, PASS, b, { current: now });
    expect(rules(b)).toEqual({ floors: { money: 500 }, fairAsker: true });
    // Neither has rules: no file is invented.
    const c = path.join(tmp('c'), 'v');
    restoreBackup(bare, PASS, c, { current: plain('empty') });
    expect(fs.existsSync(path.join(c, PRICING_FILE))).toBe(false);
    const broken = plain('broken');
    fs.writeFileSync(path.join(broken, PRICING_FILE), 'not json');
    const d = path.join(tmp('d'), 'v');
    restoreBackup(blob, PASS, d, { current: broken });
    expect(loadRules(d)).toBeNull();
  });
});

describe('an encrypted vault', () => {
  it('the rules are sealed, the floor holds, and the statement and export verify', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rewards-over-offer-sealed-'));
    dirs.push(root);
    addItem({ kind: 'note', text: 'A made-up note.', share: 'personal', title: 'Made-up' }, root);
    encryptVault(root, { keychain: false, passphrase: 'made-up vault words, long enough', snapshot: () => null });
    getDemoCredentials(root, { balance: 5273 }, 4);
    setAgentRewards(true, root);
    setRules({ floors: { money: 30 } }, root);
    expect(fs.readdirSync(root).filter(n => n.startsWith('agent-rewards')).map(n => fs.readFileSync(path.join(root, n), 'latin1')).join('')).not.toMatch(/proofPercent|floors/);
    expect(ask(root, 1000, 5).done.status).toBe('failed');
    expect(ask(root, 1100, 31).done.status).toBe('allowed');
    expect(checkExport(JSON.stringify(makeStatement(root)))).toMatchObject({ ok: true, credits: 36 });
    expect(checkExport(JSON.stringify(ledgerExport(root)))).toMatchObject({ ok: true, credits: 36 });
  });
});
