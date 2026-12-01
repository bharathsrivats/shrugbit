// Ask at the moment of need (2026-10-21): the review asks only about lines an app looked for; the rest wait quietly, held as
// they are, behind "Show them anyway". Day one used to open on hundreds of questions nothing needed yet (370 to 503 per 90
// notes, benchmarks 26.1). The Tags page draws the review in the browser, so its own script runs here with a stand-in page.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { renderTags } from '../src/ui/tags.js';
import { createUiServer } from '../src/server.js';

// The genuine tag list of a new vault, from a real server, so the page draws as it does for a person.
let tagList: Record<string, unknown> = {};
let server: http.Server;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-need-'));
beforeAll(async () => {
  const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const origin = `http://localhost:${port}`;
  tagList = await (await fetch(`${origin}/api/tags/list`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' })).json() as Record<string, unknown>;
});
afterAll(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });

/** An element that accepts anything a page script does to it, and remembers text and HTML. */
function element(): any {
  const store: Record<string, unknown> = { textContent: '', innerHTML: '', value: '', dataset: {}, style: {}, hidden: false, checked: false };
  const fn = () => element();
  return new Proxy(store, { get: (t, k: string) => (k in t ? t[k] : k === 'classList' ? { add() {}, remove() {}, toggle() {}, contains: () => false } : k === 'querySelectorAll' ? () => [] : fn), set: (t, k: string, v) => { t[k] = v; return true; } });
}
function run(reviewList: { items: unknown[]; total: number; wantedTotal: number }) {
  const html = renderTags('n');
  const script = [...html.matchAll(/<script nonce="n">([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
  const els = new Map<string, any>();
  const el = (id: string) => { if (!els.has(id)) els.set(id, element()); return els.get(id); };
  const errors: unknown[] = [];
  const ctx: Record<string, unknown> = {
    document: { getElementById: el, querySelector: () => element(), querySelectorAll: () => [], addEventListener: () => {}, createElement: () => element(), body: element(), documentElement: element() },
    window: {}, localStorage: { getItem: () => null, setItem: () => {} }, location: { hash: '', search: '', pathname: '/tags', reload: () => {} },
    fetch: async (p: string) => ({ ok: true, status: 200, json: async () => (p === '/api/review/list' ? reviewList : { ...tagList, review: reviewList.total }) }),
    setTimeout, clearTimeout, console, Promise, JSON, URLSearchParams, navigator: { clipboard: { writeText: async () => {} } }, matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  try { vm.runInContext(script, ctx); } catch (e) { errors.push(e); }
  return { el, errors };
}
const line = (n: number, wanted: boolean) => ({ fileId: `f${n}`, key: `k${n}`, title: `Note ${n}`, text: `Line ${n}`, kind: 'unsure', choices: [], ...(wanted ? { wanted: { apps: ['Trip app'], count: 1 } } : {}) });

describe('the review, on a new vault', () => {
  it('with nothing looked for: no questions, one calm line, and "show them anyway"', async () => {
    const { el } = run({ items: Array.from({ length: 50 }, (_, i) => line(i, false)), total: 400, wantedTotal: 0 });
    await new Promise(r => setTimeout(r, 50));
    expect(el('toast').textContent, 'page error').toBe('');
    expect(el('review-count').textContent).toBe('0');
    // Never "nothing needs you" while lines wait (2026-11-19, persona test D4): the count, what it costs, and one button.
    expect(el('review').innerHTML).toMatch(/<b>400 lines wait for your OK\.<\/b> No app reads them until you answer/);
    expect(el('review').innerHTML).not.toMatch(/Nothing needs you/);
    expect(el('review').innerHTML).toMatch(/class="primary" data-action="show-quiet">Show everything that is waiting/);
    expect(el('review').innerHTML).not.toMatch(/Line 0/);
  });
  it('with lines an app looked for: only those are asked, the rest waits quietly', async () => {
    const items = [line(1, true), line(2, true), ...Array.from({ length: 48 }, (_, i) => line(i + 10, false))];
    const { el } = run({ items, total: 400, wantedTotal: 2 });
    await new Promise(r => setTimeout(r, 50));
    expect(el('review-count').textContent).toBe('2');
    expect(el('review').innerHTML).toMatch(/Line 1/);
    expect(el('review').innerHTML).not.toMatch(/Line 10/);
    expect(el('review').innerHTML).toMatch(/Also 398 lines wait for your OK\.<\/b> No app reads them until you answer/);
    expect(el('review').innerHTML).toMatch(/Show everything that is waiting/);
  });
});
