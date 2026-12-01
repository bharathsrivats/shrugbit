// Three checks an answer to an app must pass, found by blind answer set v5 and a live test with a second code-blind person
// (2026-10-03). Each wrong answer here was marked checked before: "yes" where the note says it did not happen; an answer
// about something other than what the question asks about; a fact taken from the note about someone or somewhere else.
// Each has a look-alike that must still pass.
import { describe, it, expect } from 'vitest';
import { verifyAnswer } from '../src/sentinel/verify.js';

const held = (q: string, a: string, e: string[]) => { const v = verifyAnswer(q, a, e); return v.ok ? null : (v.claims.find(c => !c.supported)?.why ?? v.leaks[0]); };

describe('"yes" where the note says it did not happen', () => {
  it('is held', () => {
    expect(held('Did the plumber come on Tuesday?', 'Yes, he came on Tuesday.', ["Plumber didn't show on Tuesday, rebooked for Friday."])).toBe('the notes say otherwise');
    expect(held('Did Ana go to the reunion?', 'Yes, Ana went.', ['Whole class at the reunion except Ana, who had the flu.'])).toBe('the notes say otherwise');
    expect(held('Is the concert still on?', 'Yes, it is on.', ['Concert cancelled, refunds by email.'])).toBe('the notes say otherwise');
  });
  it('passes when the note agrees, even with a "not" in another sentence', () => {
    expect(held('Did she pass the exam?', 'Yes, she passed the exam.', ['Passed the exam! Not easy though.'])).toBeNull();
    expect(held('Did the plumber come on Tuesday?', 'Yes, he came on Tuesday.', ['Plumber came on Tuesday, fixed the leak.'])).toBeNull();
  });
});

describe('an answer about something other than what is asked', () => {
  it('is held: the thing after a possessive must be in the notes, and a question must share a word with them', () => {
    // The live test: a flight's landing given as the birthday, a swimming-gear list given as the October plans.
    expect(held("When's her mum's birthday?", "Her mum's birthday is on Wednesday, May 20th. [1]", ['Mum lands Billund Wed 20 May 13:40'])).toBe('the notes cited do not mention birthday');
    expect(held('Where are they going over the October school break?', 'The person is going to the sea (year round now). [1]', ['Swimming wish list: neoprene gloves and socks, a tow float. Sea year round now.'])).toBe('the notes cited are about something else');
    expect(held("When is Kofi's housewarming?", 'Saturday 14 June.', ["Kofi's flight lands Saturday 14 June."])).toBe('the notes cited do not mention housewarming');
  });
  it('passes the same questions from the right notes, and "next", "who\'s" and a word for the same event are understood', () => {
    expect(held("When is Kofi's housewarming?", 'Saturday 14 June at 7pm.', ["Kofi's housewarming: Saturday 14 June, 7pm."])).toBeNull();
    expect(held("When's her mum's birthday?", 'On 3 March.', ['Mum turns 70 on 3 March.'])).toBeNull();
    expect(held("When is Søren's next dentist appointment?", 'On 12 November at 3:40.', ['Søren dentist moved to 12 November, 3:40.'])).toBeNull();
    expect(held("Who's hosting the dinner?", 'Auntie Mae is hosting.', ['Dinner at Auntie Mae this year.'])).toBeNull();
  });
});

describe('a fact taken from the note about someone or somewhere else', () => {
  it('is held', () => {
    expect(held("Which gate is Lena's flight?", 'Gate 12.', ['Lena: flight LH440, gate 31.', 'Tom: flight BA12, gate 12.'])).toBe('the answer takes 12 from a note about something else');
    // An answer citing nothing is judged by the note it draws on (the Bergen line), which does not name Oslo at all.
    expect(held('Which hotel are we in for Oslo?', 'Hotel Bryggen, for two nights.', ['Bergen: Hotel Bryggen, 2 nights.', 'Oslo: Grand Kvartal, 3 nights.'])).toBe('the notes cited do not mention Oslo');
    expect(held('Which hotel are we in for Oslo?', 'Hotel Bryggen, for two nights [1][2].', ['Bergen: Hotel Bryggen, 2 nights.', 'Oslo: Grand Kvartal, 3 nights.'])).toBe('the answer takes bryggen from a note about something else');
  });
  it('passes a fact from a later note about the same thing that does not repeat the name', () => {
    expect(held("What time is Mia's swimming lesson now?", 'Thursdays at 4:30.', ['8/28 Mia swimming w/ coach Dara tues 4pm', '9/30 swimming moved to Thursdays 4:30 (Dara changed the pool slots)'])).toBeNull();
  });
});

// The same three checks held back six right answers from answer sets v1 to v3 (written before them), found when the sets
// were scored again: a question about a kind of thing ("title", "money"), a note in German, a two-part question, and an
// age worked out from two notes. Each is here with a new one like it; the wrong answers above are still held.
describe('right answers the three checks must not hold back', () => {
  it('a question about a property ("title", "job") is answered with its value, which the notes need not call by that name', () => {
    expect(held("What is Tom's new title?", 'Tom is now director of sales [1][2].', ['Tom moved to the Denver office in May.', 'Tom was promoted to director of sales last week.'])).toBeNull();
    expect(held("What is Ana's job now?", 'She is a nurse at St Mary\'s.', ["Ana started as a nurse at St Mary's in March."])).toBeNull();
  });
  it('notes in German or Danish are not judged by English words', () => {
    expect(held("How much was last year's tax back-payment?", '640 euros [1].', ['Die Nachzahlung vom letzten Jahr waren 640 Euro.'])).toBeNull();
    expect(held("When is Lars's dentist appointment?", 'On 12 November at 9 [1].', ['Lars skal hos tandlægen 12. november kl. 9.'])).toBeNull();
  });
  it('"money" and "family" are found in what the notes say of them', () => {
    expect(held('What money has changed hands with family recently?', 'Mom lent you 3k for the deposit [1], and Kai borrowed 200 from you in June [2].', ['Mom lent me 3k for the deposit.', 'Kai borrowed 200 from me in June.'])).toBeNull();
    expect(held('What did the family spend money on this autumn?', 'Mum bought a new boiler for 2,400 [1].', ['Mum bought a new boiler, 2,400 installed.'])).toBeNull();
  });
  it('each part of a two-part question is judged by its own names', () => {
    expect(held('Who covers my accounts, and is Marco around that week?', 'Sara covers the Delgado and Nguyen accounts [1]. Marco is out the same week for his wedding [2].', ['Out Mon–Wed; Sara covers the Delgado and Nguyen accounts.', 'Marco is out the same week for his wedding.'])).toBeNull();
    expect(held('Who is picking up the kids, and when does Lena land?', 'Omar is picking up the kids [1]. Lena lands at 18:40 [2].', ['Omar picks up the kids Friday.', 'Lena lands 18:40 at Kastrup.'])).toBeNull();
    // A part that takes its fact from someone else's note is still held.
    expect(held("Who is picking up the kids, and which gate is Lena's flight?", "Omar is picking up the kids [1]. Lena's flight is at gate 12 [2].", ['Omar picks up the kids Friday.', 'Tom: flight BA12, gate 12.', 'Lena: flight LH440, gate 31.'])).toBe('the answer takes 12 from a note about something else');
  });
  it('a note on what the question asks about, naming no one, may give a fact', () => {
    expect(held('How old will Kofi be at the party?', 'Kofi will be 7 at the party: born June 2, 2019 [1], party on June 7, 2026 [2].', ['Kofi was born June 2, 2019.', 'Party is June 7, 2026 at the park.'])).toBeNull();
  });
});
