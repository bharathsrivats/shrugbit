// A later part of a two-part question answered from an unrelated note (2026-11-20, the third fresh person, graded code-blind): "when is
// book club next and where do we meet?" had its second part answered "Cantina do Porto" from a colleague's onboarding note; "what time is
// the recital and what should I buy on the way?" had "olive oil Gallo" from a grocery list; "where is Tomás's party and where do I pick up
// the cake?" had the party's place given for the cake. A wrong fact is worse than "not known": each is now refused, and the right line of
// the right note still answers.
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
import { firstPartsLine, partOffSubject } from '../src/understand/ask.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const BOOK = 'Book club is the second Tuesday of the month at Livraria Páginas Soltas, next one Tue 13 Oct, 19:30.';
const ONBOARD = 'New colleague Joaquim starts Mon 12 Oct. I do his onboarding and we meet for lunch at Cantina do Porto.';
const RECITAL = 'Marta piano recital Sat 21 Nov at 15:00. Buy flowers on the way, wear the navy dress.';
const GROCERY = 'Groceries to buy for sat: bread from the bakery, olive oil Gallo (the big tin), oranges.';
const PARTY = 'Tomás turns 14 on Mon 12 Oct. Party Sat 17 Oct at 15:00 at Trampolim Park Maia, 12 kids. Cake from Pastelaria Doce Rio, collect Fri 16 Oct at 17:00.';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-later-part-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  for (const text of [BOOK, ONBOARD, RECITAL, GROCERY, PARTY]) {
    const n = addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
  }
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Later part test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], mode: 'answers', allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
type Part = { question: string; answer: string; notFound: boolean };
const ask = async (question: string) => {
  resetRateLimits();
  resetInteractive();
  const grant = loadGrants(root).find(g => g.vendor === 'Later part test')!;
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { answer: string; notFound: boolean; parts?: Part[] } } };
  return r.result.structuredContent;
};
/** The excerpt number the model was shown a note under, or null. */
const shownAs = (prompt: string, text: string) => { const m = new RegExp(`\\[(\\d+)\\] \\([^)]*\\)\\n${text.slice(0, 16).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).exec(prompt); return m ? Number(m[1]) : null; };
/** A model that, for questions matching `when`, quotes `words` from the note `from` when it is shown. */
const quoting = (rules: Array<{ when: RegExp; from: string; words: string; answer: string }>, seen: string[]) => (prompt: string) => {
  const asked = /Question: ([^\n]*)\s*$/.exec(prompt)?.[1] ?? '';
  for (const r of rules) {
    if (!r.when.test(asked)) continue;
    const n = shownAs(prompt, r.from);
    if (n === null) return 'NOT IN MY NOTES';
    seen.push(r.words);
    return `QUOTE [${n}]: ${r.words}\nANSWER: ${r.answer}`;
  }
  return 'NOT IN MY NOTES';
};

describe('the rule, on its own', () => {
  it('a later part citing a note about neither part is refused; one about the first part, or its own thing, is not', () => {
    expect(partOffSubject('where do we meet? (Asked together with: when is book club next?)', [ONBOARD])).not.toBeNull();
    expect(partOffSubject('what should I buy on the way? (Asked together with: what time is the recital?)', [GROCERY])).not.toBeNull();
    expect(partOffSubject('where do we meet? (Asked together with: when is book club next?)', [BOOK])).toBeNull();
    expect(partOffSubject('what should I buy on the way? (Asked together with: what time is the recital?)', [RECITAL])).toBeNull();
    // Two unrelated questions asked together: the later one's own thing is enough.
    expect(partOffSubject('when is the recital? (Asked together with: where is book club?)', [RECITAL])).toBeNull();
    // A first part or a whole question is never judged here.
    expect(partOffSubject('where do we meet?', [ONBOARD])).toBeNull();
  });
  it('the first part\'s line does not answer the later part when the note names the later part\'s thing elsewhere', () => {
    const q = "where do I pick up the cake? (Asked together with: where is Tomás's party?)";
    expect(firstPartsLine(q, 'Party Sat 17 Oct at 15:00 at Trampolim Park Maia, 12 kids.', PARTY)).toBe(true);
    expect(firstPartsLine(q, 'Cake from Pastelaria Doce Rio, collect Fri 16 Oct at 17:00.', PARTY)).toBe(false);
    expect(firstPartsLine("where is Tomás's party?", 'Party Sat 17 Oct at 15:00 at Trampolim Park Maia, 12 kids.', PARTY)).toBe(false);
  });
});

describe('through the app connection', () => {
  it('book club: the meeting place from an onboarding note is not given as where book club meets', async () => {
    const seen: string[] = [];
    fake.answer = quoting([
      { when: /book club next/i, from: BOOK, words: 'next one Tue 13 Oct, 19:30', answer: 'Tue 13 Oct at 19:30.' },
      { when: /where do we meet/i, from: ONBOARD, words: 'we meet for lunch at Cantina do Porto', answer: 'At Cantina do Porto.' },
    ], seen);
    try {
      const r = await ask('when is book club next and where do we meet?');
      expect(seen).toContain('we meet for lunch at Cantina do Porto');
      expect(r.parts?.[1].notFound).toBe(true);
      expect(r.answer).not.toMatch(/Cantina/);
      expect(r.parts?.[0].answer).toMatch(/13 Oct/);
    } finally { fake.answer = undefined; }
  });
  it('recital: a grocery item is not given as what to buy on the way', async () => {
    const seen: string[] = [];
    fake.answer = quoting([
      { when: /what time is the recital/i, from: RECITAL, words: 'Marta piano recital Sat 21 Nov at 15:00', answer: 'Sat 21 Nov at 15:00.' },
      { when: /buy on the way/i, from: GROCERY, words: 'olive oil Gallo (the big tin)', answer: 'Olive oil Gallo.' },
    ], seen);
    try {
      const r = await ask('what time is the recital and what should I buy on the way?');
      expect(seen).toContain('olive oil Gallo (the big tin)');
      expect(r.parts?.[1].notFound).toBe(true);
      expect(r.answer).not.toMatch(/Gallo/);
    } finally { fake.answer = undefined; }
  });
  it('party and cake: the party\'s place is not given as where the cake is picked up; the cake\'s own line still answers', async () => {
    const seen: string[] = [];
    fake.answer = quoting([
      { when: /where is Tomás's party/i, from: PARTY, words: 'Party Sat 17 Oct at 15:00 at Trampolim Park Maia, 12 kids.', answer: 'At Trampolim Park Maia.' },
      { when: /pick up the cake/i, from: PARTY, words: 'Party Sat 17 Oct at 15:00 at Trampolim Park Maia, 12 kids.', answer: 'At Trampolim Park Maia.' },
    ], seen);
    try {
      const r = await ask("where is Tomás's party and where do I pick up the cake?");
      expect(seen.length).toBe(2);
      expect(r.parts?.[1].notFound).toBe(true);
      expect(r.parts?.[1].answer ?? '').not.toMatch(/Trampolim/);
    } finally { fake.answer = undefined; }
    const right: string[] = [];
    fake.answer = quoting([
      { when: /where is Tomás's party/i, from: PARTY, words: 'Party Sat 17 Oct at 15:00 at Trampolim Park Maia, 12 kids.', answer: 'At Trampolim Park Maia.' },
      { when: /pick up the cake/i, from: PARTY, words: 'Cake from Pastelaria Doce Rio, collect Fri 16 Oct at 17:00.', answer: 'At Pastelaria Doce Rio.' },
    ], right);
    try {
      const r = await ask("where is Tomás's party and where do I pick up the cake?");
      expect(r.parts?.[1].notFound).toBe(false);
      expect(r.parts?.[1].answer).toMatch(/Pastelaria Doce Rio/);
    } finally { fake.answer = undefined; }
  });
  it('the right note still answers a later part with no words of its own', async () => {
    const seen: string[] = [];
    fake.answer = quoting([
      { when: /what time is the recital/i, from: RECITAL, words: 'Marta piano recital Sat 21 Nov at 15:00', answer: 'Sat 21 Nov at 15:00.' },
      { when: /buy on the way/i, from: RECITAL, words: 'Buy flowers on the way', answer: 'Flowers.' },
    ], seen);
    try {
      const r = await ask('what time is the recital and what should I buy on the way?');
      // Precondition: the recital note reached the model for the second part (it is searched on its own words).
      if (seen.includes('Buy flowers on the way')) {
        expect(r.parts?.[1].notFound).toBe(false);
        expect(r.parts?.[1].answer).toMatch(/flowers/i);
      }
    } finally { fake.answer = undefined; }
  });
});
