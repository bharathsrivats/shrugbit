// (outside review): a retried or parallel identical POST /api/me/add made two notes. The route now answers with the note
// already there. Real server, real routes, temporary vaults, simulated text, loopback only; no model is called.
import { describe, it, expect, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem, listContext, listTrash, trashItem } from '../src/context/vault.js';
import { WORDS } from '../src/ui/toast.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

let server: http.Server | null = null;
let origin = '';
let root = '';
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-dupadd-'));
  roots.push(root);
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
  await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
});
afterEach(() => { server?.closeAllConnections(); server?.close(); server = null; });

const post = async (p: string, body: unknown, ask = false) => {
  const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(ask ? { 'X-Shrugbit-Undo': '1' } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() as any };
};
const NOTE = { kind: 'note', text: 'The simulated ferry leaves at nine.', share: 'personal' };
const add = async (over: Partial<typeof NOTE> = {}, ask = false) => { const r = await post('/api/me/add', { ...NOTE, ...over }, ask); expect(r.status).toBe(200); return r.json; };
const live = () => listContext(root);

describe('POST /api/me/add: an identical add does not make a second note', () => {
  it('the same add twice leaves one note and answers with its id', async () => {
    const a = await add(), b = await add();
    expect(live()).toHaveLength(1);
    expect(b.id).toBe(a.id);
  });

  it('5 parallel adds leave one note', async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => add()));
    expect(live()).toHaveLength(1);
    expect(new Set(all.map(r => r.id)).size).toBe(1);
  });

  it('line endings and outer space do not make it a new note', async () => {
    await add({ text: 'Line one.\nLine two.' });
    await add({ text: '  Line one.\r\nLine two.\r\n\n' });
    expect(live()).toHaveLength(1);
  });

  it('a different share makes a new note and leaves the first at its level', async () => {
    const a = await add({ share: 'private' }), b = await add({ share: 'public' });
    expect(b.id).not.toBe(a.id);
    expect(live().map(f => f.share).sort()).toEqual(['private', 'public']);
    expect(live().find(f => f.id === a.id)!.share).toBe('private');
  });

  it('a different kind, stance or text makes a new note', async () => {
    await add();
    await add({ kind: 'memory' });
    await add({ text: 'The simulated ferry leaves at ten.' });
    await add({ kind: 'more' });
    await add({ kind: 'avoid' });
    expect(live()).toHaveLength(5);
    await add({ kind: 'avoid' });
    expect(live()).toHaveLength(5);
  });

  it('a note in the Trash does not count: adding it again makes a live note', async () => {
    const a = await add();
    trashItem(a.id, root);
    const b = await add();
    expect(b.duplicate).toBeUndefined();
    expect(live()).toHaveLength(1);
  });

  it('sample data does not count: it is cleared later, and the person\'s own note must outlive it', async () => {
    addItem({ kind: 'note', text: NOTE.text, share: 'personal', source: 'demo' }, root);
    await add();
    expect(live()).toHaveLength(2);
  });

  it('Undo after a duplicate keeps the original: the reply offers no way back', async () => {
    const first = await add({}, true);
    expect(first.undo.token).toMatch(/^[a-f0-9]{32}$/);
    const second = await add({}, true);
    expect(second.id).toBe(first.id);
    expect(second.undo).toEqual({ done: WORDS.alreadySaved });
    if (second.undo.token) await post('/api/undo', { token: second.undo.token });
    expect(live().map(f => f.id)).toEqual([first.id]);
    expect(listTrash(root)).toHaveLength(0);
  });

  it('other writers are unchanged: addItem called directly still makes two', async () => {
    addItem({ kind: 'note', text: NOTE.text, share: 'personal' }, root);
    addItem({ kind: 'note', text: NOTE.text, share: 'personal' }, root);
    expect(live()).toHaveLength(2);
  });
});
