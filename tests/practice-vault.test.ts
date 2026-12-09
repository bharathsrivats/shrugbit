// The practice vault: the demo, the tour and the sample notes run in a vault of their own,
// so sample facts never land in a person's real vault. Until then "See it work", "Load sample notes" and the tour wrote
// Maya's sample notes, a sample wallet and demo app connections into whatever vault was open, and the
// Market gave every new vault sample budgets and assumed the US.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { letBrowserInByLink } from './helpers/own-host-open.js';
import { spawn } from 'node:child_process';
import { createUiServer } from '../src/server.js';
import { listContext } from '../src/context/vault.js';
import { loadGrants } from '../src/connect/grants.js';
import { readBudgets } from '../src/verify/holder.js';
import { loadProfile, issueCredentials } from '../src/market/market.js';
import { stopPractice, PRACTICE_NAME } from '../src/practice.js';
import { freePort } from './helpers/ports.js';

const REPO = path.resolve(__dirname, '..');
/** Two free ports side by side (a workspace's pages and its app connection), outside the range outgoing connections use. */
async function freePair(): Promise<number> {
  const open = (p: number) => new Promise<boolean>(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
  for (let i = 0; i < 200; i++) {
    const p = 40000 + 2 * Math.floor(Math.random() * 4000);
    if ((await open(p)) && (await open(p + 1))) return p;
  }
  throw new Error('no two free ports side by side');
}
const servers: http.Server[] = [];
async function serve(root: string) {
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: await freePort(), root, autoSweep: false });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  return port;
}
function call(port: number, method: string, p: string, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((res, rej) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, ...(data ? { 'Content-Type': 'application/json' } : {}) } }, x => { let b = ''; x.on('data', d => { b += d; }); x.on('end', () => res({ status: x.statusCode ?? 0, text: b })); });
    r.on('error', rej); if (data) r.write(data); r.end();
  });
}
function getUrl(url: string, cookie?: string, host?: string): Promise<{ status: number; text: string; location?: string; setCookie?: string }> {
  const u = new URL(url);
  return new Promise((res, rej) => http.get({ host: '127.0.0.1', port: Number(u.port), path: u.pathname + u.search, headers: { Host: host ?? `localhost:${u.port}`, ...(cookie ? { Cookie: cookie } : {}) } }, x => { let b = ''; x.on('data', d => { b += d; }); x.on('end', () => res({ status: x.statusCode ?? 0, text: b, location: x.headers.location, setCookie: (x.headers['set-cookie'] ?? [])[0] })); }).on('error', rej));
}
/** As a browser does: the open link hands over the practice vault's key, then the page it names opens with it. */
async function openAsBrowser(link: string): Promise<{ status: number; text: string }> {
  // The cookie is set on the practice vault's own host only: plain localhost, where the link starts, gets none, and the own
  // host's answer is a 200 page that moves on to the page the link names.
  const { plain, own, cookie } = await letBrowserInByLink(link);
  expect(own.status).toBe(200);
  const ownHost = /data-host="([0-9a-f]{32}\.localhost:\d+)"/.exec(plain.body)?.[1];
  expect(ownHost, 'the open link names the own host').toBeTruthy();
  const next = new URL(link).searchParams.get('next') ?? '/';
  return getUrl(new URL(next, link).toString(), cookie, ownHost);
}
const fresh = (marker = false) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-practice-'));
  if (marker) fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n');
  return root;
};

const env0 = { file: process.env.SHRUGBIT_WORKSPACES_FILE, dir: process.env.SHRUGBIT_WORKSPACES_DIR, shops: process.env.SHRUGBIT_PRACTICE_SHOPS };
let registry = '';
beforeAll(() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-practice-reg-'));
  registry = path.join(d, 'workspaces.json');
  process.env.SHRUGBIT_WORKSPACES_FILE = registry;
  process.env.SHRUGBIT_WORKSPACES_DIR = path.join(d, 'workspaces');
  process.env.SHRUGBIT_PRACTICE_SHOPS = '0';
});
afterAll(() => {
  stopPractice();
  for (const s of servers) s.close();
  for (const [k, v] of [['SHRUGBIT_WORKSPACES_FILE', env0.file], ['SHRUGBIT_WORKSPACES_DIR', env0.dir], ['SHRUGBIT_PRACTICE_SHOPS', env0.shops]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

describe('a person\'s own vault', () => {
  it('refuses every sample write, and nothing is written', async () => {
    const root = fresh();
    const port = await serve(root);
    for (const [p, body] of [['/api/demo/load', {}], ['/api/demo/apps', {}], ['/api/sample/load', {}], ['/api/tour/add', { step: 'fact', text: 'I like maps.' }], ['/api/tour/connect', {}], ['/api/tour/prove', {}]] as const) {
      const r = await call(port, 'POST', p, body);
      expect(r.status, p).toBe(409);
      expect(r.text, p).toMatch(/practice vault/);
    }
    expect(listContext(root)).toEqual([]);
    expect(loadGrants(root)).toEqual([]);
    expect(readBudgets(root)).toEqual({ overall: undefined, byCategory: {} });
    expect(fs.existsSync(path.join(root, 'verify', 'wallet.json'))).toBe(false);
  });
  it('offers the practice vault on the demo, tour and Ask pages, and carries no practice banner', async () => {
    const port = await serve(fresh());
    const demo = (await call(port, 'GET', '/demo')).text;
    expect(demo).toContain('data-action="practice" data-path="/demo"');
    expect(demo).not.toContain('data-action="load"');
    const tour = (await call(port, 'GET', '/tour')).text;
    expect(tour).toContain('data-action="practice" data-path="/tour"');
    expect(tour).not.toContain('id="t1"');
    const ask = (await call(port, 'GET', '/ask')).text;
    expect(ask).toContain('data-action="practice" data-path="/ask"');
    expect(ask).not.toContain('data-action="sample-load"');
    for (const page of [demo, tour, ask]) expect(page).not.toContain('class="practice-bar"');
  });
  it('states no budget and no region for the person; the Market waits for them', () => {
    const root = fresh();
    expect(loadProfile(root).region).toBe('');
    expect(() => issueCredentials(2, root)).toThrow(/state your region first/);
  });
});

describe('a practice vault', () => {
  it('lets the demo write, and says what it is on every page', async () => {
    const root = fresh(true);
    const port = await serve(root);
    expect((await call(port, 'POST', '/api/demo/load', {})).status).toBe(200);
    expect(listContext(root).length).toBeGreaterThan(5);
    expect(readBudgets(root).byCategory).toEqual({ furniture: 450, audio: 250, outdoor: 150 });
    expect(loadProfile(root).region).toBe('US');
    const demo = (await call(port, 'GET', '/demo')).text;
    expect(demo).toContain('data-action="load"');
    expect(demo).toContain('class="practice-bar"');
    // Owner's rule: the practice bar says simulated, never made up.
    expect(demo).toContain('Everything here is simulated, for trying Shrugbit');
    expect(demo).not.toContain('Everything here is made up');
  });
  it('opens from a person\'s vault with one click: its own process and folder, a way back, and it stops with the vault that started it', async () => {
    // A workspace given a free port, so the test never reaches a server someone else runs on this computer.
    const wsPort = await freePair();
    const wsRoot = path.join(path.dirname(registry), 'practice-root');
    fs.writeFileSync(registry, JSON.stringify({ v: 1, workspaces: [{ id: 'w_test', name: PRACTICE_NAME, color: '#6b7280', root: wsRoot, port: wsPort, created: new Date().toISOString() }] }));
    const mine = fresh();
    const port = await serve(mine);
    const r = await call(port, 'POST', '/api/practice/open', { path: '/demo' });
    expect(r.status).toBe(200);
    const { url, started } = JSON.parse(r.text);
    // The practice vault has its own browser key: the link hands it over, and a browser without it gets nothing.
    expect(url).toMatch(new RegExp(`^http://localhost:${wsPort}/open\\?k=[0-9a-f]{64}&next=%2Fdemo$`));
    expect(started).toBe(true);
    expect(fs.existsSync(path.join(wsRoot, 'practice-vault.json'))).toBe(true);
    expect((await getUrl(`http://localhost:${wsPort}/demo`)).status).toBe(401);
    const page = await openAsBrowser(url);
    expect(page.status).toBe(200);
    expect(page.text).toContain('class="practice-bar"');
    expect(page.text).toContain(`href="http://localhost:${port}"`);
    // Asking again reaches the one already running.
    const again = JSON.parse((await call(port, 'POST', '/api/practice/open', { path: '/tour' })).text);
    expect(again.started).toBe(false);
    expect(again.url).toMatch(new RegExp(`^http://localhost:${wsPort}/open\\?k=[0-9a-f]{64}&next=%2Ftour$`));
    // The person's vault is untouched.
    expect(listContext(mine)).toEqual([]);
    stopPractice();
    const until = Date.now() + 10_000;
    while (Date.now() < until && (await getUrl(url).then(() => true, () => false))) await new Promise(res => setTimeout(res, 200));
    expect(await getUrl(url).then(() => true, () => false)).toBe(false);
  }, 90_000);
  it('never takes over a workspace with the practice name that holds notes of its own', async () => {
    const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-practice-taken-'));
    fs.mkdirSync(path.join(wsRoot, 'context'));
    fs.writeFileSync(path.join(wsRoot, 'context', 'note-mine.md'), 'My own note.\n');
    fs.writeFileSync(registry, JSON.stringify({ v: 1, workspaces: [{ id: 'w_taken', name: PRACTICE_NAME, color: '#6b7280', root: wsRoot, port: await freePort(), created: new Date().toISOString() }] }));
    const port = await serve(fresh());
    const r = await call(port, 'POST', '/api/practice/open', { path: '/demo' });
    expect(r.status).toBe(409);
    expect(r.text).toMatch(/holds notes of its own/);
    expect(fs.existsSync(path.join(wsRoot, 'practice-vault.json'))).toBe(false);
  });
  it('stops when the Shrugbit that started it stops', async () => {
    const parent = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    const child = spawn(process.execPath, ['--import', 'tsx', '-e', `import { followParent } from '${path.join(REPO, 'src', 'practice.ts')}'; followParent(); setInterval(() => {}, 1000);`], { cwd: REPO, env: { ...process.env, SHRUGBIT_PARENT_PID: String(parent.pid) }, stdio: 'ignore' });
    const exited = new Promise<number | null>(res => child.once('exit', c => res(c)));
    await new Promise(res => setTimeout(res, 1500));
    expect(child.exitCode).toBeNull();
    parent.kill();
    const code = await Promise.race([exited, new Promise<string>(res => setTimeout(() => res('still running'), 12_000))]);
    if (code === 'still running') child.kill();
    expect(code).toBe(0);
  }, 30_000);
});

describe('found walking the practice vault in a browser', () => {
  it("the tour's shop step names the budget it will prove, not $0", async () => {
    const port = await serve(fresh(true));
    const tour = (await call(port, 'GET', '/tour')).text;
    expect(tour).toContain('Your private furniture budget is $450');
    expect(tour).not.toContain('Your private furniture budget is $0');
  });
  it('a practice vault started as a workspace shows one bar, not a second "Workspace" badge', async () => {
    const port = await serve(fresh(true));
    const prev = process.env.SHRUGBIT_WORKSPACE_NAME;
    process.env.SHRUGBIT_WORKSPACE_NAME = PRACTICE_NAME;
    try {
      const page = (await call(port, 'GET', '/me')).text;
      expect(page).toContain('class="practice-bar"');
      expect(page).not.toContain('class="ws"');
    } finally { if (prev === undefined) delete process.env.SHRUGBIT_WORKSPACE_NAME; else process.env.SHRUGBIT_WORKSPACE_NAME = prev; }
  });
  it('an empty Verify page offers the practice vault in a person\'s vault, and the shop in a practice vault; never a developer command', async () => {
    const mine = (await call(await serve(fresh()), 'GET', '/verify')).text;
    expect(mine).toContain('data-action="practice" data-path="/demo"');
    expect(mine).not.toContain('npm run demo');
    const practice = (await call(await serve(fresh(true)), 'GET', '/verify')).text;
    expect(practice).toContain('Try the demo shop at');
    expect(practice).not.toContain('npm run demo');
    expect(practice).not.toContain('data-action="practice"');
  });
});

describe('the status line (found walking the practice vault)', () => {
  it('a long line wraps inside itself beside its dot, a short one stays compact, and a phone never scrolls sideways', async () => {
    const page = (await call(await serve(fresh()), 'GET', '/')).text;
    expect(page).toMatch(/\.status \{[^}]*flex-wrap: wrap;/);
    expect(page).toMatch(/\.status \.dot \{[^}]*flex: none;/);
    expect(page).toContain('.status > span:not(.dot) { flex: 1 1 0; min-width: 8rem; }');
    expect(page).toContain('.status > a { flex: none; }');
  });
});
