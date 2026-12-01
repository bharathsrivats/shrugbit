// LOG-6, M9-1, M9-2 (2026-11-29): a lock file left beside grants.json by a process whose number another program now has (or this process's
// own) made Revoke fail with "internal error" while the app kept reading. Revoke now puts the connection on this computer's ended list
// first, so the app is stopped, and the error says so and names the file to delete. Through the real servers; made-up data.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { authenticate, createGrant, loadGrants, removeLane, revokeGrant } from '../src/connect/grants.js';
import { Codes, issueTokens, tokenGrant } from '../src/connect/oauth.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { createUiServer } from '../src/server.js';
import { addSlot, endLapsed, loadStandby } from '../src/standby/sync.js';
import { encryptVault } from '../src/secure/vault-fs.js';

let root = '';
let kid: ChildProcess | null = null;
const servers: http.Server[] = [];
const lock = () => path.join(root, 'grants.json.lock');
const saved = process.env.SHRUGBIT_REVOKED_FILE;
/** The lock as a crash left it: a live process of another program, or this process's own number. */
const stick = (who: 'another program' | 'own number') => {
  if (who === 'another program') kid = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  fs.writeFileSync(lock(), `${who === 'own number' ? process.pid : kid!.pid}:0123456789abcdef`);
};
const app = (vendor = 'Made-up app') => createGrant({ vendor, kinds: ['note'], shares: ['personal'] }, root);
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p2xb-lock-'));
  process.env.SHRUGBIT_REVOKED_FILE = path.join(root, '..', `${path.basename(root)}-revoked.jsonl`);
  addItem({ kind: 'note', text: 'A made-up note about Quillfeather.', share: 'personal' }, root);
  resetRateLimits();
});
afterEach(async () => {
  kid?.kill(); kid = null;
  for (const s of servers.splice(0)) await new Promise<void>(r => { s.close(() => r()); s.closeAllConnections(); });
  fs.rmSync(process.env.SHRUGBIT_REVOKED_FILE!, { force: true });
  process.env.SHRUGBIT_REVOKED_FILE = saved;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('Revoke while the lock of the connections list is stuck', () => {
  it.each(['another program', 'own number'] as const)('the real servers, held by %s: the app is refused, the error names the file, the page is honest, and Revoke finishes later', async who => {
    if (who === 'own number') encryptVault(root, { keychain: false, passphrase: 'a made-up passphrase, long enough' });
    const { grant, token } = app();
    const other = app('Other app');
    const slot = who === 'own number' ? null : addSlot(root, grant.id, 'On my phone');
    const mcp = await startMcpHttp({ port: 0, root });
    const uiPort = await new Promise<number>(res => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
    const ui = createUiServer({ port: uiPort, mcpPort: mcp.port, root });
    await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
    servers.push(mcp.server, ui);
    const read = async (t: string) => (await fetch(`http://127.0.0.1:${mcp.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }) })).status;
    const revoke = async () => { const r = await fetch(`http://127.0.0.1:${uiPort}/api/grants/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${uiPort}` }, body: JSON.stringify({ id: grant.id }) }); return { status: r.status, text: await r.text() }; };
    const page = async () => (await fetch(`http://127.0.0.1:${uiPort}/share`)).text();
    const rowOf = (h: string) => h.split('<tr>').find(x => x.includes('<b>Made-up app</b>'))!;
    expect(await read(token)).toBe(200);
    expect(rowOf(await page())).toContain('>active<');

    stick(who);
    const r = await revoke();
    expect(await read(token), 'the app after the failed save').toBe(401);
    expect(await read(other.token), 'the other app').toBe(200);
    expect(r.status).toBe(503);
    expect(r.text).toContain('The app is stopped');
    expect(r.text).toContain('grants.json.lock');
    expect(JSON.parse(r.text).error).toContain(lock());
    const row = rowOf(await page());
    expect(row).toContain('>stopped<');
    expect(row).not.toContain('>active<');
    expect(row).toContain('data-action="revoke"');
    if (slot) { endLapsed(root); expect(loadStandby(root).slots.map(s => s.id)).not.toContain(slot.id); }

    // The person deletes the file the message named, and presses Revoke again.
    fs.rmSync(lock());
    expect((await revoke()).status).toBe(200);
    expect(loadGrants(root).find(g => g.id === grant.id)!.revoked).toBeTruthy();
    expect(rowOf(await page())).toContain('>revoked<');
    expect(fs.readFileSync(process.env.SHRUGBIT_REVOKED_FILE!, 'utf8').trim().split('\n'), 'one line, however often it is pressed').toHaveLength(1);
  }, 60_000);

  it('a request already past the key check is refused too', async () => {
    const { grant } = app();
    const call = () => handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant, surface: 'mcp-http', fromKey: true }) as Promise<any>;
    expect((await call()).error).toBeUndefined();
    stick('another program');
    expect(() => revokeGrant(grant.id, root)).toThrow(/stopped/);
    expect(JSON.stringify(await call())).toContain('paused, revoked or ended');
  }, 30_000);

  it('a refresh token sent twice ends the connection, and the app is never told of a file', () => {
    const { grant, token } = app();
    const RES = 'http://127.0.0.1:9/mcp';
    const t = issueTokens(grant.id, 'client-1', RES, root);
    const refresh = () => tokenGrant({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: 'client-1' }, { codes: new Codes(), root, mcpResource: RES });
    refresh();
    stick('another program');
    expect(refresh).toThrow(/^the refresh token was already used; the connection has been revoked$/);
    expect(authenticate(token, root)).toBeNull();
  }, 30_000);

  it('one of the last two lanes taken off stops the connection; one of three does not', () => {
    const two = createGrant({ vendor: 'Two', kinds: ['note'], shares: ['personal'], silos: ['work'], lanes: ['work', 'shopping'] } as never, root);
    const three = createGrant({ vendor: 'Three', kinds: ['note'], shares: ['personal'], silos: ['work'], lanes: ['work', 'shopping', 'travel'] } as never, root);
    stick('another program');
    expect(() => removeLane(two.grant.id, 'work', root)).toThrow(/stopped/);
    expect(authenticate(two.token, root)).toBeNull();
    expect(() => removeLane(three.grant.id, 'work', root)).toThrow(/^the list of connections is busy/);
    expect(authenticate(three.token, root)?.id).toBe(three.grant.id);
  }, 30_000);

  it('a lock that is a folder: nothing is changed (A5-2), and the error says the app is not stopped and what stops it', () => {
    const { grant, token } = app();
    fs.mkdirSync(lock());
    expect(() => revokeGrant(grant.id, root)).toThrow(/^The app could not be stopped .*Lock everything.*grants\.json\.lock/);
    fs.rmdirSync(lock());
    expect(authenticate(token, root)?.id).toBe(grant.id);
  }, 30_000);

  it('when this computer\'s list cannot be written either, it is never said to be stopped', () => {
    const { grant } = app();
    process.env.SHRUGBIT_REVOKED_FILE = path.join(root, 'a-folder');
    fs.mkdirSync(process.env.SHRUGBIT_REVOKED_FILE);
    stick('another program');
    expect(() => revokeGrant(grant.id, root)).toThrow(/^The app could not be stopped .*Lock everything.*grants\.json\.lock/);
    fs.rmSync(process.env.SHRUGBIT_REVOKED_FILE, { recursive: true });
  }, 30_000);
});
