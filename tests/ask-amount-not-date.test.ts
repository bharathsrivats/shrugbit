// A date or a clock time is not an amount (2026-11-20, development person H, a trap): "how much did Dean pay for his ute?" was answered
// with "Dean's ute (hilux) ... rego due 1 dec" once a stale-note hold that had stopped it by chance was corrected. A "how much" or
// "how many" question now needs a number in the quote that is not part of a date or a time. Amounts with a date beside them still answer.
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
import { withoutDatesAndTimes } from '../src/understand/ask.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-amount-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
const UTE = "Dean's ute (hilux): rego due 1 dec, service at 7:30am";
const LOAN = 'Shelley borrowed $800 on sat 2 may for the car rego';
const WOF = "Dean's ute WOF due soon - remind him 2 wks before";
const PIZZA = 'Pizza after the last round, parents pay 50 kr each';
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  for (const text of [UTE, LOAN, WOF, PIZZA]) {
    const n = addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Amount test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
/** A model that quotes `quote` from whichever excerpt holds it. */
const ask = async (question: string, quote: string) => {
  fake.answer = (prompt: string) => {
    const m = new RegExp(`\\[(\\d+)\\][^\\n]*\\n[^\\[]*${quote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).exec(prompt);
    return m ? `QUOTE [${m[1]}]: ${quote}\nANSWER: ${quote}` : 'NOT IN MY NOTES';
  };
  try {
    resetRateLimits();
    resetInteractive();
    const grant = loadGrants(root).find(g => g.vendor === 'Amount test')!;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean } } };
    return r.result.structuredContent;
  } finally { fake.answer = undefined; }
};

describe('a date or a time is not an amount', () => {
  it('withoutDatesAndTimes keeps amounts and drops dates and times', () => {
    expect(withoutDatesAndTimes("rego due 1 dec")).not.toMatch(/\d/);
    expect(withoutDatesAndTimes('Dec 1, 2026 at 7pm; 12/09/26 07:48; 7.30pm')).not.toMatch(/\d/);
    expect(withoutDatesAndTimes('TOTAL $102.69')).toContain('102.69');
    expect(withoutDatesAndTimes('pay $44 → $46.50/hr from mon 3 aug')).toContain('46.50');
    expect(withoutDatesAndTimes('MAX 12 guests')).toContain('12');
  });
  it('"how much did Dean pay" is not answered by a rego date', async () => {
    const a = await ask('How much did Dean pay for his ute?', "Dean's ute (hilux): rego due 1 dec");
    expect(a.notFound).toBe(true);
  });
  it('an amount with a date beside it still answers', async () => {
    const a = await ask('How much did Shelley borrow?', 'Shelley borrowed $800 on sat 2 may');
    expect(a.notFound).toBe(false);
    expect(a.answer).toContain('$800');
  });
});

describe('a question about money needs an amount of money', () => {
  it('"how much did Dean pay" is not answered by a line whose only number is a count of weeks', async () => {
    const a = await ask('How much did Dean pay for his ute?', "Dean's ute WOF due soon - remind him 2 wks before");
    expect(a.notFound).toBe(true);
  });
  it('an amount in a currency answers', async () => {
    const a = await ask('What do parents pay for the pizza?', 'parents pay 50 kr each');
    expect(a.notFound).toBe(false);
    expect(a.answer).toContain('50 kr');
  });
});
