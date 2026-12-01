// Walk 2026-11-27, D1: after an import kept 5 lines "waiting to be sorted", Review said "Nothing waiting. Everything is either sorted
// or locked." Two different queues: lines waiting for the sorting model, and lines waiting for the person's OK. Every page and endpoint
// that reports the queue now says how many lines still wait to be sorted, that no app reads them meanwhile, and what to do when no model
// can sort them. Made-up notes; the model server is a closed loopback port or a stand-in on a random loopback port; no model is called.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createUiServer } from '../src/server.js';
import { renderTags } from '../src/ui/tags.js';
import { renderImport } from '../src/ui/import.js';

const freePort = () => new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
const servers: http.Server[] = [];
const roots: string[] = [];
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
afterAll(() => { for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });

async function start(autoSweep: boolean) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-unsorted-'));
  roots.push(root);
  addItem({ kind: 'note', title: 'Weekend', text: 'I am learning to bake sourdough.\n\nThe bakery on Elm Street opens at seven.\n\nI walk the dog before breakfast.', share: 'personal' }, root);
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, autoSweep });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const origin = `http://127.0.0.1:${port}`;
  const post = async (p: string, body: unknown = {}) => (await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) })).json() as Promise<any>;
  return { post };
}

/** A stand-in model server on a random loopback port with no model installed. */
async function emptyModelServer() {
  const port = await freePort();
  const s = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ models: [] })); });
  servers.push(s);
  await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
  return `http://127.0.0.1:${port}`;
}

function element(): any {
  const store: Record<string, unknown> = { textContent: '', innerHTML: '', value: '', dataset: {}, style: {}, hidden: false, checked: false, disabled: false };
  const fn = () => element();
  return new Proxy(store, { get: (t, k: string) => (k in t ? t[k] : k === 'classList' ? { add() {}, remove() {}, toggle() {}, contains: () => false } : k === 'querySelectorAll' ? () => [] : fn), set: (t, k: string, v) => { t[k] = v; return true; } });
}
/** Runs a page's script in a bare context, its api calls answered by the real server. */
async function page(html: string, post: (p: string, b: unknown) => Promise<any>, hash = '') {
  const script = [...html.matchAll(/<script nonce="n">([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
  const els = new Map<string, any>();
  const el = (id: string) => { if (!els.has(id)) els.set(id, element()); return els.get(id); };
  const ctx: Record<string, unknown> = {
    document: { getElementById: el, querySelector: () => element(), querySelectorAll: () => [], addEventListener: () => {}, createElement: () => element(), body: element(), documentElement: element() },
    window: {}, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash, search: '', pathname: '/', reload: () => {} },
    fetch: async (p: string, o: { body?: string }) => { const j = await post(p, o?.body ? JSON.parse(o.body) : {}); return { ok: true, status: 200, json: async () => j }; },
    setTimeout, clearTimeout, console, Promise, JSON, URLSearchParams, navigator: { clipboard: { writeText: async () => {} } }, matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  for (let i = 0; i < 60 && !/hint/.test(el('review').innerHTML + el('grid').innerHTML + el('import-out').innerHTML); i++) await new Promise(r => setTimeout(r, 50));
  await new Promise(r => setTimeout(r, 200));
  return el;
}

describe('lines waiting to be sorted are never reported as nothing waiting (walk D1)', () => {
  let s: Awaited<ReturnType<typeof start>>;
  let closed: string;
  beforeAll(async () => { closed = `http://127.0.0.1:${await freePort()}`; process.env.SHRUGBIT_OLLAMA_URL = closed; s = await start(true); });
  // Every test starts with no model server running; one that wants a stand-in sets it itself.
  beforeEach(() => { process.env.SHRUGBIT_OLLAMA_URL = closed; });

  it('the endpoints say how many lines wait to be sorted, that no app reads them, and to open the model server', async () => {
    const list = await s.post('/api/review/list', {});
    expect(list.total).toBe(0);
    expect(list.unsorted.count).toBe(3);
    expect(list.unsorted.line).toMatch(/^3 lines wait to be sorted by the local model\. No app reads them meanwhile/);
    expect(list.unsorted.line).toMatch(/Ollama\) is not running.*Open Ollama/);
    const grid = await s.post('/api/review/grid', {});
    expect(grid.unsorted.count).toBe(3);
    expect((await s.post('/api/tags/list', {})).unsorted).toBe(3);
  });

  it('Review on the Tags page says the lines wait to be sorted, never "Nothing waiting"', async () => {
    const el = await page(renderTags('n'), s.post);
    const html = el('review').innerHTML as string;
    expect(html).not.toMatch(/Nothing waiting/);
    expect(html).toMatch(/3 lines wait to be sorted/);
    expect(html).toMatch(/No app reads them meanwhile/);
    // Said once on the page: the suggestions grid above Review does not repeat it.
    expect(el('grid').innerHTML as string).not.toMatch(/wait to be sorted/);
  });

  it('the import page\'s suggestions never say everything is sorted while lines wait', async () => {
    const el = await page(renderImport({ notes: 1, sorting: false }, 'n'), s.post, '#suggestions');
    // The import page writes its card into its output box, whose grid box is a separate element in this bare context.
    const html = el('grid').innerHTML as string;
    expect(html).not.toMatch(/Everything is either sorted/);
    expect(html).toMatch(/3 lines wait to be sorted/);
  });

  it('with a model server running but no model installed, the line says which model to install', async () => {
    process.env.SHRUGBIT_OLLAMA_URL = await emptyModelServer();
    const list = await s.post('/api/review/list', {});
    expect(list.unsorted.line).toMatch(/No local model is installed.*ollama pull embeddinggemma/);
  });

  it('without automatic sorting, the line says where to sort them', async () => {
    const m = await start(false);
    const list = await m.post('/api/review/list', {});
    expect(list.unsorted.line).toMatch(/Sort them from the Me tab/);
  });
});
