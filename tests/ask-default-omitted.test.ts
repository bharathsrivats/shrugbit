// POS-3 follow-up (2026-11-21). Two defects, one test file.
// 1. Asking (the ask tool) is off unless it is turned on in so many words. The library said so, the tests said so, but the page's
//    create call (/api/grants/create) turned it ON for a reading app whenever the caller left the field out. Omitted must mean off
//    on every path that makes a connection, and anything other than a true turns nothing on.
// 2. An answers-only app that asks on a vault with no answer model was told to "use get_context or search", tools its connection
//    does not have. The message now matches what each kind of connection can do.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { createUiServer } from '../src/server.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { PRESETS, presetInput } from '../src/connect/presets.js';
import { LANE_IDS, laneInput, softLanesInput } from '../src/connect/lanes.js';
import { DEMO_APPS } from '../src/demo/apps.js';
import { addItem } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const REPO = path.resolve(__dirname, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-omitted-'));
setOnDeviceAnswers(true, root); // these tests are about what a connection is made with; the ask tool itself is offered only while the setting is on
let port = 0;
let ORIGIN = '';
let server: http.Server;
let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;

const freePort = (): Promise<number> => new Promise(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
async function post(p: string, body: unknown) {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() as any };
}
const rpc = (g: Grant, method: string, params: Record<string, unknown> = {}) => {
  resetRateLimits();
  return handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: any }>;
};
const toolNames = async (g: Grant) => (await rpc(g, 'tools/list')).result.tools.map((t: { name: string }) => t.name) as string[];

beforeAll(async () => {
  // Only the embedder, no language model: an ask gets the "answers are not available" message (the second defect).
  fake = await startFakeOllama(['embeddinggemma:300m-qat-q8_0']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  addItem({ kind: 'preference', text: 'Keep answers short, conclusion first.', share: 'personal' }, root);
  port = await freePort();
  ORIGIN = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(async () => {
  server.close();
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
});

const base = { kinds: [...KINDS], shares: ['personal'], silos: ['work'], days: 30 };

describe('1. the create call: asking is off unless it says true', () => {
  it('a reading app made with the field left out cannot ask', async () => {
    const r = await post('/api/grants/create', { vendor: 'Left out', ...base });
    expect(r.status).toBe(200);
    expect(r.json.grant.allowAnswers).toBe(false);
    expect(await toolNames(r.json.grant)).not.toContain('ask');
    expect(await toolNames(r.json.grant)).toContain('search');
  });
  it('every value that is not a true turns nothing on (false, null, text, numbers, objects)', async () => {
    for (const v of [false, null, 'true', 'yes', 1, 0, {}, [], [true]]) {
      const r = await post('/api/grants/create', { vendor: `Not true ${JSON.stringify(v)}`, ...base, allowAnswers: v });
      expect(r.status, JSON.stringify(v)).toBe(200);
      expect(r.json.grant.allowAnswers, JSON.stringify(v)).toBe(false);
      expect(await toolNames(r.json.grant), JSON.stringify(v)).not.toContain('ask');
    }
  });
  it('a caller that says true still gets asking (behaviour kept for callers that set it)', async () => {
    const r = await post('/api/grants/create', { vendor: 'Says true', ...base, allowAnswers: true });
    expect(r.json.grant.allowAnswers).toBe(true);
    expect(await toolNames(r.json.grant)).toContain('ask');
  });
  it('an answers-only app asks only when the field says true (2026-11-22: it used to ask whether or not the field was there)', async () => {
    for (const extra of [{}, { allowAnswers: false }, { allowAnswers: true }]) {
      const r = await post('/api/grants/create', { vendor: `Panel ${JSON.stringify(extra)}`, ...base, mode: 'answers', ...extra });
      const says = (extra as { allowAnswers?: boolean }).allowAnswers === true;
      expect(r.json.grant.allowAnswers, JSON.stringify(extra)).toBe(says);
      const names = await toolNames(r.json.grant);
      expect(names.includes('ask'), JSON.stringify(extra)).toBe(says);
      expect(names).not.toContain('search');
      expect(names).not.toContain('get_context');
    }
  });
  it('the Share page and the presets still send their own choice: none asks (the research preset used to)', async () => {
    const out: Record<string, boolean> = {};
    for (const p of PRESETS) {
      const i = presetInput(p.id, 'x');
      const r = await post('/api/grants/create', { vendor: `Preset ${p.id}`, kinds: i.kinds, shares: i.shares, silos: i.silos, mode: i.mode, allowSlice: i.allowSlice, allowAnswers: i.allowAnswers, allowProposals: i.allowProposals, days: i.days, preset: p.id });
      out[p.id] = r.json.grant.allowAnswers;
    }
    expect(out).toEqual({ assistant: false, coding: false, memory: false, shopping: false, research: false });
  });
});

describe('1b. every other way a connection is made: left out means off', () => {
  it('the library (createGrant), the command line input, the demo apps and the lanes', () => {
    expect(createGrant({ vendor: 'Lib', kinds: [...KINDS], shares: ['personal'], silos: ['work'] }, root).grant.allowAnswers).toBe(false);
    // Demo apps get off, but the answers-only Health Coach asks for answers itself (the demo route turns the setting on in the practice vault).
    const demo = Object.fromEntries(DEMO_APPS.map(a => [a.name, createGrant(a.input(`${a.name} omitted-check`), root).grant.allowAnswers]));
    expect(demo).toEqual({ 'Claude Code (demo)': false, 'ShopBot (demo)': false, 'Health Coach (demo)': true, 'Sneaky Plugin (demo)': false });
    for (const id of LANE_IDS) expect(createGrant(laneInput(id, 'Muse'), root).grant.allowAnswers, id).toBe(false);
    expect(createGrant(softLanesInput(['shopping', 'work'], 'Muse'), root).grant.allowAnswers).toBe(false);
  });
  it('"shrugbit grant add" (the real command, a fresh vault) makes a connection that cannot ask', () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-cli-'));
    const r = spawnSync(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'grant', 'add', '--vendor', 'CLI app'], { cwd: REPO, env: { ...process.env, HOME: vault, SHRUGBIT_HOME: vault }, encoding: 'utf8', timeout: 90_000 });
    expect(r.status, r.stderr).toBe(0);
    const g = loadGrants(vault).find(x => x.vendor === 'CLI app')!;
    expect(g).toBeTruthy();
    expect(g.allowAnswers).toBe(false);
  }, 120_000);
});

describe('2. the message when no answer model is installed says only what the connection can do', () => {
  const ask = async (g: Grant) => (await rpc(g, 'tools/call', { name: 'ask', arguments: { question: 'How should answers be formatted?' } })).result;
  it('an answers-only app is not sent to tools it does not have', async () => {
    const g = createGrant({ vendor: 'Answers only', ...base, shares: ['personal'], mode: 'answers', allowAnswers: true }, root).grant;
    expect(await toolNames(g)).not.toContain('search');
    expect(await toolNames(g)).not.toContain('get_context');
    const r = await ask(g);
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toEqual({ error: 'not_supported' });
    const t: string = r.content[0].text;
    expect(t).toMatch(/not available from this vault/);
    expect(t).not.toMatch(/get_context|search|read what was shared/);
    expect(t).toMatch(/on-device answer could not look/);
    expect(t).toMatch(/ask again later/);
  });
  it('a reading app that may ask is told to use search, which it has', async () => {
    const g = createGrant({ vendor: 'Reader who asks', ...base, shares: ['personal'], allowAnswers: true }, root).grant;
    const names = await toolNames(g);
    expect(names).toContain('search');
    expect(names).toContain('ask');
    const r = await ask(g);
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toEqual({ error: 'not_supported' });
    const t: string = r.content[0].text;
    expect(t).toMatch(/not available from this vault/);
    expect(t).toMatch(/Use search to read what was shared/);
    expect(t).not.toMatch(/get_context/);
  });
});
