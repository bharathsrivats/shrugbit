// Audit cov2 V-1 and stdio F1 (2026-11-28): the out-of-area answer of G2-4 was an existence oracle. A question about an Iron Chest
// name in an area the app may not read was kept aside, but its repeats were not replaced and still counted toward the app's five
// waiting questions, so eight identical calls gave ok x5 then "too many waiting" x3, while an unknown name gave ok x8; and get_proof
// on the first copy said "pending" for the hidden name and "denied" (replaced) for the unknown one. Now both behave the same in
// every way an app can see. Each cell fails on the code before (bcf1fc5). F5: a revoked connection's kept-aside questions go.
import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { createGrant, loadGrants, revokeGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { loadWallet } from '../src/verify/holder.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-proof-oracle-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
afterEach(() => { vi.useRealTimers(); });
encryptVault(root, { keychain: false, passphrase: 'a long enough passphrase for this test' });
addChestItem({ label: 'Diagnosis', kind: 'text', value: 'Zorbinax syndrome', ask: { name: 'autoimmune condition', limit: 2 } }, root);

type R = { result?: { content: Array<{ text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean } };
const newGrant = (vendor: string) => createGrant({ vendor, kinds: ['note', 'about'], shares: ['personal'], silos: ['shopping'] }, root).grant.id;
const call = async (gid: string, tool: string, args: Record<string, unknown>): Promise<R> => {
  resetRateLimits();
  return await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === gid)!, surface: 'mcp-http' }) as R;
};
const ask = (gid: string, name: string) => call(gid, 'request_proof', { statements: [{ type: 'chest', ask: name, op: 'inSet', set: ['zorbinax syndrome', 'x'] }], purpose: 'a made-up reason' });
const shape = (r: R) => JSON.stringify(r).replace(/v_[0-9a-f]{16}/g, 'v_ID');
const idOf = (r: R) => r.result!.structuredContent!.request_id as string;
const HIDDEN = 'autoimmune condition';
const UNKNOWN = 'no such question name';

describe('request_proof: a hidden out-of-area name and an unknown name look the same to the app', () => {
  it('eight identical calls give byte-identical replies', async () => {
    const a = newGrant('AppA');
    const b = newGrant('AppB');
    const hidden: string[] = [];
    const unknown: string[] = [];
    for (let i = 0; i < 8; i++) { hidden.push(shape(await ask(a, HIDDEN))); unknown.push(shape(await ask(b, UNKNOWN))); }
    expect(hidden).toEqual(unknown);
    expect(hidden.some(x => x.includes('too many'))).toBe(false);
  });

  it('get_proof on the first copy after a repeat reads the same (replaced), and so does a fresh question afterwards', async () => {
    const a = newGrant('AppC');
    const b = newGrant('AppD');
    const h1 = await ask(a, HIDDEN);
    const u1 = await ask(b, UNKNOWN);
    await ask(a, HIDDEN);
    await ask(b, UNKNOWN);
    const gh = await call(a, 'get_proof', { request_id: idOf(h1) });
    const gu = await call(b, 'get_proof', { request_id: idOf(u1) });
    expect(gh.result!.structuredContent!.status).toBe(gu.result!.structuredContent!.status);
    expect(gu.result!.structuredContent!.status).toBe('denied');
  });

  it('after the questions expire, get_proof and the waiting limit read the same for both', async () => {
    const a = newGrant('AppE');
    const b = newGrant('AppF');
    const hs: R[] = [];
    const us: R[] = [];
    // Five different questions each, filling the limit.
    for (let i = 0; i < 5; i++) {
      hs.push(await call(a, 'request_proof', { statements: [{ type: 'chest', ask: HIDDEN, op: 'inSet', set: [`guess ${i}`] }], purpose: 'a made-up reason' }));
      us.push(await call(b, 'request_proof', { statements: [{ type: 'chest', ask: UNKNOWN, op: 'inSet', set: [`guess ${i}`] }], purpose: 'a made-up reason' }));
    }
    expect(shape(await ask(a, HIDDEN))).toBe(shape(await ask(b, UNKNOWN)));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(Date.now() + 2 * 3_600_000));
    const gh = await call(a, 'get_proof', { request_id: idOf(hs[0]) });
    const gu = await call(b, 'get_proof', { request_id: idOf(us[0]) });
    // The request itself differs by design (each app's own name, nonce and wording); everything else must match.
    const seen = (r: R) => JSON.stringify({ text: r.result!.content[0].text, status: r.result!.structuredContent!.status, error: r.result!.isError ?? false, response: r.result!.structuredContent!.response });
    expect(seen(gh)).toBe(seen(gu));
    expect(shape(await ask(a, HIDDEN))).toBe(shape(await ask(b, UNKNOWN)));
  });

  it('revoking a connection drops its kept-aside questions', async () => {
    const a = newGrant('AppG');
    await ask(a, HIDDEN);
    expect(Object.values(loadWallet(root).quiet ?? {}).some(p => p.grantId === a)).toBe(true);
    revokeGrant(a, root);
    expect(Object.values(loadWallet(root).quiet ?? {}).some(p => p.grantId === a)).toBe(false);
  });
});
