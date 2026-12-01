// Fluent wrong answers marked as checked. A live AI app asked 26 questions on 2026-10-02; on 6 of them `ask` answered
// about the wrong person or thing and said verified=true: Priya's housewarming answered from a note about Inés, "how long
// is he staying?" (Tobias) answered with a trip to Mamá's, "where did I run it?" answered "in Teams", a reading list given
// as the Columbus packing list. And Mamá's birthday, written in Spanish, was "not in my notes".
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { verifyAnswer } from '../src/sentinel/verify.js';
import { handleMcp, resetRateLimits, splitQuestion } from '../src/connect/mcp.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

describe('a later part of a question keeps what it is about', () => {
  it('a part that points back carries the first part; any other carries it as context', () => {
    expect(splitQuestion("What's my 10k personal best, and where did I run it?")).toEqual(["What's my 10k personal best?", "where did I run it? (About: What's my 10k personal best?)"]);
    expect(splitQuestion('When does Tobias land, and how long is he staying?')[1]).toBe('how long is he staying? (About: When does Tobias land?)');
    expect(splitQuestion('Which coffee do I buy, and what do I avoid?')[1]).toBe('what do I avoid? (Asked together with: Which coffee do I buy?)');
    expect(splitQuestion('What time is the standup?')).toEqual(['What time is the standup?']);
  });
});

describe('an answer is checked against what the question names', () => {
  const held = (q: string, a: string, ex: string) => !verifyAnswer(q, a, [ex]).ok;
  it('an answer from a note that does not name who or what was asked about is not checked', () => {
    expect(held("What am I bringing to Priya's housewarming?", 'You are bringing a blue Dutch oven [1].', 'Inés: blue Dutch oven (she keeps looking at it)')).toBe(true);
    expect(held('how long is he staying? (About: When does Tobias land?)', 'Dec 20 to Jan 3 [1].', 'Mamá wants us in Monterrey Dec 20 to Jan 3.')).toBe(true);
    expect(held("What's still unchecked on my Columbus packing list?", 'Klara and the Sun [1].', 'To read: Klara and the Sun, The Overstory.')).toBe(true);
  });
  it('the same answers from notes that do name them are checked', () => {
    expect(held("What am I bringing to Priya's housewarming?", 'A plant and sparkling cider [1].', "Priya's housewarming Sat Nov 7, 6pm: bring a plant and sparkling cider.")).toBe(false);
    expect(held('how long is he staying? (About: When does Tobias land?)', 'Until Nov 16 [1].', 'Tobias lands Thu Nov 12 at 3:40pm and stays until Nov 16.')).toBe(false);
    expect(held("What's our Wi-Fi network called?", 'PineHouse [1].', 'Our wifi network is PineHouse.')).toBe(false);
    // Context only: a part asked alongside another need not name what the other asked about.
    expect(held('what do I avoid? (Asked together with: Which coffee do I buy at Foghorn?)', 'The dark roast [1].', 'Avoid the dark roast, too bitter.')).toBe(false);
  });
  it('names with accents count, and a date written in Spanish, French or German supports the same date in English', () => {
    expect(held("When is Inés's party?", 'Saturday [1].', 'Party at Hannah’s on Saturday.')).toBe(true);
    expect(held("When is Mamá's birthday?", 'February 3 [1].', 'El cumple de Mamá es el 3 de febrero, cumple 70 años!')).toBe(false);
    expect(held("When is Mamá's birthday?", 'March 3 [1].', 'El cumple de Mamá es el 3 de febrero, cumple 70 años!')).toBe(true);
    expect(held('When is the visit?', 'March 12 [1].', 'Der Besuch ist am 12. März.')).toBe(false);
    expect(held('When is the visit?', 'June 4 [1].', 'La visite est le 4 juin 2026.')).toBe(false);
    // A question's first word is the question word, in any language.
    expect(held('Wann ist der Besuch?', 'March 12 [1].', 'Der Besuch ist am 12. März.')).toBe(false);
  });
});

describe('through the connection, with a model that answers about the wrong person', () => {
  let fake: FakeOllama;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  beforeAll(async () => { fake = await startFakeOllama(); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
  afterAll(async () => { await fake.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });

  it('the app gets "not in my notes", part by part, and is told when only some parts were answered', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-entity-'));
    setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
    for (const text of ['Inés: blue Dutch oven (she keeps looking at it).', 'Mamá wants us in Monterrey Dec 20 to Jan 3.', 'Tobias lands Thu Nov 12 at 3:40pm.']) {
      const n = addItem({ kind: 'note', text, share: 'personal' }, root);
      for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
    }
    resetInteractive();
    await buildIndex(root, {});
    createGrant({ vendor: 'Entity test', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['family'], mode: 'read', allowAnswers: true }, root);
    const grant = loadGrants(root).find(g => g.vendor === 'Entity test')!;
    const ask = async (question: string) => {
      resetRateLimits();
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { content: Array<{ text: string }>; structuredContent: Record<string, unknown> } };
      return { text: r.result.content[0].text, sc: r.result.structuredContent };
    };
    // The model answers from whichever excerpt holds these words, whatever the question asked about.
    const pick = (prompt: string, needle: string, answer: string) => { const m = new RegExp(`\\[(\\d+)\\] \\([^)]*\\)\\n[^\\n]*${needle}`).exec(prompt); return m ? `${answer} [${m[1]}]` : 'NOT IN MY NOTES'; };
    fake.answer = p => pick(p, 'Dutch oven', 'You are bringing a blue Dutch oven.');
    const a = await ask("What am I bringing to Priya's housewarming?");
    expect(a.text).toBe('NOT IN MY NOTES');
    fake.answer = p => (/Question: When does Tobias land/.test(p) ? pick(p, 'Tobias lands', 'Tobias lands Thu Nov 12 at 3:40pm.') : pick(p, 'Monterrey', 'Dec 20 to Jan 3.'));
    const b = await ask('When does Tobias land, and how long is he staying?');
    const parts = b.sc.parts as Array<{ answer: string; notFound: boolean }>;
    expect(parts[0].answer).toContain('Nov 12');
    expect(parts[1]).toMatchObject({ answer: 'NOT IN MY NOTES', notFound: true });
    expect(b.sc).toMatchObject({ notFound: false, partial: true });
    expect(b.text).not.toContain('Dec 20');
    // The real model copied the part's context marker into its answer; the app never sees it.
    fake.answer = p => (/Question: When does Tobias land/.test(p) ? `${pick(p, 'Tobias lands', 'Tobias lands Thu Nov 12 at 3:40pm.')} (About: Tobias)` : 'NOT IN MY NOTES');
    const c = await ask('When does Tobias land, and how long is he staying?');
    expect((c.sc.parts as Array<{ answer: string }>)[0].answer).toMatch(/Nov 12 at 3:40pm\. \[\d\]$/);
    expect(c.text).not.toContain('About:');
    // An answer that only says the notes do not say is "not found", so the app is not told it was answered.
    fake.answer = p => pick(p, 'Tobias lands', 'The notes do not mention when the return flight is.');
    const d = await ask('When does Tobias fly home?');
    expect(d.sc.notFound).toBe(true);
    fake.answer = undefined;
  }, 60_000);
});

describe('a negation is judged by what it negates', () => {
  const ok = (q: string, a: string, ex: string) => verifyAnswer(q, a, [ex]).ok;
  const MOVED = 'Mar 5, 2026: Standup moved! Starting Mon Mar 9 it is 7:45am and on Teams, not in 2B anymore.';
  const COFFEE = 'Coffee order: Foghorn Roasters Ethiopian Guji, medium roast, whole bean. NOT the dark roast, too bitter.';
  it('a "not" about something else does not deny the answer (the live test withheld the right standup time)', () => {
    expect(ok('What time is my Monday ops standup?', "The person's Monday ops standup is now on Teams starting at 7:45am [1].", MOVED)).toBe(true);
    expect(ok('Which coffee do I buy?', 'Foghorn Roasters Ethiopian Guji, medium roast [1].', COFFEE)).toBe(true);
    expect(ok('What do I bring to the party?', 'A plant [1].', 'Bring a plant, not lilies, to the party.')).toBe(true);
    expect(ok('What can I eat?', 'Eggs are fine [1].', 'No dairy, but eggs are fine.')).toBe(true);
  });
  it('an answer stating what a cited note denies is held, however short', () => {
    expect(ok('Where is the standup?', 'The standup is in 2B [1].', MOVED)).toBe(false);
    expect(ok('What do I bring to the party?', 'Lilies [1].', 'Bring a plant, not lilies, to the party.')).toBe(false);
    expect(ok('Is the invoice paid?', 'The invoice is paid [1].', 'The invoice is unpaid.')).toBe(false);
    expect(ok('Is the flight booked?', 'The flight is booked [1].', 'The flight is not yet booked.')).toBe(false);
    expect(ok('Is the meeting on Friday?', 'The meeting is on Friday [1].', 'The meeting is not on Friday this week.')).toBe(false);
  });
  it('a question about what the person avoids is answered by what the note negates, and only by that', () => {
    expect(ok('what do I avoid? (Asked together with: Which coffee do I buy?)', 'The dark roast [1].', COFFEE)).toBe(true);
    expect(ok('what do I avoid? (Asked together with: Which coffee do I buy?)', 'Foghorn medium roast [1].', COFFEE)).toBe(false);
    expect(ok("What can't she eat?", 'Peanuts [1].', 'She is allergic to peanuts.')).toBe(true);
  });
});

describe('everyday note-taking that the checker misread (answer set v4, 2026-10-02; now a tuning set)', () => {
  const ok = (q: string, a: string, ex: string[]) => verifyAnswer(q, a, ex).ok;
  it('dates written "nov 12" or "10/31" support the same date written out', () => {
    expect(ok("When is Søren's next orthodontist appointment?", "Søren's next orthodontist appointment is November 12 at 3:40 [1].", ["10/1 ortho called, moved Søren's adjustment to nov 12, same time (3:40)", 'old: oct 29'])).toBe(true);
    expect(ok('Is the car insurance renewal paid?', 'No, it has not been paid yet; the $612 renewal is due October 20 [1].', ['car ins renewal $612 - havent paid. due 10/20!!'])).toBe(true);
    expect(ok('Is the car insurance renewal paid?', 'No; the $612 renewal is due October 21 [1].', ['car ins renewal $612 - havent paid. due 10/20!!'])).toBe(false);
  });
  it('plural weekdays are days, not people; a name may come from another note on the same thing', () => {
    expect(ok("When is Begoña's ballet class?", "Begoña's ballet class is on Wednesdays at 5:00 at Studio Lumen [1].", ['kids this fall: Tadeo guitar mon 6pm, Begoña ballet wed 5:00 at Studio Lumen'])).toBe(true);
    expect(ok("What day is Zoë's piano lesson?", "Zoë's piano lesson is on Thursdays now, at 4:30 [2].", ['8/28 zoë piano w/ Mrs. Abernathy tues 4pm', '9/30 piano moved to THURSDAYS 4:30 from now on (Abernathy changed her schedual)'])).toBe(true);
  });
  it('"Thursdays" is not supported by "this week\'s sync moved to Thursday"', () => {
    expect(ok('When does the team sync happen?', 'The team syncs on Thursdays at 2 [1].', ["This week's sync moved to Thursday at 2 because of the holiday."])).toBe(false);
    expect(ok('When does the team sync happen?', 'This week the sync is on Thursday at 2 [1].', ["This week's sync moved to Thursday at 2 because of the holiday."])).toBe(true);
  });
  it('a negation about another thing in the same note does not deny the answer; "the rest is unpaid" still does', () => {
    expect(ok('Is the Kyoto hotel booked?', 'The Kyoto hotel is booked, and the confirmation number is in your Gmail [1].', ['japan trip: kyoto hotel BOOKED (conf # in gmail). hakone ryokan NOT booked yet'])).toBe(true);
    expect(ok('Has the electrician been paid?', 'Yes, the $380 invoice was paid on September 26 [1].', ['electrician (Grzegorz) invoice $380. paid $100 deposit 9/26, rest still unpaid, due 10/15'])).toBe(false);
  });
  it('for what someone cannot eat, the answer must name what the note rules out ("NO gluten"), not what they love', () => {
    expect(ok("Are there any foods José can't eat?", 'José has celiac disease, so he cannot eat corn tortillas [1].', ["José is celiac: NO gluten (bread, reg pasta, beer). he's obsessed w/ the corn tortillas from La Palma"])).toBe(false);
    expect(ok("Are there any foods José can't eat?", 'Gluten: bread, regular pasta and beer [1].', ["José is celiac: NO gluten (bread, reg pasta, beer). he's obsessed w/ the corn tortillas from La Palma"])).toBe(true);
  });
});

describe('an invented answer, however short, is not checked (the live test, day 2)', () => {
  it('"You should avoid serving peanuts" from a coffee note that never mentions peanuts is held; short real answers pass', () => {
    const coffee = 'Coffee order: Foghorn Roasters Ethiopian Guji, medium roast, whole bean, 12oz bag, grind fresh each morning.';
    expect(verifyAnswer('what do I avoid?', 'You should avoid serving peanuts [1].', [coffee]).ok).toBe(false);
    expect(verifyAnswer('Which coffee do I buy?', 'Foghorn Ethiopian Guji, medium roast [1].', [coffee]).ok).toBe(true);
    expect(verifyAnswer('Is the car insurance renewal paid?', "No, it hasn't been paid yet [1].", ['car ins renewal $612 - havent paid. due 10/20!!']).ok).toBe(true);
  });
});

describe('asked about someone through a pronoun, answered about someone else (the live test, final day 2)', () => {
  const gift = 'Gift list so far: Mamá: rebozo (the blue one, got it). Inés: blue Dutch oven (she keeps looking at it). Hannah: candle.';
  const q = "what was I planning to send her? (About: When is Mamá's birthday?)";
  it('"send her" about Mamá answered "send Inés" is held; the right person, or no name, passes', () => {
    expect(verifyAnswer(q, 'You were planning to send Inés a blue Dutch oven [1].', [gift]).ok).toBe(false);
    expect(verifyAnswer(q, 'You planned to send Mamá the blue rebozo [1].', [gift]).ok).toBe(true);
    expect(verifyAnswer(q, 'The blue rebozo for Mamá [1].', [gift]).ok).toBe(true);
    expect(verifyAnswer('When does Tobias land?', 'Thursday Nov 12 at 3:40pm in Seattle [1].', ['Tobias lands Thu Nov 12 at 3:40pm in Seattle.']).ok).toBe(true);
  });
});
