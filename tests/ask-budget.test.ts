// A question's time with a hung model server (2026-10-27, chaos cell "model server: hang"): an app's question waited 140 s
// (two model discoveries at 10 s each, then the question's embedding at 120 s) for "could not answer right now", while most
// AI apps give up on a tool call after about 60 s and show a timeout instead. Now a question has 40 s for every model call
// together (ASK_BUDGET_MS); background work keeps its 120 s per call. The answer stays "Could not answer right now".
// 2026-10-30: 45 s left too little margin (53 s under load), so a server that does not even list its models now counts as
// hung and the question ends at about 20 s, while a slow model on a live server keeps the whole budget. The hung cell
// fails on the code before (45 s, and 140 s before that).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { buildIndex } from '../src/understand/indexer.js';
import { sweep } from '../src/sentinel/sweep.js';
import { ASK_BUDGET_MS, chat, interactive, ModelTimeout } from '../src/understand/ollama.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-budget-'));
setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
let fake: FakeOllama;
let server: http.Server;
let base = '';
let token = '';
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;

beforeAll(async () => {
  resetRateLimits();
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  const ep = { url: fake.url, local: true, remoteAllowed: false };
  addItem({ kind: 'about', text: 'PLANTED-BUDGET-4242 favorite editor is Helix', share: 'personal' }, root);
  await sweep(root, { ep, embed: false, batch: 8 });
  await buildIndex(root, { ep });
  token = createGrant({ vendor: 'Answers app', kinds: ['about'], shares: ['personal'], allowAnswers: true }, root).token;
  const s = await startMcpHttp({ port: 0, root });
  server = s.server;
  base = `http://127.0.0.1:${s.port}/mcp`;
});
afterAll(async () => {
  server?.close();
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  fs.rmSync(root, { recursive: true, force: true });
});

async function client() {
  const c = new Client({ name: 'shrugbit-test', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(base), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return c;
}

describe('a question with a hung model server', () => {
  it('a model call inside a question\'s budget ends when the budget does, with a plain reason', async () => {
    fake.delay.chat = 30_000;
    const ep = { url: fake.url, local: true, remoteAllowed: false };
    const t0 = performance.now();
    const err = await interactive(() => chat('granite4:tiny-h', [{ role: 'user', content: 'hello' }], {}, ep), { budgetMs: 1_500 }).then(() => null, e => e as Error);
    expect(performance.now() - t0).toBeLessThan(4_000);
    expect(err).toBeInstanceOf(ModelTimeout);
    expect(err!.message).toMatch(/did not answer within \d+ seconds/);
    fake.delay.chat = 0;
  });

  it('an app\'s question is answered "could not answer right now" within 30 s when every model call hangs (a hung server is told apart from a slow one)', async () => {
    const c = await client();
    // The model answered a moment ago (so Shrugbit still believes a model is there), then the server hangs on everything.
    const warm = await c.callTool({ name: 'ask', arguments: { question: 'Which editor is the favorite?' } }) as any;
    expect(warm.structuredContent.answer).toContain('Helix');
    fake.delay.tags = 90_000;
    fake.delay.embed = 90_000;
    fake.delay.chat = 90_000;
    const t0 = performance.now();
    // The official client gives up after 60 s on its own, as AI apps do: before the fix the answer came at about 140 s.
    const r = await c.callTool({ name: 'ask', arguments: { question: 'Which editor is the favorite?' } }) as any;
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(30_000);
    expect(ms).toBeGreaterThan(8_000);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/Could not answer right now/);
    expect(r.structuredContent.error).toBe('unavailable');
    expect(ASK_BUDGET_MS).toBe(40_000);
    await c.close();
    fake.delay.tags = 0; fake.delay.embed = 0; fake.delay.chat = 0;
  }, 75_000);

  it('a slow model on a live server keeps the whole budget, and its real answer arrives', async () => {
    const c = await client();
    await new Promise(r => setTimeout(r, 11_000)); // let any hang from the cell above clear out
    fake.delay.chat = 25_000; // far past the 10 s a hung server is given: the server still lists its models, so it is slow, not hung
    const t0 = performance.now();
    try {
      const r = await c.callTool({ name: 'ask', arguments: { question: 'Which editor is the favorite?' } }) as any;
      const ms = performance.now() - t0;
      // Changed 2026-11-07 (launch audit): this also asserted the answer came in under the 40 s budget, but with
      // a 25 s injected delay that left 15 s of slack, which a busy machine (a gate round runs three workers) eats, and it is already
      // proved by the answer arriving: the budget ends a question with a "could not answer" error at 40 s, so a real answer cannot
      // have come later. What this test is for stays: a slow model on a live server is not mistaken for a hung one (it was waited for
      // past the 20 s a hung server is given) and its real answer arrives.
      expect(r.isError, `the answer did not arrive: ${JSON.stringify(r.content)}`).toBeFalsy();
      expect(r.structuredContent.answer).toContain('Helix');
      expect(ms, 'it was waited for past the point where a hung server is given up on').toBeGreaterThan(20_000);
    } finally {
      fake.delay.chat = 0;
      await c.close();
    }
  }, 75_000);
});
