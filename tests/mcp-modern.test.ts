// MCP 2026-07-28 (stateless: no initialize; every request names its version in params._meta and in headers) served
// next to the handshake versions on the same endpoint. Each case is a rule from the specification
// (modelcontextprotocol.io/specification/2026-07-28: basic, basic/transports/streamable-http, server/discover,
// basic/versioning), read on 2026-10-01. The handshake path must keep working exactly as before.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-mcp-modern-'));
let server: http.Server;
let base = '';
let token = '';
const V = '2026-07-28';
const META = { 'io.modelcontextprotocol/protocolVersion': V, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'conformance-test', version: '1.0.0' } };

beforeAll(async () => {
  resetRateLimits();
  addItem({ kind: 'about', text: 'MODERN-PLANTED-7781: favorite editor is Helix.', share: 'personal' }, root);
  for (const f of listContext(root)) updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
  token = createGrant({ vendor: 'Modern client', kinds: ['about'], shares: ['personal'] }, root).token;
  const s = await startMcpHttp({ port: 0, root });
  server = s.server;
  base = `http://127.0.0.1:${s.port}/mcp`;
});
afterAll(() => { server.close(); });

/** A request as a 2026-07-28 client sends it; `h` overrides or removes (undefined) headers. */
async function modern(method: string, params: Record<string, unknown> = {}, h: Record<string, string | undefined> = {}, id: number | string = 1) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': V, 'Mcp-Method': method,
  };
  const name = method === 'tools/call' ? params.name : method === 'resources/read' ? params.uri : undefined;
  if (typeof name === 'string') headers['Mcp-Name'] = name;
  for (const [k, v] of Object.entries(h)) { if (v === undefined) delete headers[k]; else headers[k] = v; }
  const body = { jsonrpc: '2.0', id, method, params: { ...params, _meta: params._meta ?? META } };
  const r = await fetch(base, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

async function legacy(body: unknown, h: Record<string, string> = {}) {
  const r = await fetch(base, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...h }, body: JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

describe('a 2026-07-28 client, first contact with no handshake', () => {
  it('server/discover names the versions, capabilities and server, and how long to cache it', async () => {
    const r = await modern('server/discover');
    expect(r.status).toBe(200);
    const res = r.body.result;
    expect(res.resultType).toBe('complete');
    expect(res.supportedVersions).toContain(V);
    expect(res.supportedVersions).toContain('2025-11-25');
    expect(res.capabilities.tools).toBeDefined();
    expect(res._meta['io.modelcontextprotocol/serverInfo'].name).toBe('shrugbit');
    expect(Number.isInteger(res.ttlMs) && res.ttlMs >= 0).toBe(true);
    expect(['public', 'private']).toContain(res.cacheScope);
  });

  it('tools/list answers directly, complete, cacheable only for this token, with the server named', async () => {
    const r = await modern('tools/list');
    expect(r.status).toBe(200);
    expect(r.body.result.resultType).toBe('complete');
    expect(r.body.result.tools.map((t: { name: string }) => t.name)).toContain('get_context');
    expect(r.body.result.cacheScope).toBe('private');
    expect(Number.isInteger(r.body.result.ttlMs)).toBe(true);
    expect(r.body.result._meta['io.modelcontextprotocol/serverInfo'].name).toBe('shrugbit');
  });

  it('tools/call returns the planted shared fact', async () => {
    const r = await modern('tools/call', { name: 'get_context', arguments: {} });
    expect(r.status).toBe(200);
    expect(r.body.result.resultType).toBe('complete');
    expect(JSON.stringify(r.body.result.content)).toContain('MODERN-PLANTED-7781');
  });

  it('a header value the client had to encode (=?base64?...?=) is decoded before it is compared', async () => {
    const enc = `=?base64?${Buffer.from('get_context').toString('base64')}?=`;
    const r = await modern('tools/call', { name: 'get_context', arguments: {} }, { 'Mcp-Name': enc });
    expect(r.status).toBe(200);
  });
});

describe('what a 2026-07-28 request is refused for, with the error the specification names', () => {
  it('no MCP-Protocol-Version header: 400, header mismatch (-32020)', async () => {
    const r = await modern('tools/list', {}, { 'MCP-Protocol-Version': undefined });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe(-32020);
  });
  it('the header names another version than _meta: 400, -32020', async () => {
    const r = await modern('tools/list', {}, { 'MCP-Protocol-Version': '2025-11-25' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe(-32020);
  });
  it('Mcp-Method missing or not the body method: 400, -32020', async () => {
    expect((await modern('tools/list', {}, { 'Mcp-Method': undefined })).body.error.code).toBe(-32020);
    const r = await modern('tools/list', {}, { 'Mcp-Method': 'tools/call' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe(-32020);
  });
  it('Mcp-Name missing or not the tool called: 400, -32020', async () => {
    expect((await modern('tools/call', { name: 'get_context', arguments: {} }, { 'Mcp-Name': undefined })).status).toBe(400);
    const r = await modern('tools/call', { name: 'get_context', arguments: {} }, { 'Mcp-Name': 'search' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe(-32020);
  });
  it('a version this server does not speak: 400, -32022, with the versions it does', async () => {
    const meta = { ...META, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' };
    const r = await modern('tools/list', { _meta: meta }, { 'MCP-Protocol-Version': '2099-01-01' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe(-32022);
    expect(r.body.error.data.supported).toContain(V);
    expect(r.body.error.data.requested).toBe('2099-01-01');
  });
  it('_meta without the required client capabilities: 400, invalid params (-32602)', async () => {
    const { ['io.modelcontextprotocol/clientCapabilities']: _drop, ...meta } = META;
    const r = await modern('tools/list', { _meta: meta });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe(-32602);
  });
  it('a 2026-07-28 header with no _meta at all: 400, -32602', async () => {
    const r = await legacy({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { 'MCP-Protocol-Version': V, 'Mcp-Method': 'tools/list' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe(-32602);
  });
  it('a method it does not have, including ping (removed in this version): 404, -32601', async () => {
    for (const m of ['prompts/list', 'ping', 'logging/setLevel']) {
      const r = await modern(m);
      expect(r.status, m).toBe(404);
      expect(r.body.error.code, m).toBe(-32601);
    }
  });
  it('a missing resource: invalid params (-32602), never -32002', async () => {
    const r = await modern('resources/read', { uri: 'shrugbit://file/does-not-exist' });
    expect(r.body.error.code).toBe(-32602);
  });
  it('every refusal carries a JSON-RPC error body (a bare 4xx would make a two-version client fall back)', async () => {
    const r = await modern('tools/list', {}, { 'MCP-Protocol-Version': undefined });
    expect(r.body.jsonrpc).toBe('2.0');
  });
});

describe('the handshake versions, unchanged on the same endpoint', () => {
  it('initialize without a version header (how the v1 SDK client starts), then tools/list with 2025-11-25', async () => {
    const init = await legacy({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'old', version: '1' } } });
    expect(init.status).toBe(200);
    expect(init.body.result.protocolVersion).toBe('2025-11-25');
    expect((await legacy({ jsonrpc: '2.0', method: 'notifications/initialized' }, { 'MCP-Protocol-Version': '2025-11-25' })).status).toBe(202);
    const list = await legacy({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'MCP-Protocol-Version': '2025-11-25' });
    expect(list.status).toBe(200);
    expect(list.body.result.resultType).toBeUndefined();
    expect(list.body.result.tools.length).toBeGreaterThan(0);
    expect((await legacy({ jsonrpc: '2.0', id: 3, method: 'ping' }, { 'MCP-Protocol-Version': '2025-11-25' })).body.result).toEqual({});
  });
  it('an unknown handshake version header: 400 with a JSON-RPC error body', async () => {
    const r = await legacy({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { 'MCP-Protocol-Version': '1999-01-01' });
    expect(r.status).toBe(400);
    expect(r.body.jsonrpc).toBe('2.0');
  });
});
