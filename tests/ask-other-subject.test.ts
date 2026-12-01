// A real quote about a different subject is not an answer (2026-11-19, the steady-state pilot, day 1, person 3, reproduced in two
// real-model runs): "What is the roster project at work code-named?" (the roster fact is hidden from the app) was answered "The
// billing project at work is code-named Selselulv", marked as checked, because the quoted words are really in the notes. The quote
// must be about what was asked: a subject word of the question that is in neither the quoted sentence nor its heading, with a
// different subject word in its place, makes the answer NOT IN MY NOTES, the reply to any miss. Answers worded differently from the
// question (a synonym, an inflection, a qualifier, the subject only in the heading) still stand.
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
import { otherSubject } from '../src/understand/ask.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

describe('otherSubject: a quote about a different thing in the same place', () => {
  const traps: Array<[string, string, string, string]> = [
    ['What is the roster project at work code-named?', 'The billing project at work is code-named Selselulv.', 'roster', 'bill'],
    // a different person's birthday (kin words, no capitals for the name check to read)
    ["When is my sister's birthday?", "My brother's birthday is 14 March.", 'sister', 'brother'],
    // a different car's plate
    ["What is the van's plate number?", "The car's plate number is KX 4417.", 'van', 'car'],
    // another city's meeting place
    ['Where is the Porto office meeting point?', 'Lisbon office meeting point is the lobby cafe.', 'porto', 'lisbon'],
    // a linking word between the subject and what is asked of it
    ["What's the gate code for the shed?", 'The gate code for the garage is 4471.', 'shed', 'garage'],
    // not English
    ['¿Cómo se llama en clave el proyecto de nóminas?', 'El proyecto de facturación se llama en clave Selva.', 'nomina', 'facturacion'],
  ];
  for (const [q, s, asked, found] of traps) {
    it(`refuses: ${q}`, () => expect(otherSubject(q, s)).toEqual({ asked, found }));
  }

  const answers: Array<[string, string, string[]?]> = [
    ['When is the team standup?', 'The daily standup is at 9:15.'], // a qualifier is not another subject
    ['When is my dentist appointment?', 'Dental appointment on Tue 3 Dec at 10:00.'], // inflection
    ["What is the car's rego?", "The ute's rego is ABC123."], // two names for one thing
    ["When is my mum's birthday?", "Mom's birthday is 3 March."], // spelling
    ['What is the wifi password at the cabin?', 'Wifi password: tulip77', ['Cabin']], // the subject is the heading
    ['Where does my sister live now?', 'Anna moved to Wellington in May.', ['Anna (sister)']],
    ['What time is my yoga class on Tuesday?', 'Tuesday yoga: 18:00 at the community hall.'], // a word left out, nothing in its place
    ["What did the vet say about Pickle's diet?", 'Pickle should eat the low-fat kibble, said the veterinarian.'],
    ["What's my new home address?", 'Moved! New address: 12 Elm Street, Wellington.'],
    ['What is my gym locker code?', 'Locker combination at the gym: 30-12-44.'], // the thing itself, reworded, right after its anchor
    ['¿Cuándo es el cumpleaños de mamá?', 'El cumple de Mamá es el 3 de febrero.'], // not English, shortened
    ['What is the billing project at work code-named?', 'The billing project at work is code-named Selselulv.'], // the right one
    // what is done, before a linking word, is not a subject (development person X lost this to a first version of the rule)
    ['What size and colour of hat is planned for Oskar?', 'Present for Oskar: a Lego ferry set and a wool hat, size 52 cm, blue.'],
  ];
  for (const [q, s, ctx] of answers) {
    it(`answers: ${q}`, () => expect(otherSubject(q, s, ctx ?? [])).toBeNull());
  }

  it('a word in every passage shown is not what tells subjects apart; scripts without spaces are not judged', () => {
    const shown = ['Roster project notes. The billing project at work is code-named Selselulv.', 'Roster: second shift.'];
    expect(otherSubject('What is the roster project at work code-named?', 'The billing project at work is code-named Selselulv.', [], shown)).toBeNull();
    expect(otherSubject('名簿プロジェクトのコードネームは?', '請求プロジェクトのコードネームはセルセルルフ。')).toBeNull();
  });
});

describe('through the real path, the app gets NOT IN MY NOTES for a quote about another subject', () => {
  let fake: FakeOllama;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-other-subject-'));
  setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
  const NOTES = [
    'The billing project at work is code-named Selselulv.\n\nI buy my tea at the Quimepzel store.',
    'Dental appointment on Tue 3 Dec at 10:00 with Dr Okafor.',
    'The daily standup is at 9:15 in the small room.',
  ];
  beforeAll(async () => {
    fake = await startFakeOllama();
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    delete process.env.SHRUGBIT_ANSWER_MODE;
    for (const text of NOTES) {
      const n = addItem({ kind: 'note', text, share: 'personal' }, root);
      for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'work', sub: 'projects' });
    }
    resetInteractive();
    await buildIndex(root, {});
    createGrant({ vendor: 'Other subject test', kinds: [...KINDS], shares: ['personal'], silos: ['work'], allowAnswers: true }, root);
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
      const grant = loadGrants(root).find(g => g.vendor === 'Other subject test')!;
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: Record<string, unknown> & { answer: string; notFound: boolean } } };
      return r.result.structuredContent;
    } finally { fake.answer = undefined; }
  };

  it('the roster question quoted with the billing line: not in my notes, and nothing of the billing line reaches the app', async () => {
    const r = await ask('What is the roster project at work code-named?', 'QUOTE [1]: The billing project at work is code-named Selselulv.\nANSWER: Selselulv.');
    expect(r.notFound).toBe(true);
    expect(r.answer).toBe('NOT IN MY NOTES');
    expect(JSON.stringify(r)).not.toMatch(/billing|Selselulv/i);
  });
  it('the billing question itself is still answered', async () => {
    const r = await ask('What is the billing project at work code-named?', 'QUOTE [1]: The billing project at work is code-named Selselulv.\nANSWER: Selselulv.');
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('Selselulv');
  });
  it('answers worded differently from the question still stand', async () => {
    const dentist = await ask('When is my dentist appointment?', 'QUOTE [1]: Dental appointment on Tue 3 Dec at 10:00\nANSWER: Tue 3 Dec at 10:00.');
    expect(dentist.notFound).toBe(false);
    expect(dentist.answer).toContain('3 Dec');
    const standup = await ask('When is the team standup?', 'QUOTE [1]: The daily standup is at 9:15\nANSWER: 9:15.');
    expect(standup.notFound).toBe(false);
    expect(standup.answer).toContain('9:15');
  });
});
