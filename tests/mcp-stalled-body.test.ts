// A connection changed while an app's request body is still arriving. The HTTP transport checks the key
// before it has the body, and a client may send the body as slowly as it likes; the request was then answered with the
// connection as it was when the key was checked. Each cell opens a request, sends only its headers, makes one change the
// person can make (revoke, Lock everything, a narrower scope, a closed area), then sends the body, and grades what came back
// against two planted facts: a family line (must never come back after the change) and a shopping line (must still come back
// after a narrowing that keeps shopping, so a refusal of everything cannot pass for the right answer).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { spawn } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { createGrant, pauseAllGrants, revokeGrant, updateGrantScope } from '../src/connect/grants.js';
import { closeAreas } from '../src/context/closed.js';
import { createMcpHttpServer, startMcpHttp } from '../src/connect/mcp-http.js';
import type { Silo } from '../src/context/silo.js';

const FAMILY = 'My daughter Maya is seven and goes to Lincoln School.';
const SHOPPING = 'I want a linen couch for the den.';
const SECRET = 'Maya';
const KEPT = 'couch';

const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

function vault(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-stalled-'));
  made.push(dir);
  const root = path.join(dir, 'vault');
  const lines: Array<[string, Silo, string]> = [[FAMILY, 'family', 'children'], [SHOPPING, 'shopping', 'wishlist']];
  for (const [t] of lines) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  for (const an of analyzeVault(root)) for (const s of an.spans) {
    const hit = lines.find(([t]) => t === s.text);
    if (hit) recordUser(root, an.file.id, s.key, { silo: hit[1], sub: hit[2] });
  }
  return root;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function post(port: number, token: string, msg: unknown): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(msg) });
  return res.text();
}

/**
 * Headers now, the body after `during` ran. `checked` resolves when the server has the request's headers: its handler checks the
 * key synchronously before its first wait (the body), so the change is made after the key was checked, however loaded the machine.
 * Returns the status line and the body of the answer.
 */
async function stalled(port: number, token: string, msg: unknown, during: () => void, checked: Promise<void>): Promise<{ status: string; body: string }> {
  const body = JSON.stringify(msg);
  const sock = net.connect(port, '127.0.0.1');
  let out = '';
  sock.on('data', d => { out += d; });
  const closed = new Promise<void>(r => { sock.on('close', () => r()); sock.on('error', () => r()); });
  await new Promise<void>(r => sock.once('connect', () => r()));
  sock.write(`POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n`);
  await checked;
  during();
  sock.write(body);
  await Promise.race([closed, sleep(60_000)]);
  sock.destroy();
  const [head, ...rest] = out.split('\r\n\r\n');
  let raw = rest.join('\r\n\r\n');
  // A chunked answer: the chunks' text, without their sizes.
  if (/transfer-encoding: chunked/i.test(head)) {
    let text = '';
    for (;;) { const nl = raw.indexOf('\r\n'); const n = parseInt(raw.slice(0, nl), 16); if (!(n > 0)) break; text += raw.slice(nl + 2, nl + 2 + n); raw = raw.slice(nl + 2 + n + 2); }
    raw = text;
  }
  return { status: head.split('\r\n')[0] ?? '', body: raw };
}

type Change = 'none' | 'revoke' | 'pause' | 'narrow' | 'close';
type Tool = 'get_context' | 'fetch' | 'resources/read' | 'get_offer' | 'search-empty';

async function cell(change: Change, tool: Tool) {
  const root = vault();
  const { grant, token } = createGrant({ vendor: 'Stalling app', kinds: ['note', 'about', 'preference', 'memory', 'value', 'skill'], shares: ['personal'], silos: ['family', 'shopping'] }, root);
  const { server, port } = await startMcpHttp({ port: 0, root });
  servers.push(server);
  // The family note's id for this connection, read before anything changes.
  const found = JSON.parse(await post(port, token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'Maya daughter' } } }));
  const familyId: string = found.result.structuredContent.results.find((r: { title: string }) => r.title.includes(SECRET))?.id;
  const msg = tool === 'resources/read' ? { jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'shrugbit://context' } }
    : { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool === 'search-empty' ? 'search' : tool, arguments: tool === 'fetch' ? { id: familyId } : tool === 'search-empty' ? { query: '' } : {} } };
  const during = () => {
    if (change === 'revoke') expect(revokeGrant(grant.id, root)).toBe(true);
    if (change === 'pause') expect(pauseAllGrants(root)).toBe(1);
    if (change === 'narrow') updateGrantScope(grant.id, { silos: ['shopping'] }, root);
    if (change === 'close') closeAreas(['family'], 'a test', root);
  };
  const checked = new Promise<void>(res => server.once('request', () => res()));
  const r = await stalled(port, token, msg, during, checked);
  return { ...r, familyId };
}

const TOOLS: Tool[] = ['get_context', 'fetch', 'resources/read', 'get_offer', 'search-empty'];
/** What each tool shows of the family line when it may: the line itself, or (get_offer) the area in its terms. */
const shows = (tool: Tool, body: string) => (tool === 'get_offer' ? /"silos":\[[^\]]*"family"/.test(body) : body.includes(SECRET));

describe('a request whose body arrives after the connection changed', () => {
  it.each(TOOLS)('control: with no change, a stalled %s still reads the family line (the cells below can see it)', async tool => {
    const r = await cell('none', tool);
    expect(r.familyId).toBeTruthy();
    expect(r.status).toContain('200');
    expect(shows(tool, r.body)).toBe(true);
  }, 120_000);

  for (const change of ['revoke', 'pause'] as const) {
    it.each(TOOLS)(`${change} during the stall: %s is refused and reads nothing`, async tool => {
      const r = await cell(change, tool);
      expect(shows(tool, r.body)).toBe(false);
      expect(r.body).not.toContain(KEPT);
      expect(r.body).toContain('paused, revoked or ended');
      expect(JSON.parse(r.body).result).toBeUndefined();
    }, 120_000);
  }

  for (const change of ['narrow', 'close'] as const) {
    it.each(TOOLS)(`${change === 'narrow' ? 'scope narrowed to shopping' : 'family area closed'} during the stall: %s follows the new scope`, async tool => {
      const r = await cell(change, tool);
      expect(r.status).toContain('200');
      expect(shows(tool, r.body)).toBe(false);
      // Answered, not refused: what is still allowed still comes back (fetch asked for the family note, so it finds nothing).
      if (tool === 'fetch') expect(r.body).toContain('Not found.');
      else if (tool === 'get_offer') expect(r.body).toMatch(/"silos":\[[^\]]*"shopping"/);
      else expect(r.body).toContain(KEPT);
    }, 120_000);
  }
});

describe('the MCP HTTP server cuts off a client that sends slowly', () => {
  it('headers within 10 s and the whole request within 20 s, checked every few seconds', () => {
    const s = createMcpHttpServer({ port: 0, root: vault() }) as http.Server & { connectionsCheckingInterval?: number };
    expect(s.headersTimeout).toBeGreaterThan(0);
    expect(s.headersTimeout).toBeLessThanOrEqual(10_000);
    expect(s.requestTimeout).toBeGreaterThanOrEqual(s.headersTimeout);
    expect(s.requestTimeout).toBeLessThanOrEqual(20_000);
  });
  it('a body that never arrives is answered 408 and the connection closed, well before Node\'s 300 s', async () => {
    const root = vault();
    const { token } = createGrant({ vendor: 'Stalling app', kinds: ['note'], shares: ['personal'], silos: ['shopping'] }, root);
    const { server, port } = await startMcpHttp({ port: 0, root });
    servers.push(server);
    const t0 = Date.now();
    const sock = net.connect(port, '127.0.0.1');
    let out = '';
    sock.on('data', d => { out += d; });
    const closed = new Promise<void>(r => { sock.on('close', () => r()); sock.on('error', () => r()); });
    await new Promise<void>(r => sock.once('connect', () => r()));
    sock.write(`POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{"jsonrpc"`);
    await Promise.race([closed, sleep(40_000)]);
    const took = Date.now() - t0;
    sock.destroy();
    expect(took).toBeLessThan(30_000);
    expect(out).toContain('408');
  }, 90_000);
});

describe('stdio checks the key on every message, and is not changed by the lookup', () => {
  it('reads before a revoke and is refused after it, in one running process', async () => {
    const root = vault();
    const { grant, token } = createGrant({ vendor: 'Desktop app', kinds: ['note', 'about', 'preference', 'memory', 'value', 'skill'], shares: ['personal'], silos: ['family', 'shopping'] }, root);
    const project = path.join(import.meta.dirname, '..');
    const child = spawn(process.execPath, ['--import', 'tsx', path.join(project, 'src', 'index.ts'), 'mcp'], { cwd: project, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SHRUGBIT_HOME: root, SHRUGBIT_TOKEN: token, SHRUGBIT_VAULT_KEY_FILE: '' } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    const reply = async (n: number) => { for (let i = 0; i < 300 && out.split('\n').filter(Boolean).length < n; i++) await sleep(100); return out.split('\n').filter(Boolean)[n - 1] ?? ''; };
    const call = (id: number) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_context', arguments: {} } })}\n`);
    try {
      call(1);
      const first = await reply(1);
      expect(first).toContain(SECRET);
      expect(first).toContain(KEPT);
      revokeGrant(grant.id, root);
      call(2);
      const second = await reply(2);
      expect(second).not.toContain(SECRET);
      expect(JSON.parse(second).error).toBeTruthy();
    } finally { child.kill(); }
  }, 120_000);
});
