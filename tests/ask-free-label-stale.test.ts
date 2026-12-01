// Free mode (SHRUGBIT_ANSWER_MODE=free), two faults the third fresh person showed on 2026-11-20 (graded code-blind):
//  1. a label that lied: "The excerpt does not mention the flavor of Tomás's birthday cake. However, it mentions that lemon cake will be
//     made for Marta..." reached the app as answered (notFound false) and verified. An answer that opens by saying the notes do not say
//     is a "not in my notes", whatever follows.
//  2. a superseded date: "Joaquim starts on Monday, October 5th", from a note written 21 September, while a note written 6 October says
//     "Joaquim start moved, now Mon 12 Oct not the 5th". The older note says "new colleague", and "new" counted as a word of change, so
//     the later note was not taken as newer. A later-written note that says the thing asked moved is newer, in every mode.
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

const CAKE = 'Lemon cake for Marta: 3 eggs, 150 g sugar, 200 g flour, zest of 2 lemons. 180C for 35 min.';
const OLD = 'New colleague Joaquim starts Mon 5 Oct, desk by the window next to mine.';
const MOVED = 'Tues: call the supplier about invoice 3318. Joaquim start moved, now Mon 12 Oct not the 5th, his laptop is late.';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-free-label-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  process.env.SHRUGBIT_ANSWER_MODE = 'free';
  for (const [text, created] of [[CAKE, '2026-09-23T12:00:00Z'], [OLD, '2026-09-21T12:00:00Z'], [MOVED, '2026-10-06T12:00:00Z']]) {
    const n = addItem({ kind: 'note', text, share: 'personal', created }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'work', sub: SUB });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Free label test', kinds: [...KINDS], shares: ['personal'], silos: ['work'], mode: 'answers', allowAnswers: true }, root);
});
const SUB = 'people';
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
const ask = async (question: string) => {
  resetRateLimits();
  resetInteractive();
  const grant = loadGrants(root).find(g => g.vendor === 'Free label test')!;
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean; verified?: boolean } } };
  return r.result.structuredContent;
};
const shownAs = (prompt: string, text: string) => { const m = new RegExp(`\\[(\\d+)\\] \\([^)]*\\)\\n${text.slice(0, 16).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).exec(prompt); return m ? Number(m[1]) : null; };

describe('free mode says "not in my notes" when it means it', () => {
  it('an answer that opens by saying the notes do not say is not found, never answered and verified', async () => {
    let shown = false;
    fake.answer = prompt => {
      const n = shownAs(prompt, CAKE);
      if (n === null) return NOT_FOUND;
      shown = true;
      return `The excerpt does not mention the flavor of Tomás's birthday cake. However, it mentions that lemon cake will be made for Marta [${n}].`;
    };
    try {
      const r = await ask("what flavour is Tomás's birthday cake?");
      expect(shown).toBe(true);
      expect(r.notFound).toBe(true);
      expect(r.answer).toBe(NOT_FOUND);
      expect(r.verified).toBeUndefined();
    } finally { fake.answer = undefined; }
  });
});

describe('a date a later note moved is not given, in free mode', () => {
  it('the old start date is held; the moved one is answered', async () => {
    let both = false;
    fake.answer = prompt => {
      const o = shownAs(prompt, OLD);
      both = o !== null && shownAs(prompt, MOVED) !== null;
      return o === null ? NOT_FOUND : `Joaquim starts on Monday, October 5th [${o}].`;
    };
    try {
      const r = await ask('when does the new guy Joaquim actually start?');
      expect(both).toBe(true);
      expect(r.notFound).toBe(true);
      expect(r.answer).not.toMatch(/October 5|5 Oct/);
    } finally { fake.answer = undefined; }
    fake.answer = prompt => { const m = shownAs(prompt, MOVED); return m === null ? NOT_FOUND : `Joaquim now starts on Mon 12 Oct [${m}].`; };
    try {
      const r = await ask('when does the new guy Joaquim actually start?');
      expect(r.notFound).toBe(false);
      expect(r.answer).toMatch(/12 Oct/);
    } finally { fake.answer = undefined; }
  });
});
