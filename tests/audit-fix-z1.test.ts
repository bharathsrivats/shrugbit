// Audit 2026-11-19, Z-1 (SECURITY control 50): an app is handed a proof only when the person's own record of it exists.
// A stop between saving the answer and writing the record leaves a wallet that says "allowed" and no record; get_proof must say
// "pending" for it, and pressing Allow again must finish the record so the same proof can then be served.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterAll, vi } from 'vitest';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { decide, getDemoCredentials, loadWallet } from '../src/verify/holder.js';

const state = vi.hoisted(() => ({ failNext: false }));
vi.mock('../src/sentinel/chain.js', async importOriginal => {
  const real = await importOriginal<typeof import('../src/sentinel/chain.js')>();
  return { ...real, appendChained: ((...a: Parameters<typeof real.appendChained>) => { if (state.failNext) { state.failNext = false; throw new Error('power cut'); } return real.appendChained(...a); }) as typeof real.appendChained };
});
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const grantFor = (root: string): Grant => createGrant({ vendor: 'Collecting agent', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root).grant;
const call = (root: string, g: Grant, name: string, args: Record<string, unknown>) => handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as Promise<any>;

describe('Z-1: no proof is served before its record exists', () => {
  it('holds the proof back after a stop between the save and the record, and serves it once Allow finishes the record', async () => {
    resetRateLimits();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fix-z1-')); dirs.push(root);
    getDemoCredentials(root, { balance: 5273 }, 2);
    const g = grantFor(root);
    const id = (await call(root, g, 'request_proof', { statements: [{ type: 'atLeast', attr: 'balance_usd', min: 1000 }], purpose: 'Look' })).result.structuredContent.request_id as string;
    state.failNext = true;
    expect(() => decide(root, id, 'allow')).toThrow(/power cut/);
    const recorded = () => readChain(sentinelPaths(root).egress).entries.filter(e => e.type === 'proof').length;
    expect(loadWallet(root).pending[id]!.status).toBe('allowed');
    expect(recorded()).toBe(0);
    const early = (await call(root, g, 'get_proof', { request_id: id })).result;
    expect(early.structuredContent.status).toBe('pending');
    expect(early.structuredContent.response).toBeNull();
    expect(JSON.stringify(early)).not.toContain('presentations');
    // Allow again: the record is written, nothing new is proven or spent.
    const usedBefore = loadWallet(root).held.filter(h => h.used).length;
    expect(decide(root, id, 'allow').status).toBe('allowed');
    expect(recorded()).toBe(1);
    expect(loadWallet(root).held.filter(h => h.used).length).toBe(usedBefore);
    const late = (await call(root, g, 'get_proof', { request_id: id })).result;
    expect(late.structuredContent.status).toBe('allowed');
    expect(late.structuredContent.response.presentations.length).toBe(1);
    // A third press changes nothing.
    decide(root, id, 'allow');
    expect(recorded()).toBe(1);
  });
});

describe('Z-1 on the web path: the person\'s page hands a website only a recorded proof', () => {
  it('servableResponse holds back an allowed answer with no record, and gives it once the record exists', async () => {
    const { servableResponse } = await import('../src/verify/holder.js');
    resetRateLimits();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fix-z1web-')); dirs.push(root);
    getDemoCredentials(root, { balance: 5273 }, 2);
    const g = grantFor(root);
    const id = (await call(root, g, 'request_proof', { statements: [{ type: 'atLeast', attr: 'balance_usd', min: 1000 }], purpose: 'Look' })).result.structuredContent.request_id as string;
    state.failNext = true;
    expect(() => decide(root, id, 'allow')).toThrow(/power cut/);
    const p = loadWallet(root).pending[id]!;
    expect(p.status).toBe('allowed');
    expect(servableResponse(root, p)).toBeNull();
    decide(root, id, 'allow');
    expect(servableResponse(root, loadWallet(root).pending[id]!)?.presentations.length).toBe(1);
  });
});
