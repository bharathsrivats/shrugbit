// A later part with no words of its own is searched with the first part's subject (deep analysis L4, 2026-11-21): "where do we meet?" of
// "when is book club next and where do we meet?" is searched as "where do we meet? book club", so the book club note reaches the model;
// the model's question and every check are as before. And "this year" is not a back-reference: "when's the work xmas do this year?" is a
// part asked together with the first, not about it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits, splitQuestion } from '../src/connect/mcp.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const BOOK = 'Book club is the second Tuesday at Livraria Paginas Soltas, next one Tue 13 Oct, 19:30.';
const OTHERS = ['Meeting with the supplier on Monday at the warehouse office.', 'We meet the neighbours for coffee on Sunday at the corner cafe.', 'Team meeting moved to the big room on Thursday.', 'Meet Ana at the station at noon.', 'Parents meeting at school, room 4.', 'Meeting notes: budget, stock, catalogue.'];
let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-part-subject-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  for (const text of [BOOK, ...OTHERS]) {
    const n = addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'interests', sub: 'hobbies' });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Part subject test', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], mode: 'answers', allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('a later part without a subject of its own', () => {
  it('"this year" is not a back-reference; a real one still is', () => {
    const parts = splitQuestion("how many CPD hours have I done so far this year, and when's the work xmas do this year?");
    expect(parts).toHaveLength(2);
    expect(parts[1]).toMatch(/\(Asked together with: /);
    expect(splitQuestion('When is the party and where is it?')[1]).toMatch(/\(About: /);
  });
  it('is searched with the first part\'s subject, so the book club note reaches the model for "where do we meet?"', async () => {
    const prompts: string[] = [];
    fake.answer = prompt => { prompts.push(prompt); return 'NOT IN MY NOTES'; };
    try {
      resetRateLimits(); resetInteractive();
      const grant = loadGrants(root).find(g => g.vendor === 'Part subject test')!;
      await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: 'when is book club next and where do we meet?' } } }, { root, grant, surface: 'mcp-http' });
      const forPart2 = prompts.filter(p => /Question: where do we meet\?/.test(p));
      expect(forPart2.length).toBeGreaterThan(0);
      expect(forPart2[0]).toContain('Book club is the second Tuesday');
      // The model's question is still the part alone.
      expect(forPart2[0]).not.toMatch(/Question: where do we meet\? book club/);
    } finally { fake.answer = undefined; }
  });
});
