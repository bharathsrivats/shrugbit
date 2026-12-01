// Shrugbit's own answers quote first by default (2026-10-10): the model copies the words that answer from
// one excerpt, then answers from them. On the blind sets the free answer was right a little more often but also invented
// details; the quoted one invented none. SHRUGBIT_ANSWER_MODE=free (or free+quote) still chooses the other way.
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
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-quote-default-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  const n = addItem({ kind: 'note', text: 'The Dannusyor standup moved to Monday mornings.', share: 'personal' }, root);
  for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'work', sub: 'role' });
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Quote test', kinds: [...KINDS], shares: ['personal'], silos: ['work'], allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
});

describe('ask, with no answer mode set', () => {
  it('asks the model to quote first, and the app gets the quoted answer', async () => {
    const systems: string[] = [];
    fake.answer = (_p, system) => { systems.push(system); return 'QUOTE [1]: The Dannusyor standup moved to Monday mornings.\nANSWER: It moved to Monday mornings.'; };
    try {
      resetRateLimits();
      const grant = loadGrants(root).find(g => g.vendor === 'Quote test')!;
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: 'When is the Dannusyor standup?' } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
      expect(systems.some(s => s.includes('First copy the words from the excerpt'))).toBe(true);
      expect(r.result.structuredContent).toMatchObject({ notFound: false });
      expect(r.result.structuredContent.answer).toContain('Monday mornings');
    } finally { fake.answer = undefined; }
  });
});
