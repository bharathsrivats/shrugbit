// Answers in English from notes written in another script (2026-10-03). The check compared words, names, weekdays and dates
// in Latin letters only, so a right answer from a Hindi or Japanese note was held ("the notes do not say thursday" for
// "गुरुवार", "Priya is not in the cited notes" for "प्रिया", "Potatoes" taken for a name), and full-width or Devanagari digits
// were not numbers. Found by a probe before two code-blind people writing in Devanagari and Japanese script were tested.
// Wrong answers from the same notes must still be held: each right case has a wrong twin.
import { describe, it, expect } from 'vitest';
import { verifyAnswer } from '../src/sentinel/verify.js';

const held = (q: string, a: string, e: string[]) => { const v = verifyAnswer(q, a, e); return v.ok ? null : (v.claims.find(c => !c.supported)?.why ?? v.leaks[0]); };

describe('notes in Devanagari', () => {
  const checkup = ['डॉक्टर शर्मा के पास गुरुवार को चेकअप'];
  it('weekdays, names and months read as written there', () => {
    expect(held('When is my checkup with Dr Sharma?', 'Thursday [1].', checkup)).toBeNull();
    expect(held('When is Priya coming?', 'Priya comes on Sunday [1].', ['प्रिया रविवार को आएगी'])).toBeNull();
    expect(held("When is Dadi's birthday?", 'On 18 November [1].', ['दादी का जन्मदिन १८ नवंबर'])).toBeNull();
    expect(held('What vegetables do I need?', 'Potatoes, onions, tomatoes and coriander [1].', ['सब्ज़ी: आलू, प्याज़, टमाटर, धनिया'])).toBeNull();
  });
  it('a wrong day, name or date is still held', () => {
    expect(held('When is my checkup with Dr Sharma?', 'Friday [1].', checkup)).toBe('the notes do not say friday');
    expect(held('When is Priya coming?', 'Neha comes on Sunday [1].', ['प्रिया रविवार को आएगी'])).toBe('Neha is not in the cited notes');
    expect(held("When is Dadi's birthday?", 'On 18 December [1].', ['दादी का जन्मदिन १८ नवंबर'])).toBe('the date 18 December does not follow from the cited notes');
  });
});

describe('notes in Japanese script', () => {
  it('a date, a time and a weekday read as written there, in full-width digits too', () => {
    expect(held('When is my hospital appointment?', 'On 19 November at 10:30, a Thursday [1].', ['１１月１９日（木）１０：３０ 病院'])).toBeNull();
    expect(held('When is payday?', 'The 25th [1].', ['給料日は25日'])).toBeNull();
    expect(held('Who is coming on Saturday?', 'Ken-chan [1].', ['土曜にケンちゃんが来る'])).toBeNull();
  });
  it('a wrong date, time or weekday is still held', () => {
    expect(held('When is my hospital appointment?', 'On 20 November [1].', ['１１月１９日（木）１０：３０ 病院'])).toBe('the date 20 November does not follow from the cited notes');
    expect(held('When is my hospital appointment?', 'Friday 19 November [1].', ['１１月１９日（木）１０：３０ 病院'])).toBe('the notes do not say friday');
    expect(held('When is payday?', 'The 26th [1].', ['給料日は25日'])).toBe('the number 26 is not in the cited notes');
  });
});

describe('notes in Cyrillic', () => {
  it('a name and a weekday read as written there; a wrong name is held', () => {
    expect(held('When does Natasha visit?', 'Natasha visits on Thursday [1].', ['Наташа приедет в четверг'])).toBeNull();
    expect(held('When does Natasha visit?', 'Natalya visits on Thursday [1].', ['Наташа приедет в четверг'])).toBe('Natalya is not in the cited notes');
  });
});
