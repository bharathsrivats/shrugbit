// Every page, filled and opened as a browser opens it, reads in plain words (2026-10-10). A walk of the changed pages in a
// browser found what no test did: the Verify history showed questions as codes ("atLeast:balance_usd:6000") and UTC times as
// if they were local, and a mistyped address showed raw JSON. This walks all fifteen pages (the news feed's was removed on 2026-10-10) of a vault filled with the demo
// notes, an app's reads, Verify answers of every kind and a waiting card, and fails on text a person should never see.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createRequest, newAppKey } from '../src/verify/protocol.js';
import { decide, submitRequest } from '../src/verify/holder.js';
import { KINDS } from '../src/context/doc.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-page-walk-'));
fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n'); // the demo and the tour run in a practice vault (2026-10-11)
// Its own workspace list: the input matrix in the same run names workspaces with hostile text on purpose, and the Vault page
// lists every workspace (escaped, as the person typed it), which is not this walk's subject.
process.env.SHRUGBIT_WORKSPACES_FILE = path.join(root, 'workspaces.json');
process.env.SHRUGBIT_WORKSPACES_DIR = path.join(root, 'workspaces');
let server: http.Server;
let port = 0;
const req = (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; body: string }>((res, rej) => {
  const data = body === undefined ? undefined : JSON.stringify(body);
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: `127.0.0.1:${port}`, ...(data ? { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` } : {}), ...headers } }, x => {
    let b = '';
    x.on('data', d => { b += d; });
    x.on('end', () => res({ status: x.statusCode ?? 0, body: b }));
  });
  r.on('error', rej);
  if (data) r.write(data);
  r.end();
});

beforeAll(async () => {
  port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  expect((await req('POST', '/api/demo/load', {})).status).toBe(200);
  const g = createGrant({ vendor: 'Trip app', kinds: [...KINDS], shares: ['personal'], silos: ['work', 'interests', 'style', 'learning', 'other'], days: 30 }, root).grant;
  const call = (name: string, args: Record<string, unknown>) => handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' });
  resetRateLimits();
  await call('search', { query: 'meeting' });
  await call('get_context', { max_tokens: 4000 });
  const shop = newAppKey();
  const ask = (min: number) => submitRequest(root, createRequest({ rpId: 'https://shop.example', rpName: 'Example Shop', secretKeyHex: shop.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min }], purpose: 'Financing' }), 'web');
  decide(root, ask(1000).id, 'allow');
  decide(root, ask(900000).id, 'allow');
  decide(root, ask(2000).id, 'deny');
  await call('request_proof', { request: createRequest({ rpId: 'https://bank.example', rpName: 'Example Bank', secretKeyHex: newAppKey().secretKeyHex, statements: [{ type: 'signin' }], purpose: 'Sign in' }) });
}, 120_000);
afterAll(() => { server.close(); });

const PAGES = ['/', '/me', '/import', '/profile', '/chest', '/share', '/vault', '/demo', '/tags', '/ask', '/wishlist', '/ledger', '/recall', '/guard', '/verify', '/market', '/tour'];
const BROWSER = { Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' };
/** What a person reads: the page without scripts, styles, comments and tags. */
const visible = (html: string) => html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const RULES: Array<[string, RegExp]> = [
  ['undefined, NaN or an object', /\bundefined\b|\bNaN\b|\[object Object\]/],
  ['a question as a code', /\b(atLeast|atMost|inSet|chest):[A-Za-z_ ]+:/],
  ['a machine time', /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/],
  // Server-rendered times say UTC; the page's script turns them into the viewer's own time.
  ['a time not marked UTC', /\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?(?! UTC)(?!:\d)/],
  ['raw JSON', /\{"[a-z_]+":/],
];

describe('every page reads in plain words', () => {
  for (const p of PAGES) {
    it(p, async () => {
      const r = await req('GET', p, undefined, BROWSER);
      expect(r.status).toBe(200);
      const t = visible(r.body);
      expect(t.length).toBeGreaterThan(500);
      const hits = RULES.flatMap(([name, re]) => { const m = re.exec(t); return m ? [`${name}: "${t.slice(Math.max(0, m.index - 50), m.index + 50)}"`] : []; });
      expect(hits).toEqual([]);
    });
  }
  it('the filled vault shows what it was filled with', async () => {
    const t = visible((await req('GET', '/verify', undefined, BROWSER)).body);
    expect(t).toContain('Bank balance is at least $1,000');
    expect(t).toContain('allowed; not true, so the app saw a refusal');
    expect(t).toContain('Passed on by Trip app');
  });
});
