// The connect kit: install formats decode to the right config, the Claude Desktop bundle carries no token,
// and its relay works end to end with the official MCP client over stdio, the way Claude Desktop runs it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connectKit, mcpbBundle, MCPB_PROXY_JS } from '../src/connect/kit.js';
import { readZip } from '../src/import/index.js';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { createGrant, revokeGrant } from '../src/connect/grants.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { sortAllLikePlacement } from './helpers/sort-like-placement.js';

const td = new TextDecoder();
const TOKEN = 'sbt_test_token_value';
const URL0 = 'http://127.0.0.1:3457/mcp';

describe('install formats', () => {
  const kit = connectKit({ mcpUrl: URL0, token: TOKEN, projectDir: '/p', home: '/h' });
  const by = (id: string) => kit.find(k => k.id === id)!;

  it('Claude Code gets one command with the address and the bearer header', () => {
    expect(by('claude-code').value).toBe(`claude mcp add --transport http --scope user shrugbit ${URL0} --header "Authorization: Bearer ${TOKEN}"`);
  });

  it('the Cursor link decodes to the documented config', () => {
    const u = new URL(by('cursor').value);
    expect(u.protocol).toBe('cursor:');
    expect(u.searchParams.get('name')).toBe('shrugbit');
    expect(JSON.parse(Buffer.from(u.searchParams.get('config')!, 'base64').toString('utf8'))).toEqual({ url: URL0, headers: { Authorization: `Bearer ${TOKEN}` } });
  });

  it('the VS Code link decodes to the documented config', () => {
    const v = by('vscode').value;
    expect(v.startsWith('vscode:mcp/install?')).toBe(true);
    expect(JSON.parse(decodeURIComponent(v.slice('vscode:mcp/install?'.length)))).toEqual({ name: 'shrugbit', type: 'http', url: URL0, headers: { Authorization: `Bearer ${TOKEN}` } });
  });
});

describe('the Claude Desktop extension', () => {
  const files = readZip(mcpbBundle(URL0));
  const manifest = JSON.parse(td.decode(files.find(f => f.path === 'manifest.json')!.data));

  it('has the fields the MCPB 0.3 format requires and asks for the token as a secret', () => {
    expect(manifest.manifest_version).toBe('0.3');
    for (const k of ['name', 'version', 'description']) expect(typeof manifest[k]).toBe('string');
    expect(manifest.author.name).toBeTruthy();
    expect(manifest.server.type).toBe('node');
    expect(manifest.server.entry_point).toBe('server/index.js');
    expect(manifest.server.mcp_config.command).toBe('node');
    expect(manifest.server.mcp_config.env.SHRUGBIT_TOKEN).toBe('${user_config.token}');
    expect(manifest.user_config.token.sensitive).toBe(true);
    expect(files.map(f => f.path).sort()).toEqual(['manifest.json', 'server/index.js']);
  });

  it('carries no token and no notes', () => {
    const all = files.map(f => td.decode(f.data)).join('\n');
    expect(all).not.toMatch(/sbt_[A-Za-z0-9]/);
  });
});

describe('the relay, driven by the official MCP client over stdio', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-kit-'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-relay-'));
  const relay = path.join(dir, 'index.js');
  let server: http.Server;
  let url = '';
  let token = '';
  let grantId = '';

  beforeAll(async () => {
    resetRateLimits();
    fs.writeFileSync(relay, MCPB_PROXY_JS);
    addItem({ kind: 'about', text: 'PLANTED-RELAY-SHARED: favorite editor is Helix.', share: 'personal' }, root);
    addItem({ kind: 'about', text: 'PLANTED-RELAY-PRIVATE: never leaves.', share: 'private' }, root);
    for (const f of listContext(root)) updateItem(f.id, { silo: 'style', siloBy: 'user' }, root);
    // The placement alone no longer shares a line; the sorter's filing of each line in the same area does, as it would.
    sortAllLikePlacement(root);
    const g = createGrant({ vendor: 'Claude Desktop', kinds: ['about'], shares: ['personal'] }, root);
    token = g.token; grantId = g.grant.id;
    const s = await startMcpHttp({ port: 0, root });
    server = s.server;
    url = `http://127.0.0.1:${s.port}/mcp`;
  });
  afterAll(() => { server?.close(); });

  const connect = async (env: Record<string, string>) => {
    const client = new Client({ name: 'kit-test', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [relay], env: { PATH: process.env.PATH ?? '', ...env } }));
    return client;
  };

  it('lists tools and returns only what the connection allows', async () => {
    const c = await connect({ SHRUGBIT_URL: url, SHRUGBIT_TOKEN: token });
    const tools = await c.listTools();
    expect(tools.tools.map(t => t.name)).toContain('get_context');
    const r = await c.callTool({ name: 'get_context', arguments: {} });
    const text = JSON.stringify(r);
    expect(text).toContain('PLANTED-RELAY-SHARED');
    expect(text).not.toContain('PLANTED-RELAY-PRIVATE');
    // Not even how much was held back, or why: counts by reason would tell the app you have private notes.
    expect(text).not.toMatch(/withheld|"total"|"private"\s*:/);
    await c.close();
  });

  it('says so plainly when the token is revoked, Shrugbit is down, or the address is unsafe', async () => {
    revokeGrant(grantId, root);
    await expect(connect({ SHRUGBIT_URL: url, SHRUGBIT_TOKEN: token })).rejects.toThrow(/refused this token/);
    await expect(connect({ SHRUGBIT_URL: 'http://127.0.0.1:9/mcp', SHRUGBIT_TOKEN: token })).rejects.toThrow(/not running/);
    await expect(connect({ SHRUGBIT_URL: 'http://evil.example/mcp', SHRUGBIT_TOKEN: token })).rejects.toThrow(/must be http:\/\/127\.0\.0\.1/);
    await expect(connect({ SHRUGBIT_URL: url, SHRUGBIT_TOKEN: '' })).rejects.toThrow(/No Shrugbit token/);
  });
});
