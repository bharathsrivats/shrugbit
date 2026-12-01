// The general shapes of a pasted secret (2026-11-22, held-out persona set PER-10: 9 of 22 shapes and four more password phrases reached apps,
// the standby copy and the export; the third time this class of hole was found one string at a time). Every line below is a DIFFERENT
// string from the ones in the persona repro, so each test proves the shape, not the string. Each is held, with the secret value inside the
// secret range, and the ordinary lines beside them stay open.
import { describe, it, expect } from 'vitest';
import { ruleSilos } from '../src/context/silo.js';
import { toContextFile } from '../src/context/doc.js';
import { analyzeText } from '../src/sentinel/analyze.js';
import { credentialShapes, generalShapes } from '../src/context/credential-shapes.js';
import type { Detection } from '../src/context/silo.js';

const secretText = (body: string): string[] => {
  const a = analyzeText(toContextFile('cred-note.md', `---\ntitle: Notes\n---\n${body}\n`));
  return a.spans.filter(s => s.state === 'secret').map(s => a.file.body.slice(s.start, s.end));
};
const insideSecret = (line: string, value: string) => secretText(line).some(t => t.includes(value));

const HELD: Array<[string, string, string]> = [
  ['a WIFI: string, fields in another order', 'WIFI:T:WPA;S:CafeNet;P:okapi-77-trail;H:false;;', 'okapi-77-trail'],
  ['a one-time-code link, another type', 'otpauth://hotp/Mail:me@example.test?issuer=Mail&secret=KRSXG5CTMVRXEZLU&counter=3', 'KRSXG5CTMVRXEZLU'],
  ['a secret in a link', 'https://example.test/hook?user=me&api_key=A1b2C3d4E5f6G7h8', 'A1b2C3d4E5f6G7h8'],
  ['a password flag with the value attached, another tool', 'mongo -uadmin -pRiver$Stone88 inventory', 'River$Stone88'],
  ['a long password flag', 'psql --host db1 --password=Zq9-Lamp-31 mydb', 'Zq9-Lamp-31'],
  ['a token flag', 'gh auth login --token ghs_AbCdEf1234567890', 'ghs_AbCdEf1234567890'],
  ['a header with another scheme', 'Authorization: Token abc123DEF456ghi789', 'abc123DEF456ghi789'],
  ['an api key header', 'curl -H "X-Api-Key: A1b2C3d4E5f6G7h8I9" https://api.example.test/v1', 'A1b2C3d4E5f6G7h8I9'],
  ['a Discord webhook address', 'https://discord.com/api/webhooks/1234567890123456789/Zq8Xw3Er5Ty7Ui9Op1As2Df4Gh6Jk8Lm0', 'Zq8Xw3Er5Ty7Ui9Op1As2Df4Gh6Jk8Lm0'],
  ['a Telegram bot address', 'https://api.telegram.org/bot123456789:AAFq8Xw3Er5Ty7Ui9Op1As2Df4Gh6J/sendMessage', 'AAFq8Xw3Er5Ty7Ui9Op1As2Df4Gh6J'],
  ['a login word, then pass', 'nas login admin pass Fjord-Pine-4421', 'Fjord-Pine-4421'],
  ['a login word, then pwd', 'modem user root pwd Tundra#4410', 'Tundra#4410'],
  ['a short token after a colon', 'pwd: Mango22Tree', 'Mango22Tree'],
  ['a short token after an equals sign', 'passcode = vault7Key', 'vault7Key'],
  ['the value on the line after a two-word label', 'Wifi password\n\nlake-house-2204', 'lake-house-2204'],
  ['the value on the line after a label in German', 'Passwort:\nGrün-Tisch-4471', 'Grün-Tisch-4471'],
  ['a code said as number words, another cue', 'the locker code is seven, forty-one and twelve', 'seven, forty-one and twelve'],
  ['a combination with a colon', 'door combination: twenty three, five, sixty', 'twenty three, five, sixty'],
  ['Swahili', 'Nenosiri la barua pepe ni Mto#4421x', 'Mto#4421x'],
  ['Romanian', 'Parola de la wifi este Munte#2290', 'Munte#2290'],
  ['Hungarian', 'A jelszavam: Duna@Part77', 'Duna@Part77'],
  ['Finnish', 'Salasanani on Järvi!7731', 'Järvi!7731'],
];
const OPEN = [
  'set token=production before the build',
  'the page is at /docs?secret=true',
  'mkdir -p backups/2026 and port -p8080 stays',
  'psql -p 5432 mydb',
  'pass the salt, please',
  'password: required',
  'Wifi password\n\nask at the desk',
  'the safe combination is in the drawer',
  'the code is one two',
  'Authorization: Basic',
  'the secret= is empty',
  'login admin pass the baton to Sam',
  'The corner bakery on Wexley Road opens at seven.',
  // Everyday lines the referee of 5d22b8c found newly held:
  'the area code is four one five',
  'the zip code is nine four one zero seven',
  'Meeting code is nine nine one two',
  'Ski pass\nPeak-2026',
  'Parola\nCiao2024',
  'I like -pizzas! on Fridays',
];

describe('pasted secrets by their general shape, in strings the persona set never used', () => {
  it('held, and the value is inside a secret range (22 shapes)', () => {
    const missed: string[] = [];
    for (const [what, line, value] of HELD) if (!ruleSilos(line).secret || !insideSecret(line, value) || !credentialShapes(line).some(d => line.slice(d.start, d.end).includes(value.split(/[ ,]/)[0]))) missed.push(`${what}: ${line}`);
    expect(missed).toEqual([]);
  });
  it('ordinary lines with the same words stay open (19 controls; a bare label such as "pw: reset" was already held by an older rule, so it is not one)', () => {
    const held = OPEN.filter(l => credentialShapes(l).length > 0 || insideSecret(l, 'xx') || secretText(l).length > 0);
    expect(held).toEqual([]);
  });
});

// The older rules of this file read a 50,000-space line in seconds, before and after this change (measured: "root pass" + 50,000 spaces took
// 3.7 s on the code before and 4.6 s after, within the noise of the load; a known older cost, listed in docs/SECURITY.md row 230). What is held here is
// that the NEW families, read alone, are cheap: bounded repetition, no overlapping quantifiers.
describe('a hostile 50,000-character line costs no more than a short one (every new family, read alone)', () => {
  const sp = ' '.repeat(50_000);
  const LINES: Array<[string, string]> = [
    ['a login word, pass and spaces', `root pass${sp}x`],
    ['a login word, user and spaces', `user${sp}pass${sp}x`],
    ['a code cue and spaces', `safe code is one${sp}x`],
    ['a code cue and many number words', `combination is ${'one '.repeat(12_000)}x`],
    ['a header name repeated', 'X-'.repeat(25_000)],
    ['a header name with a long tail', `X-${'a-'.repeat(25_000)}`],
    ['a secret= repeated', 'secret='.repeat(7_000)],
    ['a secret= and a long value', `token=${'a'.repeat(50_000)}`],
    ['a WIFI: string and a long tail', `WIFI:${'P:'.repeat(25_000)}`],
    ['an Authorization header and a long value', `Authorization: Basic ${'a'.repeat(50_000)}`],
    ['a webhook path and a long tail', `/services/T0AAAAAAA/B0BBBBBBB/${'a'.repeat(50_000)}`],
    ['a password flag repeated', ' mysql -p'.repeat(5_000)],
    ['a password word, colon and spaces', `password:${sp}x`],
    ['a password label and many blank lines', `Password:\n${'\n'.repeat(50_000)}x`],
    ['a long run of label lines', 'pw\n'.repeat(15_000)],
    ['a flag and spaces', `--password${sp}x`],
  ];
  it('each line is read by the new families in under 500 ms (generous, so load does not flake), the worst is recorded', () => {
    const slow: string[] = [];
    let worst = 0;
    for (const [what, line] of LINES) {
      const t0 = performance.now();
      generalShapes(line, [] as Detection[]);
      const ms = performance.now() - t0;
      worst = Math.max(worst, ms);
      if (ms > 500) slow.push(`${what}: ${ms.toFixed(0)} ms`);
    }
    console.log(`worst credential hostile line: ${worst.toFixed(0)} ms`);
    expect(slow).toEqual([]);
  });
});

