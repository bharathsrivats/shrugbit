// A question in two parts (2026-11-18, development persons F, G, H): the parts are found at more joints ("plus", ";", "will", "was"),
// each part is searched on its own words (the first part's words no longer pull the first part's notes to the top), and the reply
// names each part and says plainly which one the notes do not answer.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { composeParts, handleMcp, resetRateLimits, splitQuestion } from '../src/connect/mcp.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-parts-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  for (const text of ['Gudiya kathak class is Saturday at 7:00 am.', 'The bangle size is 2.6 for Anju.']) {
    const n = addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Parts test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], allowAnswers: true }, root);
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
  const grant = loadGrants(root).find(g => g.vendor === 'Parts test')!;
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean; partial?: boolean; parts?: Array<{ question: string; notFound: boolean }> } } };
  return r.result.structuredContent;
};

describe('where a question breaks into parts', () => {
  it('breaks at "plus", at a semicolon, and before will, was and have', () => {
    expect(splitQuestion('When is the party, plus what do I bring?')).toHaveLength(2);
    expect(splitQuestion('What is my job; and where is it?')).toHaveLength(2);
    expect(splitQuestion('What time is the class and will I need a coat?')).toHaveLength(2);
    expect(splitQuestion('Where did I park and was the ticket paid?')).toHaveLength(2);
  });
  it('still leaves one question whole', () => {
    expect(splitQuestion('Do I like tea and coffee?')).toHaveLength(1);
    expect(splitQuestion('What seats and flight times do I prefer?')).toHaveLength(1);
    expect(splitQuestion('Where do the kids and the dog sleep?')).toHaveLength(1);
  });
});

describe('the reply to a question in parts', () => {
  it('names each part and says plainly which one is not known', () => {
    const text = composeParts([
      { question: 'What time is the class?', answer: 'Saturday 7 [1]', notFound: false },
      { question: 'who is the teacher? (Asked together with: What time is the class?)', answer: 'NOT IN MY NOTES', notFound: true },
    ]);
    expect(text).toContain('1. What time is the class? Saturday 7 [1]');
    expect(text).toContain('2. who is the teacher? Not known: NOT IN MY NOTES.');
    expect(text).not.toContain('Asked together');
    expect(text).toContain('Part 2 could not be answered');
  });
  it('one part answered, one not, through the real path: partial, and the unknown part is named', async () => {
    fake.answer = prompt => (/Question: .*class/i.test(prompt) ? 'QUOTE [1]: Gudiya kathak class is Saturday at 7:00 am.\nANSWER: Saturday at 7.' : 'NOT IN MY NOTES');
    try {
      const r = await ask('What time is the kathak class, and who is the school principal?');
      expect(r.partial).toBe(true);
      expect(r.answer).toContain('Saturday');
      expect(r.answer).toMatch(/2\. who is the school principal\? Not known/);
    } finally { fake.answer = undefined; }
  });
  it('a part that travels with the first is searched on its own words', async () => {
    fake.answer = () => 'NOT IN MY NOTES';
    const before = fake.received.length;
    try { await ask('What time is the kathak class, and what is the bangle size?'); } finally { fake.answer = undefined; }
    const queries = fake.received.slice(before).filter(t => /bangle/i.test(t) && !/kathak/i.test(t));
    // Some text sent to the embedder is about the bangle alone; none carries the first part's words with it.
    expect(queries.length).toBeGreaterThan(0);
    expect(fake.received.slice(before).filter(t => /bangle/i.test(t) && /Asked together/i.test(t))).toEqual([]);
  });
});
