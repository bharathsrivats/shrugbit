// A second look (2026-11-20, development persons G and H: the passage that answered ranked 6th to 8th, and the model, shown the first
// five, said none answered). When the model quotes nothing from the first five passages, it reads the next five once. Its quote is
// checked as any other, against all ten passages. A first quote that a check held is not looked past, and a question nothing
// answers is still "not in my notes".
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
import { retrieve } from '../src/understand/retrieve.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-second-look-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
const TARGET = 'Kiln session moved: Thursdays at 19:30 now, for pottery.';
const decoys = Array.from({ length: 8 }, (_, i) => `Pottery class supplies on the list, number ${i + 1}: glaze, sponge, apron, the pottery class wire.`);
const QUESTION = 'When is the pottery class on?';

beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  for (const text of [...decoys, TARGET]) {
    const n = addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'interests', sub: 'hobbies' });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Second look test', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
const ask = async (question: string) => {
  resetRateLimits();
  resetInteractive();
  const grant = loadGrants(root).find(g => g.vendor === 'Second look test')!;
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
  return r.result.structuredContent;
};
/** A model that quotes the target line when it is shown, and finds nothing otherwise; it counts how often it is asked. */
let calls = 0;
const quotesTarget = (prompt: string) => {
  calls++;
  const m = new RegExp(`\\[(\\d+)\\] \\([^)]*\\)\\n${TARGET.slice(0, 12)}`).exec(prompt);
  return m ? `QUOTE [${m[1]}]: Thursdays at 19:30 now\nANSWER: Thursdays at 19:30.` : 'NOT IN MY NOTES';
};

describe('a second look at the next five passages', () => {
  it('precondition: the answering passage ranks 6th to 10th, not in the first five', async () => {
    const r = await retrieve(root, QUESTION, { allow: () => true, k: 10, forApp: true });
    const at = r.hits.findIndex(h => h.chunk.text.startsWith('Kiln session'));
    expect(at).toBeGreaterThanOrEqual(5);
    expect(at).toBeLessThan(10);
  });
  it('answers from the sixth to tenth passage when the first five give nothing', async () => {
    fake.answer = quotesTarget;
    calls = 0;
    const a = await ask(QUESTION);
    expect(a.notFound).toBe(false);
    expect(a.answer).toContain('19:30');
    fake.answer = undefined;
  });
  it('a question nothing answers is still not in the notes, after one second look and no more', async () => {
    fake.answer = () => { calls++; return 'NOT IN MY NOTES'; };
    calls = 0;
    const a = await ask(QUESTION);
    expect(a.notFound).toBe(true);
    expect(calls).toBe(2);
    fake.answer = undefined;
  });
  it('a first quote that a check held is not looked past', async () => {
    // A quote about something else: the number check holds it ("how many" answered with words that hold no number).
    fake.answer = (prompt: string) => { calls++; const m = /\[(\d+)\] \([^)]*\)\nPottery class supplies/.exec(prompt); return m ? `QUOTE [${m[1]}]: glaze, sponge, apron\nANSWER: glaze, sponge, apron` : 'NOT IN MY NOTES'; };
    calls = 0;
    const a = await ask('How many kiln sessions does the pottery class have?');
    expect(a.notFound).toBe(true);
    expect(calls).toBe(1);
    fake.answer = undefined;
  });
});
