// A line under a heading that names the person or thing is about it (2026-11-18, development persons G and H: "Pickle - vet" over
// "C5 booster ... next due 12 Nov 2026" was refused because the line itself did not say Pickle). The rule is narrow: the heading is the
// passage's first line, the quoted line sits under it with no blank line between, and the quoted line names nobody itself. The guard of
// tests/ask-quote-names.test.ts (a line about Inés does not answer for Priya) is unchanged and stays in force.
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
import { namedByHeading } from '../src/understand/ask.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-heading-name-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
const NOTES = [
  'Pickle - glen eden vets\nC5 booster done today, next due 12 Nov 2026\nweight 19.4kg',
  "Mum's list\nInés: blue Dutch oven\nbring the cake",
  'SAIJO SAKE TOUR - notes\n- MAX 12 guests (brewery limit for the tasting rooms)\n- meet at the station gate',
];
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  for (const text of NOTES) {
    const n = addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Heading test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
const ask = async (question: string, reply: string) => {
  fake.answer = () => reply;
  try {
    resetRateLimits();
    resetInteractive();
    const grant = loadGrants(root).find(g => g.vendor === 'Heading test')!;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
    return r.result.structuredContent;
  } finally { fake.answer = undefined; }
};

describe('a line under a heading that names the person or thing', () => {
  it('answers for the heading: the booster line for Pickle', async () => {
    const r = await ask("When is Pickle's booster due?", 'QUOTE [1]: C5 booster done today, next due 12 Nov 2026\nANSWER: 12 Nov 2026.');
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('12 Nov 2026');
  });
  it('answers for a shouted heading: the group limit for the Saijo tour', async () => {
    const r = await ask('What is the most guests on the Saijo sake tour?', 'QUOTE [1]: MAX 12 guests (brewery limit for the tasting rooms)\nANSWER: 12 guests.');
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('12');
  });
  it('does not answer for another person: the same booster line asked about Bean', async () => {
    expect(await ask("When is Bean's booster due?", 'QUOTE [1]: C5 booster done today, next due 12 Nov 2026\nANSWER: 12 Nov 2026.')).toMatchObject({ answer: 'NOT IN MY NOTES', notFound: true });
  });
  it('does not answer when the quoted line names someone else: Inés under "Mum" is not Mum', async () => {
    expect(await ask("What does Mum want?", 'QUOTE [1]: Inés: blue Dutch oven\nANSWER: A blue Dutch oven.')).toMatchObject({ answer: 'NOT IN MY NOTES', notFound: true });
  });
});

describe('namedByHeading, the rule on its own', () => {
  const pickle = 'Pickle - glen eden vets\nC5 booster done today, next due 12 Nov 2026\n\nHOUSE\nbins out mon night';
  it('needs a heading line, the same block, and a line that names nobody', () => {
    expect(namedByHeading("When is Pickle's booster due?", pickle, 'C5 booster done today, next due 12 Nov 2026')).toBe(true);
    // Another block of the same passage (after a blank line) is not under the heading.
    expect(namedByHeading('When do the bins go out for Pickle?', pickle, 'bins out mon night')).toBe(false);
    // A first line that holds a number is a fact, not a heading.
    expect(namedByHeading("What is Priya's plan?", "Priya's housewarming is on Saturday at 6.\nbring a plant", 'bring a plant')).toBe(false);
    // The line names someone else.
    expect(namedByHeading('What does Mum want?', "Mum's list\nInés: blue Dutch oven", 'Inés: blue Dutch oven')).toBe(false);
  });
});

describe('a quote credited to the excerpt that holds it', () => {
  it('words copied exactly but filed under the wrong excerpt number are credited to the excerpt that has them', async () => {
    // Excerpt numbers: the model names [3], which does not hold the words; one excerpt does, word for word.
    const r = await ask('When is Pickle booster due?', 'QUOTE [5]: C5 booster done today, next due 12 Nov 2026\nANSWER: 12 Nov 2026.');
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('12 Nov 2026');
  });
  it('words that are in no excerpt are still refused, whatever number is named', async () => {
    expect(await ask('When is Pickle booster due?', 'QUOTE [1]: next due 30 Dec 2031 at the glen eden vets\nANSWER: 30 Dec 2031.')).toMatchObject({ answer: 'NOT IN MY NOTES', notFound: true });
  });
});
