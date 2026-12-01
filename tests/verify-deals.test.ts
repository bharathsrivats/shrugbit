// Deals you can prove, a proof tied to one order, and the kit a shop runs (2026-10-30). Graded on what the shop can verify and what
// never reaches it, through the app's real message handler and through the kit file alone, in a folder with nothing else in it.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { cartNonce, cartRequest, checkCart, DEALS, DEALS_NOT_YET, dealById } from '../src/verify/deals.js';
import { describe as describeStatement, newAppKey, validStatement, type VerifyResponse } from '../src/verify/protocol.js';
import { decide, demoIssuersPublic, getDemoCredentials, setSelfValue, submitRequest } from '../src/verify/holder.js';
import { buildKit, KIT, normaliseKit } from '../scripts/build-verifier-kit.js';

const BORN = '1988-04-12';
const SITE = 'https://shop.example';
let root = '';
const made: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-deals-')); made.push(d); return d; };
const fresh = () => ({ trustedIssuers: demoIssuersPublic(), seen: { nonces: new Set<string>(), commitments: new Set<string>() } });

beforeEach(() => {
  resetRateLimits();
  root = tmp();
  getDemoCredentials(root, { birthDate: BORN, balance: 5200, region: 'US' }, 8);
  setSelfValue(root, 'budget_usd', 7351942);
});
afterEach(() => { for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('the deals', () => {
  it('every deal asks a question the protocol accepts, in words a person can read', () => {
    for (const d of DEALS) {
      const st = d.statements({ amount: 500, regions: ['US', 'CA'] });
      expect(st.length, d.id).toBe(1);
      expect(st.every(validStatement), d.id).toBe(true);
      expect(describeStatement(st[0]).length, d.id).toBeGreaterThan(5);
      for (const words of [d.gets, d.shopLearns, d.neverLearns]) expect(words).not.toMatch(/—/);
    }
    expect(DEALS_NOT_YET.length).toBeGreaterThan(0);
  });

  it('a deal that takes an amount or a place refuses without one', () => {
    for (const bad of [undefined, 0, -5, 1.5, 2 ** 24]) {
      expect(() => dealById('funds')!.statements({ amount: bad as number })).toThrow();
      expect(() => dealById('budget')!.statements({ amount: bad as number })).toThrow();
    }
    for (const bad of [undefined, [], ['USA'], ['u'], [1]]) expect(() => dealById('region')!.statements({ regions: bad as string[] })).toThrow();
  });

  it('own-word deals say so; issuer deals say an issuer vouches', () => {
    expect(dealById('budget')!.backing).toBe('own word');
    expect(dealById('adult')!.backing).toBe('issuer');
  });
});

/** A value standing alone, not four digits that happen to sit inside a random hash: a proof holds 7,392 hex characters, and "1988" or "5200" is in them by chance about 1 run in 5 (0.193 computed, 0.192 in 20,000 simulated proofs; gate round 32, 2026-11-05). Changed 2026-11-05. */
const standalone = (raw: string, n: string) => new RegExp(`(?<![0-9a-f])${n}(?![0-9a-f])`, 'i').test(raw);

describe('through the real connection', () => {
  const call = async (g: ReturnType<typeof createGrant>['grant'], name: string, args: Record<string, unknown>) => (await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { grant: g, root, surface: 'mcp-http' }) as any).result;

  it('asking does nothing until the person says yes; the proof then checks out, and no value is in it', async () => {
    const { grant } = createGrant({ vendor: 'Shopping agent', kinds: ['about'], shares: ['personal'], silos: ['shopping'] }, root);
    const asked = await call(grant, 'request_proof', { deal: 'adult', purpose: 'Age check' });
    const id = asked.structuredContent.request_id;
    expect(asked.structuredContent.status).toBe('pending');
    expect((await call(grant, 'get_proof', { request_id: id })).structuredContent.response).toBeNull();
    decide(root, id, 'allow');
    const got = await call(grant, 'get_proof', { request_id: id });
    expect(got.structuredContent.status).toBe('allowed');
    const text = JSON.stringify(got);
    for (const secret of ['1988', '19880412', '5200']) expect(standalone(text, secret), secret).toBe(false);
    expect(got.structuredContent.response.presentations[0].selfAsserted).toBe(false);
  });

  it('a deal the person does not qualify for reads as a refusal, and says nothing more', async () => {
    const { grant } = createGrant({ vendor: 'Shopping agent', kinds: ['about'], shares: ['personal'], silos: ['shopping'] }, root);
    const id = (await call(grant, 'request_proof', { deal: 'senior', purpose: 'Senior price' })).structuredContent.request_id;
    decide(root, id, 'allow');
    const got = await call(grant, 'get_proof', { request_id: id });
    expect(got.structuredContent.status).toBe('denied');
    expect(got.structuredContent.response).toBeNull();
    expect(standalone(JSON.stringify(got), '1988')).toBe(false);
  });

  it('a made-up deal and a deal with no amount are refused', async () => {
    const { grant } = createGrant({ vendor: 'Shopping agent', kinds: ['about'], shares: ['personal'], silos: ['shopping'] }, root);
    expect((await call(grant, 'request_proof', { deal: 'nope' })).isError).toBe(true);
    expect((await call(grant, 'request_proof', { deal: 'funds' })).isError).toBe(true);
  });
});

describe('a proof tied to one order', () => {
  const shop = newAppKey();
  const ORDER = 'a'.repeat(64);
  const ask = (total = 180, hash = ORDER) => cartRequest({ rpId: SITE, rpName: 'Shop', secretKeyHex: shop.secretKeyHex, totalUsd: total, checkoutHash: hash });
  const answer = (req: ReturnType<typeof ask>) => decide(root, submitRequest(root, req, 'web').id, 'allow').response as VerifyResponse;

  it('checks out for that order, and the shop does not learn the budget', () => {
    const req = ask();
    const res = answer(req);
    const r = checkCart(res, req, { checkoutHash: ORDER, totalUsd: 180, ...fresh() });
    expect(r.ok, r.errors.join()).toBe(true);
    expect(r.results[0].attested).toBe(false);
    // A distinctive budget: seven digits in a reply full of hex, and no number anywhere in the reply equal to it.
    expect(JSON.stringify(res)).not.toContain('7351942');
    const numbers: unknown[] = [];
    JSON.stringify(res, (_k, v) => { if (typeof v === 'number') numbers.push(v); return v; });
    expect(numbers).not.toContain(7351942);
  });

  it('is refused for another order, a bigger total, or a second use', () => {
    const req = ask();
    const res = answer(req);
    expect(checkCart(res, req, { checkoutHash: 'b'.repeat(64), totalUsd: 180, ...fresh() }).ok).toBe(false);
    expect(checkCart(res, req, { checkoutHash: ORDER, totalUsd: 181, ...fresh() }).ok).toBe(false);
    const seen = fresh();
    expect(checkCart(res, req, { checkoutHash: ORDER, totalUsd: 180, ...seen }).ok).toBe(true);
    expect(checkCart(res, req, { checkoutHash: ORDER, totalUsd: 180, ...seen }).ok).toBe(false);
  });

  it('an order over the budget cannot be proven', () => {
    const p = decide(root, submitRequest(root, ask(9_000_000), 'web').id, 'allow');
    expect(p.status).toBe('failed');
    expect(p.response).toBeUndefined();
  });

  it('the nonce is the order: another hash, another nonce, of the form a request needs', () => {
    expect(cartNonce(ORDER)).toMatch(/^[0-9a-f]{64}$/);
    expect(cartNonce(ORDER)).not.toBe(cartNonce('b'.repeat(64)));
    expect(() => cartNonce('')).toThrow();
  });
});

describe('the kit, alone', () => {
  it('the file is what the source builds, and it can reach nothing', async () => {
    const text = fs.readFileSync(KIT, 'utf8');
    expect(text).toBe(await buildKit());
    expect(text).not.toMatch(/\bfetch\(|node:http|node:net|node:tls|node:dgram|node:fs|XMLHttpRequest|WebSocket/);
    expect(text).toContain('NOT AUDITED');
  });

  // The bundler names each module by its path from the checkout; a node_modules in a folder above the checkout (a shared or linked
  // one, as on a build machine that keeps its packages elsewhere) came out as ../node_modules/..., so a build in another layout
  // differed from the committed file and the release rebuild on another machine failed.
  it('is the same bytes in a checkout whose node_modules lies above it, and names no folder of the builder', async () => {
    const outer = tmp();
    const checkout = path.join(outer, 'checkout');
    fs.mkdirSync(checkout);
    fs.symlinkSync(path.resolve('node_modules'), path.join(outer, 'node_modules'), 'dir');
    fs.symlinkSync(path.resolve('src'), path.join(checkout, 'src'), 'dir');
    const elsewhere = await buildKit(checkout);
    expect(elsewhere === fs.readFileSync(KIT, 'utf8'), 'a build in another layout differs from the committed kit').toBe(true);
    expect(elsewhere).not.toMatch(/^\/\/ \S*\.\.\//m);
    expect(elsewhere).not.toContain(outer);
    expect(normaliseKit('// ../../x/node_modules/@noble/hashes/utils.js\n// /abs/y/node_modules/a/node_modules/b.js\n// node_modules/p/q.js\n// src/verify/protocol.ts\n// see /x/node_modules/y here')).toBe('// node_modules/@noble/hashes/utils.js\n// node_modules/a/node_modules/b.js\n// node_modules/p/q.js\n// src/verify/protocol.ts\n// see /x/node_modules/y here');
  });

  it('in an empty folder, with Node and nothing else, it asks, accepts a real proof, and refuses a changed one', () => {
    const dir = tmp();
    fs.copyFileSync(KIT, path.join(dir, 'shrugbit-verify.mjs'));
    const key = newAppKey();
    const askFile = path.join(dir, 'ask.mjs');
    fs.writeFileSync(askFile, `import { cartRequest } from './shrugbit-verify.mjs';
console.log(JSON.stringify(cartRequest({ rpId: ${JSON.stringify(SITE)}, rpName: 'Shop', secretKeyHex: ${JSON.stringify(key.secretKeyHex)}, totalUsd: 180, checkoutHash: ${JSON.stringify('c'.repeat(64))} })));`);
    const a = spawnSync(process.execPath, [askFile], { cwd: dir, encoding: 'utf8' });
    expect(a.status, a.stderr).toBe(0);
    const req = JSON.parse(a.stdout);
    const res = decide(root, submitRequest(root, req, 'web').id, 'allow').response as VerifyResponse;
    expect(res).toBeTruthy();
    const check = (r: unknown, hash = 'c'.repeat(64)) => {
      fs.writeFileSync(path.join(dir, 'res.json'), JSON.stringify({ req, res: r, issuers: demoIssuersPublic() }));
      fs.writeFileSync(path.join(dir, 'check.mjs'), `import fs from 'node:fs';
import { checkCart } from './shrugbit-verify.mjs';
const { req, res, issuers } = JSON.parse(fs.readFileSync('res.json', 'utf8'));
const r = checkCart(res, req, { checkoutHash: ${JSON.stringify(hash)}, totalUsd: 180, trustedIssuers: issuers, seen: { nonces: new Set(), commitments: new Set() } });
console.log(JSON.stringify({ ok: r.ok, errors: r.errors }));`);
      const c = spawnSync(process.execPath, ['check.mjs'], { cwd: dir, encoding: 'utf8' });
      expect(c.status, c.stderr).toBe(0);
      return JSON.parse(c.stdout) as { ok: boolean; errors: string[] };
    };
    expect(check(res).ok).toBe(true);
    expect(check(res, 'd'.repeat(64)).ok).toBe(false);
    const changed = JSON.parse(JSON.stringify(res));
    changed.presentations[0].statement.min = 90;
    expect(check(changed).ok).toBe(false);
    expect(check({ v: 1, presentations: [null] }).ok).toBe(false);
    expect(check('nonsense').ok).toBe(false);
  });
});

describe('the page', () => {
  it('Verify lists what can be proven, who vouches, and what is not available', async () => {
    const { createUiServer } = await import('../src/server.js');
    const port = 4840;
    const ui = createUiServer({ port, mcpPort: 4841, root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    try {
      const page = await (await fetch(`http://127.0.0.1:${port}/verify`, { headers: { Accept: 'text/html' } })).text();
      const html = page.replace(/<script[\s\S]*?<\/script>/g, '');
      for (const d of DEALS) expect(html, d.id).toContain(`<b>${d.title}</b>`);
      expect(html).toContain('What you can prove');
      expect(html).toContain('simulated in this demo');
      expect(html).toContain('Your own word');
      for (const d of DEALS_NOT_YET) expect(html).toContain(d.title);
    } finally { ui.close(); ui.closeAllConnections?.(); }
  });
});
