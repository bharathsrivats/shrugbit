// The button check (2026-11-30): switching a wish on while the demand board cannot be reached showed the raw text "fetch failed". Made-up data.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wishdown-'));
const prev = process.env.SHRUGBIT_DEMAND_BOARD;
let ui: http.Server, origin = '', cookie = '';
const owner = async (p: string, body: unknown = {}) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };

beforeAll(async () => {
  process.env.SHRUGBIT_DEMAND_BOARD = `http://127.0.0.1:${await freePort()}`; // nothing listens there
  const { createUiServer } = await import('../src/server.js');
  const port = await freePort();
  ui = createUiServer({ port, mcpPort: await freePort(), root, localAuth: true });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  origin = `http://localhost:${port}`;
  cookie = `${localCookieName(port)}=${readLocalKey(root)}`;
}, 60_000);
afterAll(() => { ui.close(); if (prev === undefined) delete process.env.SHRUGBIT_DEMAND_BOARD; else process.env.SHRUGBIT_DEMAND_BOARD = prev; fs.rmSync(root, { recursive: true, force: true }); });

describe('a wish switched on while the demand board cannot be reached', () => {
  it('is switched off again and said in words', async () => {
    const wish = (await owner('/api/wishlist/add', { category: 'Furniture', kind: 'Computer chair', details: 'adjustable arms', budget: 250, tolerance: 10, region: 'Oakland', weeks: 4 })).json.wish;
    const r = await owner('/api/wishlist/share', { id: wish.id, share: true });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.json)).toContain('The demand board could not be reached, so this wish was switched off again.');
    expect((await owner('/api/wishlist/list')).json.wishes[0].share).toBe(false);
  }, 30_000);
});
