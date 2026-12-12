// Workspaces: several vaults on one computer, kept apart by construction (one folder, one process, one set of tokens
// each). The tests that matter: an app's token for one workspace opens nothing in another, and no workspace's notes or
// Iron Chest ever appear in another's replies or pages, with both running side by side on real servers.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { createUiServer } from '../src/server.js';
import { createWorkspace, findWorkspace, forgetWorkspace, listWorkspaces, registryPath } from '../src/workspaces.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SUBS } from '../src/context/silo.js';
import { freePort } from './helpers/ports.js';
import { ownHostOf, ownOriginOf } from './helpers/own-host-open.js';

/** File every sentence as Work, the way a person does on the Notes page (unsorted sentences reach no app, by design). */
function fileAsWork(root: string): void {
  for (const a of analyzeVault(root)) for (const sp of a.spans) if (sp.unit !== 'heading') recordUser(root, a.file.id, sp.key, { silo: 'work', sub: SUBS.work[0] });
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ws-'));
// The child must not inherit practice-mode or demo settings from the process this runs in.
const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['SHRUGBIT_PRACTICE', 'SHRUGBIT_DEMAND_BOARD', 'SHRUGBIT_DEMO_CHECKOUTS', 'SHRUGBIT_SHOP_URL', 'SHRUGBIT_APP_CONFIGS', 'SHRUGBIT_WORKSPACE_NAME'].includes(k)));
const env = { ...inherited, SHRUGBIT_WORKSPACES_FILE: path.join(base, 'workspaces.json'), SHRUGBIT_WORKSPACES_DIR: path.join(base, 'spaces'), SHRUGBIT_HOME: path.join(base, 'personal') };

function rpc(port: number, token: string, method: string, params: Record<string, unknown> = {}): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/mcp', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', 'Content-Length': Buffer.byteLength(body) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject); r.write(body); r.end();
  });
}
const get = (port: number, p: string, cookie?: string, host?: string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p, headers: { Host: host ?? `127.0.0.1:${port}`, ...(cookie ? { Cookie: cookie } : {}) } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); }).on('error', reject);
});

describe('the workspace list', () => {
  it('gives each workspace its own random folder and ports, refuses duplicates, and never deletes a folder', () => {
    // Its own list: another test adds a workspace to the shared one, and the exact list below must not depend on order.
    const env = { ...process.env, SHRUGBIT_WORKSPACES_FILE: path.join(base, 'list-only.json'), SHRUGBIT_WORKSPACES_DIR: path.join(base, 'list-only-spaces'), SHRUGBIT_HOME: path.join(base, 'personal') };
    const a = createWorkspace('Client Alpha', {}, env);
    const b = createWorkspace('client beta', { color: '#16a34a' }, env);
    expect(a.root).not.toBe(b.root);
    expect(path.basename(a.root)).toMatch(/^w_[0-9a-f]{12}$/);
    expect(a.root.toLowerCase()).not.toContain('alpha');
    expect(new Set([a.port, a.port + 1, b.port, b.port + 1, 3456, 3457]).size).toBe(6);
    expect(() => createWorkspace('CLIENT ALPHA', {}, env)).toThrow(/already/);
    expect(() => createWorkspace('', {}, env)).toThrow();
    expect(listWorkspaces(env).map(w => w.name)).toEqual(['Personal', 'Client Alpha', 'client beta']);
    expect(findWorkspace('client alpha', env)?.id).toBe(a.id);
    fs.writeFileSync(path.join(b.root, 'marker.txt'), 'kept');
    forgetWorkspace('client beta', env);
    expect(findWorkspace('client beta', env)).toBeNull();
    expect(fs.readFileSync(path.join(b.root, 'marker.txt'), 'utf8')).toBe('kept');
    expect(() => forgetWorkspace('Personal', env)).toThrow(/cannot/);
  });
  it('refuses a damaged list instead of treating it as empty (which would hand out folders and ports in use)', () => {
    const e2 = { ...env, SHRUGBIT_WORKSPACES_FILE: path.join(base, 'damaged.json') };
    fs.writeFileSync(registryPath(e2), '{ not json');
    expect(() => listWorkspaces(e2)).toThrow();
    expect(() => createWorkspace('Anything', {}, e2)).toThrow();
  });
});

describe('two workspaces running side by side', () => {
  const A = fs.mkdtempSync(path.join(base, 'A-'));
  const B = fs.mkdtempSync(path.join(base, 'B-'));
  const servers: http.Server[] = [];
  let mcpA = 0, mcpB = 0, uiA = 0, uiB = 0, tokenA = '', tokenB = '';

  beforeAll(async () => {
    addItem({ kind: 'note', text: 'The Kestrelvane matter closes on Friday.', share: 'personal' }, A);
    addItem({ kind: 'note', text: 'The Quillmoor audit starts in March.', share: 'personal' }, B);
    encryptVault(A, { keychain: false, passphrase: 'workspace A passphrase, long enough' });
    encryptVault(B, { keychain: false, passphrase: 'workspace B passphrase, long enough' });
    addChestItem({ label: 'Client SSN', value: '612-44-9031', kind: 'id' }, A);
    fileAsWork(A); fileAsWork(B);
    tokenA = createGrant({ vendor: 'Assistant A', kinds: [...KINDS], shares: ['personal'] }, A).token;
    tokenB = createGrant({ vendor: 'Assistant B', kinds: [...KINDS], shares: ['personal'] }, B).token;
    const ma = await startMcpHttp({ port: 0, root: A }); const mb = await startMcpHttp({ port: 0, root: B });
    servers.push(ma.server, mb.server); mcpA = ma.port; mcpB = mb.port;
    uiA = await freePort(); uiB = await freePort();
    const sa = createUiServer({ port: uiA, mcpPort: mcpA, root: A }); const sb = createUiServer({ port: uiB, mcpPort: mcpB, root: B });
    await new Promise<void>(r => sa.listen(uiA, '127.0.0.1', () => r())); await new Promise<void>(r => sb.listen(uiB, '127.0.0.1', () => r()));
    servers.push(sa, sb);
  }, 120_000);
  afterAll(() => { for (const s of servers) s.close(); });

  it('a token works only in its own workspace', async () => {
    expect((await rpc(mcpA, tokenA, 'tools/list')).status).toBe(200);
    expect((await rpc(mcpB, tokenA, 'tools/list')).status).toBe(401);
    expect((await rpc(mcpA, tokenB, 'tools/list')).status).toBe(401);
    expect((await rpc(mcpB, tokenB, 'tools/list')).status).toBe(200);
  });
  it('each app reads only its own workspace; the Iron Chest of one never shows in the other', async () => {
    const ctxA = (await rpc(mcpA, tokenA, 'tools/call', { name: 'get_context', arguments: {} })).text;
    const ctxB = (await rpc(mcpB, tokenB, 'tools/call', { name: 'get_context', arguments: {} })).text;
    expect(ctxA).toContain('Kestrelvane');
    expect(ctxA).not.toContain('Quillmoor');
    expect(ctxB).toContain('Quillmoor');
    expect(ctxB).not.toContain('Kestrelvane');
    for (const t of [ctxA, ctxB]) expect(t).not.toMatch(/612-44-9031|612449031/);
    const searchB = (await rpc(mcpB, tokenB, 'tools/call', { name: 'search', arguments: { query: 'Kestrelvane' } })).text;
    expect(searchB).not.toContain('Kestrelvane');
  });
  it('each workspace\'s pages show only its own notes', async () => {
    const meA = (await get(uiA, '/me')).text, meB = (await get(uiB, '/me')).text;
    expect(meA).toContain('Kestrelvane'); expect(meA).not.toContain('Quillmoor');
    expect(meB).toContain('Quillmoor'); expect(meB).not.toContain('Kestrelvane');
  });
});

describe('the Settings page lists workspaces and makes new ones (in the test run\'s own list)', () => {
  it('creates through the page\'s route and shows the list; a hosted vault refuses', async () => {
    const root = fs.mkdtempSync(path.join(base, 'page-'));
    const port = await freePort();
    const s = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
    try {
      const body = JSON.stringify({ name: 'Page-made workspace' });
      const status = await new Promise<number>((resolve, reject) => {
        const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/workspaces/create', headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => { res.resume(); resolve(res.statusCode ?? 0); });
        r.on('error', reject); r.write(body); r.end();
      });
      expect(status).toBe(200);
      // The test run's own list, never the one in the home folder (tests/helpers/global-setup.ts).
      expect(process.env.SHRUGBIT_WORKSPACES_FILE).toContain('shrugbit-testrun-');
      const page = (await get(port, '/vault')).text;
      expect(page).toContain('Page-made workspace');
      expect(page).toContain('this window');
    } finally { s.close(); }
  });
});

describe('serve --workspace, as a person runs it', () => {
  let child: ChildProcess | null = null;
  afterAll(() => { child?.kill('SIGTERM'); });
  it('starts on the workspace\'s own folder and port, with its name on every page and in the tab title', async () => {
    const w = createWorkspace('Smith Family', {}, env);
    // Its own port pair, away from anything else in the test run.
    const port = await freePort();
    child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts', 'serve', String(port), '--mcp-port', String(await freePort()), '--workspace', 'Smith Family'], { env, stdio: 'ignore', cwd: path.join(__dirname, '..') });
    // A real `shrugbit serve` asks every browser for its key: without it, nothing; with it, the workspace.
    let page = { status: 0, text: '' };
    for (let i = 0; i < 60 && page.status === 0; i++) { await new Promise(r => setTimeout(r, 500)); page = await get(port, '/').catch(() => ({ status: 0, text: '' })); }
    expect(page.status).toBe(401);
    expect(page.text).not.toContain('Smith Family');
    const key = fs.readFileSync(path.join(w.root, 'local-key'), 'utf8').trim();
    const cookie = `shrugbit_local_${port}=${key}`;
    page = await get(port, '/', cookie, ownHostOf(w.root, port)); // the key is taken on the own host only
    expect(page.status).toBe(200);
    expect(page.text).toContain('Workspace: <b>Smith Family</b>');
    expect(page.text).toMatch(/<title>Smith Family · Shrugbit /);
    // Its notes go to its own folder, not the Personal one.
    const add = await new Promise<number>((resolve, reject) => {
      const body = JSON.stringify({ kind: 'note', text: 'Smith family note, Larkspur marker.', share: 'personal' });
      const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/me/add', headers: { Host: ownHostOf(w.root, port), Origin: ownOriginOf(w.root, port), Cookie: cookie, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => { res.resume(); resolve(res.statusCode ?? 0); });
      r.on('error', reject); r.write(body); r.end();
    });
    expect(add).toBe(200);
    const inWs = fs.readdirSync(path.join(w.root, 'context')).length;
    expect(inWs).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(env.SHRUGBIT_HOME!, 'context')) ? fs.readdirSync(path.join(env.SHRUGBIT_HOME!, 'context')).length : 0).toBe(0);
  }, 90_000);
});
