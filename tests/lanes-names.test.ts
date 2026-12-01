// Per-lane private names (src/verify/holder.ts, nameScope; lanes in src/connect/lanes.ts). A website's signed question passed
// on by a connected app is answered under a private name made for that app and that site (2026-10-10). Each hard lane is a
// connection of its own, so a site that receives a person's answers through their agent's shopping lane and through its work
// lane sees two unrelated names and cannot link the two threads. Nothing in src/verify changed for this: the name is made
// per connection already, and these tests hold it to that for lanes. Soft lanes share one connection, so they share one
// name per site: written in docs/LANES.md as a next step, and pinned here so a change to it is a decision, not an accident.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { laneInput, softLanesInput } from '../src/connect/lanes.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createRequest, newAppKey, type VerifyResponse } from '../src/verify/protocol.js';
import { decide, getDemoCredentials } from '../src/verify/holder.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lanes-names-'));
getDemoCredentials(root, { balance: 5200 }, 20);
const store = newAppKey();
const signin = () => createRequest({ rpId: 'https://store.example', rpName: 'Store', secretKeyHex: store.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'Sign in' });
const call = (g: Grant, name: string, args: Record<string, unknown>) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-http' }) as Promise<{ result: { structuredContent: any } }>;
async function relay(g: Grant, request: unknown) {
  resetRateLimits();
  const id = (await call(g, 'request_proof', { request })).result.structuredContent.request_id as string;
  decide(root, id, 'allow');
  return (await call(g, 'get_proof', { request_id: id })).result.structuredContent as { status: string; response: VerifyResponse | null };
}

describe('per-lane private names', () => {
  it('one site, one agent, two hard lanes: two unrelated names; the same lane again: the same name', async () => {
    const shop = createGrant(laneInput('shopping', 'Muse'), root).grant;
    const work = createGrant(laneInput('work', 'Muse'), root).grant;
    const a = await relay(shop, signin());
    const b = await relay(work, signin());
    expect(a.status).toBe('allowed');
    expect(b.status).toBe('allowed');
    expect(a.response!.pseudonym).not.toBe(b.response!.pseudonym);
    // Stable within a lane, so the site still knows the shopping thread next time.
    expect((await relay(shop, signin())).response!.pseudonym).toBe(a.response!.pseudonym);
    // And a proof the work lane asked for cannot be read from the shopping lane.
    const wid = (await call(work, 'request_proof', { request: signin() })).result.structuredContent.request_id as string;
    decide(root, wid, 'allow');
    const stolen = await call(shop, 'get_proof', { request_id: wid }) as any;
    expect(stolen.result.isError).toBe(true);
    expect(JSON.stringify(stolen)).not.toContain('pseudonym');
  });

  it('soft lanes share one connection, so one name per site (pinned; the next step is in docs/LANES.md)', async () => {
    const soft = createGrant(softLanesInput(['shopping', 'work'], 'Grok Bot'), root).grant;
    const a = await relay(soft, signin());
    const b = await relay(soft, signin());
    expect(a.response!.pseudonym).toBe(b.response!.pseudonym);
  });
});
