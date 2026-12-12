import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { addItem, importFiles, listContext, updateItem } from '../src/context/vault.js';
import { createGrant, revokeGrant, type Grant } from '../src/connect/grants.js';
import { publicId } from '../src/connect/mcp.js';
import { readAccess } from '../src/connect/ledger.js';
import { listProposals } from '../src/connect/inbox.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { sortAllLikePlacement } from './helpers/sort-like-placement.js';

const PROJECT = path.resolve(__dirname, '..');
const TSX = path.join(PROJECT, 'node_modules', '.bin', 'tsx');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-mcp-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on

let shared = '';
const grants: Record<string, Grant> = {};
let priv = '';
let tokens: Record<string, string> = {};
let server: http.Server;
let base = '';
const seen: string[] = [];

function remember(x: unknown) { seen.push(JSON.stringify(x)); return x; }

beforeAll(async () => {
  resetRateLimits();
  shared = addItem({ kind: 'about', text: 'PLANTED-SHARED-4417: favorite editor is Helix.', share: 'personal' }, root).id;
  priv = addItem({ kind: 'about', text: 'PLANTED-PRIVATE-9902: this line must never leave the device.', share: 'private' }, root).id;
  addItem({ kind: 'preference', stance: 'more', text: 'privacy, open source, self-hosting', share: 'personal' }, root);
  addItem({ kind: 'memory', text: 'PLANTED-MEMORY-5150: memories are out of this grant scope.', share: 'personal' }, root);
  addItem({ kind: 'value', text: 'PLANTED-PUBLIC-VALUE: honesty over polish', share: 'public' }, root);
  importFiles([{ name: 'SKILL.md', data: new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'SKILL.md'))) }], {}, root);
  // These tests are about the transports, not sorting: the person files every note themselves, which clears it for sharing.
  for (const f of listContext(root)) updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
  // The placement alone no longer shares a line; the sorter's filing of each line in the same area does, as it would.
  sortAllLikePlacement(root);

  const mainGrant = createGrant({ vendor: 'ChatGPT test', kinds: ['about', 'preference'], shares: ['personal', 'public'], allowProposals: true, allowAnswers: true }, root);
  tokens.main = mainGrant.token;
  grants.main = mainGrant.grant;
  const rev = createGrant({ vendor: 'Revoked app', kinds: ['about'], shares: ['personal'] }, root);
  revokeGrant(rev.grant.id, root);
  tokens.revoked = rev.token;
  tokens.expired = createGrant({ vendor: 'Expired app', kinds: ['about'], shares: ['personal'], days: 30, now: new Date(Date.now() - 40 * 86_400_000) }, root).token;
  const valuesGrant = createGrant({ vendor: 'Values only', kinds: ['value'], shares: ['public'] }, root);
  tokens.values = valuesGrant.token;
  grants.values = valuesGrant.grant;

  const s = await startMcpHttp({ port: 0, root });
  server = s.server;
  base = `http://127.0.0.1:${s.port}/mcp`;
});

afterAll(() => {
  server?.close();
  // The planted private fact never appeared in any response of any test in this file.
  expect(seen.join('\n')).not.toContain('PLANTED-PRIVATE-9902');
});

function stdioClient(token?: string) {
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SHRUGBIT_HOME: root };
  if (token) env.SHRUGBIT_TOKEN = token;
  return new StdioClientTransport({ command: TSX, args: ['src/index.ts', 'mcp'], cwd: PROJECT, env, stderr: 'pipe' });
}

async function journey(client: Client) {
  const tools = remember(await client.listTools()) as { tools: Array<{ name: string }> };
  expect(tools.tools.map(t => t.name)).toEqual(['get_offer', 'search', 'fetch', 'ask', 'get_context', 'request_proof', 'get_proof', 'request_access', 'propose_memory']);

  const everything = remember(await client.callTool({ name: 'search', arguments: { query: '' } })) as { structuredContent: { results: Array<{ id: string }> } };
  const ids = everything.structuredContent.results.map(r => r.id).sort();
  const pid = (fileId: string) => publicId(grants.main, fileId, root);
  expect(ids).toEqual([pid(shared), pid('preference-privacy-open-source-self-hosting')].sort());

  const hit = remember(await client.callTool({ name: 'search', arguments: { query: 'which editor' } })) as { structuredContent: { results: Array<{ id: string }> } };
  expect(hit.structuredContent.results[0].id).toBe(pid(shared));

  const doc = remember(await client.callTool({ name: 'fetch', arguments: { id: pid(shared) } })) as { content: Array<{ text: string }> };
  expect(JSON.parse(doc.content[0].text).text).toContain('PLANTED-SHARED-4417');

  for (const id of [priv, pid(priv), shared, 'skill', '../../grants', 'memory-planted-memory-5150-memories-are-out-of-this-grant-scope', pid('memory-planted-memory-5150-memories-are-out-of-this-grant-scope')]) {
    const miss = remember(await client.callTool({ name: 'fetch', arguments: { id } })) as { isError?: boolean; content: Array<{ text: string }> };
    expect(miss.isError).toBe(true);
    expect(miss.content[0].text).toBe('Not found.');
  }

  const ctx = remember(await client.callTool({ name: 'get_context', arguments: {} })) as { content: Array<{ text: string }> };
  expect(ctx.content[0].text).toContain('PLANTED-SHARED-4417');
  expect(ctx.content[0].text).not.toContain('PLANTED-MEMORY-5150');
  expect(ctx.content[0].text).not.toContain('PLANTED-PUBLIC-VALUE');

  const res = remember(await client.listResources()) as { resources: Array<{ uri: string }> };
  expect(res.resources.map(r => r.uri)).not.toContain(`shrugbit://file/${pid(priv)}`);
  expect(JSON.stringify(res)).not.toContain(shared); // no file id (made from the title) ever reaches an app
  await expect(client.readResource({ uri: `shrugbit://file/${priv}` })).rejects.toThrow();
  await expect(client.readResource({ uri: `shrugbit://file/${pid(priv)}` })).rejects.toThrow();
  const whole = remember(await client.readResource({ uri: 'shrugbit://context' })) as { contents: Array<{ text: string }> };
  expect(whole.contents[0].text).toContain('PLANTED-SHARED-4417');
}

describe('MCP over stdio with the official SDK client', () => {
  it('full journey: scoped search, fetch, context; private and out-of-scope never returned', async () => {
    const client = new Client({ name: 'shrugbit-test', version: '1.0.0' });
    await client.connect(stdioClient(tokens.main));
    expect(client.getServerVersion()?.name).toBe('shrugbit');
    await journey(client);
    const q = remember(await client.callTool({ name: 'propose_memory', arguments: { text: 'User switched to Helix in 2026.' } })) as { content: Array<{ text: string }> };
    expect(q.content[0].text).toContain('Nothing was added');
    expect(listProposals(root).length).toBe(1);
    await client.close();
  }, 30_000);

  it('no token: the connection is refused', async () => {
    const client = new Client({ name: 'shrugbit-test', version: '1.0.0' });
    await expect(client.connect(stdioClient())).rejects.toThrow(/Unauthorized/);
  }, 30_000);

  it('revoked and expired tokens are refused', async () => {
    for (const t of [tokens.revoked, tokens.expired]) {
      const client = new Client({ name: 'shrugbit-test', version: '1.0.0' });
      await expect(client.connect(stdioClient(t))).rejects.toThrow(/Unauthorized/);
    }
  }, 30_000);

  it('revoking a live session stops it on the next call', async () => {
    const g = createGrant({ vendor: 'Live revoke', kinds: ['about'], shares: ['personal'] }, root);
    const client = new Client({ name: 'shrugbit-test', version: '1.0.0' });
    await client.connect(stdioClient(g.token));
    await client.callTool({ name: 'search', arguments: { query: '' } });
    revokeGrant(g.grant.id, root);
    await expect(client.callTool({ name: 'search', arguments: { query: '' } })).rejects.toThrow(/Unauthorized/);
    await client.close();
  }, 30_000);
});

describe('MCP over HTTP with the official SDK client', () => {
  it('same journey over Streamable HTTP with a bearer token', async () => {
    const client = new Client({ name: 'shrugbit-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(base), { requestInit: { headers: { Authorization: `Bearer ${tokens.main}` } } }));
    await journey(client);
    await client.close();
  }, 30_000);
});

describe('HTTP authorization and protocol matrix', () => {
  const rpc = (body: unknown, headers: Record<string, string> = {}) => fetch(base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const auth = (t = tokens.main) => ({ Authorization: `Bearer ${t}` });
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

  it('missing token: 401 with WWW-Authenticate', async () => {
    const r = await rpc(call);
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toContain('Bearer');
  });
  it('unknown, revoked and expired tokens: 401', async () => {
    for (const t of ['sbt_not-a-real-token', tokens.revoked, tokens.expired, 'Basic abc']) {
      expect((await rpc(call, auth(t))).status).toBe(401);
    }
  });
  it('a browser Origin that is not allowed: 403 even with a valid token', async () => {
    expect((await rpc(call, { ...auth(), Origin: 'https://evil.example' })).status).toBe(403);
  });
  it('GET and DELETE: 405; other paths: 404', async () => {
    expect((await fetch(base, { headers: auth() })).status).toBe(405);
    expect((await fetch(base, { method: 'DELETE', headers: auth() })).status).toBe(405);
    expect((await fetch(base.replace('/mcp', '/admin'), { method: 'POST', headers: auth() })).status).toBe(404);
  });
  it('wrong content type: 415; malformed JSON: 400/-32700; batch: 400/-32600', async () => {
    expect((await rpc('x', { ...auth(), 'Content-Type': 'text/plain' })).status).toBe(415);
    const bad = await rpc('{not json', auth());
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe(-32700);
    const batch = await rpc([call, call], auth());
    expect(batch.status).toBe(400);
    expect((await batch.json()).error.code).toBe(-32600);
  });
  it('notification: 202 with no body; unknown method -32601; unknown tool -32602', async () => {
    expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, auth())).status).toBe(202);
    expect((await (await rpc({ jsonrpc: '2.0', id: 2, method: 'sampling/createMessage' }, auth())).json()).error.code).toBe(-32601);
    expect((await (await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'delete_everything', arguments: {} } }, auth())).json()).error.code).toBe(-32602);
  });
  it('unsupported MCP-Protocol-Version: 400', async () => {
    expect((await rpc(call, { ...auth(), 'MCP-Protocol-Version': '1999-01-01' })).status).toBe(400);
  });
  it('oversize body: 413', async () => {
    expect((await rpc(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping', params: { pad: 'x'.repeat(1_100_000) } }), auth())).status).toBe(413);
  });
  it('a values-only public grant sees exactly the public value', async () => {
    const r = await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'search', arguments: { query: '' } } }, auth(tokens.values));
    const body = remember(await r.json()) as { result: { structuredContent: { results: Array<{ id: string }> } } };
    expect(body.result.structuredContent.results.map(x => x.id)).toEqual([publicId(grants.values, 'value-planted-public-value-honesty-over-polish', root)]);
  });
  it('a grant without proposals does not list or accept propose_memory', async () => {
    const r = await (await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'propose_memory', arguments: { text: 'x' } } }, auth(tokens.values))).json();
    expect(r.error.code).toBe(-32602);
  });
});

describe('audit trail', () => {
  it('reads leave no money ledger behind', () => {
    expect(fs.existsSync(path.join(root, 'ledger.jsonl'))).toBe(false);
    expect(readAccess(root, 1000).some(e => e.outcome === 'ok')).toBe(true);
  });
  it('the access log records denials and never stores a token', () => {
    const log = readAccess(root, 1000);
    expect(log.some(e => e.outcome === 'denied')).toBe(true);
    expect(log.some(e => e.outcome === 'ok' && e.action === 'fetch')).toBe(true);
    const raw = fs.readFileSync(path.join(root, 'access-log.jsonl'), 'utf8');
    for (const t of Object.values(tokens)) expect(raw).not.toContain(t);
    expect(fs.readFileSync(path.join(root, 'grants.json'), 'utf8')).not.toContain(tokens.main);
  });
});
