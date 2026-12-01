// The rules read hostile text in time (2026-10-09). Three single patterns read a long unbroken run once for every place a
// match could start: 20,000 capital letters with no "@" held the email rule for most of a second and 200,000 (the most of a
// note the rules read) for over half a minute; "A_PASS" and "पिन:" repeated did the same to the settings-file and Hindi
// password rules. A pasted key or an image written out as text in an export is such a run, and the rules run on every note
// that is sorted, so one note could stall the person's Shrugbit. Each is now found in code that reads the text once. The old
// patterns are kept here as the reference: on random text the new code must find exactly what they found, in the same places.
import { describe, it, expect } from 'vitest';
import { detectRanges, emailAddresses, settingsSecrets, hindiPasswords, type Detection } from '../src/context/silo.js';

const REFERENCE = {
  email: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
  settings: /\b[A-Z][A-Z0-9_]*(?:PASS|PASSWD|PASSWORD|PWD|SECRET|TOKEN|APIKEY|API_KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*\S{4,}/g,
  hindi: /(?:पासवर्ड|पासकोड|पिन(?!\s*कोड))\s*[:：=]\s*(?=\S*[\d०-९!@#$%^&*_])\S+/gu,
};
const ranges = (ds: Detection[]) => ds.map(d => `${d.start}-${d.end}`).join(',');
const reference = (re: RegExp, t: string) => [...t.matchAll(re)].map(m => `${m.index}-${(m.index ?? 0) + m[0].length}`).join(',');

// mulberry32: a 32-bit generator that stays exact in JavaScript numbers, so a failure can be replayed from its seed.
function generator(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}
function randomTexts(seed: number, alphabet: string[], count: number): string[] {
  const rnd = generator(seed);
  return Array.from({ length: count }, () => Array.from({ length: 2 + rnd(14) }, () => alphabet[rnd(alphabet.length)]).join(''));
}

describe('the code finds exactly what the old patterns found', () => {
  it('email addresses', () => {
    const texts = randomTexts(1, ['a', 'B', '1', '.', '@', 'x.org', '-', '+', ' ', 'mail', '%', '_', '\n', 'example.com'], 5000);
    let found = 0;
    for (const t of texts) { const want = reference(REFERENCE.email, t); if (want) found++; expect(ranges(emailAddresses(t)), JSON.stringify(t)).toBe(want); }
    expect(found).toBeGreaterThan(200);
    // Two addresses written together: the second starts where the first ends.
    expect(ranges(emailAddresses('a@b.com.c@d.com'))).toBe('0-7,7-15');
  });
  it('secrets in settings files', () => {
    const texts = randomTexts(2, ['DB_PASSWORD', 'MY_TOKEN', 'X', 'SECRET', '=', ':', ' ', 'abcd1', 'hunter22', 'ab.', 'SOME', '\n', 'A_PASS', '_', 'Z'], 5000);
    let found = 0;
    for (const t of texts) { const want = reference(REFERENCE.settings, t); if (want) found++; expect(ranges(settingsSecrets(t)), JSON.stringify(t)).toBe(want); }
    expect(found).toBeGreaterThan(200);
    // A name inside a value that did not match is still read.
    expect(ranges(settingsSecrets('SOME=ab.DB_PASSWORD=x123'))).toBe('8-24');
  });
  it('passwords in Hindi', () => {
    const texts = randomTexts(3, ['पिन', 'पासवर्ड', 'पासकोड', ':', ' ', '7', '१', 'x', '@', 'कोड', '：', '=', 'क', '\n'], 5000);
    let found = 0;
    for (const t of texts) { const want = reference(REFERENCE.hindi, t); if (want) found++; expect(ranges(hindiPasswords(t)), JSON.stringify(t)).toBe(want); }
    expect(found).toBeGreaterThan(200);
    // A word at the very end of one value, then a space and a new value (found by comparing the two on random text).
    expect(ranges(hindiPasswords('क\nपासकोड=पिनपिन =पासकोड7:'))).toBe('12-25');
    expect(hindiPasswords('पिन कोड: 221005')).toEqual([]);
  });
});

describe('hostile text is read in time', () => {
  // The old patterns took many seconds on each of these; the code takes well under a tenth of a second on this Mac.
  const LIMIT_MS = 2000;
  const hostile: Record<string, string> = {
    'capital letters with no "@"': 'ABCD'.repeat(25_000),
    'a settings name repeated': 'A_PASS'.repeat(16_667),
    'the Hindi word for PIN repeated': 'पिन:'.repeat(25_000),
    'a password word in Chinese repeated': '密码是'.repeat(33_334),
    'a password word in Korean repeated': '비밀번호'.repeat(25_000),
  };
  for (const [name, text] of Object.entries(hostile)) {
    it(`${name} (${text.length.toLocaleString('en')} characters)`, () => {
      const t0 = performance.now();
      detectRanges(text);
      expect(performance.now() - t0).toBeLessThan(LIMIT_MS);
    }, 120_000);
  }
});
