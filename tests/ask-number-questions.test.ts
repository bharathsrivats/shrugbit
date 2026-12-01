// A question that asks for a number is answered only by quoted words that hold one (2026-10-20). A blind test of 2026-10-11
// had "What number is on my jersey?" answered with "Emilio lleva la jersey nueva" (her son's new jersey), marked as checked.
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
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-number-q-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  for (const text of ['Emilio wears the new jersey to the tournament.', 'My jersey number is 8, size M.', 'Sofi swims on Tuesdays and Thursdays.']) {
    const n = addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Number test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
// The stand-in model replies as the small model did, naming the excerpt that holds the quoted words ("[N]" in the reply).
const ask = async (question: string, reply: string) => {
  fake.answer = (prompt) => reply.replace(/\[N\]: (.+)/, (_, quote: string) => {
    const m = new RegExp(`\\[(\\d+)\\][^\\n]*\\n[^\\[]*${quote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).exec(prompt);
    return `[${m ? m[1] : 0}]: ${quote}`;
  });
  try {
    resetRateLimits();
    const grant = loadGrants(root).find(g => g.vendor === 'Number test')!;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
    return r.result.structuredContent;
  } finally { fake.answer = undefined; }
};

describe('a question that asks for a number', () => {
  it('is not answered by a quote with no number in it', async () => {
    expect(await ask('What number is on my new jersey for the tournament?', 'QUOTE [N]: Emilio wears the new jersey to the tournament\nANSWER: Emilio has the new jersey.')).toMatchObject({ answer: 'NOT IN MY NOTES', notFound: true });
  });
  it('is answered by a quote that holds the number', async () => {
    const r = await ask('What number is on my jersey?', 'QUOTE [N]: My jersey number is 8\nANSWER: 8.');
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('8');
  });
  it('a question that does not ask for a number is answered by words alone', async () => {
    const r = await ask('Which days does Sofi swim?', 'QUOTE [N]: Sofi swims on Tuesdays and Thursdays\nANSWER: Tuesdays and Thursdays.');
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('Tuesdays');
  });
});
