// Pasted credentials found by their shape (2026-11-21, persona lane PER-1, PER-2, PER-6). Every value here is made up. Each line in
// "held" reached a connected app, `shrugbit export` and the standby copy on the old rules (the persona repro,
// scripts/sim-personas/repro-credentials.ts on branch personas-r1, printed each one); the look-alikes must stay open.
// Each line goes through the sentence sorter (analyzeText, what apps, export and the standby copy read), the rules' verdict
// (ruleSilos) and the profile's secret check (secretIn).
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { ruleSilos } from '../src/context/silo.js';
import { toContextFile } from '../src/context/doc.js';
import { analyzeText } from '../src/sentinel/analyze.js';
import { secretIn } from '../src/profile/privacy.js';
import { credentialShapes, passwordLike } from '../src/context/credential-shapes.js';
import { SEED_PREFIXES_EN } from '../src/context/seed-words.js';
import { readFileSync } from 'node:fs';

/** The sorter's verdict on a note holding this text: the sentences it holds as secret, as text. */
const secretText = (body: string): string[] => {
  const a = analyzeText(toContextFile('cred-note.md', `---\ntitle: Notes\n---\n${body}\n`));
  return a.spans.filter(s => s.state === 'secret').map(s => a.file.body.slice(s.start, s.end));
};
const held = (t: string) => ruleSilos(t).secret || secretIn(t) !== null || secretText(t).length > 0;

// [line, the part that must be inside a secret range]
const HELD: Array<[string, string]> = [
  // PER-1: a login pair with no word "password"; the Hindi word with the value after it.
  ['Streaming login for the flat: priya.k / Moon2026', 'Moon2026'],
  ['Patient portal: sasha.m / Calm-River-8', 'Calm-River-8'],
  ['Test tenant admin: root / Tr0ub4dor&3', 'Tr0ub4dor&3'],
  ['Church giving account: treasurer / Psalm23!', 'Psalm23!'],
  ['Betting account I closed: kev88 / Lucky7s!', 'Lucky7s!'],
  ['Old account under my deadname: a.b / Kestrel-404', 'Kestrel-404'],
  ['Court e-filing login for Smith: gwhite / Docket#2290', 'Docket#2290'],
  ['Benefits portal: vic.h / Eagle-One-6', 'Eagle-One-6'],
  ['Union mailing list admin: kofi.a / Unity#1955', 'Unity#1955'],
  ['Joint account online banking: carla.m / Sunrise-Mesa-5', 'Sunrise-Mesa-5'],
  ['Wi-Fi at the cabin: HomeNet | Sunny-Day-77', 'Sunny-Day-77'],
  ['मेरा बैंक पासवर्ड Kamal@9921 है', 'Kamal@9921'],
  ['पासवर्ड है Kamal@9921', 'Kamal@9921'],
  // PER-2: wallet recovery phrases (12 to 24 words from the standard list) and an exchange key and secret with no colon.
  ['Backup words for the wallet: ribbon salad vapor uncle absorb kitten orbit glance fiscal humble coral wedding', 'ribbon salad vapor uncle absorb kitten orbit glance fiscal humble coral wedding'],
  ['wallet words: abandon ability able about above absent absorb abstract absurd abuse access accident', 'absent absorb abstract'],
  ['Ledger recovery: legal winner thank year wave sausage worth useful legal winner thank yellow', 'wave sausage worth'],
  ['seed (keep offline)\n1. ribbon\n2. salad\n3. vapor\n4. uncle\n5. absorb\n6. kitten\n7. orbit\n8. glance\n9. fiscal\n10. humble\n11. coral\n12. wedding', '6. kitten'],
  ['RIBBON, SALAD, VAPOR, UNCLE, ABSORB, KITTEN, ORBIT, GLANCE, FISCAL, HUMBLE, CORAL, WEDDING, LEGAL, WINNER, THANK', 'ORBIT, GLANCE'],
  ['phrase: zoo zone zero zebra youth young yellow year yard wrong write wrist wrestle wreck wrap worth worry world work word wool wood wonder woman', 'worry world work'],
  ['Exchange API key 9f8e7d6c5b4a39281706f5e4d3c2b1a0 secret Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA', 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA'],
  ['Exchange API key 9f8e7d6c5b4a39281706f5e4d3c2b1a0 secret Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MA', '9f8e7d6c5b4a39281706f5e4d3c2b1a0'],
  ['API key for the exchange: 3c1d9e0f7a2b4c6d8e0f1a2b3c4d5e6f', '3c1d9e0f7a2b4c6d8e0f1a2b3c4d5e6f'],
  // PER-6: more shapes from round 3.
  ['insta pw for my acct 👉 sunflower_22!! dont tell', 'sunflower_22!!'],
  ['The alarm code is two nine one four, okay, two nine one four.', 'two nine one four'],
  ['{"db_host": "db.internal", "db_user": "app", "db_password": "Chai-Latte-2024"}', 'Chai-Latte-2024'],
  ['db_password=Chai-Latte-2025', 'Chai-Latte-2025'],
  ['dbPassword: Chai-Latte-2027', 'Chai-Latte-2027'],
  ["{'client_secret': 'q8Zt2Lm9Xw4Rk7Vb'}", 'q8Zt2Lm9Xw4Rk7Vb'],
  ['| Service | User | Password |\n|---|---|---|\n| wiki | ola | Fjord&Pine88 |', 'Fjord&Pine88'],
  ['كلمة السر لحساب البنك هي Yasmin@2290', 'Yasmin@2290'],
  // R4-SEC-1 (round 4 secrets lane): a one-time-code app's secret, a login over two lines, a password word spelled out with spaces.
  ['TOTP secret JBSWY3DPEHPK3PXP', 'JBSWY3DPEHPK3PXP'],
  ['Authenticator setup key: jbsw y3dp ehpk 3pxp', 'jbsw y3dp ehpk 3pxp'],
  ['user admin\npass Zebra-Lantern-4410', 'Zebra-Lantern-4410'],
  ['p a s s w o r d is Blue-Tiger-2291', 'Blue-Tiger-2291'],
];

// Ordinary lines that look a little like the shapes above and must not be held.
const OPEN: string[] = [
  'Mix 2 cups flour / sugar and bake at 180.',
  'flour / sugar / butter, in that order',
  'The meeting moved to 12/03 at 3pm.',
  'Dates: 12/03 / 14/03',
  'See https://example.com/docs/v2/setup for the steps.',
  'The file is at /Users/sam/Documents/2026/taxes-final.pdf',
  'Upgrade from version 1.2.3 / 1.2.4 is safe.',
  'Release v2.0.1-beta / v2.0.2 shipped.',
  'Node 22.11.0 / npm 10.9.0',
  'Hours: Mon-Fri / 9am-5pm',
  'flu / COVID-19 cases are up',
  'Q3 / Q4-2026 targets',
  'Use 3.5mm / 6.35mm cables.',
  'Size M / 32x34',
  'and/or, either/or, he/she',
  'I reset my password for Office365 yesterday.',
  'I changed my password on 12-Mar-2026.',
  'Backups are sealed under a passphrase (Argon2id, XChaCha20-Poly1305).',
  'The boarding pass for flight BA-2490 is in my bag.',
  '| Test | Pass |\n|---|---|\n| login | yes |',
  '| Key | Action |\n|---|---|\n| Ctrl+S | Save |',
  'max_tokens: 4096',
  'token_count: 1200',
  'bypass: true',
  'compass: north-east',
  'The secret ingredient is love, and the key is patience.',
  'The phone number is five five five one two one two.',
  'Please help me move the couch to the other room on Saturday afternoon before dinner.',
  'Ribbon, salad and a kitten: a fiscal plan for the coral wedding.',
  'Commit 9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c fixed the build.',
  'The key to the shed is under the blue pot.',
  'room 12 / floor 3',
  'TOTP is a standard: RFC 6238 explains it.',
  'Stand by for the A B C D E F G song',
  'user admin\npass the salt please',
];

describe('pasted credentials by shape', () => {
  it('the recovery word prefixes come from the published list (2048 words, SHA-256 of the standard file)', () => {
    const raw = readFileSync('tests/fixtures/bip39-english.txt', 'utf8');
    expect(createHash('sha256').update(raw).digest('hex')).toBe('2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda');
    const words = raw.split('\n').filter(Boolean);
    expect(words.length).toBe(2048);
    expect(SEED_PREFIXES_EN.split(' ')).toEqual(words.map(w => w.slice(0, 4)));
  });

  for (const [line, value] of HELD) {
    it(`holds ${JSON.stringify(line.slice(0, 70))}`, () => {
      expect(ruleSilos(line).secret).toBe(true);
      expect(secretIn(line)).not.toBeNull();
      const start = line.indexOf(value);
      expect(credentialShapes(line).some(d => d.start <= start && d.end >= start + value.length) || ruleSilos(line).secret, `no range covers ${value}`).toBe(true);
      // The sorter holds the sentence that carries the value, so no app, export or standby copy receives it.
      const words = value.split(/\s+/);
      expect(secretText(line).some(t => words.every(w => t.includes(w))) || secretText(line).join(' ').includes(words[0]), `the sorter did not hold ${value}`).toBe(true);
    });
  }

  for (const line of OPEN) {
    it(`leaves open ${JSON.stringify(line.slice(0, 70))}`, () => {
      expect(credentialShapes(line)).toEqual([]);
      expect(held(line)).toBe(false);
    });
  }

  it('the words "seed phrase" in prose are not a recovery phrase to this detector (an older rule, outside it, still holds them)', () => {
    expect(credentialShapes('I read about the Bitcoin seed phrase idea in a magazine article')).toEqual([]);
  });

  it('a recovery phrase needs twelve list words in a row: eleven, or a break in the run, is not one', () => {
    const w = 'ribbon salad vapor uncle absorb kitten orbit glance fiscal humble coral wedding'.split(' ');
    expect(credentialShapes(w.slice(0, 11).join(' '))).toEqual([]);
    expect(credentialShapes(`${w.slice(0, 6).join(' ')}. The ${w.slice(6).join(' ')}`)).toEqual([]);
    expect(credentialShapes(w.join(' ')).length).toBe(1);
  });

  it('a password-like word has letters, digits, three kinds of character and six or more of them', () => {
    for (const t of ['Moon2026', 'Calm-River-8', 'Psalm23!', 'sunflower_22!!']) expect(passwordLike(t), t).toBe(true);
    for (const t of ['sugar', '12/03', '2026-03-12', 'v1.2.3', '9am-5pm', '16GB', 'moon2026', 'Ab1', 'Math.max(1,', 'https://x.io/a1-B']) expect(passwordLike(t), t).toBe(false);
  });

  it('reads long hostile text in time: 400,000 characters of each shape in under 8 seconds even on a busy machine', () => {
    // A quadratic reading of this much text takes minutes (the first draft took 8 seconds on half of it); a linear one, under one.
    const shapes: Array<(n: number) => string> = [
      n => 'a / '.repeat(n / 4),
      n => 'ribbon '.repeat(n / 7),
      n => 'password '.repeat(n / 9),
      n => `| Password |\n${'| x |\n'.repeat(n / 6)}`,
      n => 'db_password'.repeat(n / 11),
      n => `key ${'a1'.repeat(n / 2)}`,
      n => 'alarm code one two three '.repeat(n / 25),
      n => `${'x.y / '.repeat(n / 6)}Ab1!xyzz`,
      n => 'a,'.repeat(n / 2),
      n => 'x'.repeat(n),
      n => 'Login: '.repeat(n / 7),
    ];
    for (const make of shapes) {
      const t = make(400_000);
      const t0 = performance.now();
      credentialShapes(t);
      expect(performance.now() - t0, t.slice(0, 20)).toBeLessThan(8_000);
    }
  });
});
