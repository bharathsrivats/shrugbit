import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { listContext } from '../src/context/vault.js';
import { loadGrants, grantActive } from '../src/connect/grants.js';
import { readAccess } from '../src/connect/ledger.js';
import { TOUR_APP } from '../src/tour.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-tour-'));
fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n'); // the demo and the tour run in a practice vault (2026-10-11)
let port = 0;
let ui: http.Server;
let mcp: http.Server;

async function freePort(): Promise<number> {
  return new Promise(resolve => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}
async function post(p: string, body: unknown = {}) {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() as any };
}

beforeAll(async () => {
  port = await freePort();
  const mcpPort = await freePort();
  ui = createUiServer({ port, mcpPort, root });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  mcp = (await startMcpHttp({ port: mcpPort, root })).server;
});
afterAll(() => { ui.close(); mcp.close(); });

describe('the five-click tour, through the real endpoints', () => {
  it('page renders with step 1 active and later steps locked', async () => {
    const html = await (await fetch(`http://127.0.0.1:${port}/tour`)).text();
    expect(html).toContain('Try Shrugbit in five clicks');
    expect(html).toContain('data-step="1" data-state="active"');
    expect(html).toContain('data-step="2" data-state="locked"');
    const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)![1];
    expect(() => new Function(script)).not.toThrow();
  });

  it('step 1 writes a personal note file; the same text twice does not duplicate', async () => {
    const a = await post('/api/tour/add', { step: 'fact', text: 'I prefer short answers with numbers.' });
    expect(a.status).toBe(200);
    expect(a.json.share).toBe('personal');
    expect(a.json.content).toContain('source: tour');
    const b = await post('/api/tour/add', { step: 'fact', text: 'I prefer short answers with numbers.' });
    expect(b.json.id).toBe(a.json.id);
    expect((await post('/api/tour/add', { step: 'fact', text: '   ' })).status).toBe(400);
  });

  it('step 2 writes a private note', async () => {
    const r = await post('/api/tour/add', { step: 'private', text: 'TOUR-PRIVATE-4242 my blood type is O negative.' });
    expect(r.json.share).toBe('private');
  });

  it('step 3 shows the shareable file without the private note', async () => {
    const r = await post('/api/tour/preview');
    expect(r.json.markdown).toContain('I prefer short answers with numbers.');
    expect(r.json.markdown).not.toContain('TOUR-PRIVATE-4242');
    expect(r.json.privateAbsent).toBe(true);
    expect(r.json.privateLeftOut).toBe(1);
    expect([r.json.chosenPrivate, r.json.unreviewed]).toEqual([1, 0]);
  });

  it('step 4 connects an app that reads over the real MCP endpoint and is logged; nothing is paid', async () => {
    const r = await post('/api/tour/connect');
    expect(r.status).toBe(200);
    expect(r.json.notesRead).toBe(1);
    expect(r.json.privateLeaked).toBe(false);
    expect(r.json.received).not.toContain('TOUR-PRIVATE-4242');
    expect(JSON.stringify(r.json)).not.toMatch(/Cents|earned|paid/);
    expect(fs.existsSync(path.join(root, 'ledger.jsonl'))).toBe(false);
    expect(readAccess(root).some(a => a.vendor === TOUR_APP && a.action === 'get_context' && a.surface === 'mcp-http')).toBe(true);
  });

  it('step 4b cuts the app off and its next read is refused with 401', async () => {
    const r = await post('/api/tour/revoke');
    expect(r.json).toEqual({ refused: true, status: 401 });
    expect(loadGrants(root).some(g => g.vendor === TOUR_APP && grantActive(g))).toBe(false);
  });

  it('step 5 proves the budget privately; the shop sees a first match once, and the shop\'s own page is where a buyer would pay', async () => {
    const first = await post('/api/tour/prove');
    expect(first.json.verified).toBe(true);
    expect(first.json.firstMatch).toBe(true);
    expect(first.json.shopUrl).toMatch(/^https:\/\//);
    expect(JSON.stringify(first.json.learned)).not.toContain(String(first.json.yourBudget));
    expect(JSON.stringify(first.json)).not.toMatch(/Cents|paid|fee/);
    const again = await post('/api/tour/prove');
    expect(again.json.verified).toBe(true);
    expect(again.json.firstMatch).toBe(false);
  });

  it('summary counts notes, private notes, proofs and live connections', async () => {
    const r = await post('/api/tour/summary');
    expect(r.json).toEqual({ notes: 2, privateNotes: 1, proofs: 1, activeConnections: 0 });
  });

  it('start over moves tour notes to the trash and leaves no live tour connection', async () => {
    await post('/api/tour/connect');
    const r = await post('/api/tour/reset');
    expect(r.json.removed).toBe(2);
    expect(listContext(root).filter(f => f.source === 'tour')).toHaveLength(0);
    expect(loadGrants(root).some(g => g.vendor === TOUR_APP && grantActive(g))).toBe(false);
    expect(fs.readdirSync(path.join(root, 'trash')).length).toBeGreaterThanOrEqual(2);
    // The pretend shop forgets the earlier match, so a second run is a first match again.
    expect((await post('/api/tour/prove')).json.firstMatch).toBe(true);
  });

  it('tour writes are refused from a foreign origin', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/api/tour/add`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: JSON.stringify({ step: 'fact', text: 'x' }) });
    expect(r.status).toBe(403);
  });
});
