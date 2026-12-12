import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem, listContext } from '../src/context/vault.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { writeSlice } from '../src/connect/slices.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

// Strict filing as it ships, except for the tests listed in strict-off-list.ts.
const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ui2-')));
let port = 0;
let ORIGIN = '';
let server: http.Server;
let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;

const get = async (p: string) => { const r = await fetch(`http://127.0.0.1:${port}${p}`); return { status: r.status, text: await r.text(), headers: r.headers }; };
async function post(p: string, body: unknown, origin = ORIGIN) {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() as any };
}

beforeAll(async () => {
  // These tests are about the gate given the language model's labels; the embedding sorter has its own tests.
  process.env.SHRUGBIT_SORTER = 'llm';
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  port = await freePort();
  ORIGIN = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(async () => {
  delete process.env.SHRUGBIT_SORTER;
  server.close();
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
});

const allKinds = ['about', 'value', 'preference', 'skill', 'memory', 'note'];

describe('silos on the Notes page', () => {
  it('shows badges, a silo picker per note, and the sort button', async () => {
    addItem({ kind: 'about', text: 'Team standup is at 9:30 every day.', share: 'personal' }, root);
    addItem({ kind: 'about', text: 'Email me at maya@example.com', share: 'personal' }, root);
    addItem({ kind: 'about', text: 'The router password is hunter2', share: 'personal' }, root);
    const page = (await get('/me')).text;
    expect(page).toContain('data-action="set-silo"');
    expect(page).toContain('data-action="sort-silos"');
    // Two sentences wait for the local AI; the password is never sent to a model, so it does not wait.
    expect(page).toContain('Sort 2 unsorted sentences with my local AI');
    expect(page).toContain('1 sentence: 1 waiting to be sorted');
    expect(page).toContain('1 sentence: 1 secret');
    expect(page).toMatch(/href="\/note\/[^"]+">Open note: sentences and who has read it<\/a>/);
    expect(page).toContain('locked automatically: email address');
    expect(page).toContain('secret: never shared');
  });
  it('you can set and clear a silo; bad input is refused', async () => {
    const id = listContext(root).find(f => f.body.includes('standup'))!.id;
    expect((await post('/api/me/silo', { id, silo: 'style' })).json).toMatchObject({ silo: 'style', effective: 'style' });
    expect(listContext(root).find(f => f.id === id)!.siloBy).toBe('user');
    expect((await post('/api/me/silo', { id, silo: '' })).json).toMatchObject({ silo: null });
    expect((await post('/api/me/silo', { id, silo: 'everything' })).status).toBe(400);
    expect((await post('/api/me/silo', { id: '../../etc/passwd', silo: 'work' })).status).toBe(400);
  });
  it('the sort job runs through the server and reports progress', async () => {
    expect((await post('/api/silo/start', {})).status).toBe(200);
    let s: any = {};
    for (let i = 0; i < 100; i++) {
      s = (await post('/api/silo/status', {})).json;
      if (!s.running) break;
      await new Promise(r => setTimeout(r, 50));
    }
    expect(s.error).toBeNull();
    expect(s.finished).toBe(true);
    // The note that is only a password needs no model: secrets are never sent to one.
    expect(s.report.files).toBe(2);
    expect(s.report.sweep.failed).toBe(0);
    expect(listContext(root).find(f => f.body.includes('standup'))!.silo).toBe('work');
    expect(listContext(root).find(f => f.body.includes('maya@'))!.effectiveSilo).toBe('identity');
  });
});

describe('creating and previewing connections', () => {
  it('preview shows exactly what would be visible and what is held back', async () => {
    const r = (await post('/api/grants/preview', { vendor: 'Preview app', kinds: allKinds, shares: ['personal', 'public'], mode: 'read' })).json;
    expect(r.visible).toBe(1);
    expect(r.held.silo).toBe(1);
    expect(r.held.secret).toBe(1);
    expect(r.markdown).toContain('Team standup');
    expect(r.markdown).not.toContain('maya@');
    expect(r.bySilo.find((x: { silo: string }) => x.silo === 'identity')).toMatchObject({ label: 'Identity', heldBySilo: 1 });
    expect(r.secretsVisible).toBe(0);
  });
  it('with strict filing as it ships, the line only the sorter placed in an everyday area waits: the preview shows it held, not visible', async () => {
    const r = (await post('/api/grants/preview', { vendor: 'Preview app', kinds: allKinds, shares: ['personal', 'public'], mode: 'read' })).json;
    expect(r.visible).toBe(0);
    expect(r.held['model-placed']).toBe(1);
    expect(r.held.silo).toBe(1);
    expect(r.held.secret).toBe(1);
    expect(r.markdown ?? '').not.toContain('Team standup');
    expect(r.markdown ?? '').not.toContain('maya@');
    expect(r.secretsVisible).toBe(0);
  });
  it('an answers-only preview says no file is delivered', async () => {
    const r = (await post('/api/grants/preview', { vendor: 'x', kinds: allKinds, shares: ['personal'], mode: 'answers' })).json;
    expect(r.markdown).toBeNull();
    expect(r.mode).toBe('answers');
  });
  it('preview ignores junk values instead of failing', async () => {
    const r = (await post('/api/grants/preview', { vendor: 'x', kinds: ['about', 'bogus'], shares: ['personal', 'private', 'everyone'], silos: ['work', 'nonsense'] })).json;
    // The junk area is ignored (a work-only preview, not a failure). The standup line only the local model placed waits for the
    // person before a work-only app reads it.
    expect(r.visible).toBe(0);
    expect(r.held['model-placed']).toBe(1);
  });
  it('a connection is created with silos, mode, slice permission and preset, and the hash is never returned', async () => {
    const r = (await post('/api/grants/create', {
      vendor: 'Research buyer', kinds: allKinds, shares: ['personal'], silos: ['work', 'other'], mode: 'answers', allowSlice: false, preset: 'research', days: 30,
    })).json;
    expect(r.token).toMatch(/^sbt_/);
    expect(r.grant.tokenHash).toBeUndefined();
    expect(r.grant).toMatchObject({ mode: 'answers', preset: 'research', allowAnswers: false, allowSlice: false });
    expect(r.grant.scope.silos).toEqual(['work', 'other']);
    // Silos that are all junk leave nothing to share: refused, not silently widened.
    expect((await post('/api/grants/create', { vendor: 'x', kinds: allKinds, shares: ['personal'], silos: ['nonsense'] })).status).toBe(400);
  });
  it('the Apps page offers presets and every silo, with the locked ones marked and unchecked', async () => {
    const page = (await get('/share')).text;
    expect(page).toContain('Personal AI assistant');
    expect(page).toContain('Shopping or recommendation app');
    expect(page).not.toMatch(/\(free\)|\(paid\)|per use|per month|You earned/);
    expect(page).toContain('name="silos" value="identity"');
    expect(page).toMatch(/silo-check locked[^>]*><input type="checkbox" name="silos" value="health">/);
    expect(page).toContain('data-action="preview-scope"');
  });
});

describe('slices in the UI', () => {
  let grantId = '';
  beforeAll(() => {
    const g = createGrant({ vendor: 'Note taker <b>app</b>', kinds: ['about'], shares: ['personal'], allowSlice: true }, root).grant;
    grantId = g.id;
    writeSlice(g, { content: '- likes short answers\n- <img src=x onerror=alert(1)>\n- prefers Pacific time' }, root);
    writeSlice(g, { content: '- likes short answers\n- prefers Pacific time' }, root);
  });

  it('a connection without slice permission has no slice page, and unknown ids are 404', async () => {
    const plain = loadGrants(root).find(g => g.vendor === 'Research buyer')!;
    expect((await get(`/slice/${plain.id}`)).status).toBe(404);
    expect((await get('/slice/g_000000000000')).status).toBe(404);
    expect((await get('/slice/%E0%A4%A')).status).toBe(404);
  });
  it('the page shows the current text and history, escaped', async () => {
    const page = (await get(`/slice/${grantId}`)).text;
    expect(page).toContain('likes short answers');
    expect(page).toContain('Note taker &lt;b&gt;app&lt;/b&gt;');
    expect(page).not.toContain('<img src=x');
    expect(page).not.toContain('<b>app</b>'); // the app name is escaped everywhere, headings included
    expect(page).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(page).toContain('data-action="restore"');
    expect(page).toContain('Copy ticked lines into my notes');
  });
  it('the Share table links to the slice', async () => {
    expect((await get('/share')).text).toContain(`href="/slice/${grantId}"`);
  });
  it('restore makes the older version current as a new version', async () => {
    const r = (await post('/api/slice/revert', { grantId, version: 1 })).json;
    expect(r.version).toBe(3);
    expect((await get(`/slice/${grantId}`)).text).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect((await post('/api/slice/revert', { grantId, version: 99 })).status).toBe(400);
    expect((await post('/api/slice/revert', { grantId: '../../x', version: 1 })).status).toBe(400);
  });
  it('promoting lines copies them into your notes with the app named as the source', async () => {
    const before = listContext(root).length;
    const r = (await post('/api/slice/promote', { grantId, lines: ['- likes short answers', '- prefers Pacific time', 'x'.repeat(400)], share: 'personal' })).json;
    expect(r.added).toBe(2);
    const added = listContext(root).filter(f => f.source.startsWith('slice:'));
    expect(added.length).toBe(2);
    expect(listContext(root).length).toBe(before + 2);
    expect(added.every(f => f.share === 'personal' && f.shareExplicit)).toBe(true);
    expect(added.map(f => f.body).sort()).toEqual(['likes short answers', 'prefers Pacific time']);
    expect((await post('/api/slice/promote', { grantId, lines: [], share: 'personal' })).status).toBe(400);
    expect((await post('/api/slice/promote', { grantId: 'g_000000000000', lines: ['x'], share: 'personal' })).status).toBe(404);
  });
  it('promoting as private keeps the copies private', async () => {
    await post('/api/slice/promote', { grantId, lines: ['- keep this private'], share: 'private' });
    const f = listContext(root).find(x => x.body === 'keep this private')!;
    expect(f.share).toBe('private');
  });
  // Emptying deletes every version's text: the page must not offer a restore that cannot work.
  it('emptying deletes the text, and no restore of it is offered', async () => {
    await post('/api/slice/clear', { grantId });
    const page = (await get(`/slice/${grantId}`)).text;
    expect(page).toContain('Empty.');
    expect(page).not.toContain('data-action="restore"');
    expect(page).toContain('text deleted');
    expect(page).not.toMatch(/restore it from the history|nothing is ever lost/);
  });
  it('the new write endpoints refuse a foreign origin', async () => {
    for (const p of ['/api/slice/revert', '/api/slice/clear', '/api/slice/promote', '/api/me/silo', '/api/silo/start', '/api/grants/preview']) {
      expect((await post(p, {}, 'https://evil.example')).status, p).toBe(403);
    }
  });
});
