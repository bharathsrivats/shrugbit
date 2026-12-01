// A note written before the quoted one is never "a newer note" on it (2026-11-20, development person G: a meeting note of 16 January
// that says "MOVED" was taken for a newer word on the tonjiru recipe of 8 February, and the recipe's right amount was held). The days
// the notes were written decide when they are known; a note written later, or on the same day, or of an unknown day, is judged by its
// words as before. The answer path passes the days in quote mode (src/understand/ask.ts quoteAnswer).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verifyAnswer } from '../src/sentinel/verify.js';
import { addItem } from '../src/context/vault.js';
import { buildIndex } from '../src/understand/indexer.js';
import { askNotes, NOT_FOUND } from '../src/understand/ask.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const RECIPE = 'Lasagne (final version)\n4 tbsp tomato paste (3 was too thin)\nMake it every Sunday for Monday lunch';
const MOVED = '!! WEEKLY MEETING MOVED !!\nfrom Mon Jan 19: every MONDAY 9:30-10:15, room A\n- put my numbers in the sheet by Sunday night';
const Q = 'How much tomato paste goes in the lasagne I make on Sundays?';
const A = '4 tbsp tomato paste (3 was too thin) [1]';
const why = (v: ReturnType<typeof verifyAnswer>) => v.claims.map(c => c.why);

describe('a newer note, by the day it was written', () => {
  it('a note written before the quoted one does not hold it', () => {
    const v = verifyAnswer(Q, A, [RECIPE, MOVED], ['2026-02-08', '2026-01-16']);
    expect(v.ok).toBe(true);
  });
  // Changed on 2026-11-21 (deep analysis L2a, decision D-ACC-15, the PM's call: not toward less privacy). OLD expectation: the meeting
  // note, written later, the same day or on an unknown day, held the lasagne answer ("a newer note says otherwise"). NEW: it does not, on
  // any day: its words of change ("MOVED") are about a meeting, not about the lasagne, and give no value of the kind asked. A later note
  // whose changing sentence IS about the asked thing and gives a new value still holds the answer (the cases below).
  it('an unrelated note that says MOVED does not hold the answer, whatever day it was written', () => {
    expect(verifyAnswer(Q, A, [RECIPE, MOVED], ['2026-02-08', '2026-03-01']).ok).toBe(true);
    expect(verifyAnswer(Q, A, [RECIPE, MOVED], ['2026-02-08', '2026-02-08']).ok).toBe(true);
    expect(verifyAnswer(Q, A, [RECIPE, MOVED], ['2026-02-08', '']).ok).toBe(true);
    expect(verifyAnswer(Q, A, [RECIPE, MOVED], ['', '2026-01-16']).ok).toBe(true);
    expect(verifyAnswer(Q, A, [RECIPE, MOVED]).ok).toBe(true);
  });
  it('a later note that moves the asked thing to a new value still holds the old answer', () => {
    const held = (q: string, a: string, e: string[], w?: string[]) => why(verifyAnswer(q, a, e, w));
    expect(held('What tomato paste goes in the lasagne?', '4 tbsp tomato paste [1]', [RECIPE, 'Lasagne changed: now 5 tbsp tomato paste, 4 was too thin as well'], ['2026-02-08', '2026-03-01'])).toContain('a newer note says otherwise');
    expect(held("when's my dentist appointment again?", 'Dentist Dr. Faria, Tuesday 18 Aug 10:30 [1]', ['Dentist Dr. Faria, Tuesday 18 Aug 10:30, just a cleaning.', 'Actually the dentist moved it to Thursday 20 Aug, same time 10:30.'], ['2026-08-06', '2026-08-09'])).toContain('a newer note says otherwise');
    expect(held("when is the dog's vaccine at the vet now?", "Biscuit annual vaccine at Dr. Okafor's clinic, Sat 19 Sept 11:00 [1]", ["Biscuit annual vaccine at Dr. Okafor's clinic, Patas & Co, Sat 19 Sept 11:00.", "Okafor's clinic called, they moved Biscuit's vaccine to Mon 21 Sept at 16:30."], ['2026-09-14', '2026-09-16'])).toContain('a newer note says otherwise');
    expect(held('what night is my pilates on now?', 'pilates tuesday 6pm [1]', ['pilates tuesday 6pm at the hall', 'pilates moved to thursday 7pm from 30 april'], ['2026-01-10', '2026-04-20'])).toContain('a newer note says otherwise');
    expect(held('when does the new guy Joaquim actually start?', 'New colleague Joaquim starts Mon 5 Oct [1]', ['New colleague Joaquim starts Mon 5 Oct, desk by the window next to mine.', 'Tues: call the supplier about invoice 3318. Joaquim start moved, now Mon 12 Oct not the 5th, his laptop is late.'], ['2026-09-21', '2026-10-06'])).toContain('a newer note says otherwise');
    expect(held('When does the chess club meet?', 'Thursdays 18:30 to 20:00 in the library [1]', ['Chess club restarts today. Thursdays 18:30 to 20:00 in the library at Kvaloysletta school.', 'Mediation board meeting about the fence: Thursday 26 Nov at 10:00. Chess club is cancelled that week anyway.'])).toContain('a newer note says otherwise');
  });
});

describe('the answer path passes the days the notes were written', () => {
  let fake: FakeOllama;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-newer-date-'));
  beforeAll(async () => {
    fake = await startFakeOllama();
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    delete process.env.SHRUGBIT_ANSWER_MODE;
    addItem({ kind: 'note', text: RECIPE, share: 'personal', created: '2026-02-08T12:00:00Z' }, root);
    addItem({ kind: 'note', text: MOVED, share: 'personal', created: '2026-01-16T12:00:00Z' }, root);
    resetInteractive();
    await buildIndex(root, {});
  });
  afterAll(async () => {
    await fake.close();
    if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
    if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
    fs.rmSync(root, { recursive: true, force: true });
  });
  it('the older meeting note does not hold the recipe line in quote mode', async () => {
    fake.answer = (prompt: string) => { const m = /\[(\d+)\] [^\n]*\nLasagne/.exec(prompt); return m ? `QUOTE [${m[1]}]: 4 tbsp tomato paste (3 was too thin)\nANSWER: 4 tbsp of tomato paste.` : NOT_FOUND; };
    resetInteractive();
    const a = await askNotes(root, Q, { allow: () => true, audience: 'owner' });
    fake.answer = undefined;
    expect(a.withheld).toBeUndefined();
    expect(a.notFound).toBe(false);
    expect(a.answer).toContain('4 tbsp');
  });
});
