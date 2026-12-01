// Names and languages across scripts (2026-11-18, development persons F and G): "Gudiya" is "गुड़िया" (the nukta d is written d in Latin
// letters), "Kanpur" is "कानपुर" (kaanapur: Hindi drops the middle vowel), and "Chinese" in "my Chinese lesson" is a language, not a person,
// so it need not be found in a line written in Japanese. Names that differ stay different.
import { describe, it, expect } from 'vitest';
import { latinOf, sameSound } from '../src/sentinel/translit.js';
import { nameNotIn } from '../src/sentinel/verify.js';

describe('Hindi names in Latin letters', () => {
  it('Gudiya is गुड़िया and Kanpur is कानपुर', () => {
    expect(sameSound('gudiya', latinOf('गुड़िया'))).toBe(true);
    expect(sameSound('kanpur', latinOf('कानपुर'))).toBe(true);
    expect(nameNotIn("What time is Gudiya's Kathak class?", 'गुड़िया - कथक क्लास')).toBeNull();
    expect(nameNotIn('Which coach do we have for the Kanpur trip?', 'कानपुर जाने वाली ट्रेन: कोच B3')).toBeNull();
  });
  it('different names stay different', () => {
    expect(sameSound('gudiya', latinOf('चिंटू'))).toBe(false);
    expect(sameSound('kanpur', latinOf('लखनऊ'))).toBe(false);
    expect(nameNotIn("What time is Gudiya's Kathak class?", 'चिंटू - मैथ्स ट्यूशन')).toBe('Gudiya');
    expect(nameNotIn("When is Riya's wedding?", 'प्रिया की शादी 26 नवंबर')).toBe('Riya');
  });
});

describe('a language is not a person', () => {
  it('"my Chinese lesson" needs no name in a line written in Japanese', () => {
    expect(nameNotIn('When is my Chinese lesson each week?', '毎週水曜 20:30〜21:20（林先生）')).toBeNull();
  });
  it('a person is still a person', () => {
    expect(nameNotIn('When is Ken lesson each week?', '毎週水曜 20:30〜21:20（林先生）')).toBe('Ken');
  });
});
