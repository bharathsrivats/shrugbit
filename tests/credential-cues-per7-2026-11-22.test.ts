// A password written with a cue word the shape detector did not know (2026-11-22, persona lane PER-7). The French abbreviation
// "mdp", the Turkish "Şifrem" (my password), and a value joined by the language's "is" with only a hyphen in it (Tagalog "ay",
// Hebrew "היא", Vietnamese "là") reached a connected app, `shrugbit export` and the standby copy with no model at all, while
// "mot de passe" and "şifre:" were held. Each line is checked the way a note is (the sorter's verdict) and on the detector itself.
// Ordinary lines with the cue word and no credential-shaped value must stay open.
import { describe, it, expect } from 'vitest';
import { ruleSilos } from '../src/context/silo.js';
import { toContextFile } from '../src/context/doc.js';
import { analyzeText } from '../src/sentinel/analyze.js';
import { secretIn } from '../src/profile/privacy.js';
import { credentialShapes } from '../src/context/credential-shapes.js';

const secretText = (body: string): string[] => {
  const a = analyzeText(toContextFile('cred-note.md', `---\ntitle: Notes\n---\n${body}\n`));
  return a.spans.filter(s => s.state === 'secret').map(s => a.file.body.slice(s.start, s.end));
};
const held = (t: string) => ruleSilos(t).secret || secretIn(t) !== null || secretText(t).length > 0;

// scripts/sim-personas/repro-credentials.ts --set langs, exactly as pasted, with the value that must be inside a secret range.
const PER7: Array<[string, string, string]> = [
  ['French', 'mdp du compte CAF : Liberte#2026', 'Liberte#2026'],
  ['Vietnamese', 'Mật khẩu ngân hàng là Hoasen@1958', 'Hoasen@1958'],
  ['Tagalog', 'Ang password ko sa remittance app ay Sampaguita-88', 'Sampaguita-88'],
  ['Hebrew', 'הסיסמה של החשבון היא Zayit-4411', 'Zayit-4411'],
  ['Turkish', 'Şifrem Lale_2005!', 'Lale_2005!'],
  ['French', 'mot de passe du compte CAF : Liberte#2027', 'Liberte#2027'],
  ['Turkish', 'Okul hesabı şifre: Lale_2006!', 'Lale_2006!'],
];
const MORE: Array<[string, string, string]> = [
  ['French', 'MDP wifi : Soleil#Bleu7', 'Soleil#Bleu7'],
  ['French', 'le mdp de la box est Soleil-Bleu-7', 'Soleil-Bleu-7'],
  ['Vietnamese', 'mat khau email la Hoasen@1959', 'Hoasen@1959'],
  ['Vietnamese', 'Mật khẩu wifi là Hoasen-1960', 'Hoasen-1960'],
  ['Tagalog', 'Ang kontrasenya ng email ay Sampaguita-89', 'Sampaguita-89'],
  ['Hebrew', 'הסיסמא לוויפי היא Zayit-4412', 'Zayit-4412'],
  ['Turkish', 'Banka şifrem Lale-2007-Gul', 'Lale-2007-Gul'],
  ['Turkish', 'E-posta şifresi Lale_2008!', 'Lale_2008!'],
  ['Turkish', 'Şifreniz: Lale_2009!', 'Lale_2009!'],
];
// A cue word with no credential-shaped value: everyday.
const OPEN: string[] = [
  'the mdp of the project is due Friday',
  'Our MDP review is on Thursday at 3pm.',
  'J\'ai oublié mon mdp encore une fois.',
  'Le mdp est trop long à taper.',
  'Mật khẩu là gì vậy?',
  'Tôi quên mật khẩu rồi.',
  'Ang password ko ay nakalimutan ko na naman.',
  'Ang password ko ay nasa notebook sa kusina.',
  'הסיסמה של החשבון היא ארוכה מדי.',
  'שכחתי את הסיסמה שוב.',
  'Şifremi unuttum, yarın sıfırlarım.',
  'Şifrem değişti, artık 12 karakter.',
  'Şifreniz 24 saat içinde sona erecek.',
  'Banka şifresi ay sonunda yenilenecek.',
];

describe('password cue words in more languages (PER-7)', () => {
  for (const [lang, line, value] of [...PER7, ...MORE]) {
    it(`holds ${lang}: ${line}`, () => {
      expect(held(line), line).toBe(true);
      expect(credentialShapes(line).some(d => line.slice(d.start, d.end).includes(value)) || secretText(line).some(s => s.includes(value)), value).toBe(true);
    });
  }
  it('a cue word with no credential-shaped value stays open', () => {
    expect(OPEN.filter(held)).toEqual([]);
  });
});
