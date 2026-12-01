// In quote mode, whom the question names, the quoted sentence names (2026-10-10, when quote mode became ask's default). The
// check against the whole note let a quote about one person answer a question about another when both sat in one note:
// "What am I bringing to Priya's housewarming?" answered from "Inés: blue Dutch oven" because Priya was named elsewhere in it.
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
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-quote-names-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  const n = addItem({ kind: 'note', text: "Priya's housewarming is on Saturday at 6.\nInés: blue Dutch oven (she keeps looking at it).", share: 'personal' }, root);
  for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Names test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
});
const ask = async (question: string, reply: string) => {
  fake.answer = () => reply;
  try {
    resetRateLimits();
    const grant = loadGrants(root).find(g => g.vendor === 'Names test')!;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
    return r.result.structuredContent;
  } finally { fake.answer = undefined; }
};

describe('quote mode: the quoted sentence names whom the question names', () => {
  it('a quote about Inés does not answer a question about Priya, though Priya is in the same note', async () => {
    expect(await ask("What am I bringing to Priya's housewarming?", 'QUOTE [1]: Inés: blue Dutch oven\nANSWER: You are bringing a blue Dutch oven.')).toMatchObject({ answer: 'NOT IN MY NOTES', notFound: true });
  });
  it('the control: the same quote answers a question about Inés', async () => {
    const r = await ask('What does Inés want?', 'QUOTE [1]: Inés: blue Dutch oven\nANSWER: A blue Dutch oven.');
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('blue Dutch oven');
  });
});
