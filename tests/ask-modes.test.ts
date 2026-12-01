// Answers a small model on a cheap server can give well (2026-10-04). "Quote, then answer": the model copies the words that
// answer the question from one excerpt, and the short answer is judged against those words alone; a quote that is not in
// the excerpt is no answer. The second chance (free+quote) asks that way when the first answer is held or finds nothing.
// Also: notes newest first by the date they were written; every model call on N CPU threads when SHRUGBIT_CPU_THREADS is set;
// and three checks a practice run found wrong.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUserMany } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { quoteIn } from '../src/understand/ask.js';
import { verifyAnswer } from '../src/sentinel/verify.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const held = (q: string, a: string, e: string[]) => { const v = verifyAnswer(q, a, e); return v.ok ? null : (v.claims.find(c => !c.supported)?.why ?? v.leaks[0]); };

describe('the quoted words must be in the excerpt', () => {
  it('as one stretch, or every word in order and close together', () => {
    expect(quoteIn('standup moved to 9:45', 'standup moved to 9:45 from Monday. Jo covers payroll')).toBe(true);
    expect(quoteIn('"Swim moved!! from 4 Oct"', 'swim moved!! from 4 Oct Maya is Saturdays 10:30 now')).toBe(true);
    expect(quoteIn('swim moved from 4 Oct', 'swim moved!! 🙌 from 4 Oct')).toBe(true);
    expect(quoteIn('standup at 10:15', 'standup moved to 9:45 from Monday')).toBe(false);
    expect(quoteIn('standup Jo', 'standup moved to 9:45 from Monday. Lots of other words here. Jo covers payroll')).toBe(false);
  });
});

describe('answers through the app path', () => {
  let fake: FakeOllama;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-modes-'));
  setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
  beforeAll(async () => {
    fake = await startFakeOllama();
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    const work = addItem({ kind: 'note', text: "standup moved to 9:45 from Monday. Jo covers payroll while I'm off 20-24 Oct", share: 'personal', created: '2026-09-30T12:00:00Z' }, root);
    const old = addItem({ kind: 'note', text: 'standup 9:30 every weekday, room 2B', share: 'personal', created: '2025-11-12T12:00:00Z' }, root);
    const items: Parameters<typeof recordUserMany>[1] = [];
    for (const id of [work.id, old.id]) for (const s of analyzeFile(listContext(root).find(f => f.id === id)!, root).spans) items.push({ fileId: id, key: s.key, d: { silo: 'work', sub: 'projects' } });
    recordUserMany(root, items);
    await buildIndex(root, {});
    createGrant({ vendor: 'Modes', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['work'], mode: 'read', allowAnswers: true }, root);
  });
  afterAll(async () => { await fake.close(); fs.rmSync(root, { recursive: true, force: true }); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });
  afterEach(() => { delete process.env.SHRUGBIT_ANSWER_MODE; delete process.env.SHRUGBIT_CPU_THREADS; fake.answer = undefined; });
  const ask = async (question: string) => {
    resetRateLimits();
    resetInteractive();
    const grant = loadGrants(root).find(g => g.vendor === 'Modes')!;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string } } };
    return r.result.structuredContent.answer;
  };
  /** The excerpt number the stand-in sees for the note holding these words. */
  const nOf = (prompt: string, words: string) => /\[(\d+)\][^\n]*\n([^\n]*)/g.exec('') ?? [...prompt.matchAll(/\[(\d+)\][^\n]*\n([^\n]*)/g)].find(m => m[2].includes(words))?.[1];

  it('quote mode: a quote from the excerpt and an answer from it are delivered', async () => {
    process.env.SHRUGBIT_ANSWER_MODE = 'quote';
    fake.answer = (p) => `QUOTE [${nOf(p, 'moved to 9:45')}]: standup moved to 9:45\nANSWER: Standup is at 9:45.`;
    expect(await ask('what time is standup?')).toMatch(/^Standup is at 9:45\. \[1\]$/);
  });
  it('quote mode: a quote that is not in the excerpt is no answer', async () => {
    process.env.SHRUGBIT_ANSWER_MODE = 'quote';
    fake.answer = (p) => `QUOTE [${nOf(p, 'moved to 9:45')}]: standup at 10:15\nANSWER: Standup is at 10:15.`;
    expect(await ask('what time is standup?')).toBe('NOT IN MY NOTES');
  });
  it('quote mode: an answer that adds a guess gives way to the sentence it came from', async () => {
    process.env.SHRUGBIT_ANSWER_MODE = 'quote';
    fake.answer = (p) => `QUOTE [${nOf(p, 'Jo covers')}]: Jo covers payroll\nANSWER: Jo, probably from accounts, covers payroll.`;
    expect(await ask("who covers payroll while I'm off?")).toBe('The notes say: "Jo covers payroll while I\'m off 20-24 Oct" [1]');
  });
  it('the notes come newest first, by the date each was written', async () => {
    process.env.SHRUGBIT_ANSWER_MODE = 'quote';
    let seen = '';
    fake.answer = (p) => { seen = p; return 'NOT IN MY NOTES'; };
    await ask('what time is standup?');
    expect(seen.indexOf('written 2026-09-30')).toBeGreaterThan(-1);
    expect(seen.indexOf('written 2026-09-30')).toBeLessThan(seen.indexOf('written 2025-11-12'));
  });
  it('a second chance: a held first answer is asked again by quoting', async () => {
    fake.answer = (p, system) => (/QUOTE \[n\]/.test(system) ? `QUOTE [${nOf(p, 'Jo covers')}]: Jo covers payroll while I'm off\nANSWER: Jo covers payroll while you're off.` : 'Marco covers payroll while you are off [1].');
    process.env.SHRUGBIT_ANSWER_MODE = 'free';
    expect(await ask("who covers payroll while I'm off?")).toBe('NOT IN MY NOTES');
    process.env.SHRUGBIT_ANSWER_MODE = 'free+quote';
    expect(await ask("who covers payroll while I'm off?")).toMatch(/^Jo covers payroll while you're off\. \[1\]$/);
  });
  it('on a server with no graphics chip, every model call runs on the CPU threads it is given', async () => {
    process.env.SHRUGBIT_CPU_THREADS = '4';
    const before = fake.options.length;
    await ask('what time is standup?');
    const calls = fake.options.slice(before);
    expect(calls.length).toBeGreaterThan(0);
    for (const o of calls) expect(o).toMatchObject({ num_gpu: 0, num_thread: 4 });
  });
});

describe('the check, from the practice runs', () => {
  it('a change about the asked person concerns the asked thing only', () => {
    const notes = ['Maya Year 8, form tutor Mr Abbott. parents eve 6 Nov 5pm', 'swim moved!! from 4 Oct Maya is Saturdays 10:30 now, same pool, new coach Priya'];
    expect(held("who is Maya's form tutor?", 'Mr Abbott [1].', notes)).toBeNull();
  });
  it('"called" is how a question asks, not what it asks about', () => {
    expect(held("what is Maya's swim coach called now?", 'Priya [1].', ['swim moved!! from 4 Oct Maya is Saturdays 10:30 now, same pool, new coach Priya'])).toBeNull();
  });
  it('an answer that adds a guess is held', () => {
    expect(held('what do I need to buy for the chilli?', 'You need 2 tins of kidney beans, likely red ones [1].', ['for chilli: 2 tins kidney beans, 500g mince, 2 onions, cumin, cornmeal'])).toBe('the answer adds a guess the notes do not make');
    expect(held('will it rain?', 'It might be dry by noon [1].', ['forecast: might be dry by noon'])).toBeNull();
  });
});
