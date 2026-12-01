// A model that reads the right sentence and writes it in its own words (2026-11-18, development person X: "Hive 1 gave 31 kg of honey"
// for "31 kg from hive 1 and 18 kg from hive 2"): the sentence it named is looked up and answers in the note's own words. A rewrite
// that holds a number the sentence does not, or that matches no sentence well, is still refused.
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
import { nearestSentence } from '../src/understand/ask.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-loose-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
const NOTE = 'Honey harvest done. 31 kg from hive 1 and 18 kg from hive 2. Filled 196 jars of 250 g, labels still to print.';
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  const n = addItem({ kind: 'note', text: NOTE, share: 'personal' }, root);
  for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'interests', sub: 'hobbies' });
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Loose quote test', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], allowAnswers: true }, root);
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
  const grant = loadGrants(root).find(g => g.vendor === 'Loose quote test')!;
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
  return r.result.structuredContent;
};

describe('nearestSentence', () => {
  it('finds the sentence a loose quote comes from, and only that', () => {
    expect(nearestSentence('Hive 1 gave 31 kg of honey and Hive 2 gave 18 kg of honey.', NOTE)).toBe('31 kg from hive 1 and 18 kg from hive 2.');
  });
  it('needs every number of the quote in the sentence', () => {
    expect(nearestSentence('Hive 1 gave 40 kg from hive 1 and 18 kg from hive 2.', NOTE)).toBeNull();
  });
  it('gives nothing for a quote that matches no sentence well, or is too short to place', () => {
    expect(nearestSentence('The bees were calm and the weather was warm all week.', NOTE)).toBeNull();
    expect(nearestSentence('31 kg', NOTE)).toBeNull();
  });
  it('gives nothing when two sentences fit equally', () => {
    expect(nearestSentence('hive 1 gave 31 kg of honey', 'Hive 1 gave 31 kg of honey this year. Hive 1 gave 31 kg of honey last year.')).toBeNull();
  });
});

describe('through the real path', () => {
  it('a rewritten quote is answered from the note\'s own sentence', async () => {
    fake.answer = () => 'QUOTE [1]: Hive 1 gave 31 kg of honey and Hive 2 gave 18 kg of honey.\nANSWER: 31 kg and 18 kg.';
    try {
      const r = await ask('How much honey did each hive give?');
      expect(r.notFound).toBe(false);
      expect(r.answer).toMatch(/31 kg/);
      expect(r.answer).toMatch(/18 kg/);
    } finally { fake.answer = undefined; }
  });
  it('a rewrite with a number the note does not hold is refused', async () => {
    fake.answer = () => 'QUOTE [1]: Hive 1 gave 40 kg of honey and Hive 2 gave 18 kg of honey.\nANSWER: 40 kg and 18 kg.';
    try {
      const r = await ask('How much honey did each hive give?');
      expect(r.notFound).toBe(true);
    } finally { fake.answer = undefined; }
  });
  it('a quote that matches nothing is read once more, asking for an exact copy', async () => {
    let calls = 0;
    fake.answer = prompt => {
      calls++;
      return /Copy the words from one excerpt exactly/.test(prompt) ? 'QUOTE [1]: 31 kg from hive 1 and 18 kg from hive 2.\nANSWER: 31 kg and 18 kg.' : 'QUOTE [1]: The beekeeper collected plenty of honey.\nANSWER: Plenty.';
    };
    try {
      const r = await ask('How much honey did each hive give?');
      expect(calls).toBe(2);
      expect(r.notFound).toBe(false);
      expect(r.answer).toMatch(/31 kg/);
    } finally { fake.answer = undefined; }
  });
  it('a second reading that is no better is still refused', async () => {
    fake.answer = () => 'QUOTE [1]: The beekeeper collected plenty of honey.\nANSWER: Plenty.';
    try {
      const r = await ask('How much honey did each hive give?');
      expect(r.notFound).toBe(true);
    } finally { fake.answer = undefined; }
  });
});
