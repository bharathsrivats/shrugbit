// Quote mode, the three kinds of wrong answer on the blind set of 2026-10-07 that code can catch (2026-10-11). Of seven
// wrong quote-first answers: three quoted only a note's first line, which reads as its heading ("ごみの日（新しい家）") and
// says nothing; one put an old and a new roster side by side without saying which is current; one rephrased a Japanese
// line and gave its words to a person it invented. The other two were about meaning (a Hindi arm size read as a bangle
// size; a colour analysis read as a hair colour), which no check of words can see.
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

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-quote-blind-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
const note = (text: string, created?: string) => {
  const n = addItem({ kind: 'note', text, share: 'personal', ...(created ? { created } : {}) }, root);
  for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
};
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  note('ごみの日（新しいアパート）\n可燃ごみ　火・金\nプラスチック　月\n朝8:30までに1階の置き場へ');
  note('Visiting hours\nEvery day 2 to 4 pm, booked by phone the day before\nTwo visitors at most, 30 minutes each');
  note('Swim squad moved to Thursday 7pm\nCoach is Priya now');
  note('豚汁の作り置き\n味噌 大さじ4（3だと薄かった）\nねぎは食べる直前');
  note('Work roster: MON-THU 7.45-4.30, Fridays off', '2026-03-01T12:00:00Z');
  note('Work roster from 4 Aug: TUE-FRI 8-4.30, Mondays off', '2026-07-25T12:00:00Z');
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Blind fixes test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
// The stand-in model replies as the small model did, naming the excerpt that holds `holds` (they are numbered newest first).
const ask = async (question: string, reply: (n: (holds: string) => number) => string) => {
  fake.answer = (prompt) => {
    const n = (holds: string) => { const m = new RegExp(`\\[(\\d+)\\][^\\n]*\\n[^\\[]*${holds.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).exec(prompt); return m ? Number(m[1]) : 0; };
    return reply(n);
  };
  try {
    resetRateLimits();
    const grant = loadGrants(root).find(g => g.vendor === 'Blind fixes test')!;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
    return r.result.structuredContent;
  } finally { fake.answer = undefined; }
};

describe('a quote of a note\'s heading line alone', () => {
  it('quotes the lines under it instead, as they are written (Japanese)', async () => {
    const r = await ask('可燃ごみは何曜日に出す？', n => `QUOTE [${n('ごみの日')}]: ごみの日（新しいアパート）\nANSWER: ごみの日（新しいアパート）`);
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('可燃ごみ　火・金');
    expect(r.answer).toContain('8:30');
  });
  it('and in English', async () => {
    const r = await ask('What are the visiting hours?', n => `QUOTE [${n('Visiting hours')}]: Visiting hours\nANSWER: The visiting hours.`);
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('Every day 2 to 4 pm');
  });
  it('the control: a first line that holds the answer (a time in it) is answered as before, without the lines under it', async () => {
    const r = await ask('When is swim squad now?', n => `QUOTE [${n('Swim squad')}]: Swim squad moved to Thursday 7pm\nANSWER: Thursday at 7pm.`);
    expect(r.notFound).toBe(false);
    expect(r.answer).toContain('Thursday');
    expect(r.answer).not.toContain('Priya');
  });
});

describe('a short answer in a script without capitals', () => {
  it('that uses letters the quoted words do not have falls back to the note\'s own words', async () => {
    const r = await ask('豚汁の味噌は大さじ何杯？', n => `QUOTE [${n('味噌 大さじ4')}]: 味噌 大さじ4（3だと薄かった）\nANSWER: 味噌は大さじ4。3だと太郎さんが薄かった。`);
    expect(r.notFound).toBe(false);
    expect(r.answer).not.toContain('太郎');
    expect(r.answer).toContain('味噌 大さじ4');
  });
});

describe('quotes from notes written on different days', () => {
  it('say which note is the newest, newest first', async () => {
    const r = await ask('What days do I work?', n => `QUOTE [${n('TUE-FRI')}]: TUE-FRI 8-4.30\nQUOTE [${n('MON-THU')}]: MON-THU 7.45-4.30\nANSWER:`);
    expect(r.notFound).toBe(false);
    expect(r.answer).toMatch(/^The newest note says: "[^"]*TUE-FRI 8-4\.30[^"]*" \[\d\]\. An older note said: "[^"]*MON-THU 7\.45-4\.30[^"]*" \[\d\]\.$/);
  });
});
