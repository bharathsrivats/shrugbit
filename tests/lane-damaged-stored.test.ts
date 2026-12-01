// TEST-LANE (2026-11-27, one cell short in a working note kept outside this repository): a lane connection whose lane fields are damaged ON DISK reads
// nothing through the real door. tests/grant-active-lanes.test.ts builds the grant by hand and calls grantActive only; here the grant is
// made by createGrant, its stored record in grants.json is damaged in the four shapes of a working note kept outside this repository,
// and the app's own token is sent to the local MCP server at /mcp and at its lane's address. Every request must be refused (401), and
// the planted line must not come back. Removing `if (!laneIntact(g)) return false;` from grantActive (src/connect/grants.ts) makes
// these cells fail: the 2026-10-30 red-team finding "one read every lane's part at /mcp". Made-up data, loopback, a free port.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { laneInput, softLanesInput } from '../src/connect/lanes.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';

const PLANTED = 'LANEDAMAGE-5521';
let root = '';
let server: http.Server | null = null;
let base = '';

beforeEach(async () => {
  resetRateLimits();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lane-damaged-'));
  addItem({ kind: 'note', text: `${PLANTED}: a made-up work note for the lane test.`, share: 'personal', silo: 'work' } as Parameters<typeof addItem>[0], root);
  const s = await startMcpHttp({ port: 0, root });
  server = s.server;
  base = `http://127.0.0.1:${s.port}`;
});
afterEach(async () => {
  await new Promise<void>(r => { if (!server) return r(); server.close(() => r()); (server as any).closeAllConnections?.(); });
  fs.rmSync(root, { recursive: true, force: true });
});

const post = async (at: string, token: string, method: string, params: Record<string, unknown> = {}) => {
  const r = await fetch(`${base}${at}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return { status: r.status, text: await r.text() };
};
const search = (at: string, token: string) => post(at, token, 'tools/call', { name: 'search', arguments: { query: PLANTED } });

/** Rewrite the stored record of one connection, as a damaged or hand-edited grants.json would hold it. */
function damage(id: string, change: (g: Record<string, unknown>) => void): void {
  const file = path.join(root, 'grants.json');
  const list = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<Record<string, unknown>>;
  const g = list.find(x => x.id === id);
  if (!g) throw new Error('the connection is not on disk');
  change(g);
  fs.writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);
}

/** Every address a damaged record could be served at: /mcp and each lane's own. */
const ADDRESSES = ['/mcp', '/mcp/lane/work', '/mcp/lane/shopping', '/mcp/lane/health'];

async function refusedEverywhere(token: string): Promise<void> {
  for (const at of ADDRESSES) {
    expect.soft((await post(at, token, 'ping')).status, `ping at ${at}`).toBe(401);
    const s = await search(at, token);
    expect.soft(s.status, `search at ${at}`).toBe(401);
    expect.soft(s.text, `search at ${at}`).not.toContain(PLANTED);
  }
}

describe('a lane connection damaged on disk is refused at the MCP door (TEST-LANE)', () => {
  it('control: the intact work lane answers at its own address and is refused at /mcp', async () => {
    const { token } = createGrant(laneInput('work', 'Muse'), root);
    expect((await post('/mcp/lane/work', token, 'ping')).status).toBe(200);
    expect((await post('/mcp', token, 'ping')).status).toBe(401);
  });

  it('a work lane whose stored lane field says shopping is refused at every address', async () => {
    const { grant, token } = createGrant(laneInput('work', 'Muse'), root);
    damage(grant.id, g => { g.lane = 'shopping'; });
    await refusedEverywhere(token);
  });

  it('a work lane whose stored lane field is missing is refused at every address, /mcp included', async () => {
    const { grant, token } = createGrant(laneInput('work', 'Muse'), root);
    damage(grant.id, g => { delete g.lane; });
    await refusedEverywhere(token);
  });

  it('a soft lanes connection stored with one lane only is refused at every address', async () => {
    const { grant, token } = createGrant(softLanesInput(['work', 'shopping'], 'Muse'), root);
    expect((await post('/mcp', token, 'ping')).status).toBe(200);
    damage(grant.id, g => { g.lanes = ['work']; });
    await refusedEverywhere(token);
  });

  it('a soft lanes connection stored with a lane id this code does not know is refused at every address', async () => {
    const { grant, token } = createGrant(softLanesInput(['work', 'shopping'], 'Muse'), root);
    damage(grant.id, g => { g.lanes = ['work', 'not-a-lane']; });
    await refusedEverywhere(token);
  });
});
