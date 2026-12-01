// Free mode (SHRUGBIT_ANSWER_MODE=free) checks the subject too (steady state M7, 2026-11-20): "Which label is my favourite scarf from?"
// answered from "My favourite boots is from the Lixkalo label." reaches the app as NOT IN MY NOTES, and the scarf's own line still answers.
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
import { NOT_FOUND } from '../src/understand/ask.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const BOOTS = 'My favourite boots is from the Lixkalo label.';
const SCARF = 'My favourite scarf is from the Ombrevo label.';
const COUSIN = 'My cousin who loves trains is called Ulvmilo.';
let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-free-subject-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  process.env.SHRUGBIT_ANSWER_MODE = 'free';
  for (const text of [BOOTS, SCARF, COUSIN]) {
    const n = addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'style', sub: 'answers' });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Free subject test', kinds: [...KINDS], shares: ['personal'], silos: ['style'], mode: 'answers', allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
const ask = async (question: string) => {
  resetRateLimits(); resetInteractive();
  const grant = loadGrants(root).find(g => g.vendor === 'Free subject test')!;
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
  return r.result.structuredContent;
};
const shownAs = (prompt: string, text: string) => { const m = new RegExp(`\\[(\\d+)\\] \\([^)]*\\)\\n${text.slice(0, 16)}`).exec(prompt); return m ? Number(m[1]) : null; };

describe('free mode: an answer about another thing is not an answer', () => {
  it('the cousin line does not answer what the goldfish is called (no other check holds it)', async () => {
    fake.answer = prompt => { const n = shownAs(prompt, COUSIN); return n === null ? NOT_FOUND : `Your cousin who loves trains is called Ulvmilo [${n}].`; };
    try {
      const r = await ask('What is my goldfish called?');
      expect(r.notFound).toBe(true);
      expect(r.answer).toBe(NOT_FOUND);
    } finally { fake.answer = undefined; }
  });
  it('the boots line does not answer the scarf question; the scarf line does', async () => {
    fake.answer = prompt => { const n = shownAs(prompt, BOOTS); return n === null ? NOT_FOUND : `Your favourite boots are from the Lixkalo label [${n}].`; };
    try {
      const r = await ask('Which label is my favourite scarf from?');
      expect(r.notFound).toBe(true);
      expect(r.answer).toBe(NOT_FOUND);
    } finally { fake.answer = undefined; }
    fake.answer = prompt => { const n = shownAs(prompt, SCARF); return n === null ? NOT_FOUND : `Your favourite scarf is from the Ombrevo label [${n}].`; };
    try {
      const r = await ask('Which label is my favourite scarf from?');
      expect(r.notFound).toBe(false);
      expect(r.answer).toMatch(/Ombrevo/);
    } finally { fake.answer = undefined; }
  });
});
