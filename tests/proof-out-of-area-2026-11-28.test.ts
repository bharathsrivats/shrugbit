// Audit G2-4 (2026-11-28): get_offer hides an Iron Chest question in an area the app may not read, but request_proof accepted
// it and queued a card for the person. Now it answers as it does for a name that does not exist (waiting, with an id, and
// get_proof says waiting too), and no card is made. Each cell fails on the code before (a460c7b).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { loadWallet } from '../src/verify/holder.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-proof-area-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
encryptVault(root, { keychain: false, passphrase: 'a long enough passphrase for this test' });
addChestItem({ label: 'Diagnosis', kind: 'text', value: 'lupus', ask: { name: 'autoimmune condition', limit: 2 } }, root);
addChestItem({ label: 'Hat size', kind: 'text', value: 'large', ask: { name: 'favourite shopping brand', limit: 2 } }, root);

type R = { result?: { content: Array<{ text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean } };
const shop = (() => { const { grant } = createGrant({ vendor: 'ShopApp', kinds: ['note', 'about'], shares: ['personal'], silos: ['shopping'] }, root); return grant.id; })();
const call = async (tool: string, args: Record<string, unknown>): Promise<R> => {
  resetRateLimits();
  return await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === shop)!, surface: 'mcp-http' }) as R;
};
const ask = (name: string) => call('request_proof', { statements: [{ type: 'chest', ask: name, op: 'inSet', set: ['lupus', 'x'] }], purpose: 'a made-up reason' });
const shape = (r: R) => JSON.stringify(r).replace(/v_[0-9a-f]{16}/g, 'v_ID');
const cards = () => Object.values(loadWallet(root).pending).filter(p => p.status === 'pending').length;

describe('request_proof and a chest question outside the connection\'s areas', () => {
  it('answers byte for byte as an unknown name does, and queues no card', async () => {
    const before = cards();
    const out = await ask('autoimmune condition');
    const unknown = await ask('no such question at all');
    expect(shape(out)).toBe(shape(unknown));
    // The unknown name queued a card (as before); the out-of-area one did not: only one new card exists.
    expect(cards()).toBe(before + 1);
    const id = out.result!.structuredContent!.request_id as string;
    expect(Object.keys(loadWallet(root).pending)).not.toContain(id);
  });
  it('get_proof on it reads like get_proof on an unknown name (waiting), never "Not found"', async () => {
    const out = await ask('autoimmune condition');
    const unknown = await ask('another unknown name');
    const a = await call('get_proof', { request_id: out.result!.structuredContent!.request_id });
    const b = await call('get_proof', { request_id: unknown.result!.structuredContent!.request_id });
    expect(a.result!.structuredContent!.status).toBe('pending');
    expect(b.result!.structuredContent!.status).toBe('pending');
    expect(a.result!.isError).not.toBe(true);
  });
  it('an in-area question still works and queues its card', async () => {
    const { grant } = createGrant({ vendor: 'HealthApp', kinds: ['note', 'about'], shares: ['personal'], silos: ['health'] }, root);
    resetRateLimits();
    const before = cards();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_proof', arguments: { statements: [{ type: 'chest', ask: 'autoimmune condition', op: 'inSet', set: ['lupus', 'x'] }], purpose: 'a made-up reason' } } }, { root, grant: loadGrants(root).find(g => g.id === grant.id)!, surface: 'mcp-http' }) as R;
    expect(r.result!.structuredContent!.status).toBe('pending');
    expect(cards()).toBe(before + 1);
    expect(Object.keys(loadWallet(root).pending)).toContain(r.result!.structuredContent!.request_id);
  });
});
