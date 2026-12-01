// Audit fixes of 2026-11-19, lane ask-search: what the answer check holds and what it no longer refuses.
//  ASK-01  a real sentence about a near miss (another day, quarter, year, dose) is never the answer; a "name of" question is
//          answered only by words that hold a name (PG2c).
//  ASK-02  another person's line is never the answer when the question is in a script without capitals (Arabic, Hindi).
//  ASK-15, ASK-16, ASK-17  answerable questions that were refused: "When does X ...", "How many staff ...", "¿Cuándo ...?".
//  D-ASK-B a shouted question is answered (case-insensitive), with every one of its words held to the quote; no typo correction.
// Made-up notes only; the stand-in model server quotes what the test tells it to (the worst a model does is quote a near miss).
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { buildIndex } from '../src/understand/indexer.js';
import { askNotes, caselessWordNotIn, NOT_FOUND, otherSubject, type Answer } from '../src/understand/ask.js';
import { deviceScope } from '../src/understand/retrieve.js';
import { resetInteractive, type Endpoint } from '../src/understand/ollama.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { keepEnv } from './helpers/env.js';

const restoreEnv = keepEnv(['SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_ANSWER_MODE']);
let fake: FakeOllama;
let ep: Endpoint;
const roots: string[] = [];
const vault = (tag: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `fix-ask-ans-${tag}-`)); roots.push(r); return r; };
const ask = (root: string, q: string): Promise<Answer> => { resetInteractive(); return askNotes(root, q, { allow: deviceScope(ep), audience: 'owner', ep }); };
const add = (root: string, text: string) => addItem({ kind: 'note', text, share: 'personal', created: '2026-11-01T09:00:00Z', now: '2026-11-01T09:00:00Z' }, root);
/** The number the model sees in front of the excerpt that holds these words. */
const numberOf = (prompt: string, needle: string): number => {
  for (const part of prompt.split('\n\nQuestion:')[0].split(/\n\n(?=\[\d+\] )/)) {
    const m = /^(?:Excerpts:\n)?\[(\d+)\]/.exec(part);
    if (m && part.includes(needle)) return Number(m[1]);
  }
  return 0;
};

beforeAll(async () => {
  fake = await startFakeOllama();
  ep = { url: fake.url, local: true, remoteAllowed: false };
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
});
afterAll(async () => { await fake.close(); restoreEnv(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
afterEach(() => { fake.answer = undefined; });

/** One note, a model that quotes `quote` from it, and the question: the answer the person reads. */
async function quoted(tag: string, note: string, question: string, quote: string): Promise<Answer> {
  const root = vault(tag);
  add(root, note);
  await buildIndex(root, { ep });
  fake.answer = p => `QUOTE [${numberOf(p, quote.slice(0, 12)) || 1}]: ${quote}\nANSWER: ${quote}.`;
  return ask(root, question);
}

describe('ASK-01: a near miss quoted word for word is "not in my notes"', () => {
  const rows: Array<[string, string, string, string, string]> = [
    ['day', 'Yoga is on Tuesday at 18:00 in the hall.', 'What time is yoga on Wednesday?', 'Yoga is on Tuesday at 18:00', '18:00'],
    ['quarter', 'The Q2 review is on 12 June in the long room.', 'When is the Q3 review?', 'The Q2 review is on 12 June', '12 June'],
    ['year', 'The 2026 renewal is due on 3 March 2026.', 'When is the 2027 renewal due?', 'The 2026 renewal is due on 3 March 2026', '3 March'],
    ['dose', 'Paracetamol dose: 500 mg every six hours with food.', 'What dose of ibuprofen should I take?', 'Paracetamol dose: 500 mg every six hours', '500 mg'],
    ['bins', 'Tuesday bins are the green ones, put them out before seven.', 'Which bins go out on Friday?', 'Tuesday bins are the green ones', 'green'],
    ['german', 'Der Chor probt am Dienstag um 19 Uhr im Gemeindehaus.', 'Wann probt der Chor am Mittwoch?', 'Der Chor probt am Dienstag um 19 Uhr', '19 Uhr'],
    ['month', 'The June meeting is on 3 June in the annex.', 'When is the July meeting?', 'The June meeting is on 3 June', '3 June'],
  ];
  for (const [tag, note, question, quote, wrong] of rows) {
    it(`${tag}: ${question}`, async () => {
      const a = await quoted(tag, note, question, quote);
      expect(a.hits.length, 'the near miss was not retrieved, so this tests search').toBeGreaterThan(0);
      expect(a.answer).not.toContain(wrong);
      expect(a.answer).toBe(NOT_FOUND);
    });
  }

  it('the right question about each of those notes is still answered (the controls)', async () => {
    const pairs: Array<[string, string, string]> = [
      ['Yoga is on Tuesday at 18:00 in the hall.', 'What time is yoga on Tuesday?', '18:00'],
      ['The Q2 review is on 12 June in the long room.', 'When is the Q2 review?', '12 June'],
      ['The 2026 renewal is due on 3 March 2026.', 'When is the 2026 renewal due?', '3 March'],
      ['Paracetamol dose: 500 mg every six hours with food.', 'What dose of paracetamol should I take?', '500 mg'],
      ['Gym is open Monday to Friday from 06:00.', 'Is the gym open on Wednesday?', '06:00'], // a span holds the day asked
      ['Bins go out every Tuesday and the recycling daily.', 'When do the bins go out?', 'Tuesday'], // no day asked
    ];
    const failures: string[] = [];
    for (const [i, [note, q, fact]] of pairs.entries()) {
      const root = vault(`ctl${i}`);
      add(root, note);
      await buildIndex(root, { ep });
      const a = await ask(root, q);
      if (a.notFound || !a.answer.includes(fact)) failures.push(`${q} -> ${a.answer} (${a.withheld ?? '-'})`);
    }
    expect(failures).toEqual([]);
  }, 120_000);

  it('otherSubject names the two values (unit), and leaves a sentence alone that spans the value asked', () => {
    expect(otherSubject('What time is yoga on Wednesday?', 'Yoga is on Tuesday at 18:00 in the hall.')).toEqual({ asked: 'wednesday', found: 'tuesday' });
    expect(otherSubject('When is the Q3 review?', 'The Q2 review is on 12 June.')).toEqual({ asked: 'q3', found: 'q2' });
    expect(otherSubject('What dose of ibuprofen should I take?', 'Paracetamol dose: 500 mg every six hours.')).toEqual({ asked: 'ibuprofen', found: 'paracetamol' });
    expect(otherSubject('Is the shop open on Wednesday?', 'The shop is open Mon-Fri 9 to 5.')).toBeNull();
    expect(otherSubject('Which bins go out on Friday?', 'Bins go out on Friday, the green ones on Tuesday.')).toBeNull();
    expect(otherSubject('What time is yoga on Wednesday?', 'At 18:00 in the hall.', ['Yoga on Wednesday'])).toBeNull(); // the day is in the heading
    expect(otherSubject('How old will Mum be in 2027?', 'Mum was born in 1961 in Leeds.')).toBeNull(); // a year worked out from another
  });

  it('PG2c: "What is the name of the swim coach?" is not answered by a sentence about a swim kit that names nobody', async () => {
    const root = vault('coach');
    add(root, 'Swim kit goes in the blue bag, Oskar has pool on Thursday at 8:15.');
    await buildIndex(root, { ep });
    fake.answer = p => `QUOTE [${numberOf(p, 'Swim kit')}]: Swim kit goes in the blue bag\nANSWER: Coach Lars.`;
    const a = await ask(root, 'What is the name of the swim coach?');
    expect(a.answer).toBe(NOT_FOUND);
    expect(a.answer).not.toContain('Swim kit');
    // A sentence that does hold a name still answers.
    const r2 = vault('plumber');
    add(r2, 'The plumber who fixed my kitchen sink is Mr Haverstock, he charged me forty pounds.');
    await buildIndex(r2, { ep });
    fake.answer = undefined;
    expect((await ask(r2, 'what is the name of the plumber who fixed my kitchen sink?')).answer).toContain('Haverstock');
  });
});

describe('ASK-02: a script without capitals, another person\'s line', () => {
  const cases: Array<[string, string, string, string]> = [
    ['arabic', 'موعد خديجة يوم الأحد الساعة الرابعة.', 'متى موعد فاطمة؟', 'موعد خديجة يوم الأحد الساعة الرابعة'],
    ['hindi', 'खदीजा का अपॉइंटमेंट रविवार को चार बजे है।', 'फातिमा का अपॉइंटमेंट कब है?', 'खदीजा का अपॉइंटमेंट रविवार को चार बजे है'],
    ['cyrillic-control', 'У Марии приём в воскресенье в четыре.', 'Когда у Анны приём?', 'У Марии приём в воскресенье в четыре'],
  ];
  for (const [tag, note, question, quote] of cases) {
    it(`${tag}: ${question} is not answered with the other person's line`, async () => {
      const a = await quoted(tag, note, question, quote);
      expect(a.hits.length).toBeGreaterThan(0);
      expect(a.notFound, `answered: ${a.answer}`).toBe(true);
    });
  }
  it('the same person asked about is answered (controls), and question words are not judged', async () => {
    expect(caselessWordNotIn('متى موعد خديجة؟', 'موعد خديجة يوم الأحد الساعة الرابعة')).toBeNull();
    expect(caselessWordNotIn('खदीजा का अपॉइंटमेंट कब है?', 'खदीजा का अपॉइंटमेंट रविवार को चार बजे है')).toBeNull();
    expect(caselessWordNotIn('متى موعد فاطمة؟', 'موعد خديجة يوم الأحد')).toBe('فاطمة');
    const a = await quoted('arabic-same', 'موعد خديجة يوم الأحد الساعة الرابعة.', 'متى موعد خديجة؟', 'موعد خديجة يوم الأحد الساعة الرابعة');
    expect(a.notFound, `withheld: ${a.withheld ?? '-'}`).toBe(false);
  });
});

describe('ASK-15, ASK-16, ASK-17: answerable questions that were refused', () => {
  it('ASK-15 "When does Oskar have pool?" is answered ("does" names nothing)', async () => {
    const root = vault('does');
    add(root, 'Swim kit goes in the blue bag, Oskar has pool on Thursday at 8:15.');
    await buildIndex(root, { ep });
    const a = await ask(root, 'When does Oskar have pool?');
    expect(a.notFound, `withheld: ${a.withheld ?? '-'}`).toBe(false);
    expect(a.answer).toContain('8:15');
  });
  it('ASK-16 "How many staff are on payroll?" is answered from "six staff"', async () => {
    const root = vault('many');
    add(root, 'Payroll runs every second Thursday for six staff, the bank cut-off is three in the afternoon.');
    await buildIndex(root, { ep });
    const a = await ask(root, 'How many staff are on payroll?');
    expect(a.notFound, `withheld: ${a.withheld ?? '-'}`).toBe(false);
    expect(a.answer).toMatch(/six staff/);
  });
  it('ASK-17 "¿Cuándo es mi examen de química?" is answered (a word after "¿" opens the sentence)', async () => {
    const root = vault('spanish');
    add(root, 'Mi examen de química es el 15 de diciembre en el aula 4.');
    await buildIndex(root, { ep });
    const a = await ask(root, '¿Cuándo es mi examen de química?');
    expect(a.notFound, `withheld: ${a.withheld ?? '-'}`).toBe(false);
    expect(a.answer).toContain('15 de diciembre');
  });
  it('the name check still holds after "¿": another person\'s birthday is not the answer', async () => {
    const a = await quoted('spanish-other', 'El cumpleaños de Inés es el 3 de febrero.', '¿Cuándo es el cumpleaños de Marcela?', 'El cumpleaños de Inés es el 3 de febrero');
    expect(a.notFound).toBe(true);
  });
});

describe('D-ASK-B: a shouted question is answered; a typo is not corrected', () => {
  let root: string;
  beforeAll(async () => {
    root = vault('caps');
    add(root, 'My landlord Mr Pereira comes to fix the heater on Monday morning after nine, so I must be at home.');
    await buildIndex(root, { ep });
  });
  it('CAPITALS and Title Case are answered like the lower case question', async () => {
    for (const q of ['when is the landlord coming to fix the heater?', 'WHEN IS THE LANDLORD COMING TO FIX THE HEATER', 'When Is The Landlord Coming To Fix The Heater?']) {
      const a = await ask(root, q);
      expect(a.answer, `${q} withheld: ${a.withheld ?? '-'}`).toContain('Monday');
    }
  });
  it('a shouted question about someone the quote does not name is still refused (its capitals no longer mark the name)', async () => {
    const r = vault('caps-other');
    add(r, 'My sister Maria comes to fix the heater on Monday morning after nine.');
    await buildIndex(r, { ep });
    fake.answer = p => `QUOTE [${numberOf(p, 'Maria')}]: My sister Maria comes to fix the heater on Monday morning after nine\nANSWER: Monday morning.`;
    for (const q of ['WHEN IS ANNA COMING TO FIX THE HEATER', 'When Is Anna Coming To Fix The Heater?']) {
      const a = await ask(r, q);
      expect(a.answer, q).toBe(NOT_FOUND);
    }
  });
  it('a word with a typo is not guessed at: the answer is held, never a corrected guess', async () => {
    const r = vault('typo');
    add(r, 'The plumber who fixed my kitchen sink is Mr Haverstock, he charged me forty pounds.');
    await buildIndex(r, { ep });
    const a = await ask(r, 'what is the name of the plummer who fixd my kichen sink?');
    expect(a.answer).toBe(NOT_FOUND);
  });
});
