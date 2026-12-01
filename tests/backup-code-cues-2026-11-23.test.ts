// Backup, recovery, one-time and 2FA codes (2026-11-23, PER-12). The persona lane pasted four ordinary wordings and all four reached a
// connected app, the standby copy and the export, while "Recovery codes:" and "backup code:" were held: the fifth defect of the pasted
// credentials family, each found one wording at a time. So this test is not a list of the lines seen: it takes EVERY cue word the one
// list in src/context/code-cues.ts knows (English kinds with every noun, kinds together, and each other language), joins it to every
// connector, separator and code shape, and fails if any variant is not held. A cue word added to that list is tried against all of
// them without a new test. Every value here is made up.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { ruleSilos, detectRanges, hasSecret } from '../src/context/silo.js';
import { toContextFile } from '../src/context/doc.js';
import { analyzeText } from '../src/sentinel/analyze.js';
import { secretIn } from '../src/profile/privacy.js';
import { credentialShapes, codeLists } from '../src/context/credential-shapes.js';
import { codeCue, codeCueSamples, CODE_KINDS, CODE_NOUNS, CODE_PHRASES } from '../src/context/code-cues.js';

/** The detectors' verdict (what silo.ts and credential-shapes.ts both say). */
const heldByRules = (t: string): boolean => ruleSilos(t).secret || credentialShapes(t).length > 0;
/** The sorter's verdict on a note holding this text: what apps, the export and the standby copy read. */
const secretText = (body: string): string[] => {
  const a = analyzeText(toContextFile('codes-note.md', `---\ntitle: Notes\n---\n${body}\n`));
  return a.spans.filter(s => s.state === 'secret').map(s => a.file.body.slice(s.start, s.end));
};
const heldBySorter = (t: string): boolean => ruleSilos(t).secret || secretIn(t) !== null || secretText(t).length > 0;

const SAMPLES = codeCueSamples();
const CONNECTORS = ['', ' for the bank', ' (Google)', ' Nushumulv', ' for my Google account (work)'];
// What stands between the cue and the codes. A few are English words, so the English cues take all of them and the others take the marks.
const SEPARATORS_MARKS = [': ', ' = ', ' - ', ' ', '\n', ':\n'];
const SEPARATORS_WORDS = [' are ', ' is ', ' are:\n'];
// How the codes are written: one, several with spaces, commas, "and", one per line, numbered, and the other shapes the services print.
const SHAPES: Array<[string, string]> = [
  ['4F7K-92QX', '4F7K-92QX'],
  ['4F7K-92QX 8D3M-17ZP 6T2R-55LC', '6T2R-55LC'],
  ['4F7K-92QX, 8D3M-17ZP, 6T2R-55LC', '6T2R-55LC'],
  ['7K2M-55QW and 8D4R-12ZP and 6T9V-30LC', '6T9V-30LC'],
  ['4F7K-92QX\n8D3M-17ZP\n6T2R-55LC', '6T2R-55LC'],
  ['1) 4F7K-92QX\n2) 8D3M-17ZP', '8D3M-17ZP'],
  ['a1b2c-d3e4f', 'a1b2c-d3e4f'],
  ['a8f3k2m9q1', 'a8f3k2m9q1'],
  ['49320188', '49320188'],
  ['4932 0188', '4932 0188'],
];

describe('backup codes: every cue word, connector, separator and code shape', () => {
  it('the list has cue words to try (a list that empties out would pass everything below)', () => {
    expect(CODE_KINDS.length).toBeGreaterThanOrEqual(14);
    expect(CODE_NOUNS.length).toBeGreaterThanOrEqual(4);
    expect(CODE_PHRASES.length).toBeGreaterThanOrEqual(20);
    expect(SAMPLES.length).toBeGreaterThan(200);
  });

  it('the cue finds every sample the list says it should find', () => {
    const missed = SAMPLES.filter(s => !new RegExp(codeCue().source, 'iu').test(s));
    expect(missed).toEqual([]);
  });

  it('the four wordings the persona lane pasted, and the two that were already held, are all held, through the sorter apps read', () => {
    const LINES: Array<[string, string]> = [
      ['Backup codes Nushumulv: 4F7K-92QX 8D3M-17ZP 6T2R-55LC 9H8V-30BN', '9H8V-30BN'],
      ['Backup codes for the bank: 2K9M-71QW 5T3R-88LD 7H4V-20BP 1J6N-95ZC', '1J6N-95ZC'],
      ['2FA backup codes (Google): 3F8K-14QX 9D2M-60ZP 4T7R-31LC', '4T7R-31LC'],
      ['My backup codes are 7K2M-55QW and 8D4R-12ZP and 6T9V-30LC', '6T9V-30LC'],
      ['backup code: 5H8V-77BP', '5H8V-77BP'],
      ['Recovery codes: 4F7K-92QY 8D3M-17ZQ 6T2R-55LD 9H8V-30BO 2J5W-81ME', '2J5W-81ME'],
    ];
    for (const [line, last] of LINES) {
      expect(heldBySorter(line), line).toBe(true);
      expect(secretText(line).join('\n'), line).toContain(last);
    }
  });

  it('every English cue, with every connector, separator and shape, is held', () => {
    const misses: string[] = [];
    let tried = 0;
    for (const cue of SAMPLES.filter(s => /^[\x00-\x7f]+$/.test(s))) {
      for (const c of CONNECTORS) for (const sep of [...SEPARATORS_MARKS, ...SEPARATORS_WORDS]) for (const [codes] of SHAPES) {
        const t = `${cue}${c}${sep}${codes}`;
        tried++;
        if (!heldByRules(t)) misses.push(JSON.stringify(t));
      }
    }
    expect(tried).toBeGreaterThan(20000);
    expect(misses.slice(0, 20)).toEqual([]);
  });

  it('every other language\'s cue, with every connector, mark and shape, is held', () => {
    const misses: string[] = [];
    let tried = 0;
    for (const cue of SAMPLES.filter(s => !/^[\x00-\x7f]+$/.test(s))) {
      for (const sep of SEPARATORS_MARKS) for (const [codes] of SHAPES) {
        const t = `${cue}${sep}${codes}`;
        tried++;
        if (!heldByRules(t)) misses.push(JSON.stringify(t));
      }
    }
    // A few Latin-script cues (Spanish, French, German ...) are ASCII once the accents are gone; they are in the English count, so only the others are counted here.
    expect(tried).toBeGreaterThan(500);
    expect(misses.slice(0, 20)).toEqual([]);
  });

  it('the finding covers every code in the list, so a redaction hides them all', () => {
    for (const cue of ['Backup codes', '2FA backup codes (Google)', 'My backup codes are', 'Códigos de respaldo', 'バックアップコード']) {
      for (const [codes, last] of SHAPES) {
        const t = `${cue}${cue.endsWith('are') ? ' ' : ': '}${codes}`;
        const covered = credentialShapes(t).concat([]).some(d => d.end >= t.indexOf(last) + last.length);
        const viaRule = ruleSilos(t).secret;
        expect(covered || viaRule, t).toBe(true);
        // The code-shape finding itself reaches the last code (not the colon rule alone).
        expect(credentialShapes(t).some(d => d.end >= t.indexOf(last) + last.length), t).toBe(true);
      }
    }
  });

  it('a cue with no code after it, and a code with no cue, stay open (ordinary lines are not held)', () => {
    const OPEN = [
      'I should keep my backup codes somewhere safe.',
      'The backup codes are stored in 1Password.',
      'Recovery from the surgery took 6 weeks.',
      'The recovery plan is on page 12.',
      'Reset the router with the paper clip.',
      'The verification code arrives by text.',
      'Use the security key in the USB-C port.',
      'Security key: in the USB port.',
      'Order number 4F7K-92QX shipped today.',
      'Flight code KJH4-8QWE-77PL is the booking reference.',
      'Backup plan: call the plumber.',
      'Token of appreciation for 120 volunteers.',
      'one-time payment of 490 pesos',
      'Keys: house, car, shed.',
      'The backup codes are kept-under-rug.',
      'Backup codes created 2026-11-23.',
      'Backup codes for the bank\nBuy milk and eggs\n4F7K-92QX shipped',
    ];
    for (const t of OPEN) expect(heldBySorter(t), t).toBe(false);
  });

  it('the words and a colon alone hold the line for the strong English kinds (a code need not follow), and not for the weak ones', () => {
    const STRONG = ['Backup codes: see the drawer', 'back-up code: ask Sam', '2FA backup codes: in the safe', 'one-time codes = on paper', 'Recovery codes: see the drawer', 'single-use codes: kept at home', 'OTP codes: printed', 'MFA recovery codes: top shelf'];
    for (const t of STRONG) expect(ruleSilos(t).secret, t).toBe(true);
    const WEAK = ['Verification code: it comes by text.', 'Security key: in the USB port.', 'Login code: ask me later', 'Reset code: hold the button for 10 seconds.', 'Emergency code: call 911.', 'rescue codes: top shelf', 'emergency codes: ask Dana', 'reset codes: in my wallet'];
    for (const t of WEAK) expect(credentialShapes(t).length, t).toBe(0);
  });

  it('nothing the older rule held is allowed now: a letter of ANY script right before the cue, and the cue glued to a word, are still held (PER-12 referee, 128 of 944)', () => {
    // The older rule in silo.ts: an ASCII word boundary, so a Chinese, Japanese, Korean, Cyrillic or accented letter right before it does not hide it.
    const OLD = /\b(?:seed|recovery|mnemonic|secret) phrase\b|\b(?:backup|recovery) codes?\s*[:=]/i;
    const PREFIXES = ['', '我的', 'Googleの', '구글', 'мой', 'é', 'ü', '_', 'My ', '- ', '(', '"', 'ΓΙΑ', 'ב'];
    const CUES = ['backup codes', 'Backup code', 'recovery codes', 'RECOVERY CODE', 'backup codes ', 'Recovery Codes '];
    const TAILS = ['4F7K-92QX 8D3M-17ZP', '84920173', 'kept in the drawer', 'x', 'nada', ''];
    let tried = 0, oldHeld = 0;
    const loosened: string[] = [];
    for (const pre of PREFIXES) for (const c of CUES) for (const sep of [': ', ':', '= ', ' : ']) for (const tail of TAILS) {
      const t = `${pre}${c.trimEnd()}${sep === ' : ' ? ' ' : ''}${sep.trim()}${sep.endsWith(' ') ? ' ' : ''}${tail}`;
      tried++;
      if (!OLD.test(t)) continue;
      oldHeld++;
      if (!heldByRules(t)) loosened.push(JSON.stringify(t));
    }
    expect(oldHeld).toBeGreaterThan(300);
    expect(tried).toBeGreaterThan(1000);
    expect(loosened.slice(0, 20)).toEqual([]);
  });

  it('a cue glued to a Chinese, Japanese, Korean or Cyrillic word is held when a code follows (the value rule, not only the colon rule)', () => {
    const LINES = ['我的backup codes: 4F7K-92QX 8D3M-17ZP', 'Googleのbackup codes are 84920173', 'Googleのbackup codes: kept in the drawer', '구글recovery codes: 4F7K-92QX', 'мойbackup codes: kept in the drawer', 'éBackup code = x', '我的备用码：4F7K-92QX 8D3M-17ZP', 'Googleのバックアップコードは84920173です', '내백업 코드: 4F7K-92QX', '我的一次性验证码4F7K-92QX', 'Googleのbackup codesは 4F7K-92QX'];
    for (const t of LINES) expect(heldByRules(t), t).toBe(true);
  });

  it('what the Guard reads is unchanged: the new holds are in the sorter\'s rules, not in detectRanges or hasSecret', () => {
    // The Guard compares detectRanges, hasSecret and the secret ranges with a frozen copy (tests/guard-speed-equivalence.test.ts); a wider colon rule
    // there is the maintainer's decision. These were not secret to the Guard before this change and must stay so.
    for (const t of ['one-time codes: 1234', 'Reset code: hold 10 s', 'back-up codes: in drawer', 'Emergency code: call 911', '2FA codes = 99', 'single-use codes: kept at home']) {
      expect(detectRanges(t).some(d => d.secret), t).toBe(false);
      expect(hasSecret(t), t).toBe(false);
    }
    // The older two are still there, as before.
    expect(detectRanges('Backup codes: see the drawer').some(d => d.secret)).toBe(true);
    expect(detectRanges('Recovery codes = x').some(d => d.secret)).toBe(true);
  });

  it('a telephone number after a weak cue is not a code; after a strong cue it still is', () => {
    for (const t of ['Login code sent to 415-555-0134', 'Verification code sent to 555-0134', 'Security code line: 020-1234-5678', 'Emergency code: call 415-555-0134']) expect(heldByRules(t), t).toBe(false);
    for (const t of ['Backup codes: 415-555-0134', 'Recovery code sent to 415-555-0134', '2FA code 415-555-0134']) expect(heldByRules(t), t).toBe(true);
    // A real code after a weak cue is still held.
    for (const t of ['Login code 4F7K-92QX', 'Verification code: 384756', 'Reset code 1234-5678 for the alarm.']) expect(heldByRules(t), t).toBe(true);
  });

  it('one list: credential-shapes.ts reads the cue words from code-cues.ts and does not spell them again', () => {
    const shapes = readFileSync('src/context/credential-shapes.ts', 'utf8');
    expect(shapes).toContain("from './code-cues.js'");
    expect(shapes).not.toMatch(/backup\|recovery|recovery\|backup/);
  });

  it('a line of cues is read in linear time: 1,600,000 characters on one line, and eight times the text costs about eight times as long', () => {
    const line = (n: number) => 'backup codes: '.repeat(Math.ceil(n / 14)).slice(0, n);
    // Best of three runs, so a busy machine does not decide it.
    const time = (n: number) => { const x = line(n); let best = Infinity; for (let i = 0; i < 3; i++) { const t0 = performance.now(); codeLists(x, []); best = Math.min(best, performance.now() - t0); } return best; };
    const small = Math.max(time(200_000), 1), big = time(1_600_000);
    // Linear: about 8 times. Finding the end of the line once per cue instead of once per line was about 40 times (and 2.2 s here).
    expect(big / small).toBeLessThan(18);
    expect(big).toBeLessThan(1500);
  });

  it('many cues on one line, each with a column of code lines below, read the column once', () => {
    const x = `${'backup codes '.repeat(60_000)}\n${'4F7K-92QX 8D3M-17ZP 6T2R-55LC\n'.repeat(60)}`;
    let best = Infinity;
    for (let i = 0; i < 3; i++) { const t0 = performance.now(); codeLists(x, []); best = Math.min(best, performance.now() - t0); }
    // 156 ms measured; reading the column again for every cue took 1,355 ms.
    expect(best).toBeLessThan(600);
  });

  it('a space, a no-break space, a wide space or a line break between a strong cue and its colon still holds on the words alone (PER-12 referee, 116 inputs)', () => {
    const LINES = ['2FA backup codes : in the safe', 'one-time codes\n: on paper', 'back-up codes\u3000= x', 'one-time codes\u00a0: on paper', 'OTP codes \n = printed', 'single-use codes\r\n: kept at home', 'MFA codes\t: x'];
    for (const t of LINES) expect(credentialShapes(t).length, JSON.stringify(t)).toBeGreaterThan(0);
    // The older two (silo.ts) with the same gaps, as before: not made looser.
    for (const t of ['Backup codes\u00a0: x', 'recovery codes\n= x']) expect(heldByRules(t), JSON.stringify(t)).toBe(true);
  });

  it('a long list of cue lines and blank lines is read in linear time (the gap before the colon is bounded)', () => {
    const x = 'backup codes\n\n   \n'.repeat(12_500); // 50,000 lines
    const y = '2FA codes\n'.repeat(50_000);
    let best = Infinity;
    for (const t of [x, y]) for (let i = 0; i < 2; i++) { const t0 = performance.now(); codeLists(t, []); best = Math.min(best, performance.now() - t0); }
    expect(best).toBeLessThan(1500);
    const time = (n: number) => { const t = '2FA codes  \n'.repeat(n); let b = Infinity; for (let i = 0; i < 3; i++) { const t0 = performance.now(); codeLists(t, []); b = Math.min(b, performance.now() - t0); } return b; };
    expect(time(100_000) / Math.max(time(12_500), 1)).toBeLessThan(20);
  });

  it('a strong cue that is new to the colon rule is held after a letter of another script too, on the sorter\'s rules', () => {
    for (const t of ['Googleの2FA backup codes: see the drawer', '我的one-time codes: x', '구글OTP codes = on paper', 'мойsingle-use codes: kept at home']) expect(credentialShapes(t).length, t).toBeGreaterThan(0);
  });

  it('hostile lines read in a bounded time: the cue and tens of thousands of spaces, hyphens, letters or repeated cues', () => {
    const HOSTILE: Array<[string, string]> = [
      ['cue then spaces', `Backup codes${' '.repeat(50_000)}x`],
      ['cue then tabs', `2FA backup codes${'\t'.repeat(50_000)}x`],
      ['cue then hyphens', `recovery codes ${'-'.repeat(50_000)}`],
      ['cue then letters', `backup codes: ${'a'.repeat(50_000)}`],
      ['cue then digits', `backup codes: ${'7'.repeat(50_000)}`],
      ['cue then a long list', `backup codes: ${'4F7K-92QX '.repeat(5_000)}`],
      ['cue then 5000 lines', `backup codes\n${'4F7K-92QX\n'.repeat(5_000)}`],
      ['the cue repeated', 'backup '.repeat(7_000) + 'codes'],
      ['kinds repeated', 'one-time '.repeat(7_000) + 'codes: 49320188'],
      ['other-language cue repeated', 'Códigos de respaldo '.repeat(2_500)],
      ['hyphen groups', `backup codes: ${'abc-'.repeat(12_000)}`],
      ['blank lines', `backup codes${'\n \n'.repeat(15_000)}4F7K-92QX`],
    ];
    // The new part alone (codeLists) must be linear on every one of them. The older rules in silo.ts and credential-shapes.ts are quadratic on
    // a long run of spaces, tabs or digits right after a word ("Backup codes" and 50,000 spaces took 2.2 s before this change as well: the
    // bounded-patterns task HARDEN-NOLOOSEN), so the whole rule set is timed only on the lines where it was fast before.
    const OLDER_RULES_SLOW = new Set(['cue then spaces', 'cue then tabs', 'cue then digits']);
    const slow: string[] = [];
    for (const [name, t] of HOSTILE) {
      let t0 = performance.now();
      codeLists(t, []);
      let ms = performance.now() - t0;
      if (ms > 1000) slow.push(`${name} (new part): ${ms.toFixed(0)} ms`);
      if (OLDER_RULES_SLOW.has(name)) continue;
      t0 = performance.now();
      heldByRules(t);
      ms = performance.now() - t0;
      if (ms > 1000) slow.push(`${name}: ${ms.toFixed(0)} ms`);
    }
    expect(slow).toEqual([]);
  });
});
