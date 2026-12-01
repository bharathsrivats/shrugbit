// A short note about a person or thing answers for it even when the quoted line does not repeat the name (2026-11-18, fresh person, now a
// development person: "Oskar turns 7 on Saturday 21 Nov. Ingrid says the party is at 14:00 at their flat in Bergen." was refused for "What time
// does Oskar's party start?" because the quoted line said Bergen, not Oskar). Narrow on purpose: the note's paragraph names everyone the
// question names, the quoted line opens with a plain word (not a capitalised name), uses no he, she, him or her, and names nobody else
// except a place after in, at or near. The guard of tests/ask-quote-names.test.ts (a line about Mum does not answer for Freja) stays in force.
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
import { namedByNote } from '../src/understand/ask.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-note-name-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
const OSKAR = 'Oskar turns 7 on Saturday 21 Nov. Ingrid says the party is at 14:00 at their flat in Bergen. I fly down Friday 20 Nov, departure 07:15.';
const FREJA = "Freja's party is on 20 Feb. Mum's birthday is 3 March. She turns 70 then.";
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  for (const text of [OSKAR, FREJA]) {
    const n = addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Note name test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], allowAnswers: true }, root);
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
    const grant = loadGrants(root).find(g => g.vendor === 'Note name test')!;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
    return r.result.structuredContent;
  } finally { fake.answer = undefined; }
};

describe('namedByNote', () => {
  it('accepts a plain line of a note that names the person asked about, but not a place asked about', () => {
    expect(namedByNote("At what time does Oskar's birthday party start?", OSKAR, 'the party is at 14:00 at their flat in Bergen')).toBe(true);
    expect(namedByNote('When does he fly to Bergen?', OSKAR, 'I fly down Friday 20 Nov, departure 07:15.')).toBe(false);
  });
  it('refuses a line that opens with a name, or says he or she', () => {
    expect(namedByNote("When is Freja's birthday?", FREJA, "Mum's birthday is 3 March.")).toBe(false);
    expect(namedByNote("When is Freja's birthday?", FREJA, 'She turns 70 then.')).toBe(false);
  });
  it('says who said it is not who it is about; refuses a line that names someone else, or a note that does not name the person asked about', () => {
    expect(namedByNote("What time does Oskar's party start?", OSKAR, 'Ingrid says the party is at 14:00 at their flat in Bergen.')).toBe(true);
    expect(namedByNote("What time does Oskar's party start?", OSKAR, 'Ingrid says Maya is at 14:00 at their flat in Bergen.')).toBe(false);
    expect(namedByNote("What time does Maya's party start?", OSKAR, 'the party is at 14:00 at their flat in Bergen')).toBe(false);
  });
});

describe('through the real path', () => {
  it("answers Oskar's party time from the line that does not repeat Oskar", async () => {
    const r = await ask("At what time does Oskar's birthday party start?", 'QUOTE [1]: the party is at 14:00 at their flat in Bergen\nANSWER: 14:00.');
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('14:00');
  });
  it("still refuses Mum's birthday for Freja", async () => {
    const r = await ask("When is Freja's birthday?", "QUOTE [1]: Mum's birthday is 3 March.\nANSWER: 3 March.");
    expect(r.notFound).toBe(true);
  });
});
