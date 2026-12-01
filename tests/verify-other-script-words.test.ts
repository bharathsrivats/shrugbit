// The answer check reads a quote written in the notes' own script (2026-11-20, development person F, Hindi notes): the thing a
// question asks about, written in Latin letters, is found in a note that writes it in Devanagari or kana by its sound, as names already
// are ("Gudiya's Kathak class" in "गुड़िया - कथक क्लास"), or by its word in that language ("birthday" in "जन्मदिन"): the time 7:00 was
// held as taken "from a note about something else". A quote about another thing is still held.
// Tried and rejected the same day: reading a month or a time of day written in Devanagari as saying "when". It let a wrong line through
// ("मिर्च-टमाटर की पौध - जुलाई में", chilli seedlings in July, for "When should I sow the marigold seeds?"): with no English word in a
// quote, the "does not say when" check is the only one that holds such a line, so it stays as it was.
import { describe, it, expect } from 'vitest';
import { verifyAnswer } from '../src/sentinel/verify.js';

const GARDEN = 'छत के गमले\nतुलसी 3 - रोज़ थोड़ा पानी\n\nगेंदा - बीज अक्टूबर के पहले-दूसरे हफ़्ते में बोना (बारिश के बाद), बड़े गमलों में';
const KATHAK = 'गुड़िया - कथक क्लास (आज से शुरू)\nहर शनिवार सुबह 7:00 से 8:00\nनृत्य भारती कथक केंद्र, दुर्गाकुंड';
const UNIFORM = 'Naya session - uniform school shop (Nagwa) se\nGudiya (Class 1): frock 24, belt, tie\nChintu (Class 6): shirt 30, pant waist 28';
const why = (v: ReturnType<typeof verifyAnswer>) => v.claims.map(c => c.why).join('; ');

describe('a quote in the notes\' own script', () => {
  it('a quote in Devanagari with no digit still does not say when (kept as it was)', () => {
    const v = verifyAnswer('When should I sow the marigold seeds on the terrace?', 'बड़े गमलों में [1]', [GARDEN]);
    expect(v.ok).toBe(false);
    expect(why(v)).toContain('does not say when');
  });
  it('the thing asked, in Devanagari, is found by its sound', () => {
    const v = verifyAnswer("What time is Gudiya's Kathak class?", 'हर शनिवार सुबह 7:00 से 8:00 [2]', [UNIFORM, KATHAK]);
    expect(why(v)).not.toContain('from a note about something else');
    expect(v.ok).toBe(true);
  });
  it('the thing asked, in that language\'s own word, counts ("birthday" in "जन्मदिन"); another thing still does not', () => {
    const LIST = 'जन्मदिन - सबके\nचिंटू - 8 फ़रवरी\nपिंकी (मौसी) - 19 दिसंबर';
    const ENGLISH = 'Rajeev birthday dinner booked at 8 pm, Sunday';
    const v = verifyAnswer("When is Pinki Mausi's birthday?", 'पिंकी (मौसी) - 19 दिसंबर [2]', [ENGLISH, LIST]);
    expect(why(v)).not.toContain('from a note about something else');
    expect(v.ok).toBe(true);
    const w = verifyAnswer("When is Pinki Mausi's anniversary?", 'पिंकी (मौसी) - 19 दिसंबर [2]', ['Rajeev anniversary dinner booked at 8 pm, Sunday', LIST]);
    expect(w.ok).toBe(false);
  });
  it('a number from a note in Devanagari about something else is still held', () => {
    const SCHOOL = 'गुड़िया - स्कूल\nहर दिन सुबह 7:00 बस';
    const v = verifyAnswer("What time is Gudiya's Kathak class?", 'हर दिन सुबह 7:00 बस [2]', ['Gudiya Kathak class fees: 500 per month', SCHOOL]);
    expect(v.ok).toBe(false);
  });
});
