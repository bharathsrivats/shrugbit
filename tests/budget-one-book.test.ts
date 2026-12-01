// One budget book (2026-10-11): the Market page's "overall shopping budget" and the Verify page's budget are the same wallet
// value, so they cannot show different numbers. A guard, written when a tester saw $800 on one page and $700 on the other: the
// demo's sample vault states $800, "State my budget" changes it, and both pages follow every change.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';

// Each test gets its own fresh vault and server, so "nothing stated" does not depend on running before the test that loads the sample vault.
let root = ''; let server: http.Server; let base = '';
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-one-book-'));
  fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n');
  const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
  base = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterEach(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });
const post = (p: string, body: unknown = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
const get = async (p: string) => (await fetch(`${base}${p}`, { headers: { Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' } })).text();
const market = async () => /overall shopping budget \((\$[\d,]+|not set)\)/.exec(await get('/market'))?.[1];
const verify = async () => /<td>[^<]*budget[^<]*<\/td><td>(\$[\d,]+) \(stated by you\)/i.exec(await get('/verify'))?.[1];

describe('the Market and Verify pages show one budget', () => {
  it('nothing stated: the Market says not set', async () => {
    expect(await market()).toBe('not set');
  });
  it('after the sample vault loads, both show the same number; after "State my budget", both show the new one', async () => {
    expect((await post('/api/demo/load')).status).toBe(200);
    const m1 = await market(), v1 = await verify();
    expect(m1).toBe('$800');
    expect(v1).toBe(m1);
    expect((await post('/api/verify/budget', { budget: '700' })).status).toBe(200);
    expect(await market()).toBe('$700');
    expect(await verify()).toBe('$700');
    expect((await post('/api/demo/load')).status).toBe(200);
    expect(await market()).toBe(await verify());
  });
});
