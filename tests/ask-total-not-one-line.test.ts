// A total is not one line of a list (round 5, 2026-11-21, development person H): "how many CPD hours have I done so far this year?" was
// answered "6.5 hrs", one session of five in the log, once the certainty check stopped holding it by chance. When the quoted note lists the
// same unit on two or more lines and the question asks for a total ("so far", "in total", "altogether"), the answer is refused; a question
// about one line is still answered.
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

const LOG = 'CPD LOG 2026 (target 20)\nsat 14 feb - perio update webinar - 2 hrs\nsat 21 mar - infection control refresher - 3 hrs\nsat 27 jun - hygienists conf day, ellerslie - 6.5 hrs';
let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-total-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  const n = addItem({ kind: 'note', text: LOG, share: 'personal' }, root);
  for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'work', sub: 'role' });
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Total test', kinds: [...KINDS], shares: ['personal'], silos: ['work'], mode: 'answers', allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
const ask = async (question: string) => {
  resetRateLimits(); resetInteractive();
  const grant = loadGrants(root).find(g => g.vendor === 'Total test')!;
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
  return r.result.structuredContent;
};

describe('a total is not one line', () => {
  it('"so far" with several sessions listed: refused; one session asked: answered', async () => {
    fake.answer = prompt => { const m = /\[(\d+)\] \([^)]*\)\nCPD LOG/.exec(prompt); return m ? `QUOTE [${m[1]}]: sat 27 jun - hygienists conf day, ellerslie - 6.5 hrs\nANSWER: 6.5 hours.` : 'NOT IN MY NOTES'; };
    try {
      const total = await ask('how many CPD hours have I done so far this year?');
      expect(total.notFound).toBe(true);
      const one = await ask('how many hours was the hygienists conf day?');
      expect(one.notFound).toBe(false);
      expect(one.answer).toMatch(/6\.5/);
    } finally { fake.answer = undefined; }
  });
});
