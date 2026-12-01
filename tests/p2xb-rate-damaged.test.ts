// STD-2 (2026-11-29): a connection whose hourly count file is damaged was refused as "rate limit exceeded" for ever and nothing said why.
// The owner's Share page now says it and how to fix it; the app hears exactly what it heard before. Plain and encrypted. Made-up data.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { createUiServer } from '../src/server.js';
import { encryptVault } from '../src/secure/vault-fs.js';

let root = '';
const servers: http.Server[] = [];
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p2xb-rate-')); resetRateLimits(); addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, root); });
afterEach(async () => {
  for (const s of servers.splice(0)) await new Promise<void>(r => { s.close(() => r()); s.closeAllConnections(); });
  resetRateLimits();
  fs.rmSync(root, { recursive: true, force: true });
});
const SAID = 'The file that counts this app\'s calls each hour is damaged';

describe('a damaged hourly count', () => {
  it.each(['plain', 'encrypted'] as const)('%s vault: the owner is told the cause on the Share page, the app is not', async kind => {
    if (kind === 'encrypted') encryptVault(root, { keychain: false, passphrase: 'a made-up passphrase, long enough' });
    const bad = createGrant({ vendor: 'Damaged app', kinds: ['note'], shares: ['personal'] }, root);
    const good = createGrant({ vendor: 'Good app', kinds: ['note'], shares: ['personal'] }, root);
    const lane = createGrant({ vendor: 'Lane app', kinds: ['note'], shares: ['personal'], silos: ['work'], lane: 'work' }, root);
    const mcp = await startMcpHttp({ port: 0, root });
    const uiPort = await new Promise<number>(res => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
    const ui = createUiServer({ port: uiPort, mcpPort: mcp.port, root });
    await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
    servers.push(mcp.server, ui);
    const read = async (t: string) => (await fetch(`http://127.0.0.1:${mcp.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }) })).text();
    const page = async () => (await fetch(`http://127.0.0.1:${uiPort}/share`)).text();
    const row = (h: string, name: string) => h.split('<tr>').find(x => x.includes(`<b>${name}</b>`))!;
    expect(await read(bad.token)).not.toContain('Rate limit');
    expect(await page()).not.toContain(SAID);

    const file = (id: string) => path.join(root, 'guard', `rate-${createHash('sha256').update(id).digest('hex').slice(0, 32)}.json`);
    expect(fs.existsSync(file(bad.grant.id))).toBe(true);
    for (const id of [bad.grant.id, lane.grant.id]) fs.writeFileSync(file(id), '{ not json');
    const heard = await read(bad.token);
    expect(JSON.parse(heard).error).toEqual({ code: -32000, message: 'Rate limit exceeded. Try again later.' });
    const h = await page();
    expect(row(h, 'Damaged app')).toContain(SAID);
    expect(row(h, 'Damaged app')).toContain('Revoke it and connect the app again');
    expect(row(h, 'Good app')).not.toContain(SAID);
    expect(h.split(SAID)).toHaveLength(3); // the app and the lane
    // What the page says to do works: after Revoke the line is gone, and a new connection of the app reads.
    const r = await fetch(`http://127.0.0.1:${uiPort}/api/grants/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${uiPort}` }, body: JSON.stringify({ id: bad.grant.id }) });
    expect(r.status).toBe(200);
    expect(row(await page(), 'Damaged app')).not.toContain(SAID);
    const again = createGrant({ vendor: 'Damaged app again', kinds: ['note'], shares: ['personal'] }, root);
    expect(await read(again.token)).not.toContain('Rate limit');
    expect(await read(good.token)).not.toContain('Rate limit');
  }, 60_000);
});
