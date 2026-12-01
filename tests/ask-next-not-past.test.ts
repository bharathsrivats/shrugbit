// A question for the "next" one is not answered with a past date (2026-11-18, development person G: "When's my next dentist appointment?" was
// answered with a pet's "2025/9/6 vaccine" line from a note written in 2026).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-next-past-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  for (const text of ['Clinic record\n2025/9/6 second vaccine\n2026/7/11 yearly check', 'Dentist check-up: next one is 3 March 2027.']) {
    const n = addItem({ kind: 'note', text, share: 'personal', created: '2026-07-11T12:00:00Z' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Next test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
const ask = async (question: string, reply: string) => {
  fake.answer = () => reply;
  try {
    resetRateLimits();
    resetInteractive();
    const grant = loadGrants(root).find(g => g.vendor === 'Next test')!;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
    return r.result.structuredContent;
  } finally { fake.answer = undefined; }
};

describe('the next one is not in the past', () => {
  it('a record dated 2025 does not answer "next ... appointment"', async () => {
    const r = await ask("When's my next clinic appointment?", 'QUOTE [1]: 2025/9/6 second vaccine\nANSWER: 2025/9/6.');
    expect(r.notFound).toBe(true);
  });
  it('a future date still answers it', async () => {
    const r = await ask("When's my next dentist appointment?", 'QUOTE [1]: Dentist check-up: next one is 3 March 2027.\nANSWER: 3 March 2027.');
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('2027');
  });
});
