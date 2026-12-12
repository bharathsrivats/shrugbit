// A small server with only the embedder (no language model): everything that protects and shares works; answers say
// plainly that they are not available here, instead of "try again later".
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-nomodel-'));
setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
let fake: FakeOllama;
let G: Grant;
const prev = process.env.SHRUGBIT_OLLAMA_URL;
const tool = (name: string, args: Record<string, unknown> = {}) => handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === G.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: any }>;

beforeAll(async () => {
  resetRateLimits();
  fake = await startFakeOllama(['embeddinggemma:300m-qat-q8_0']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  addItem({ kind: 'preference', text: 'Keep answers short, conclusion first.', share: 'personal' }, root);
  G = createGrant({ vendor: 'Answers app', kinds: [...KINDS], shares: ['personal'], allowAnswers: true }, root).grant;
});
afterAll(async () => { await fake.close(); if (prev === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prev; });

describe('a vault with no language model', () => {
  it('ask says answers are not available here, with a code an app can act on', async () => {
    const r = (await tool('ask', { question: 'How should answers be formatted?' })).result;
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toEqual({ error: 'not_supported' });
    expect(r.content[0].text).toMatch(/not available from this vault/);
  });
  it('reading what was shared still works', async () => {
    const r = (await tool('get_context', {})).result;
    expect(r.isError).toBeFalsy();
  });
});
