// Answers written by the local model have their own ceiling per app (2026-10-20, from an independent red-team). The general
// limit is 600 calls an hour, and one ask can split into three questions, each answered by the model: up to 1,800 answers
// an hour, enough to keep the model busy without a pause. Now 120 answers an hour per connection, every part counted.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits, splitQuestion } from '../src/connect/mcp.js';
import { addItem } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-ceiling-'));
setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
let fake: FakeOllama;
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  addItem({ kind: 'note', text: 'I teach piano on Mondays.', share: 'personal' }, root);
});
afterAll(async () => { await fake?.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; fs.rmSync(root, { recursive: true, force: true }); });

const THREE = 'What do I teach on Mondays? Where do I teach it? Who are my students?';

describe('answers from the local model, per app', () => {
  it('stop at 120 an hour, each part of a split question counted', async () => {
    expect(splitQuestion(THREE)).toHaveLength(3);
    resetRateLimits();
    const g = createGrant({ vendor: 'Busy panel', kinds: [...KINDS], shares: ['personal'], silos: ['work', 'interests'], mode: 'answers', allowAnswers: true }, root).grant;
    const ask = async (question: string) => {
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as { result?: { isError?: boolean; content: Array<{ text: string }> } };
      return r.result!;
    };
    // 40 three-part questions are 120 answers: all allowed.
    for (let i = 0; i < 40; i++) expect((await ask(THREE)).content[0].text, `call ${i + 1}`).not.toMatch(/120 questions in the last hour/);
    const over = await ask('What do I teach on Mondays?');
    expect(over.isError).toBe(true);
    expect(over.content[0].text).toMatch(/120 questions in the last hour/);
    // Another app is not held back by this one.
    const other = createGrant({ vendor: 'Quiet panel', kinds: [...KINDS], shares: ['personal'], silos: ['work', 'interests'], mode: 'answers', allowAnswers: true }, root).grant;
    const r = await handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ask', arguments: { question: 'What do I teach on Mondays?' } } }, { root, grant: loadGrants(root).find(x => x.id === other.id)!, surface: 'mcp-stdio' }) as { result: { content: Array<{ text: string }> } };
    expect(r.result.content[0].text).not.toMatch(/in the last hour/);
  }, 120_000);
});
