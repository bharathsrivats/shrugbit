// Value back to the person for a yes (2026-11-05): an asker may offer a thanks, its own words and a code for its own service.
// Graded on what the person sees and keeps, and on what the asker receives: the thanks is kept only on a yes, never changes the
// answer or the budget, sits inside the asker's signature, and carries no link. Shrugbit moves no money.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkRequest, createRequest, newAppKey, verifyResponse, type Statement } from '../src/verify/protocol.js';
import { BUDGET_LIMIT, appRequest, assess, decide, demoIssuersPublic, getDemoCredentials, loadWallet, setSelfValue, submitRequest, thanksKept, walletSummary } from '../src/verify/holder.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { renderVerify } from '../src/ui/verify.js';
import { KINDS } from '../src/context/doc.js';

const tmp = (t: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-thanks-${t}-`));
const STORE = 'http://127.0.0.1:3470';
const store = newAppKey();
const THANKS = { what: '$5 off your next order', code: 'MP-5OFF-7Q2X' };
function setup(tag: string) {
  const root = tmp(tag);
  getDemoCredentials(root, { birthYear: 1990, balance: 5200, region: 'US' }, 8);
  setSelfValue(root, 'budget_usd', 800);
  return root;
}
const ask = (statements: Statement[], extra: Partial<Parameters<typeof createRequest>[0]> = {}) =>
  createRequest({ rpId: STORE, rpName: 'Maple & Pine', secretKeyHex: store.secretKeyHex, statements, purpose: 'Member prices', callback: `${STORE}/callback`, ...extra });
const BUDGET: Statement[] = [{ type: 'atLeast', attr: 'budget_usd', min: 500 }];
/** The Verify page as the server builds it: every waiting question as a card. */
const page = (root: string, focus?: string) => renderVerify({ summary: walletSummary(root), cards: Object.values(loadWallet(root).pending).filter(p => p.status === 'pending').map(p => ({ p, ...assess(root, p), via: null, offer: { allow: false, deny: false } })), focus: focus ?? null, vendors: {} } as never, 'n');

describe('a thanks for a yes', () => {
  it('kept on a yes, with the asker and its words; the proof is the same kind of answer as without one', () => {
    const root = setup('yes');
    const req = ask(BUDGET, { thanks: THANKS });
    const done = decide(root, submitRequest(root, req, 'web').id, 'allow');
    expect(done.status).toBe('allowed');
    expect(thanksKept(root)).toEqual([expect.objectContaining({ rp: STORE, rpName: 'Maple & Pine', what: THANKS.what, code: THANKS.code })]);
    const r = verifyResponse(done.response!, req, { trustedIssuers: demoIssuersPublic(), seen: { nonces: new Set(), commitments: new Set() }, acceptSelfAsserted: true });
    expect(r.ok).toBe(true);
    // The answer carries nothing about the thanks, and nothing of the value.
    expect(JSON.stringify(done.response)).not.toContain('MP-5OFF');
    expect(JSON.stringify(done.response)).not.toMatch(/(?<![0-9a-f])800(?![0-9a-f])/);
  });

  it('nothing kept on a no, or when the statement does not hold', () => {
    const root = setup('no');
    decide(root, submitRequest(root, ask(BUDGET, { thanks: THANKS }), 'web').id, 'deny');
    expect(thanksKept(root)).toEqual([]);
    const tooHigh = submitRequest(root, ask([{ type: 'atLeast', attr: 'budget_usd', min: 5000 }], { thanks: { what: 'A free month', code: 'FREE-MONTH-1' } }), 'web');
    const d = decide(root, tooHigh.id, 'allow');
    expect(d.status).not.toBe('allowed');
    expect(thanksKept(root)).toEqual([]);
  });

  it('kept once per request, even if decided twice', () => {
    const root = setup('once');
    const p = submitRequest(root, ask(BUDGET, { thanks: THANKS }), 'web');
    decide(root, p.id, 'allow');
    try { decide(root, p.id, 'allow'); } catch { /* already decided */ }
    expect(thanksKept(root)).toHaveLength(1);
  });

  it('it sits inside the asker\'s signature: a thanks changed on the way is refused', () => {
    const req = ask(BUDGET, { thanks: THANKS });
    expect(checkRequest(req).ok).toBe(true);
    const changed = { ...req, thanks: { ...THANKS, what: '$500 off your next order' } };
    expect(checkRequest(changed)).toEqual({ ok: false, error: "the signature does not match the app's key" });
    const added = { ...ask(BUDGET), thanks: THANKS };
    expect(checkRequest(added).ok).toBe(false);
  });

  it('plain words only: links, addresses, markup, a long text, a strange code or a far end are refused with a reason', () => {
    const far = new Date(Date.now() + 500 * 86_400_000).toISOString();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const cases: Array<[unknown, RegExp]> = [
      [{ what: 'Claim it at https://evil.example', code: 'X1' }, /no link/],
      [{ what: 'Claim at www.evil.example', code: 'X1' }, /no link/],
      [{ what: 'Write to help@evil.example', code: 'X1' }, /no link/],
      [{ what: 'Get it at prize.com now', code: 'X1' }, /no link/],
      [{ what: '<b>bold</b> offer', code: 'X1' }, /no link/],
      [{ what: 'ok', code: 'X1' }, /3 to 80/],
      [{ what: 'x'.repeat(81), code: 'X1' }, /3 to 80/],
      [{ what: '$5 off', code: 'has space' }, /letters, digits/],
      [{ what: '$5 off', code: 'X1', until: far }, /about a year/],
      [{ what: '$5 off', code: 'X1', until: past }, /about a year/],
      [{ what: '$5 off', code: 'X1', url: 'https://evil.example' }, /only words/],
      [{ what: 5, code: 'X1' }, /words and a code/],
    ];
    for (const [t, why] of cases) {
      const r = checkRequest(ask(BUDGET, { thanks: t as never }));
      expect(r.ok, JSON.stringify(t)).toBe(false);
      expect((r as { error: string }).error, JSON.stringify(t)).toMatch(why);
    }
  });

  it('a thanks never raises the question budget', () => {
    const root = setup('budget');
    for (let i = 0; i < BUDGET_LIMIT; i++) decide(root, submitRequest(root, ask([{ type: 'atLeast', attr: 'budget_usd', min: 100 + i }]), 'web').id, 'allow');
    const p = submitRequest(root, ask([{ type: 'atLeast', attr: 'budget_usd', min: 450 }], { thanks: { what: '$50 off anything', code: 'BIG-50' } }), 'web');
    expect(assess(root, p).overBudget.length).toBeGreaterThan(0);
    const d = decide(root, p.id, 'allow');
    expect(d.status).not.toBe('allowed');
    expect(thanksKept(root)).toEqual([]);
  });

  it('a connected app offers one through request_proof; the card shows it in the app\'s words; a yes keeps it', async () => {
    const root = setup('app');
    const { grant } = createGrant({ vendor: 'Shopping agent', kinds: [...KINDS], shares: ['personal'], silos: ['shopping'] }, root);
    resetRateLimits();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_proof', arguments: { deal: 'budget', amount: 300, purpose: 'Member prices', thanks: { what: 'A free delivery', code: 'FREE-DELIVERY-9' } } } }, { root, grant: loadGrants(root).find(g => g.id === grant.id)!, surface: 'mcp-stdio' }) as { result: { structuredContent: { request_id: string } } };
    const id = r.result.structuredContent.request_id;
    const card = page(root, id);
    expect(card).toContain('For a yes, Shopping agent offers:');
    expect(card).toContain('A free delivery');
    decide(root, id, 'allow');
    expect(thanksKept(root).map(t => t.code)).toEqual(['FREE-DELIVERY-9']);
    expect(page(root)).toContain('FREE-DELIVERY-9');
  });

  it('an app\'s thanks with a link is refused before anything is asked', async () => {
    const root = setup('app-bad');
    const { grant } = createGrant({ vendor: 'Shopping agent', kinds: [...KINDS], shares: ['personal'], silos: ['shopping'] }, root);
    resetRateLimits();
    const r = JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_proof', arguments: { deal: 'budget', amount: 300, purpose: 'x', thanks: { what: 'claim at https://evil.example', code: 'X' } } } }, { root, grant: loadGrants(root).find(g => g.id === grant.id)!, surface: 'mcp-stdio' }));
    expect(r).toMatch(/no link/);
    expect(Object.values(loadWallet(root).pending)).toEqual([]);
  });

  it('the words are shown as text, never as markup', () => {
    const root = setup('esc');
    const p = submitRequest(root, ask(BUDGET, { thanks: { what: 'A "free" month & more', code: 'Q1' } }), 'web');
    expect(page(root, p.id)).toContain('A &quot;free&quot; month &amp; more');
  });
});
