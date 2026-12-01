// "State my budget" on the Verify page: an empty box used to arrive as Number('') = 0 and was saved as a budget of $0.
// The route now refuses an empty, non-numeric or negative budget in words and saves nothing; a real number still saves.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { loadWallet, setSelfValue } from '../src/verify/holder.js';

let server: http.Server;
let origin = '';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-budget-route-'));
beforeAll(async () => {
  const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  origin = `http://localhost:${port}`;
});
afterAll(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });

const post = async (budget: unknown) => {
  const r = await fetch(`${origin}/api/verify/budget`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ budget }) });
  return { status: r.status, body: await r.json() as { ok?: boolean; error?: string } };
};
const saved = () => loadWallet(root).self.budget_usd;

describe('State my budget', () => {
  it('an empty box, spaces, text, null, a missing value and a negative number are refused in words and nothing is saved', async () => {
    setSelfValue(root, 'budget_usd', 700);
    for (const bad of ['', '   ', 'abc', '12abc', null, undefined, -5, '-5', NaN, {}, [], true]) {
      const r = await post(bad);
      expect(r.status, `budget ${JSON.stringify(bad)}`).toBe(400);
      expect(r.body.error ?? '', `budget ${JSON.stringify(bad)}`).toMatch(/budget|number|dollars/i);
      expect(saved(), `budget ${JSON.stringify(bad)} must not change the saved budget`).toBe(700);
    }
  });
  it('a number, typed or sent as text, is saved; zero typed on purpose is still allowed', async () => {
    expect((await post(850)).status).toBe(200);
    expect(saved()).toBe(850);
    expect((await post(' 900 ')).status).toBe(200);
    expect(saved()).toBe(900);
    expect((await post('0')).status).toBe(200);
    expect(saved()).toBe(0);
  });
  it('the page sends what was typed, so an empty box reaches the route as empty, not as 0', async () => {
    const page = await (await fetch(`${origin}/verify`, { headers: { Origin: origin } })).text();
    const line = page.split('\n').find(l => l.includes("'/api/verify/budget'")) ?? '';
    expect(line).not.toBe('');
    expect(line).not.toMatch(/Number\(/);
  });
});
