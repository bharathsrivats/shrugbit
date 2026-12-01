// 2026-11-26 (audit AUDF3-7): docs/REWARDS.md said that with the experiment off no price is stored with a connected app's request. A price
// inside a signed request that an app passes on is part of what was signed, so it stays in the stored request, and nothing is done with it.
// The sentence now says so, and this holds the sentence to the code. Made-up data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { createRequest, newAppKey } from '../src/verify/protocol.js';
import { decide, getDemoCredentials, loadWallet } from '../src/verify/holder.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

describe('off: what happens to a price, as docs/REWARDS.md says it', () => {
  it('a price given as price_credits is not stored; one inside a signed request an app passes on stays in it and does nothing', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rewards-signed-off-'));
    dirs.push(root);
    getDemoCredentials(root, { balance: 5273, region: 'US' }, 6);
    const g = createGrant({ vendor: 'Made-up agent', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root).grant;
    const ask = async (args: Record<string, unknown>) => {
      resetRateLimits();
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_proof', arguments: args } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as any;
      return r.result.structuredContent;
    };
    const own = await ask({ statements: [{ type: 'atLeast', attr: 'balance_usd', min: 1000 }], purpose: 'Made-up check', price_credits: 7 });
    expect(loadWallet(root).pending[own.request_id].request.priceCredits).toBeUndefined();
    const key = newAppKey();
    const signed = createRequest({ rpId: 'https://made-up-shop.example', rpName: 'Made-up shop', secretKeyHex: key.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min: 2000 }], purpose: 'Made-up check', priceCredits: 5 });
    const passed = await ask({ request: signed });
    expect(loadWallet(root).pending[passed.request_id].request.priceCredits).toBe(5);
    expect(passed.price_credits).toBeUndefined();
    decide(root, passed.request_id, 'allow');
    expect(fs.readdirSync(root).filter(n => n.startsWith('agent-rewards'))).toEqual([]);
    const doc = fs.readFileSync(path.resolve('docs/REWARDS.md'), 'utf8');
    expect(doc).not.toContain('no price is stored with a connected app\'s request');
    expect(doc).toContain('a price inside a signed request, a website\'s or one a connected app passes on, stays in the stored request');
  }, 60_000);
});
