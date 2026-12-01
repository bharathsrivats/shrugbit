// Agent-priced requests (experimental, simulated), 2026-11-23: an asker may put a price in credits (simulated) on a yes-or-no question;
// while the person has the experiment on, every question they decide gets a signed, hash-chained receipt, answered or refused, and the
// Verify page counts them. Simulated only: no money moves, Shrugbit holds no balance, nothing is paid out. Made-up data only.
// Graded through the real MCP handler (tools/list, get_offer, request_proof), the real decide(), the real backup and restore, and the
// page's own render. Every case reads what was written on disk, not a return value alone.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { addItem } from '../src/context/vault.js';
import { canonical, readChain, sha256 } from '../src/sentinel/chain.js';
import { createRequest, newAppKey, requestHash, type Statement } from '../src/verify/protocol.js';
import { decide, getDemoCredentials, loadWallet, submitRequest, walletSummary } from '../src/verify/holder.js';
import { agentRewardsOn, setAgentRewards, SIMULATED_NOTE } from '../src/demand/rewards-setting.js';
import { checkLedger, KEY_FILE, LEDGER_FILE, ledgerStats, pricingState, receiptBytes, rewardCounts, UNIT, verifyReceipt, type Receipt } from '../src/demand/rewards-ledger.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { renderVerify } from '../src/ui/verify.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { encryptVault, forgetRoot } from '../src/secure/vault-fs.js';
import { elementsWith, press, runPage } from './helpers/page-vm.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `agent-rewards-${tag}-`)); dirs.push(d); return d; };

/** A made-up person's vault with demo credentials (a made-up balance), optionally with the experiment on. */
function vault(tag: string, on: boolean): string {
  const root = tmp(tag);
  getDemoCredentials(root, { balance: 5273, region: 'US' }, 12);
  if (on) setAgentRewards(true, root);
  return root;
}
const grantFor = (root: string): Grant => createGrant({ vendor: 'Made-up agent', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root).grant;
const rpc = async (root: string, g: Grant, method: string, params: Record<string, unknown> = {}) => {
  resetRateLimits();
  return await handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as any;
};
const call = (root: string, g: Grant, name: string, args: Record<string, unknown>) => rpc(root, g, 'tools/call', { name, arguments: args });
const BAL = (min: number): Statement => ({ type: 'atLeast', attr: 'balance_usd', min });
/** What in a receipt could hold the made-up balance (5273) or the asked amount (1000): hex fields must be hex of their exact
 * length, every other field must not hold the word "balance" or either number standing alone. Returns the problems found. */
const receiptLeaks = (rec: Receipt): string[] => {
  const hexLen: Record<string, number> = { requestHash: 64, signer: 64, sig: 128 };
  const out: string[] = [];
  for (const [k, v] of Object.entries(rec)) {
    if (k in hexLen) { if (typeof v !== 'string' || !new RegExp(`^[0-9a-f]{${hexLen[k]}}$`).test(v)) out.push(`${k} is not hex of ${hexLen[k]}`); continue; }
    if (/balance|(?<!\d)(?:5273|1000)(?!\d)/i.test(JSON.stringify(v))) out.push(`${k}: ${JSON.stringify(v)}`);
  }
  return out;
};
const receipts = (root: string): Receipt[] => readChain<Receipt>(path.join(root, LEDGER_FILE)).entries.map(e => e.data);
const rewardFiles = (root: string) => fs.readdirSync(root).filter(n => n.startsWith('agent-rewards')).sort();

describe('price carried end to end', () => {
  it('an agent prices a request over MCP; the price is in the request and its hash, and the receipt at decision carries the same price and hash', async () => {
    const root = vault('price', true);
    const g = grantFor(root);
    // The tool says it takes a price, and get_offer says how, only while the experiment is on.
    const list = (await rpc(root, g, 'tools/list')).result.tools as Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
    expect(Object.keys(list.find(t => t.name === 'request_proof')!.inputSchema.properties)).toContain('price_credits');
    const offer = (await call(root, g, 'get_offer', {})).result.structuredContent;
    expect(offer.pricing).toMatchObject({ experimental: true, unit: 'credits (simulated)', field: 'request_proof.price_credits' });
    expect(offer.pricing.note).toBe(SIMULATED_NOTE);

    const r = (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up check', price_credits: 7 })).result.structuredContent;
    expect(r.price_credits).toBe(7);
    expect(r.unit).toBe('credits (simulated)');
    const p = loadWallet(root).pending[r.request_id];
    expect(p.request.priceCredits).toBe(7);
    expect(r.request_hash).toBe(requestHash(p.request));
    expect(r.request_hash).toMatch(/^[0-9a-f]{64}$/);

    expect(decide(root, r.request_id, 'allow').status).toBe('allowed');
    const rs = receipts(root);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ requestHash: r.request_hash, price: 7, unit: 'credits (simulated)', decision: 'answered', asker: `app:${g.id}` });
  });

  it('a website signs its price inside its request: carried through submitRequest to the receipt, and a malformed price is refused', () => {
    const root = vault('price-web', true);
    const key = newAppKey();
    const req = createRequest({ rpId: 'https://made-up-shop.example', rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements: [BAL(2000)], purpose: 'Made-up check', priceCredits: 3 });
    const p = submitRequest(root, req, 'web');
    expect(p.request.priceCredits).toBe(3);
    decide(root, p.id, 'allow');
    expect(receipts(root)[0]).toMatchObject({ requestHash: requestHash(req), price: 3, asker: 'https://made-up-shop.example', decision: 'answered' });
    const bad = createRequest({ rpId: 'https://made-up-shop.example', rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements: [BAL(2100)], purpose: 'Made-up check', priceCredits: 2.5 });
    expect(() => submitRequest(root, bad, 'web')).toThrow(/whole number of credits/);
  });
});

describe('receipt verifies', () => {
  it('each receipt is signed by the vault\'s receipt key over its fields; any field changed, or another key, fails', async () => {
    const root = vault('verify', true);
    const g = grantFor(root);
    const r = (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up check', price_credits: 11 })).result.structuredContent;
    const asked = loadWallet(root).pending[r.request_id].request;
    decide(root, r.request_id, 'allow');
    const c = checkLedger(root);
    expect(c.ok).toBe(true);
    expect(c.receipts).toHaveLength(1);
    const rec = c.receipts[0];
    expect(verifyReceipt(rec, c.signer!)).toBe(true);
    for (const change of [{ price: 12 }, { decision: 'refused' }, { asker: 'app:someone-else' }, { requestHash: '0'.repeat(64) }, { at: '2020-01-01T00:00:00.000Z' }]) {
      expect(verifyReceipt({ ...rec, ...change }, c.signer!)).toBe(false);
    }
    expect(verifyReceipt(rec, newAppKey().publicKeyHex)).toBe(false);
    // What a receipt holds: the request's hash, the asker, the price, the decision, the time, the signer and the signature. No value.
    expect(Object.keys(rec).sort()).toEqual(['asker', 'at', 'decision', 'price', 'requestHash', 'sig', 'signer', 'unit', 'v']);
    // The hash, the key and the signature are hex of a fixed length, so they can carry no value in words; random hex holds
    // "5273" or "1000" now and then, which once failed this test by chance. The other fields are read for the balance, the
    // word "balance" and the asked amount, as numbers of their own (not inside a longer number).
    expect(receiptLeaks(rec)).toEqual([]);
    // Every hex byte is fixed: the hash is the request's own (so it cannot carry a value), and the signer and signature are
    // checked by verifyReceipt above.
    expect(rec.requestHash).toBe(requestHash(asked));
    expect(rec.requestHash).toBe(r.request_hash);
    // The check keeps its power: the same receipt with the value written into any field is caught, and hex that happens to
    // hold the digits is not.
    expect(receiptLeaks({ ...rec, sig: `52731000${rec.sig.slice(8)}`, requestHash: `1000${rec.requestHash.slice(4)}`, signer: `5273${rec.signer.slice(4)}` })).toEqual([]);
    for (const leak of [{ asker: 'app:made-up 5273' }, { decision: 'allowed balance' }, { price: 1000 }, { price: 5273 }, { at: '5273' }, { unit: 'balance_usd' }, { sig: `${rec.sig.slice(0, 120)}5273 usd` }, { requestHash: 'balance' }, { extra: 1000 }]) {
      expect(receiptLeaks({ ...rec, ...leak } as Receipt), JSON.stringify(leak)).not.toEqual([]);
    }
  });

  it('in an encrypted vault the ledger and its key are sealed with the vault key: no field readable on disk', async () => {
    const root = tmp('sealed');
    addItem({ kind: 'note', text: 'A made-up note.', share: 'personal', title: 'Made-up' }, root);
    encryptVault(root, { keychain: false, passphrase: 'made-up vault words, long enough', snapshot: () => null });
    getDemoCredentials(root, { balance: 5273 }, 4);
    setAgentRewards(true, root);
    expect(agentRewardsOn(root)).toBe(true);
    const g = grantFor(root);
    const r = (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up check', price_credits: 5 })).result.structuredContent;
    decide(root, r.request_id, 'deny');
    expect(checkLedger(root).receipts).toHaveLength(1);
    const onDisk = fs.readdirSync(root, { recursive: true }).map(String).map(n => path.join(root, n)).filter(f => fs.statSync(f).isFile()).map(f => fs.readFileSync(f, 'latin1')).join('\n');
    expect(onDisk).not.toContain(r.request_hash);
    expect(onDisk).not.toContain('credits (simulated)');
    expect(onDisk).not.toContain(`app:${g.id}`);
  });
});

describe('refused still charged', () => {
  it('a person\'s refusal, a value that is not true, and a request over the app\'s limit each get a receipt with the full price', () => {
    const root = vault('refused', true);
    const key = newAppKey();
    const ask = (min: number, decision: 'allow' | 'deny') => {
      const req = createRequest({ rpId: 'https://made-up-ladder.example', rpName: 'Made-up ladder', secretKeyHex: key.secretKeyHex, statements: [BAL(min)], purpose: 'Made-up check', priceCredits: 2 });
      return { req, p: decide(root, submitRequest(root, req, 'web').id, decision) };
    };
    const denied = ask(1000, 'deny');
    expect(denied.p.status).toBe('denied');
    const notTrue = [9000, 8000, 7000].map(m => ask(m, 'allow'));
    expect(notTrue.map(x => x.p.status)).toEqual(['failed', 'failed', 'failed']);
    // The fifth distinct question about the balance from this asker is over its limit, whatever the answer would be.
    const over = ask(5000, 'allow');
    expect(over.p.status).toBe('failed');
    expect(over.p.error).toMatch(/budget reached|asked about/);
    const rs = receipts(root);
    expect(rs.map(r => r.decision)).toEqual(['refused', 'refused', 'refused', 'refused', 'refused']);
    expect(rs.map(r => r.price)).toEqual([2, 2, 2, 2, 2]);
    expect(rs.map(r => r.requestHash)).toEqual([denied, ...notTrue, over].map(x => requestHash(x.req)));
    const n = rewardCounts(root);
    expect(n).toMatchObject({ requests: 5, answered: 0, refused: 5, credits: 10, usable: true, on: true });
  });
});

describe('tamper breaks the chain', () => {
  it('a receipt edited on disk breaks the chain; rebuilt with fresh hashes it fails its signature; either way priced requests are refused and no receipt is added', async () => {
    const root = vault('tamper', true);
    const g = grantFor(root);
    for (const price of [4, 6]) {
      const r = (await call(root, g, 'request_proof', { statements: [BAL(1000 + price)], purpose: 'Made-up check', price_credits: price })).result.structuredContent;
      decide(root, r.request_id, 'deny');
    }
    expect(checkLedger(root).ok).toBe(true);
    const file = path.join(root, LEDGER_FILE);
    const good = fs.readFileSync(file, 'utf8');
    // 1. The plain edit: the first receipt's price lowered.
    fs.writeFileSync(file, good.replace('"price":4', '"price":1'));
    const c1 = checkLedger(root);
    expect(c1.ok).toBe(false);
    expect(c1.brokenAt).toBe(1);
    expect(pricingState(root)).toBe('unusable');
    const refused = (await call(root, g, 'request_proof', { statements: [BAL(1500)], purpose: 'Made-up check', price_credits: 9 })).result;
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toMatch(/ledger on this computer cannot be checked, so nothing was asked/);
    expect(rewardCounts(root)).toMatchObject({ usable: false, requests: 0, credits: 0 });
    // 2. The careful edit: every chain hash recomputed and the anchor removed, so the chain is whole; the signature still fails.
    const lines = good.trim().split('\n').map(l => JSON.parse(l));
    let prev = '0'.repeat(64);
    for (const e of lines) {
      if (e.seq === 1) e.data.price = 1;
      e.prev = prev;
      e.h = sha256(canonical({ seq: e.seq, ts: e.ts, type: e.type, data: e.data, prev: e.prev }));
      prev = e.h;
    }
    fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    fs.rmSync(path.join(root, 'agent-rewards.anchor'), { force: true });
    expect(readChain(file).ok).toBe(true);
    const c2 = checkLedger(root);
    expect(c2.ok).toBe(false);
    expect(c2.why).toMatch(/receipt 1 does not carry a valid signature/);
    // An unpriced request still works, and its decision writes nothing to the untrusted ledger.
    const free = (await call(root, g, 'request_proof', { statements: [BAL(1600)], purpose: 'Made-up check' })).result.structuredContent;
    const before = fs.readFileSync(file, 'utf8');
    decide(root, free.request_id, 'deny');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });
});

describe('a dropped receipt', () => {
  it('revoking the app keeps its receipts and its id; dropping any receipt (first, middle, newest) breaks the ledger', async () => {
    const { revokeGrant } = await import('../src/connect/grants.js');
    const root = vault('dropped', true);
    const g = grantFor(root);
    for (const price of [4, 5, 6]) {
      const r = (await call(root, g, 'request_proof', { statements: [BAL(1000 + price)], purpose: 'Made-up check', price_credits: price })).result.structuredContent;
      decide(root, r.request_id, 'deny');
    }
    const file = path.join(root, LEDGER_FILE);
    const good = fs.readFileSync(file, 'utf8');
    revokeGrant(g.id, root);
    expect(loadGrants(root).some(x => x.id === g.id && !x.revoked)).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe(good);
    expect(good).toContain(g.id);
    expect(checkLedger(root).ok).toBe(true);
    for (const drop of [0, 1, 2]) {
      const ls = good.trim().split('\n');
      expect(ls.length).toBe(3);
      ls.splice(drop, 1);
      fs.writeFileSync(file, ls.join('\n') + '\n');
      expect(checkLedger(root).ok, `receipt ${drop + 1} dropped`).toBe(false);
    }
    fs.writeFileSync(file, good);
    expect(checkLedger(root).ok).toBe(true);
  });
});

describe('setting off writes nothing and ignores prices', () => {
  it('off by default: no price in the tools, get_offer or the request, a decision writes no file, and a signed price is ignored', async () => {
    const root = vault('off', false);
    expect(agentRewardsOn(root)).toBe(false);
    const g = grantFor(root);
    const list = (await rpc(root, g, 'tools/list')).result.tools as Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
    expect(Object.keys(list.find(t => t.name === 'request_proof')!.inputSchema.properties)).not.toContain('price_credits');
    expect((await call(root, g, 'get_offer', {})).result.structuredContent.pricing).toBeUndefined();
    const r = (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up check', price_credits: 7 })).result.structuredContent;
    expect(r.request_id).toMatch(/^v_/);
    expect(r.request_hash).toBeUndefined();
    expect(r.price_credits).toBeUndefined();
    expect(loadWallet(root).pending[r.request_id].request.priceCredits).toBeUndefined();
    decide(root, r.request_id, 'allow');
    const key = newAppKey();
    const req = createRequest({ rpId: 'https://made-up-shop.example', rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements: [BAL(2000)], purpose: 'Made-up check', priceCredits: 3 });
    decide(root, submitRequest(root, req, 'web').id, 'deny');
    expect(rewardFiles(root)).toEqual([]);
    expect(rewardCounts(root)).toMatchObject({ on: false, requests: 0, credits: 0 });
  });

  it('turned off after use: prices are ignored again and the ledger does not grow', async () => {
    const root = vault('off-later', true);
    const g = grantFor(root);
    const a = (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up check', price_credits: 5 })).result.structuredContent;
    decide(root, a.request_id, 'allow');
    setAgentRewards(false, root);
    const before = rewardFiles(root).map(n => [n, fs.readFileSync(path.join(root, n), 'utf8')]);
    const b = (await call(root, g, 'request_proof', { statements: [BAL(1100)], purpose: 'Made-up check', price_credits: 5 })).result.structuredContent;
    decide(root, b.request_id, 'deny');
    expect(rewardFiles(root).filter(n => n !== 'agent-rewards.json').map(n => [n, fs.readFileSync(path.join(root, n), 'utf8')])).toEqual(before.filter(([n]) => n !== 'agent-rewards.json'));
    expect(receipts(root)).toHaveLength(1);
  });

  it('only an exact true turns it on; a damaged or linked setting file is off', () => {
    const root = vault('exact', false);
    const f = path.join(root, 'agent-rewards.json');
    for (const raw of ['{"on":"true"}', '{"on":1}', 'true', '{on:true}', '']) { fs.writeFileSync(f, raw); expect(agentRewardsOn(root)).toBe(false); }
    const elsewhere = path.join(tmp('elsewhere'), 'agent-rewards.json');
    fs.writeFileSync(elsewhere, '{"on":true}');
    fs.rmSync(f);
    fs.symlinkSync(elsewhere, f);
    expect(agentRewardsOn(root)).toBe(false);
    fs.rmSync(f);
    fs.writeFileSync(f, '{"on":true}');
    expect(agentRewardsOn(root)).toBe(true);
  });
});

describe('a damaged or linked ledger file is off and refuses to price', () => {
  it('a link in place of the ledger or its key, or a damaged key, makes pricing unusable: a priced request is refused, nothing is written', async () => {
    for (const how of ['ledger-link', 'key-link', 'key-damaged'] as const) {
      const root = vault(how, true);
      const g = grantFor(root);
      const other = tmp(`${how}-target`);
      if (how === 'ledger-link') { fs.writeFileSync(path.join(other, 'x.jsonl'), ''); fs.symlinkSync(path.join(other, 'x.jsonl'), path.join(root, LEDGER_FILE)); }
      if (how === 'key-link') { fs.writeFileSync(path.join(other, 'k.json'), JSON.stringify({ v: 1, sk: 'a'.repeat(64) })); fs.symlinkSync(path.join(other, 'k.json'), path.join(root, KEY_FILE)); }
      if (how === 'key-damaged') fs.writeFileSync(path.join(root, KEY_FILE), '{"v":1,"sk":"not a key"}');
      expect(pricingState(root)).toBe('unusable');
      const priced = (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up check', price_credits: 3 })).result;
      expect(priced.isError).toBe(true);
      expect(Object.keys(loadWallet(root).pending)).toHaveLength(0);
      const free = (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up check' })).result.structuredContent;
      decide(root, free.request_id, 'allow');
      if (how === 'ledger-link') expect(fs.readFileSync(path.join(other, 'x.jsonl'), 'utf8')).toBe('');
      if (how === 'key-link') expect(fs.readFileSync(path.join(other, 'k.json'), 'utf8')).toBe(JSON.stringify({ v: 1, sk: 'a'.repeat(64) }));
      if (how !== 'ledger-link') expect(fs.existsSync(path.join(root, LEDGER_FILE))).toBe(false);
      expect(rewardCounts(root).usable).toBe(false);
    }
  });
});

describe('restore keeps the stricter setting', () => {
  const FAST = { t: 1, m: 8192, p: 1 };
  const PASS = 'a long made-up backup passphrase';
  const fresh = (tag: string) => path.join(tmp(tag), 'v');
  const plain = (tag: string, on: boolean) => { const r = tmp(tag); addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, r); setAgentRewards(on, r); return r; };
  it('a backup with it on restores off beside a vault that has it off, off on a fresh computer, on only when both have it on', () => {
    const made = plain('backup-on', true);
    const { blob } = makeBackup(made, PASS, { kdf: FAST });
    const a = fresh('restore-a');
    const ra = restoreBackup(blob, PASS, a, { current: plain('now-off', false) });
    expect(agentRewardsOn(a)).toBe(false);
    expect(JSON.stringify(ra)).toMatch(/Agent-priced requests \(simulated\): off, as you have it now/);
    const b = fresh('restore-b');
    restoreBackup(blob, PASS, b);
    expect(agentRewardsOn(b)).toBe(false);
    const c = fresh('restore-c');
    restoreBackup(blob, PASS, c, { current: plain('now-on', true) });
    expect(agentRewardsOn(c)).toBe(true);
    // A current vault whose setting file is a link to one that says on counts as off.
    const linked = plain('now-linked', false);
    const target = path.join(tmp('link-target'), 'on.json');
    fs.writeFileSync(target, '{"on":true}');
    fs.rmSync(path.join(linked, 'agent-rewards.json'));
    fs.symlinkSync(target, path.join(linked, 'agent-rewards.json'));
    const d = fresh('restore-d');
    restoreBackup(blob, PASS, d, { current: linked });
    expect(agentRewardsOn(d)).toBe(false);
  });
});

describe('the counts page shows counts only', () => {
  it('the Verify page section shows the label, the switch and four counts; never an asker, a hash, a question, a value or a currency', async () => {
    const root = vault('page', true);
    const g = grantFor(root);
    const a = (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up purpose words', price_credits: 8 })).result.structuredContent;
    decide(root, a.request_id, 'allow');
    const key = newAppKey();
    const req = createRequest({ rpId: 'https://made-up-shop.example', rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements: [BAL(4000)], purpose: 'Made-up check', priceCredits: 5 });
    decide(root, submitRequest(root, req, 'web').id, 'deny');
    const counts = rewardCounts(root);
    expect(counts).toMatchObject({ requests: 2, answered: 1, refused: 1, credits: 13 });
    const html = renderVerify({ summary: walletSummary(root), cards: [], focus: null, rewards: counts }, 'n');
    const sec = html.slice(html.indexOf('data-setting="agent-rewards"'), html.indexOf('</section>', html.indexOf('data-setting="agent-rewards"')));
    expect(sec).toContain(SIMULATED_NOTE);
    expect(sec).toContain('Simulated: no money moves, Shrugbit holds no balance, nothing is paid out.');
    expect(sec).toMatch(/Requests with a receipt<\/td><td>2</);
    expect(sec).toMatch(/Answered<\/td><td>1</);
    expect(sec).toMatch(/Refused, and still charged<\/td><td>1</);
    expect(sec).toMatch(/Total<\/td><td>13 credits \(simulated\)</);
    expect(sec).toContain('data-action="rewards-setting" data-on="0"');
    // Advanced view only: no id on the block, so /verify#id cannot show it in the simple view (the page's :target rule).
    expect(html).toMatch(/<section class="card adv" data-setting="agent-rewards">/);
    for (const r of receipts(root)) { expect(sec).not.toContain(r.requestHash); expect(sec).not.toContain(r.sig); expect(sec).not.toContain(r.signer); }
    for (const leak of ['made-up-shop', 'Made-up shop', 'Made-up agent', g.id, 'Made-up purpose', '4000', '5273', '$', 'USD', 'dollar', 'cents']) expect(sec).not.toContain(leak);
    // Off with an unusable ledger: the counts are withheld, with the reason.
    fs.writeFileSync(path.join(root, KEY_FILE), 'damaged');
    const html2 = renderVerify({ summary: walletSummary(root), cards: [], focus: null, rewards: rewardCounts(root) }, 'n');
    expect(html2).toContain('data-rewards="unusable"');
    expect(html2).not.toContain('data-rewards="counts"');
  });
});

describe('the switch through the real server', () => {
  it('/api/rewards/setting turns it on only for an exact true; the Verify page shows the section and its counts', async () => {
    const root = vault('route', false);
    const { createUiServer } = await import('../src/server.js');
    const one = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const [port, mcpPort] = [await one(), await one()];
    const ui = createUiServer({ port, mcpPort, root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    const post = async (p: string, body: unknown) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: JSON.stringify(body) }); return await r.json() as any; };
    try {
      // The page's own button, pressed in the page's own script while off: it asks the route to turn it on, exactly true.
      const offPage = await (await fetch(`http://127.0.0.1:${port}/verify`)).text();
      expect(offPage).toContain('data-action="rewards-setting" data-on="1">Turn on</button>');
      const pg = runPage(offPage, { api: () => ({ on: true }) });
      await press(pg, elementsWith(offPage, 'data-action', pg).find(x => x.dataset.action === 'rewards-setting')!);
      await pg.settle();
      expect(pg.calls.filter(c => c.path === '/api/rewards/setting').map(c => c.body)).toEqual([{ on: true }]);
      expect(agentRewardsOn(root)).toBe(false); // the stubbed page reached no server: still off
      // Owner only (OWNER_ONLY_ROUTES): an app's key is refused outright, and so is a page from another site. Neither turns it on.
      const withKey = await fetch(`http://127.0.0.1:${port}/api/rewards/setting`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}`, Authorization: 'Bearer sb_made_up_app_key' }, body: JSON.stringify({ on: true }) });
      expect(withKey.status).toBe(403);
      const foreign = await fetch(`http://127.0.0.1:${port}/api/rewards/setting`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://made-up-elsewhere.example' }, body: JSON.stringify({ on: true }) });
      expect(foreign.status).toBe(403);
      expect(agentRewardsOn(root)).toBe(false);
      expect(rewardFiles(root)).toEqual([]);
      expect((await post('/api/rewards/setting', { on: 'true' })).on).toBe(false);
      expect(rewardFiles(root)).toEqual(['agent-rewards.json']);
      expect((await post('/api/rewards/setting', { on: true })).on).toBe(true);
      expect(agentRewardsOn(root)).toBe(true);
      const page = await (await fetch(`http://127.0.0.1:${port}/verify`)).text();
      expect(page).toContain('<section class="card adv" data-setting="agent-rewards">');
      expect(page).toContain(SIMULATED_NOTE);
      expect(page).toMatch(/Requests with a receipt<\/td><td>0</);
      expect((await post('/api/rewards/setting', { on: false })).on).toBe(false);
    } finally { await new Promise<void>(r => ui.close(() => r())); }
  });
});

describe('the verified ledger is cached, and the cache never hides a change', () => {
  /** A ledger of n receipts written directly (made-up askers and hashes), signed with a key written as Shrugbit writes it. */
  function bigLedger(root: string, n: number): void {
    const sk = ed25519.utils.randomSecretKey();
    const pub = Buffer.from(ed25519.getPublicKey(sk)).toString('hex');
    fs.writeFileSync(path.join(root, KEY_FILE), `${JSON.stringify({ v: 1, sk: Buffer.from(sk).toString('hex') })}\n`);
    const out: string[] = [];
    let prev = '0'.repeat(64);
    for (let i = 1; i <= n; i++) {
      const body = { v: 1 as const, requestHash: sha256(`made-up request ${i}`), asker: `https://made-up-${i % 7}.example`, price: i % 11, unit: UNIT, decision: (i % 3 ? 'answered' : 'refused') as 'answered' | 'refused', at: new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString() };
      const data = { ...body, signer: pub, sig: Buffer.from(ed25519.sign(receiptBytes(body), sk)).toString('hex') };
      const e = { seq: i, ts: body.at, type: 'receipt', data, prev };
      const h = sha256(canonical(e));
      out.push(JSON.stringify({ ...e, h }));
      prev = h;
    }
    fs.writeFileSync(path.join(root, LEDGER_FILE), out.join('\n') + '\n');
  }

  it('a warm cache checks no signature again, an append checks only the new one, and a tampered earlier receipt is still found', async () => {
    const root = vault('cache', true);
    const g = grantFor(root);
    for (const price of [4, 6, 8]) {
      const r = (await call(root, g, 'request_proof', { statements: [BAL(1000 + price)], purpose: 'Made-up check', price_credits: price })).result.structuredContent;
      decide(root, r.request_id, 'deny');
    }
    expect(checkLedger(root).ok).toBe(true);
    ledgerStats.signaturesChecked = 0;
    expect(checkLedger(root).receipts).toHaveLength(3);
    expect(ledgerStats.signaturesChecked).toBe(0);
    const r4 = (await call(root, g, 'request_proof', { statements: [BAL(1010)], purpose: 'Made-up check', price_credits: 2 })).result.structuredContent;
    ledgerStats.signaturesChecked = 0;
    decide(root, r4.request_id, 'deny');
    expect(checkLedger(root).receipts).toHaveLength(4);
    expect(ledgerStats.signaturesChecked).toBe(1);
    // The careful tamper, with the cache warm: receipt 1's price changed, every chain hash recomputed, the anchor removed, and the
    // file's modification time put back. Only its signature can tell, and it must be checked again.
    const file = path.join(root, LEDGER_FILE);
    const st = fs.statSync(file);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    let prev = '0'.repeat(64);
    for (const e of lines) { if (e.seq === 1) e.data.price = 40; e.prev = prev; e.h = sha256(canonical({ seq: e.seq, ts: e.ts, type: e.type, data: e.data, prev: e.prev })); prev = e.h; }
    fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    fs.utimesSync(file, st.atime, st.mtime);
    fs.rmSync(path.join(root, 'agent-rewards.anchor'), { force: true });
    expect(readChain(file).ok).toBe(true);
    const c = checkLedger(root);
    expect(c.ok).toBe(false);
    expect(c.why).toMatch(/receipt 1 does not carry a valid signature/);
    expect(pricingState(root)).toBe('unusable');
  });

  it('a ledger of 5,000 receipts: the first check reads them all once; after that an app\'s tool list and a new receipt each take under 200 ms', async () => {
    const root = vault('big', true);
    bigLedger(root, 5000);
    const g = grantFor(root);
    const t0 = performance.now();
    expect(checkLedger(root).receipts).toHaveLength(5000);
    const cold = performance.now() - t0;
    const t1 = performance.now();
    const list = (await rpc(root, g, 'tools/list')).result.tools as Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
    const warm = performance.now() - t1;
    expect(Object.keys(list.find(t => t.name === 'request_proof')!.inputSchema.properties)).toContain('price_credits');
    expect(warm).toBeLessThan(200);
    const r = (await call(root, g, 'request_proof', { statements: [BAL(1000)], purpose: 'Made-up check', price_credits: 3 })).result.structuredContent;
    const t2 = performance.now();
    decide(root, r.request_id, 'deny');
    const append = performance.now() - t2;
    expect(append).toBeLessThan(200);
    const t3 = performance.now();
    expect(rewardCounts(root)).toMatchObject({ usable: true, requests: 5001 });
    const page = performance.now() - t3;
    expect(page).toBeLessThan(200);
    console.log(`5,000 receipts: first check ${cold.toFixed(0)} ms, tool list ${warm.toFixed(1)} ms, decision with receipt ${append.toFixed(1)} ms, counts ${page.toFixed(1)} ms`);
  }, 120_000);
});
