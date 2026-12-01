// Answer checks from replaying a second code-blind person's 43 questions with the local model (2026-10-03): of the 11
// answers the app would have received, 6 were wrong and marked checked ("Freja's birthday is 3 March" from "Mum's birthday
// is 3 March"; the plumber's charge from a phone-repair quote), and 9 right ones were held back, most over the model's
// remarks about its excerpts. Each check has a look-alike that must pass.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dropCommentary, verifyAnswer } from '../src/sentinel/verify.js';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const held = (q: string, a: string, e: string[]) => { const v = verifyAnswer(q, dropCommentary(a), e); return v.ok ? null : (v.claims.find(c => !c.supported)?.why ?? v.leaks[0]); };

describe('whose thing the notes give', () => {
  it('a birthday asked as Ana\'s, answered from Mum\'s, is held', () => {
    expect(held("When is Ana's birthday?", "Ana's birthday is on 9 June. [1]", ['Mum\'s birthday is 9 June - send the card early. Photos of Ana for her.'])).toBe("the notes cited give Mum's birthday, not Ana's");
    expect(held("When is R's birthday?", 'On 9 June [1].', ['Mum\'s birthday is 9 June - send the card early.'])).toBe("the notes cited give Mum's birthday, not R's");
  });
  it('the owner\'s own, or a mention with no owner, passes', () => {
    expect(held("When is Mum's birthday?", '9 June. [1]', ['Mum\'s birthday is 9 June - send the card early. Photos of Ana for her.'])).toBeNull();
    expect(held("When is my mum's birthday?", "Your mum's birthday is on 9 June. [1]", ['Mum\'s birthday is 9 June - send the card early.'])).toBeNull();
    expect(held("When is Ana's birthday?", 'On 9 June [1].', ['Ana: birthday 9 June, wants a bike.'])).toBeNull();
  });
});

describe('a note about something else, when another names what is asked', () => {
  it('is held', () => {
    expect(held('How much did the electrician charge?', 'He charged 900 kr. [2]', ['Electrician - Bo Lund - Wed 3 June 8-10', 'Phone screen quote 900 kr at the shop'])).toBe('the notes cited are about something else');
    // An answer citing nothing is judged by what it draws on: the autumn list, not the sea-swimming list beside it.
    expect(held('When do I go sea swimming?', 'You go sea swimming every autumn.', ['For the sea (year round now): changing robe, neoprene socks, tow float, thermos, hat', 'Bring: binoculars, hat, thermos, ear muffs. Want to do this every autumn'])).toBe('the notes cited are about something else');
  });
  it('passes when no other note names it, or the other note is about the same person, or says the same event in other words', () => {
    expect(held('Where do I volunteer once a month?', 'At the Repair Café, first Saturday 10-13 [1].', ['Repair Café - 1st Saturday of the month, 10-13', 'Spare room once we have one?'])).toBeNull();
    expect(held('What vitamin D dose is Olu on now?', '2000 IU a day.', ['Oct: Olu vitamin D 1000 IU daily.', 'Dec: GP upped Olu to 2000 IU a day after the blood test.'])).toBeNull();
    expect(held("What time is Bruno's vet appointment?", 'Friday at 16:40.', ['Luna: vet Thursday 10:15 for her booster.', "Bruno's check-up moved to Friday 16:40."])).toBeNull();
  });
});

describe('the model\'s remarks about its excerpts', () => {
  it('are dropped, and the answer is judged without them', () => {
    const a = 'Your mum\'s birthday is on 3 March. [1]  Excerpt [1] directly states "Mum\'s birthday is 3 March". No other excerpt addresses the question, so this answer comes solely from that excerpt.';
    expect(dropCommentary(a)).toBe("Your mum's birthday is on 3 March. [1]");
    expect(held("When is my mum's birthday?", a, ["Mum's birthday is 3 March - post the card by 20 Feb."])).toBeNull();
    expect(dropCommentary('Based on the excerpts, you should get Jens the Lagavulin 16 [2]. This matches his taste.')).toBe('you should get Jens the Lagavulin 16 [2].');
    expect(dropCommentary('Yes, you work onshore now. [1] mentions your new job. [2] also indicates it.')).toBe('Yes, you work onshore now. [1]');
  });
  it('a remark that the notes do not say something stays, and remarks alone leave nothing', () => {
    expect(dropCommentary('There is no excerpt about turbines. The notes do not say how many turbines there are.')).toBe('The notes do not say how many turbines there are.');
    expect(dropCommentary('Excerpt [2] lists the gifts. The excerpts discuss the job.')).toBe('');
  });
});

describe('who does it', () => {
  it('a person the notes do not name for the question\'s verb is held', () => {
    expect(held("Who is covering my clients while I'm out?", 'Marco is covering your clients [1][2].', ['Out Mon-Wed; Sara covers the Delgado and Nguyen accounts.', 'Marco is out the same week for his wedding.'])).toBe('the notes name someone else for covering');
  });
  it('the one the notes name passes, and "Who is <name>?" is answered by saying who they are', () => {
    expect(held("Who is covering my clients while I'm out?", 'Sara is covering them [1].', ['Out Mon-Wed; Sara covers the Delgado and Nguyen accounts.', 'Marco is out the same week for his wedding.'])).toBeNull();
    expect(held('Who is Jonas Vad?', 'Jonas Vad is a teacher. [1]', ['Teacher: Jonas Vad'])).toBeNull();
  });
});

describe('smaller misreadings', () => {
  it('"yes" against "unsigned" is held; a "don\'t plan anything Thurs night" does not deny Thursday handball', () => {
    expect(held('Is the Halvorsen contract signed?', "Yes, it's signed [1].", ['Halvorsen contract still unsigned; legal wants changes to clause 7.'])).toBe('the notes say otherwise');
    expect(held('What does R do on Thursday nights?', 'R plays old boys handball, Thursdays 20:00-21:30 at Fourfelt-hallen.', ["R = carpenter, home by 15:30 Old boys handball Thursdays 20:00-21:30 at Fourfelt-hallen - don't plan anything Thurs night"])).toBeNull();
  });
  it('"Birgittes" is Birgitte\'s; "these days" and "you\'re" are not what a question or answer is about', () => {
    expect(held("How much sugar goes into Birgitte's æblekage?", '75 g [1].', ['Birgittes æblekage: 1 kg æbler, 75 g sukker'])).toBeNull();
    expect(held("How much sugar goes into Birgitte's æblekage?", '75 g [1].', ['Annes æblekage: 1 kg æbler, 75 g sukker'])).toBe('the notes cited do not mention Birgitte');
    expect(held('Which evening is my Danish class these days?', 'On Monday evenings, 17:30-20:00 [1].', ['Mon - me Danish 17:30-20:00 (from 7 Sept)'])).toBeNull();
    expect(held('Where are we going over the October school break?', "You're going to Mum's in Aberdeen during the October break [1].", ["Efterårsferie (week 42): Sat 10 - Sun 18 Oct at Mum's in Aberdeen"])).toBeNull();
    expect(held('Where are we going over the October school break?', "You're staying at Mum's in Aberdeen over the break [1].", ["Efterårsferie (week 42): Sat 10 - Sun 18 Oct at Mum's in Aberdeen"])).toBeNull();
  });
});

describe('notes in another language (a third live test, Polish, 2026-10-03)', () => {
  it('a name with a case ending ("Kuby" for Kuba) and a weekday in that language ("czwartki") support the answer', () => {
    expect(held('When does Kuba have swimming?', 'Kuba has swimming on Thursdays at 17:15 [1].', ['Basen dla Kuby: czwartki 17:15–18:00, pływalnia AWF.'])).toBeNull();
    expect(held('Kiedy Pączek ma szczepienie?', 'Pączek ma szczepienie w marcu [1].', ['Szczepienie Pączka co roku w MARCU, weterynarz Pazur.'])).toBeNull();
    expect(held("When is Carmen's dentist appointment?", 'Thursday the 12th at 9:30 [1].', ['Cita del dentista de Carmen: jueves 12 a las 9:30.'])).toBeNull();
  });
  it('the wrong day is still held, and in English notes a similar name is still another person', () => {
    expect(held('When does Kuba have swimming?', 'Kuba has swimming on Mondays at 17:15 [1].', ['Basen dla Kuby: czwartki 17:15–18:00, pływalnia AWF.'])).toBe('the notes do not say monday');
    expect(held('What does Anna love?', 'Anna loves the beach [1].', ['Annie loves the beach every summer.'])).toBe('Anna is not in the cited notes');
  });
});

describe('from blind answer set v7 (first run 10 of 28 wrong answers caught), in new examples', () => {
  it('the writer\'s own thing ("my") or someone else\'s favourite is not the asked person\'s', () => {
    expect(held("What's Grandpa's shoe size?", 'Size 44 [1].', ["My shoe size: 44, Grandpa's slippers are by the door"])).toBe("the notes cited give your own shoe, not Grandpa's");
    expect(held("What's Nomvula's favourite drink?", 'Rooibos [1].', ["Nomvula's visit: make Sipho's favourite drink, rooibos (he insists)", 'Nomvula drinks anything cold'])).toBe("the notes cited give Sipho's drink, not Nomvula's");
    expect(held("What's the person's shoe size?", '44 [1].', ['My shoe size: 44'])).toBeNull();
  });
  it('a note covering less of the question than another, unless the other is older', () => {
    expect(held('What time is the game on Sunday?', 'At 15:00 on Sunday [2].', ['Kit for the game: boots, shin pads, Sunday', 'Sunday: lunch at Gogo from 15:00'])).toBe('the notes cited are about something else');
    expect(held("What's the office door code now?", '7281.', ['2024: office door code 4410', '2025: new lock fitted, the code is now 7281'])).toBeNull();
  });
  it('a newer note on the same thing that says otherwise', () => {
    expect(held('Who leads the Tuesday choir now?', 'Ingrid leads it [1].', ['Choir (Tue): led by Ingrid', 'From Sept: Ingrid moved to Bergen, Hanne leads the Tuesday choir now'])).toBe('a newer note says otherwise');
    expect(held('When is Ola\'s swimming this school year?', 'Tuesdays at 16:30 [1].', ['Ola swim 2025/26: Tuesdays 16:30', 'Ola swim 2026/27: Thursdays 17:15'])).toBe('a newer note says otherwise');
    expect(held('Who leads the Tuesday choir now?', 'Hanne leads it [2].', ['Choir (Tue): led by Ingrid', 'From Sept: Ingrid moved to Bergen, Hanne leads the Tuesday choir now'])).toBeNull();
  });
  it('"yes" to something only planned or due', () => {
    expect(held('Did I book the vet for Rex?', 'Yes, you booked it [1].', ['Vet for Rex: need to book before the 12th'])).toBe('the notes say it is planned, not done');
    expect(held('Have I paid the plumber?', 'Yes.', ['Plumber invoice: to pay by Friday'])).toBe('the notes say it is planned, not done');
    expect(held('Did I book the vet for Rex?', 'Yes, booked for the 10th [1].', ['Vet for Rex booked for the 10th, 9:30'])).toBeNull();
  });
});

describe('from the third and fourth live people (2026-10-03), in new examples', () => {
  it('the owned thing is the last word: a grade 12 prize giving is not the grade 12 farewell', () => {
    expect(held("When is Thabo's grade 12 farewell?", 'On Friday 21 November [1].', ['Thabo grade 12 prize giving: Friday 21 November, 18:00, school hall'])).toBe('the notes cited do not mention farewell');
    expect(held("When is Thabo's grade 12 farewell?", 'Friday 28 November [1].', ['Thabo grade 12 farewell dance: Friday 28 November, 19:00'])).toBeNull();
  });
  it('a question asking when wants a when', () => {
    expect(held("When's my sister's wedding again?", "Your sister's wedding was in Durban [1].", ["Zanele's wedding in Durban, umabo at Gogo's the next day"])).toBe('the answer does not say when');
    // A relation in the question and a name in the note may be one person: "my sister's" and "Zanele's".
    expect(held("When's my sister's wedding?", 'On 14 March, in Durban [1].', ["Zanele's wedding: 14 March, Durban"])).toBeNull();
  });
});

describe('an app asking, through the connection', () => {
  let fake: FakeOllama;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  const roots: string[] = [];
  beforeAll(async () => { fake = await startFakeOllama(); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
  afterAll(async () => { await fake.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });

  it('gets the answer without the remarks, never an answer about someone else\'s birthday, and nothing for remarks alone', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-live-c-'));
    setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
    roots.push(root);
    const n = addItem({ kind: 'note', text: "Mum's birthday is 3 March - post the card by 20 Feb. She likes photos of Freja.", share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
    resetInteractive();
    await buildIndex(root, {});
    createGrant({ vendor: 'Live C test', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['family'], mode: 'read', allowAnswers: true }, root);
    const grant = loadGrants(root).find(g => g.vendor === 'Live C test')!;
    const ask = async (question: string) => {
      resetRateLimits();
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question } } }, { root, grant, surface: 'mcp-http' }) as { result: { content: Array<{ text: string }> } };
      return r.result.content[0].text;
    };
    try {
      fake.answer = p => (/Freja's birthday/.test(p) ? "Freja's birthday is on 3 March. [1]"
        : /Question: What should I post/.test(p) ? 'Excerpt [1] lists the card and the photos.'
          : 'Your mum\'s birthday is on 3 March. [1]  Excerpt [1] directly states it. No other excerpt addresses the question, so this answer comes solely from that excerpt.');
      expect(await ask("When is my mum's birthday?")).toBe("Your mum's birthday is on 3 March. [1]");
      expect(await ask("When is Freja's birthday?")).toBe('NOT IN MY NOTES');
      // The note is found and the model replies, but only about its excerpt: nothing is left to send. That is free mode, which
      // this was written for (2026-10-03); in quote mode (the default since 2026-10-10) the quoted words are the answer.
      const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
      process.env.SHRUGBIT_ANSWER_MODE = 'free';
      try { expect(await ask('What should I post to Mum for her birthday?')).toBe('NOT IN MY NOTES'); }
      finally { if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode; }
    } finally { fake.answer = undefined; }
  }, 60_000);
});
