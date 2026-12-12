// Backup, recovery, one-time and 2FA codes, second round. After PER-12 the persona lane pasted two more wordings, each in six
// code shapes, and all 12 reached a connected app, the standby copy and the export: German "Sicherungscodes für die Bank:..." (the German list
// had no "Sicherungs-") and Japanese "Google のバックアップ コード..." (the pattern allowed no space in the cue). The review's PER-12 list of open
// gaps added three more: "OTP for Google is X" (an acronym with no noun), a cue more than 80 characters before its code, and a cue in the
// header of a Markdown table with the codes in the rows below. So this file is not a list of the lines seen. It takes EVERY phrase of EVERY
// language group in the one list (src/context/code-cues.ts), joins each to connectors, separators and code shapes, and fails if any variant is
// not held; the three structural gaps each get a generated family of their own; and the ordinary lines that must stay open are pinned.
// Every value here is made up. The old-versus-new check (nothing held before is open now) is the probe in a working note kept outside this repository.
import { describe, it, expect } from 'vitest';
import { ruleSilos } from '../src/context/silo.js';
import { toContextFile } from '../src/context/doc.js';
import { analyzeText } from '../src/sentinel/analyze.js';
import { secretIn } from '../src/profile/privacy.js';
import { credentialShapes, codeLists } from '../src/context/credential-shapes.js';
import { codeCue, codeCueSamples, cueIsWeak, CODE_KINDS, CODE_PHRASES, CODE_STANDALONE } from '../src/context/code-cues.js';

const heldByRules = (t: string): boolean => ruleSilos(t).secret || credentialShapes(t).length > 0;
const secretText = (body: string): string[] => {
  const a = analyzeText(toContextFile('codes-note.md', `---\ntitle: Notes\n---\n${body}\n`));
  return a.spans.filter(s => s.state === 'secret').map(s => a.file.body.slice(s.start, s.end));
};
const heldBySorter = (t: string): boolean => ruleSilos(t).secret || secretIn(t) !== null || secretText(t).length > 0;
/** The rules this control owns (silo.ts and the credential shapes, through the sorter). The profile's older check (privacy.ts secretIn) also holds "source code: 12345678 lines", "Barcode 4006381333931" and "The temporary pin is not needed", the same before and after this change, so the "stays open" tests ask this one. */
const heldByCodeRules = (t: string): boolean => ruleSilos(t).secret || credentialShapes(t).length > 0 || secretText(t).length > 0;
/** Is every character of [from, to) inside some finding of the credential shapes? */
const covered = (t: string, from: number, to: number): boolean => { const f = credentialShapes(t); for (let i = from; i < to; i++) if (!f.some(d => d.start <= i && i < d.end)) return false; return true; };
const touched = (t: string, from: number, to: number): boolean => credentialShapes(t).some(d => d.start < to && from < d.end);

describe('The two wordings the persona lane pasted, in all six code shapes (12 of 12)', () => {
  const SHAPES = [
    ['4F7K-92QX', '8D3M-17ZP', '6H2R-55TW'], ['a1b2c-d3e4f', 'g5h6j-k7m8n'], ['84920173', '27461938', '55019284'],
    ['1234 5678', '9012 3456'], ['k3j9x2m8q1', 'p8v2c7d4z9'], ['482913'],
  ];
  const LINES: Array<[string, string, string]> = [];
  for (const c of SHAPES) {
    LINES.push([`Sicherungscodes für die Bank: ${c.join(', ')}`, c[c.length - 1], 'German']);
    LINES.push([`Google のバックアップ コード ${c.join(' ')}`, c[c.length - 1], 'Japanese']);
  }
  it('all 12 are held by the sorter apps read, and the last code of each is inside what is hidden', () => {
    expect(LINES.length).toBe(12);
    for (const [line, last] of LINES) {
      expect(heldBySorter(line), line).toBe(true);
      expect(secretText(line).join('\n'), line).toContain(last);
      expect(covered(line, line.indexOf(last), line.indexOf(last) + last.length), line).toBe(true);
    }
  });
});

describe('Every phrase of every language group, with connectors, separators and shapes', () => {
  const CONNECTORS = ['', ' for the bank', ' (Google)'];
  const SEPARATORS = [': ', ' = ', ' - ', ' ', '\n', ':\n'];
  const SHAPES: Array<[string, string]> = [
    ['4F7K-92QX', '4F7K-92QX'], ['4F7K-92QX 8D3M-17ZP 6T2R-55LC', '6T2R-55LC'], ['4F7K-92QX, 8D3M-17ZP', '8D3M-17ZP'],
    ['4F7K-92QX\n8D3M-17ZP\n6T2R-55LC', '6T2R-55LC'], ['a1b2c-d3e4f', 'a1b2c-d3e4f'], ['49320188', '49320188'], ['4932 0188', '4932 0188'],
  ];
  it('the list has language groups to try (a list that empties out would pass everything below)', () => {
    expect(CODE_PHRASES.length).toBeGreaterThanOrEqual(30);
    expect(CODE_STANDALONE.length).toBeGreaterThanOrEqual(2);
    expect(CODE_KINDS.length).toBeGreaterThanOrEqual(20);
    // The scripts of the phrases: Latin, Cyrillic, Greek, Hebrew, Arabic, Devanagari, Bengali, Thai, Chinese, Japanese, Korean.
    const text = CODE_PHRASES.flatMap(p => p.samples).join('');
    for (const [name, re] of [['Cyrillic', /\p{Script=Cyrillic}/u], ['Greek', /\p{Script=Greek}/u], ['Hebrew', /\p{Script=Hebrew}/u], ['Arabic', /\p{Script=Arabic}/u], ['Devanagari', /\p{Script=Devanagari}/u], ['Bengali', /\p{Script=Bengali}/u], ['Thai', /\p{Script=Thai}/u], ['Han', /\p{Script=Han}/u], ['Japanese', /\p{Script=Katakana}/u], ['Korean', /\p{Script=Hangul}/u]] as Array<[string, RegExp]>) {
      expect(re.test(text), name).toBe(true);
    }
  });
  it('every sample is found by the cue (and the German and the spaced Japanese ones are samples)', () => {
    const samples = codeCueSamples();
    expect(samples).toContain('Sicherungscodes');
    expect(samples).toContain('バックアップ コード');
    const missed = samples.filter(s => !new RegExp(codeCue().source, 'iu').test(s));
    expect(missed).toEqual([]);
  });
  it('every phrase sample, with every connector, separator and code shape, is held, and the finding reaches the last code', () => {
    const misses: string[] = [];
    const short: string[] = [];
    let tried = 0;
    for (const p of CODE_PHRASES) for (const cue of p.samples) for (const c of CONNECTORS) for (const sep of SEPARATORS) for (const [codes, last] of SHAPES) {
      const t = `${cue}${c}${sep}${codes}`;
      tried++;
      if (!heldByRules(t)) { misses.push(JSON.stringify(t)); continue; }
      const i = t.lastIndexOf(last);
      if (!credentialShapes(t).some(d => d.end >= i + last.length) && !ruleSilos(t).secret) short.push(JSON.stringify(t));
    }
    expect(tried).toBeGreaterThan(15_000);
    expect(misses.slice(0, 20)).toEqual([]);
    expect(short.slice(0, 20)).toEqual([]);
  });
  it('a letter of ANOTHER script glued before or after a phrase does not hide it (now for every Latin-script and every other phrase)', () => {
    const GLUE_BEFORE = ['私の', 'Googleの', '구글', 'мой', 'من ', 'é', 'ß', '我的'];
    const misses: string[] = [];
    let tried = 0;
    for (const p of CODE_PHRASES.filter(x => !x.cjk)) for (const cue of p.samples.slice(0, 2)) for (const before of GLUE_BEFORE) {
      // A letter of the phrase's own script right before it means a longer word, so only another script is glued.
      if (p.script === 'Cyrillic' && before === 'мой') continue;
      if (p.script === 'Arabic' && before === 'من ') continue;
      for (const after of ['', 'の', '는']) {
        const t = `${before}${cue}${after}: 4F7K-92QX 8D3M-17ZP`;
        tried++;
        if (!heldByRules(t)) misses.push(JSON.stringify(t));
      }
    }
    expect(tried).toBeGreaterThan(300);
    expect(misses.slice(0, 20)).toEqual([]);
  });
  it('a phrase inside a longer word is not a cue (no new holds in the middle of a word)', () => {
    const cue = new RegExp(codeCue().source, 'iu');
    for (const t of ['Zusicherungscodesx', 'xBackup-Codes', 'ныерезервные кодыx', 'xxrezervni kodovix']) expect(cue.test(t), t).toBe(false);
    // The same words on their own, and glued to another script, are cues.
    for (const t of ['Sicherungscodes', '私のSicherungscodes', 'Backup-Codes', 'резервные коды', 'Googleрезервные коды']) expect(cue.test(t), t).toBe(true);
  });
});

describe('An acronym with no noun, OTP and 2FA', () => {
  it('"OTP for Google is 482913" and the like are held, on the sorter apps read', () => {
    const LINES: Array<[string, string]> = [
      ['OTP for Google is 482913', '482913'], ['OTP: 4F7K-92QX', '4F7K-92QX'], ['otp 482913 for the bank', '482913'], ['My OTP for the bank (work) is 4F7K-92QX 8D3M-17ZP', '8D3M-17ZP'],
      ['2FA: 4F7K-92QX', '4F7K-92QX'], ['My 2FA for GitHub is 4F7K-92QX 8D3M-17ZP', '8D3M-17ZP'], ['Googleの OTP 482914', '482914'], ['TOTP for AWS: 84920173', '84920173'],
    ];
    for (const [t, last] of LINES) { expect(heldBySorter(t), t).toBe(true); expect(secretText(t).join('\n'), t).toContain(last); }
  });
  it('a telephone number after OTP or 2FA is not a code (10 digits, or after a country code); a real code still is', () => {
    // The rules this change owns (an older profile check also holds some phone numbers, the same before and after).
    for (const t of ['OTP sent to +91 9876543210', 'OTP sent to 9876543210', 'Your OTP was sent to +1 4155550134', '2FA: +44 7911 123456', 'OTP +44-7911123456', 'OTP (+1) 4155550134']) expect(heldByCodeRules(t), t).toBe(false);
    for (const t of ['OTP: 493201', 'my OTP is 4F7K-92QX', 'OTP 84920173', '2FA: 4F7K-92QX 8D3M-17ZP', 'OTP is 493201, sent to +91 9876543210']) expect(heldBySorter(t), t).toBe(true);
    // Nothing held before is allowed now: the weak cues that already existed keep holding a ten-digit value and a number after a country code,
    // and a strong cue holds them too (only the bare cues skip them, because only they were no cue at all before).
    for (const t of ['Login code 9876543210', 'Login code sent to +91 9876543210', 'Verification code: 9876543210', 'Backup codes: 9876543210', 'one-time codes: +91 9876543210']) expect(heldBySorter(t), t).toBe(true);
  });
  it('they are weak cues: no telephone number, no code, no hold', () => {
    expect(cueIsWeak('OTP')).toBe(true);
    expect(cueIsWeak('2FA')).toBe(true);
    expect(cueIsWeak('OTP codes')).toBe(false);
    for (const t of ['OTP sent to 415-555-0134', 'I got an OTP from the bank', '2FA is on for my account', 'The OTP expired.', 'MFA 2024-2026 at the art school', 'TFA is a solvent', 'Set up 2FA on 1Password']) {
      expect(heldBySorter(t), t).toBe(false);
    }
  });
});

describe('A strong cue a long way before its code', () => {
  /** A clause of letters and spaces, no digit and no full stop, exactly n characters long. */
  const clause = (n: number): string => ' for the Google account I set up with the new phone then'.repeat(10).slice(0, n);
  const at = (cue: string, n: number, ending = ''): string => `${cue}${clause(n - 1)}${ending} 4F7K-92QX`;
  const distance = (cue: string, n: number): number => { const t = at(cue, n); return t.indexOf('4F7K') - cue.length; };
  it('held from 81 to 240 characters, for strong cues in English and other languages; open past 240', () => {
    for (const cue of ['Backup codes', 'Recovery codes', 'one-time codes', 'Sicherungscodes', 'Códigos de respaldo', 'Kody zapasowe', 'バックアップ コード', 'OTP codes']) {
      for (const n of [81, 100, 160, 239, 240]) { const t = at(cue, n); expect(distance(cue, n), t).toBe(n); expect(heldBySorter(t), `${n}: ${t}`).toBe(true); }
      // 242, not 241: at 241 the gap ends in a doubled space, which every rule now also reads as one, so it is 240.
      for (const n of [242, 300, 500]) { const t = at(cue, n); expect(heldBySorter(t), `${n}: ${t}`).toBe(false); }
    }
  });
  it('a sentence that ends between the cue and the code stops it past 80 characters', () => {
    const t = `Backup codes are in the safe${clause(100)}. Order 4F7K-92QX shipped today.`;
    expect(heldBySorter(t)).toBe(false);
    expect(heldBySorter(`Backup codes are in the safe${clause(30)}. Order 4F7K-92QX shipped today.`)).toBe(true); // 54 characters after the cue: within 80, held across the full stop as before
  });
  it('a weak cue keeps the short gap (80)', () => {
    expect(heldBySorter(at('Login code', 79))).toBe(true);
    expect(heldBySorter(at('Login code', 120))).toBe(false);
    expect(heldBySorter(at('Verification code', 200))).toBe(false);
  });
});

describe('A cue in the header cell of a Markdown table', () => {
  const TABLES: Array<{ name: string; t: string; codes: string[]; plain: string[] }> = [
    { name: 'plain', t: '| Service | Backup codes |\n|---|---|\n| Google | 4F7K-92QX 8D3M-17ZP |\n| GitHub | a1b2c-d3e4f |', codes: ['4F7K-92QX 8D3M-17ZP', 'a1b2c-d3e4f'], plain: ['Google', 'GitHub', 'Service'] },
    { name: 'no outer pipes', t: 'Service | Recovery codes\n--- | ---\nGoogle | 4F7K-92QX\nGitHub | 8D3M-17ZP', codes: ['4F7K-92QX', '8D3M-17ZP'], plain: ['Google', 'GitHub'] },
    { name: 'third of three columns, aligned', t: '| Account | Notes | One-time codes |\n|:--|--|--:|\n| bank | see safe | 49320188 |\n| mail | x | 55019284 |', codes: ['49320188', '55019284'], plain: ['bank', 'see safe', 'mail'] },
    { name: 'German header', t: '| Sicherungscodes |\n|---|\n| 4F7K-92QX |\n| 8D3M-17ZP |', codes: ['4F7K-92QX', '8D3M-17ZP'], plain: [] },
    { name: 'Chinese header', t: '| 服务 | 备用码 |\n|---|---|\n| 谷歌 | 4F7K-92QX |', codes: ['4F7K-92QX'], plain: ['谷歌', '服务'] },
    { name: 'Japanese header with a space', t: '| サービス | バックアップ コード |\n|---|---|\n| Google | 4932 0188 |', codes: ['4932 0188'], plain: ['Google', 'サービス'] },
    { name: 'acronym header', t: '| Site | OTP |\n|---|---|\n| bank | 482913 |', codes: ['482913'], plain: ['bank'] },
    { name: 'windows line ends', t: '| Service | Backup codes |\r\n|---|---|\r\n| Google | 4F7K-92QX |\r\n', codes: ['4F7K-92QX'], plain: ['Google'] },
  ];
  it('every code cell of the cue\'s column is hidden, and no other cell is', () => {
    for (const { name, t, codes, plain } of TABLES) {
      expect(heldBySorter(t), name).toBe(true);
      for (const c of codes) { const i = t.indexOf(c); expect(covered(t, i, i + c.length), `${name}: ${c}`).toBe(true); }
      for (const w of plain) { const i = t.indexOf(w); expect(touched(t, i, i + w.length), `${name}: ${w} must stay readable`).toBe(false); }
      expect(secretText(t).join('\n'), name).toContain(codes[codes.length - 1]);
    }
  });
  it('a table with no separator row, a column with no codes, and rows after a blank line are not read', () => {
    expect(heldBySorter('| Service | Backup codes |\n| Google | see the safe |')).toBe(false);
    expect(heldBySorter('| Service | Backup codes |\n|---|---|\n| Google | in the safe |\n| GitHub | ask Dana |')).toBe(false);
    expect(heldBySorter('| Account | Notes |\n|---|---|\n| Google | 4F7K-92QX |')).toBe(false);
    const t = '| Service | Backup codes |\n|---|---|\n| Google | in the safe |\n\n| Order | 4F7K-92QX |';
    expect(covered(t, t.indexOf('4F7K'), t.indexOf('4F7K') + 9)).toBe(false);
    expect(touched(t, t.indexOf('4F7K'), t.indexOf('4F7K') + 9)).toBe(false);
  });
  it('a weak header cue does not hide a phone number', () => {
    expect(heldBySorter('| Name | Login code |\n|---|---|\n| Dana | 415-555-0134 |')).toBe(false);
    expect(heldBySorter('| Name | Login code |\n|---|---|\n| Dana | 4F7K-92QX |')).toBe(true);
  });
  it('a long table and many tables are read in linear time', () => {
    const rows = '| Service | Backup codes |\n|---|---|\n' + '| a | 4F7K-92QX |\n'.repeat(50_000);
    const many = '| Service | Backup codes |\n|---|---|\n| a | 4F7K-92QX |\n\n'.repeat(5_000);
    const wide = '| Backup codes '.repeat(20_000) + '|\n|---|\n| 4F7K-92QX |';
    for (const t of [rows, many, wide]) { let best = Infinity; for (let i = 0; i < 2; i++) { const t0 = performance.now(); codeLists(t, []); best = Math.min(best, performance.now() - t0); } expect(best).toBeLessThan(1500); }
  });
});

describe('Ordinary lines stay open (no new over-holds on common words)', () => {
  it('promo, zip, area, dress and source codes, postcodes and phone numbers are not backup codes', () => {
    const OPEN = [
      'promo code: SAVE20NOW', 'Promo code SAVE20NOW at checkout', 'zip code 94103', 'zip code: 94103-1234', 'area code 415 555 0134', 'dress code: smart casual',
      'source code: 12345678 lines', 'recipe code 4F7K', 'Barcode 4006381333931', 'código postal 28013', 'code postal 75001', 'Postleitzahl 10115', '郵便番号 123-4567', 'kod pocztowy 00-950',
      'OTP sent to 415-555-0134', 'Temporary code sent to 415-555-0134', 'Restore code 555-1234', 'Login code sent to 415-555-0134',
      'I should keep my backup codes somewhere safe.', 'Sicherungskopie vom Dienstag', 'Backup plan: call the plumber.', 'Backup codes created 2026-11-23.',
      '| Name | Phone |\n|---|---|\n| Dana | 415-555-0134 |', 'Bring the Sicherheitsschlüssel to the office',
    ];
    for (const t of OPEN) expect(heldByCodeRules(t), t).toBe(false);
  });
  it('a cue word that is a common word (reset, temporary, restore, security) still needs a code after it', () => {
    for (const t of ['Reset the router', 'The temporary pin is not needed', 'Restore the backup from the drive', 'Security password policy changed', 'Disposable pins on my board', 'The scratch password idea']) expect(heldByCodeRules(t), t).toBe(false);
  });
});

describe('The one list, and what the Guard reads', () => {
  it('every new cue word is in code-cues.ts; credential-shapes.ts spells none of them', async () => {
    const { readFileSync } = await import('node:fs');
    const shapes = readFileSync('src/context/credential-shapes.ts', 'utf8');
    for (const w of ['Sicherungs', 'バックアップ', 'scratch', 'bypass']) expect(shapes.toLowerCase(), w).not.toContain(w.toLowerCase());
    expect(shapes).toContain("from './code-cues.js'");
  });
  it('the Guard sees what it saw: none of the new holds is in detectRanges or hasSecret (silo.ts is untouched)', async () => {
    const { detectRanges, hasSecret } = await import('../src/context/silo.js');
    for (const t of ['Sicherungscodes für die Bank: 4F7K-92QX', 'Google のバックアップ コード 4F7K-92QX', 'OTP for Google is 482913', '2FA: 4F7K-92QX']) {
      expect(detectRanges(t).some(d => d.secret), t).toBe(false);
      expect(hasSecret(t), t).toBe(false);
    }
  });
});
