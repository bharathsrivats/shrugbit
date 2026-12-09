// "Lock everything": one action stops every connected app and locks the vault; nothing is deleted, and resuming lets
// back exactly the apps chosen. Graded by what the apps can do afterwards, through the real servers.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { createGrant, loadGrants, revokeGrant } from '../src/connect/grants.js';
import { issueTokens, refreshTokens, OAuthError } from '../src/connect/oauth.js';
import { readAccess } from '../src/connect/ledger.js';
import { encryptVault, unlock, vaultStatus } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { freePort } from './helpers/ports.js';
import { sortAllLikePlacement } from './helpers/sort-like-placement.js';

const PASS = 'panic test passphrase long';
// Every test builds its own vault, grants and servers (beforeEach) and removes them (afterEach), so no test depends on
// what another left behind and the file passes in any order.
let root = '';
let ui: http.Server;
let mcp: http.Server;
let uiPort = 0;
let mcpBase = '';
let tok: Record<string, string> = {};
let ids: Record<string, string> = {};
const extraDirs: string[] = [];

async function call(token: string) {
  const r = await fetch(mcpBase, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }) });
  return { status: r.status, text: await r.text() };
}
async function post(p: string, body: unknown = {}) {
  const r = await fetch(`http://127.0.0.1:${uiPort}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${uiPort}` }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) as any };
}

beforeEach(async () => {
  resetRateLimits();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-panic-'));
  tok = {}; ids = {};
  addItem({ kind: 'about', text: 'PANIC-SHARED-1188: favourite fruit is quince.', share: 'personal' }, root);
  for (const f of listContext(root)) updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
  // The placement alone no longer shares a line; the sorter's filing of each line in the same area does, as it would.
  sortAllLikePlacement(root);
  encryptVault(root, { keychain: false, passphrase: PASS, snapshot: () => null });
  for (const name of ['A', 'B', 'C']) {
    const { grant, token } = createGrant({ vendor: `App ${name}`, kinds: ['about'], shares: ['personal'] }, root);
    tok[name] = token; ids[name] = grant.id;
  }
  revokeGrant(ids.C, root);
  uiPort = await freePort();
  ui = createUiServer({ port: uiPort, mcpPort: uiPort + 1, root });
  await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
  const s = await startMcpHttp({ port: 0, root });
  mcp = s.server;
  mcpBase = `http://127.0.0.1:${s.port}/mcp`;
});
afterEach(async () => {
  await Promise.all([ui, mcp].map(s => new Promise<void>(r => { if (!s) return r(); s.close(() => r()); (s as any).closeAllConnections?.(); })));
  for (const d of [root, ...extraDirs.splice(0)]) fs.rmSync(d, { recursive: true, force: true });
});

describe('lock everything, then resume', () => {
  it('before: the live apps read, the revoked one does not', async () => {
    expect((await call(tok.A)).text).toContain('PANIC-SHARED-1188');
    expect((await call(tok.B)).status).toBe(200);
    expect((await call(tok.C)).status).toBe(401);
  });

  it('one action pauses every live app and locks the vault; it is in the log', async () => {
    const r = await post('/api/panic');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ paused: 2, locked: true });
    expect(vaultStatus(root).unlocked).toBe(false);
    // Locked: every app is turned away before its token is even read.
    for (const t of Object.values(tok)) expect((await call(t)).status).toBe(503);
    expect(unlock(root, PASS)).toBe(true);
    // Unlocked again, the apps are still paused: refused exactly like a revoked one, and nothing was deleted.
    for (const t of Object.values(tok)) expect((await call(t)).status).toBe(401);
    const g = loadGrants(root);
    expect(g.filter(x => x.paused).map(x => x.vendor).sort()).toEqual(['App A', 'App B']);
    expect(g.find(x => x.id === ids.C)!.revoked).toBeTruthy();
    expect(readAccess(root, 50).some(a => a.action === 'lock everything' && a.ids[0] === '2 connections paused')).toBe(true);
  });

  it('the Share page says which apps are paused and offers to resume them', async () => {
    expect((await post('/api/panic')).json).toEqual({ paused: 2, locked: true });
    expect(unlock(root, PASS)).toBe(true);
    const page = await (await fetch(`http://127.0.0.1:${uiPort}/share`)).text();
    expect(page).toContain('Lock everything');
    // Each of the 2 paused apps shows the badge twice: on its overview card and in the list.
    expect((page.match(/>paused</g) ?? []).length).toBe(4);
    expect(page).toContain('Resume 2 paused apps');
  });

  it('resuming one app lets in only that app; resuming all lets in the rest; a revoked app stays out', async () => {
    expect((await post('/api/panic')).json).toEqual({ paused: 2, locked: true });
    expect(unlock(root, PASS)).toBe(true);
    expect((await post('/api/panic/resume', { ids: [ids.A] })).json).toEqual({ resumed: 1 });
    expect((await call(tok.A)).text).toContain('PANIC-SHARED-1188');
    expect((await call(tok.B)).status).toBe(401);
    expect((await post('/api/panic/resume', {})).json).toEqual({ resumed: 1 });
    expect((await call(tok.B)).status).toBe(200);
    expect((await call(tok.C)).status).toBe(401);
  });

  it('a cross-site page cannot press the button', async () => {
    const r = await fetch(`http://127.0.0.1:${uiPort}/api/panic`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' });
    expect(r.status).toBe(403);
    expect(loadGrants(root).filter(x => x.paused).length).toBe(0);
  });

  it('an app signed in with OAuth is told to come back later while paused, and keeps its sign-in for after', async () => {
    const { grant } = createGrant({ vendor: 'OAuth app', kinds: ['about'], shares: ['personal'] }, root);
    const t = issueTokens(grant.id, 'c_test', 'https://vault.example/mcp', root);
    expect((await post('/api/panic')).json.paused).toBe(3);
    expect(unlock(root, PASS)).toBe(true);
    let err: unknown = null;
    try { refreshTokens(t.refresh_token, 'c_test', 'https://vault.example/mcp', root); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(OAuthError);
    expect((err as OAuthError).status).toBe(503);
    expect((err as OAuthError).code).toBe('temporarily_unavailable');
    expect((await post('/api/panic/resume', {})).json.resumed).toBe(3);
    // The same refresh token still works: nothing was used up or deleted during the pause.
    expect(refreshTokens(t.refresh_token, 'c_test', 'https://vault.example/mcp', root).access_token).toMatch(/^sbo_/);
  });

  it('from the command line, with Shrugbit running: the running server pauses and locks', async () => {
    // The command runs as its own process while this one keeps serving (an await, never a blocking wait).
    const cli = (cmd: string, env: NodeJS.ProcessEnv = {}) => new Promise<string>(resolve => {
      const c = spawn(process.execPath, ['--import', 'tsx', path.join(__dirname, '..', 'src', 'index.ts'), cmd], { cwd: path.join(__dirname, '..'), env: { ...process.env, SHRUGBIT_HOME: root, ...env } });
      let out = '';
      c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
      c.on('exit', () => resolve(out));
    });
    createGrant({ vendor: 'OAuth app', kinds: ['about'], shares: ['personal'] }, root); // the third live app
    // The server the command talks to asks for the owner's browser key, as `shrugbit serve` does: a yes from one that does not is
    // not believed.
    const keyed = createUiServer({ port: 0, mcpPort: 0, root, localAuth: true });
    const keyedPort = await new Promise<number>(res => keyed.listen(0, '127.0.0.1', () => res((keyed.address() as import('node:net').AddressInfo).port)));
    keyed.close();
    const keyedServer = createUiServer({ port: keyedPort, mcpPort: keyedPort + 1, root, localAuth: true });
    await new Promise<void>(res => keyedServer.listen(keyedPort, '127.0.0.1', () => res()));
    fs.writeFileSync(path.join(root, 'serve.lock'), JSON.stringify({ pid: process.pid, port: keyedPort, started: new Date().toISOString() }));
    try { expect(await cli('panic')).toMatch(/3 apps paused and the running Shrugbit locked/); } finally { keyedServer.closeAllConnections(); keyedServer.close(); }
    expect(vaultStatus(root).unlocked).toBe(false);
    // While it is locked, the command says so instead of failing: no app can read anything anyway.
    fs.rmSync(path.join(root, 'serve.lock'), { force: true });
    expect(await cli('panic')).toMatch(/Shrugbit is locked: no app can read anything/);
    expect(unlock(root, PASS)).toBe(true);
    // Resuming reads and writes the connection list, so it needs the vault open in that process too (a key file).
    const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-panic-key-'));
    extraDirs.push(keyDir);
    fs.writeFileSync(path.join(keyDir, 'k'), PASS, { mode: 0o600 });
    expect(await cli('resume', { SHRUGBIT_VAULT_KEY_FILE: path.join(keyDir, 'k') })).toMatch(/3 apps resumed/);
    expect((await call(tok.A)).status).toBe(200);
  }, 120_000);
});
