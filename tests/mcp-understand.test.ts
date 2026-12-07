import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { addItem } from '../src/context/vault.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { publicId } from '../src/connect/mcp.js';
import { listContext } from '../src/context/vault.js';
import { readAccess } from '../src/connect/ledger.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { buildIndex } from '../src/understand/indexer.js';
import { sweep } from '../src/sentinel/sweep.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { strictOff } from './helpers/strict-off.js';

const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-mcpu-')));
setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
let fake: FakeOllama;
let server: http.Server;
let base = '';
let appG: Grant;
const tokens: Record<string, string> = {};
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;

async function client(token: string) {
  const c = new Client({ name: 'shrugbit-test', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(base), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}

beforeAll(async () => {
  resetRateLimits();
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  addItem({ kind: 'about', text: 'PLANTED-SHARED-8181 favorite editor is Helix', share: 'personal' }, root);
  addItem({ kind: 'about', text: 'PLANTED-PRIVATE-9191 blood type is O negative', share: 'private' }, root);
  addItem({ kind: 'memory', text: 'PLANTED-SCOPE-3131 learned Rust ownership rules', share: 'personal' }, root);
  // These tests are about what each connection sees, given the language model's labels; the embedding sorter has its own tests.
  await sweep(root, { ep: { url: fake.url, local: true, remoteAllowed: false }, embed: false, batch: 8 });
  await buildIndex(root, { ep: { url: fake.url, local: true, remoteAllowed: false } });
  const appGrant = createGrant({ vendor: 'Answers app', kinds: ['about'], shares: ['personal'], allowAnswers: true }, root);
  tokens.app = appGrant.token;
  appG = appGrant.grant;
  tokens.old = createGrant({ vendor: 'Old app', kinds: ['about'], shares: ['personal'] }, root).token;
  // Simulate a grant created before answers existed: the field is absent.
  const file = path.join(root, 'grants.json');
  const gs = loadGrants(root).map(g => (g.vendor === 'Old app' ? (({ allowAnswers: _a, ...rest }) => rest)(g) : g));
  fs.writeFileSync(file, JSON.stringify(gs));
  const s = await startMcpHttp({ port: 0, root });
  server = s.server;
  base = `http://127.0.0.1:${s.port}/mcp`;
});

afterAll(async () => {
  server?.close();
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
});

describe('answers, not data', () => {
  it('an app gets a grounded answer and source titles, not the notes', async () => {
    const c = await client(tokens.app);
    const r = await c.callTool({ name: 'ask', arguments: { question: 'Which editor is the favorite?' } }) as any;
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent.answer).toContain('Helix');
    expect(r.structuredContent.sources.map((s: { title: string }) => s.title).join(' ')).toContain('PLANTED-SHARED-8181');
    await c.close();
  });
  it('private and out-of-scope notes never reach the answer or the model prompt', async () => {
    fake.received.length = 0;
    const c = await client(tokens.app);
    const a = await c.callTool({ name: 'ask', arguments: { question: 'What is the blood type?' } }) as any;
    const b = await c.callTool({ name: 'ask', arguments: { question: 'What did they learn about Rust ownership?' } }) as any;
    expect(a.structuredContent.notFound).toBe(true);
    expect(b.structuredContent.notFound).toBe(true);
    const seen = fake.received.join('\n');
    expect(seen).not.toContain('PLANTED-PRIVATE-9191');
    expect(seen).not.toContain('PLANTED-SCOPE-3131');
    await c.close();
  });
  it('meaning search stays inside the scope', async () => {
    const c = await client(tokens.app);
    const r = await c.callTool({ name: 'search', arguments: { query: 'blood type editor Rust' } }) as any;
    const ids = r.structuredContent.results.map((x: { id: string }) => x.id);
    const byId = (needle: string) => listContext(root).filter(f => f.id.includes(needle)).map(f => publicId(appG, f.id, root));
    expect(ids).toEqual(expect.arrayContaining(byId('planted-shared-8181')));
    for (const x of [...byId('private'), ...byId('scope')]) expect(ids).not.toContain(x);
    await c.close();
  });
  it('answers are logged like any read, and nothing is billed', () => {
    const asks = readAccess(root, 1000).filter(e => e.action === 'ask' && e.outcome === 'ok');
    expect(asks.length).toBeGreaterThanOrEqual(3);
    expect(fs.existsSync(path.join(root, 'ledger.jsonl'))).toBe(false);
  });
  it('a slow model server never stalls search: it falls back to keywords within the deadline', async () => {
    fake.delay.embed = 8000;
    const c = await client(tokens.app);
    const t0 = performance.now();
    const r = await c.callTool({ name: 'search', arguments: { query: 'editor' } }) as any;
    const ms = performance.now() - t0;
    fake.delay.embed = 0;
    expect(ms).toBeLessThan(5000);
    expect(r.structuredContent.results.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining(listContext(root).filter(f => f.id.includes('planted-shared-8181')).map(f => publicId(appG, f.id, root))));
    await c.close();
  }, 15_000);
  it('a connection created before answers existed does not get the ask tool', async () => {
    const c = await client(tokens.old);
    const names = (await c.listTools()).tools.map(t => t.name);
    expect(names).not.toContain('ask');
    await expect(c.callTool({ name: 'ask', arguments: { question: 'x' } })).rejects.toThrow(/Unknown tool/);
    await c.close();
  });
  it('model server down: the app gets an honest error, not a guess', async () => {
    const saved = process.env.SHRUGBIT_OLLAMA_URL;
    process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9';
    const c = await client(tokens.app);
    const r = await c.callTool({ name: 'ask', arguments: { question: 'Which editor?' } }) as any;
    expect(r.isError).toBe(true);
    // The app gets a plain retry message (no details of the person's machine); the reason is in the person's own ledger.
    expect(r.content[0].text).toBe('Could not answer right now. Try again in a few minutes.');
    expect(r.structuredContent).toEqual({ error: 'unavailable', retry_after_s: 120 });
    expect(readAccess(root)[0].detail).toContain('Local AI is not available');
    await c.close();
    process.env.SHRUGBIT_OLLAMA_URL = saved;
  });
});
