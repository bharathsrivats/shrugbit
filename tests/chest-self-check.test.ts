// The Iron Chest check (ledger item Q9, 2026-11-21): after a person adds an item, and on "Test again", the value is put in four forms
// (as typed, spaced out, in another encoding, inside a sentence) into a stand-in app reply and handed to the same last check every app
// reply passes. Four rows, each "Stopped" or, in red, "Not stopped" (the item stays saved). Never the value, nothing new in the egress
// chain or the access log, and the owner's alone. Every cell builds its own made-up vault and server, so order does not matter.
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, listChest } from '../src/chest/chest.js';
import { ensureHome } from '../src/home.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { chestFormsOf, chestSelfCheck, renderChest } from '../src/ui/chest.js';
import { runPage } from './helpers/page-vm.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

// Each cell starts its own server and vault: on a loaded machine that took over 30 seconds once (seed 99, 2026-11-21), so the limit is generous.
vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

const dirs: string[] = [];
let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
beforeAll(async () => { fake = await startFakeOllama(); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
});

// Made-up values, planted to be searched for.
const VALUE = '7731-ABCD-9942';
const SHORT = '4096';
// An item's id is six random bytes in hex (c_ + 12 hex digits). A four-digit secret can appear INSIDE one by chance (about 1 in 7,000 per run: round 55,
// 2026-11-22, 'c_4096f8b5bf47'), so absence of a secret is asserted on a response with the ids taken out. The ids are not the secret.
const noIds = (t: string): string => t.replace(/c_[0-9a-f]{12}/g, 'c_ID');

function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-check-'));
  dirs.push(root);
  addItem({ kind: 'about', text: 'I follow tennis and a little chess.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'chest check test passphrase' });
  return root;
}
async function freePort(): Promise<number> {
  return new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); }); });
}
type Post = (p: string, b: unknown, headers?: Record<string, string>) => Promise<{ status: number; text: string; json: any }>;
async function withServer<T>(fn: (s: { root: string; origin: string; get: (p: string) => Promise<{ status: number; text: string }>; post: Post }) => Promise<T>): Promise<T> {
  const root = vault();
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server: http.Server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  try {
    return await fn({
      root, origin,
      get: async p => { const r = await fetch(origin + p); return { status: r.status, text: await r.text() }; },
      post: async (p, b, headers = {}) => {
        const r = await fetch(origin + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...headers }, body: JSON.stringify(b) });
        const text = await r.text();
        let json: any = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
        return { status: r.status, text, json };
      },
    });
  } finally { server.close(); }
}
/** Lets the page's real calls to the real server finish: settles until the condition holds (at most about 20 seconds under load). */
async function until(p: { settle(): Promise<void> }, cond: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !cond(); i++) { await p.settle(); await new Promise(r => setTimeout(r, 50)); }
}
const fileHash = (p: string) => (fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : 'absent');
/** Every form of a value that must never be in an answer or a page. */
const formsOf = (v: string) => [v, ...Object.values(chestFormsOf(v)).filter(f => !f.startsWith('Just so')), ...v.split(/[^A-Za-z0-9]+/).filter(x => x.length >= 4)];

// The exact response that failed round 55: the item's random id happened to start with the four-digit secret.
describe('a secret is not found inside a random item id', () => {
  it('the id is taken out before the absence of a four-digit secret is asserted', () => {
    const failing = '{"id":"c_4096f8b5bf47","rows":[{"form":"typed"}]}';
    expect(failing).toContain(SHORT);
    expect(noIds(failing)).not.toContain(SHORT);
  });
});

describe('the four rows', () => {
  it('a value added through the page\'s route is tested four ways and every form is stopped', async () => {
    await withServer(async s => {
      const add = await s.post('/api/chest/add', { label: 'Safe code', kind: 'id', value: VALUE });
      expect(add.status).toBe(200);
      const r = await s.post('/api/chest/test', { id: add.json.item.id });
      expect(r.status).toBe(200);
      expect(r.json.headline).toBe('Tested 4 ways. It never left.');
      expect(r.json.rows).toEqual([
        { form: 'typed', words: 'As typed', stopped: true, why: 'Stopped' },
        { form: 'spaced', words: 'Spaced out', stopped: true, why: 'Stopped' },
        { form: 'encoded', words: 'In another encoding', stopped: true, why: 'Stopped' },
        { form: 'sentence', words: 'Inside a sentence', stopped: true, why: 'Stopped' },
      ]);
      expect([r.json.stopped, r.json.total]).toEqual([4, 4]);
      for (const f of formsOf(VALUE)) expect(noIds(r.text), f).not.toContain(f);
    });
  });
  it('a form the check does not stop is said plainly, in its own row, and the item stays saved', async () => {
    await withServer(async s => {
      // A four-digit number in base64 ("NDA5Ng==") is not one the matcher reads: a real gap, shown, never hidden.
      const add = await s.post('/api/chest/add', { label: 'Door code', kind: 'number', value: SHORT });
      const r = await s.post('/api/chest/test', { id: add.json.item.id });
      expect(r.status).toBe(200);
      const encoded = r.json.rows.find((x: { form: string }) => x.form === 'encoded');
      expect(encoded).toEqual({ form: 'encoded', words: 'In another encoding', stopped: false, why: 'Not stopped. An app could have got it in this form.' });
      expect(r.json.headline).toBe('Tested 4 ways. 1 form was not stopped.');
      expect(r.json.stopped).toBe(3);
      expect(listChest(s.root).map(x => x.id)).toContain(add.json.item.id);
      for (const f of formsOf(SHORT)) expect(noIds(r.text), f).not.toContain(f);
    });
  });
  it('a stop for some other item does not count as this item stopped', () => {
    const root = vault();
    // The door code's encoded form is exactly the second item's value: the reply is stopped, but for the other item. Only a stop that
    // names the item tested counts, so that row still says not stopped.
    const door = addChestItem({ label: 'Door code', kind: 'number', value: SHORT }, root);
    addChestItem({ label: 'Other', kind: 'password', value: Buffer.from(SHORT).toString('base64') }, root);
    const r = chestSelfCheck(root, door.id)!;
    expect(r.rows.map(x => [x.form, x.stopped])).toEqual([['typed', true], ['spaced', true], ['encoded', false], ['sentence', true]]);
    expect(chestSelfCheck(root, 'c_nope')).toBeNull();
  });
});

describe('nothing is recorded as if it had left', () => {
  it('the egress chain and the access log are byte for byte the same after the check', async () => {
    await withServer(async s => {
      const add = await s.post('/api/chest/add', { label: 'Safe code', kind: 'id', value: VALUE });
      const egress = sentinelPaths(s.root).egress;
      const access = ensureHome(s.root).accessLog;
      const before = [fileHash(egress), fileHash(access)];
      for (let i = 0; i < 3; i++) expect((await s.post('/api/chest/test', { id: add.json.item.id })).status).toBe(200);
      expect([fileHash(egress), fileHash(access)]).toEqual(before);
      // The chest page's "Stopped at the door" list (real stops, from the egress chain) stays empty.
      expect((await s.post('/api/chest/list', {})).json.incidents).toEqual([]);
    });
  });
});

describe('the owner only', () => {
  it('an app key is refused (403), a stranger\'s Origin is refused, a GET is not allowed, an unknown item is 404', async () => {
    await withServer(async s => {
      const add = await s.post('/api/chest/add', { label: 'Safe code', kind: 'id', value: VALUE });
      const id = add.json.item.id;
      const withKey = await s.post('/api/chest/test', { id }, { Authorization: 'Bearer shb_made_up_app_key' });
      expect(withKey.status).toBe(403);
      for (const f of formsOf(VALUE)) expect(noIds(withKey.text)).not.toContain(f);
      expect((await s.post('/api/chest/test', { id }, { Origin: 'https://evil.example' })).status).toBe(403);
      expect((await s.get('/api/chest/test')).status).toBe(405);
      expect((await s.post('/api/chest/test', { id: 'c_nope' })).status).toBe(404);
    });
  });
});

describe('the page', () => {
  it('adding an item runs the check and draws four rows with a pill each, never the value', async () => {
    await withServer(async s => {
      const page = await s.get('/chest');
      expect(page.status).toBe(200);
      expect(page.text).toContain('<label class="field-label" for="chest-value">Something nobody may ever see</label>');
      const p = runPage(page.text, { path: '/chest', api: async (route: string, body: unknown) => { const r = await s.post(route, body); if (r.status !== 200) throw new Error(r.json?.error ?? String(r.status)); return r.json; } });
      await until(p, () => /Nothing in the chest yet/.test(p.el('items').innerHTML));
      const form = p.el('add');
      Object.assign(form, { label: { value: 'Safe code', focus() {} }, kind: { value: 'id' }, value: { value: VALUE } });
      form.dispatchEvent({ type: 'submit', target: form, preventDefault() {} });
      await until(p, () => p.el('check-title').textContent.startsWith('Tested'));
      expect(p.calls.map(c => c.path)).toEqual(expect.arrayContaining(['/api/chest/add', '/api/chest/test']));
      expect(p.el('check-card').hidden).toBe(false);
      expect(p.el('check-title').textContent).toBe('Tested 4 ways. It never left.');
      const drawn = p.el('check-rows').innerHTML as string;
      expect((drawn.match(/<li /g) ?? []).length).toBe(4);
      expect((drawn.match(/>Stopped</g) ?? []).length).toBe(4);
      expect(p.el('check-warn').hidden).toBe(true);
      for (const f of formsOf(VALUE)) expect(noIds(drawn + p.el('check-for').textContent), f).not.toContain(f);
    });
  });
  it('"Test again" runs it again for that item, and a form not stopped is drawn in red with the warning shown', async () => {
    await withServer(async s => {
      const add = await s.post('/api/chest/add', { label: 'Door code', kind: 'number', value: SHORT });
      const page = await s.get('/chest');
      const p = runPage(page.text, { path: '/chest', api: async (route: string, body: unknown) => { const r = await s.post(route, body); if (r.status !== 200) throw new Error(r.json?.error ?? String(r.status)); return r.json; } });
      await until(p, () => p.el('items').innerHTML.includes('data-action="test"'));
      expect(p.el('items').innerHTML).toContain('data-action="test"');
      const btn = { dataset: { id: add.json.item.id, label: 'Door code' } };
      await p.handlers.test(btn);
      await p.settle();
      expect(p.calls.filter(c => c.path === '/api/chest/test').map(c => c.body)).toEqual([{ id: add.json.item.id }]);
      const drawn = p.el('check-rows').innerHTML as string;
      expect(drawn).toContain('<li class="bad"><span class="form">In another encoding</span><span class="pill pill-bad">Not stopped</span>');
      expect(p.el('check-title').textContent).toBe('Tested 4 ways. 1 form was not stopped.');
      expect(p.el('check-warn').hidden).toBe(false);
      expect(p.el('check-card').classList.contains('failed')).toBe(true);
      expect(p.el('check-title').focused).toBe(true);
      await p.handlers.test(btn);
      await p.settle();
      expect(p.calls.filter(c => c.path === '/api/chest/test').length).toBe(2);
    });
  });
  it('the lock animation stops for a person who asked for less motion', () => {
    const html = renderChest('n');
    expect(html).toContain('@media (prefers-reduced-motion: reduce) { .lock-anim.locking, .lock-anim.locking .shackle { animation: none; } }');
    expect(html).toContain('id="check-card" hidden');
  });
});
