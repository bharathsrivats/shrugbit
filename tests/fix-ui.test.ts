// Five findings of the owner's review, each with a test that fails on the old code.
// 1. The tour and "Back to your own vault" landed on a 401 page with no way on (the key cookie lives on each vault's own host only).
// 3. "Undo my choice" threw (r.bucket undefined) and the note counts stayed at the old number after a removal.
// 4. A damaged index.db made GET /me a raw 500; the index is rebuilt from the notes, so it is set aside and replaced, with a notice.
// 5. A stale tab changed a filing silently.
// (2, the import preview's "press Keep", is in tests/import-first-screen.test.ts.) Simulated data only; loopback only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { IndexStore, takeIndexRebuilt } from '../src/understand/store.js';
import { renderMe } from '../src/ui/me.js';
import { stopPractice, PRACTICE_NAME } from '../src/practice.js';
import { freePort } from './helpers/ports.js';
import { miniPage } from './helpers/mini-dom.js';
import { runPage } from './helpers/page-vm.js';
import { getOpen, letBrowserIn, ownHostOf, ownOriginOf } from './helpers/own-host-open.js';

const servers: http.Server[] = [];
const dirs: string[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fixui-')); dirs.push(d); return d; };
async function serve(root: string, localAuth = false) {
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: await freePort(), root, autoSweep: false, ...(localAuth ? { localAuth: true } : {}) });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  return port;
}
function call(port: number, method: string, p: string, body?: unknown): Promise<{ status: number; text: string; json: any }> {
  return new Promise((res, rej) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, ...(data ? { 'Content-Type': 'application/json' } : {}) } }, x => {
      let b = ''; x.on('data', d => { b += d; });
      x.on('end', () => { let json: any = null; try { json = JSON.parse(b); } catch { /* a page */ } res({ status: x.statusCode ?? 0, text: b, json }); });
    });
    r.on('error', rej); if (data) r.write(data); r.end();
  });
}
afterAll(() => { stopPractice(); for (const s of servers) s.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

describe('3a. the count on the Notes page follows a removal', () => {
  it('the kind heading and the note total drop by one when a note is removed, with no reload', async () => {
    const root = tmp();
    addItem({ kind: 'note', text: 'The blue kettle lives on the left shelf.', share: 'personal', source: 'test' }, root);
    addItem({ kind: 'note', text: 'The green bicycle needs a new tyre.', share: 'personal', source: 'test' }, root);
    const files = listContext(root);
    const html = renderMe(files, [], path.join(root, 'context'), 'n');
    const m = miniPage(html, { api: (p) => (p === '/api/me/trash' ? { ok: true, name: 'trashed-1.md' } : { items: [], trash: [] }) });
    const words = () => m.doc.body.textContent;
    expect(words()).toContain('Notes (2)');
    expect(words()).toContain('2 notes.');
    const btn = m.doc.querySelector('button[data-action=trash]')!;
    btn.click();
    await m.settle();
    expect(m.calls.some(c => c.path === '/api/me/trash')).toBe(true);
    expect(words()).toContain('Moved to the Trash.');
    expect(words()).toContain('Notes (1)');
    expect(words()).not.toContain('Notes (2)');
    expect(words()).toContain('1 note.');
    expect(words()).not.toContain('2 notes.');
  });
});

describe('3b. "Undo my choice" on a note page', () => {
  it('answers in words and reloads, instead of throwing on the missing filing', async () => {
    const root = tmp();
    const f = addItem({ kind: 'note', text: 'I plan my week on Sunday evenings.', share: 'personal', source: 'test' }, root);
    const port = await serve(root);
    const a = analyzeVault(root).find(x => x.file.id === f.id)!;
    const key = a.spans.find(s => s.unit !== 'heading')!.key;
    const list = await call(port, 'GET', '/me');
    const ref = /href="(\/note\/[^"]+)"/.exec(list.text)![1];
    const note = await call(port, 'GET', ref);
    expect(note.status).toBe(200);
    // The real route's answer to a clear is {ok:true}: nothing to name.
    expect((await call(port, 'POST', '/api/span/set', { fileId: f.id, key, clear: true })).json).toEqual({ ok: true });
    const p = runPage(note.text, { path: ref, api: (x: string) => (x === '/api/span/set' ? { ok: true } : {}) });
    await p.handlers.pick({ dataset: { key }, classList: { add() {}, remove() {} } });
    await expect(p.handlers.clear()).resolves.not.toThrow();
    expect(p.toasts.some(t => !t.error && /undone/i.test(t.msg))).toBe(true);
    expect(p.toasts.some(t => t.error)).toBe(false);
  });
});

describe('4. a damaged index.db', () => {
  it('is set aside, never deleted; /me answers 200 with a plain notice once; the notes are untouched', async () => {
    const root = tmp();
    addItem({ kind: 'note', text: 'My locker is the one by the east door.', share: 'personal', source: 'test' }, root);
    const port = await serve(root);
    const s = new IndexStore(root); s.close();
    const file = path.join(root, 'index.db');
    expect(fs.existsSync(file)).toBe(true);
    // The reviewer's damage: seven bytes overwritten at offset 100.
    const fd = fs.openSync(file, 'r+'); fs.writeSync(fd, Buffer.from('CORRUPT'), 0, 7, 100); fs.closeSync(fd);
    const damagedBytes = fs.readFileSync(file);
    const r = await call(port, 'GET', '/me');
    expect(r.status).toBe(200);
    expect(r.text).toContain('Your search index was damaged, so Shrugbit started a new one.');
    expect(r.text).toContain('Your notes were not touched.');
    const kept = fs.readdirSync(root).filter(n => n.startsWith('index.db.damaged-'));
    expect(kept.length).toBe(1);
    expect(fs.readFileSync(path.join(root, kept[0])).equals(damagedBytes)).toBe(true);
    expect(listContext(root).length).toBe(1);
    // Said once; the next visit is the plain page, and the new index works.
    const again = await call(port, 'GET', '/me');
    expect(again.status).toBe(200);
    expect(again.text).not.toContain('Your search index was damaged');
    expect(takeIndexRebuilt(root)).toBeNull();
    const t = new IndexStore(root); expect(t.chunks()).toEqual([]); t.close();
  });
  it('a file that only looks bad for another reason (a folder where the file should be) is still an error, not a silent rebuild', () => {
    const root = tmp();
    fs.mkdirSync(path.join(root, 'index.db'));
    expect(() => new IndexStore(root)).toThrow();
    expect(fs.existsSync(path.join(root, 'index.db'))).toBe(true);
  });
});

describe('5. a page left open in a stale tab', () => {
  it('refuses a filing change made from a page that showed an older filing, and changes nothing', async () => {
    const root = tmp();
    const f = addItem({ kind: 'note', text: 'I plan my week on Sunday evenings.', share: 'personal', source: 'test' }, root);
    const port = await serve(root);
    const find = () => analyzeVault(root).find(x => x.file.id === f.id)!.spans.find(s => s.unit !== 'heading')!;
    const key = find().key;
    const shown = find().bucket;                      // what tab A drew
    // Tab B files it under Work.
    expect((await call(port, 'POST', '/api/span/set', { fileId: f.id, key, silo: 'work', sub: 'role', was: shown })).status).toBe(200);
    expect(find().bucket).toBe('work/role');
    // Tab A, still showing the old filing, tries to file it under Style.
    const stale = await call(port, 'POST', '/api/span/set', { fileId: f.id, key, silo: 'style', sub: 'answers', was: shown });
    expect(stale.status).toBe(409);
    expect(stale.json.error).toMatch(/changed since this page opened/);
    expect(stale.json.error).toMatch(/Reload this page/);
    expect(find().bucket).toBe('work/role');
    // An answer that names the filing as it is now goes through, and so does a caller that names none (the older pages).
    expect((await call(port, 'POST', '/api/span/set', { fileId: f.id, key, silo: 'style', sub: 'answers', was: 'work/role' })).status).toBe(200);
    expect((await call(port, 'POST', '/api/span/set', { fileId: f.id, key, clear: true })).status).toBe(200);
  });
  it('the note page sends the filing it showed', async () => {
    const root = tmp();
    const f = addItem({ kind: 'note', text: 'I plan my week on Sunday evenings.', share: 'personal', source: 'test' }, root);
    const port = await serve(root);
    const key = analyzeVault(root).find(x => x.file.id === f.id)!.spans.find(s => s.unit !== 'heading')!.key;
    const ref = /href="(\/note\/[^"]+)"/.exec((await call(port, 'GET', '/me')).text)![1];
    const note = await call(port, 'GET', ref);
    const p = runPage(note.text, { path: ref, api: (x: string) => (x === '/api/span/set' ? { bucket: 'work/role', state: 'pending' } : {}) });
    await p.handlers.pick({ dataset: { key }, classList: { add() {}, remove() {} } });
    p.el('p-bucket').value = 'work/role';
    await p.handlers['set-bucket']();
    const sent = p.calls.find(c => c.path === '/api/span/set')!.body;
    expect(sent.was).toBe(analyzeVault(root).find(x => x.file.id === f.id)!.spans.find(s => s.key === key)!.bucket);
  });
});

describe('1. the tour and the way back land signed in', () => {
  const env0 = { file: process.env.SHRUGBIT_WORKSPACES_FILE, dir: process.env.SHRUGBIT_WORKSPACES_DIR, shops: process.env.SHRUGBIT_PRACTICE_SHOPS };
  beforeAll(() => {
    const d = tmp();
    process.env.SHRUGBIT_WORKSPACES_FILE = path.join(d, 'workspaces.json');
    process.env.SHRUGBIT_WORKSPACES_DIR = path.join(d, 'workspaces');
    process.env.SHRUGBIT_PRACTICE_SHOPS = '0';
  });
  afterAll(() => {
    for (const [k, v] of [['SHRUGBIT_WORKSPACES_FILE', env0.file], ['SHRUGBIT_WORKSPACES_DIR', env0.dir], ['SHRUGBIT_PRACTICE_SHOPS', env0.shops]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });
  const pair = async () => {
    const open = (p: number) => new Promise<boolean>(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(p, '127.0.0.1', () => s.close(() => res(true))); });
    for (let i = 0; i < 200; i++) { const p = 40000 + 2 * Math.floor(Math.random() * 4000); if ((await open(p)) && (await open(p + 1))) return p; }
    throw new Error('no two free ports side by side');
  };
  it('the tour link goes to the practice vault\'s own host and a cross-site arrival is let in; the way back names the main vault\'s own host and opens signed in; strangers still get the 401', async () => {
    const wsPort = await pair();
    const wsRoot = path.join(tmp(), 'practice-root');
    fs.writeFileSync(process.env.SHRUGBIT_WORKSPACES_FILE!, JSON.stringify({ v: 1, workspaces: [{ id: 'w_test', name: PRACTICE_NAME, color: '#6b7280', root: wsRoot, port: wsPort, created: new Date().toISOString() }] }));
    const mine = tmp();
    const port = await serve(mine, true);
    // The person's browser, signed in to their own vault.
    const cookie = await letBrowserIn(port, mine);
    const own = ownOriginOf(mine, port);
    const mainOwnHost = ownHostOf(mine, port);
    const started = await fetch(`${own}/api/practice/open`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: own, Cookie: cookie }, body: JSON.stringify({ path: '/tour' }) });
    expect(started.status).toBe(200);
    const { url } = await started.json() as { url: string };
    const u = new URL(url);
    // The tour entry names the practice vault's own host, not plain localhost.
    expect(u.hostname).toMatch(/^[0-9a-f]{32}\.localhost$/);
    expect(u.port).toBe(String(wsPort));
    expect(u.pathname).toBe('/open');
    // A click from the main vault's page is a cross-site navigation: it must set the practice cookie and move on.
    const cross = { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
    const arrive = await getOpen(wsPort, u.pathname + u.search, u.host, cross);
    expect(arrive.status).toBe(200);
    expect(arrive.cookie).toMatch(/^shrugbit_local_\d+=[0-9a-f]{64}$/);
    // The same link on plain localhost (a program, or the old link) still gets no cookie: the key is not loosened.
    const plain = await getOpen(wsPort, u.pathname + u.search, `localhost:${wsPort}`, cross);
    expect(plain.cookie).toBe('');
    // Strangers: the practice vault without the cookie is still the 401 page.
    expect((await getOpen(wsPort, '/', u.host)).status).toBe(401);
    // Signed in, the practice page carries the way back to the main vault's own host.
    const practicePage = await getOpen(wsPort, '/tour', u.host, { Cookie: arrive.cookie });
    expect(practicePage.status).toBe(200);
    expect(practicePage.body).toContain('class="practice-bar"');
    expect(practicePage.body).toContain(`href="http://${mainOwnHost}"`);
    expect(practicePage.body).not.toContain(`href="http://localhost:${port}"`);
    // And that address, with the cookie this browser already holds, is the main vault, signed in.
    const back = await getOpen(port, '/', mainOwnHost, { Cookie: cookie, ...cross });
    expect(back.status).toBe(200);
    // Without the cookie it is the plain-words 401 page (the stranger's page is unchanged).
    const stranger = await getOpen(port, '/', mainOwnHost);
    expect(stranger.status).toBe(401);
    expect(stranger.body).toContain('shrugbit open');
    stopPractice();
  }, 120_000);
});
