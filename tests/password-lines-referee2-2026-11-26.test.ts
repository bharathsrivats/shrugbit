// The second referee of the password line rule (2026-11-26, a working note kept outside this repository): Greek capitals ("ΚΩΔΙΚΟΣ", the final
// sigma), Arabic presentation forms and the Sindhi kaf, common spellings in Tamil, Telugu, Odia, Sinhala, Marathi, Hindi and Bengali, the Chinese,
// Japanese, Korean and Thai words with a credential-shaped value, tables without outer pipes, a bullet under the word, a label with a colon over a
// passphrase, and a table read in a Guard log line after a prefix. Values made up for this file. Ordinary sentences stay open.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toContextFile } from '../src/context/doc.js';
import { analyzeText } from '../src/sentinel/analyze.js';
import { GuardCore } from '../src/guard/guard.js';
import { passwordLines } from '../src/context/password-lines.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const guard = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pwref2-')); roots.push(r); return new GuardCore({ root: r, name: 'Notes' }); };
const secretText = (body: string) => { const a = analyzeText(toContextFile('n.md', `---\ntitle: Notes\n---\n${body}\n`)); return a.spans.filter(s => s.state === 'secret').map(s => a.file.body.slice(s.start, s.end)).join('\n'); };

// [kind, text, value]
const HELD: Array<[string, string, string]> = [
  ['Greek capitals, symbol value', 'ΚΩΔΙΚΟΣ: Vado#Kemo', 'Vado#Kemo'],
  ['Greek capitals, digits', 'ΚΩΔΙΚΟΣ 530173', '530173'],
  ['Arabic presentation forms', 'ﺭﻣﺰ عبور: Tavi!Romo', 'Tavi!Romo'],
  ['Sindhi kaf', 'ڪلمه عبور: Neko!Sabi', 'Neko!Sabi'],
  ['Tamil common spelling', 'பாஸ்வேர்டு: Rulasiva#Rulasike', 'Rulasiva#Rulasike'],
  ['Telugu secret word, Telugu digits', 'రహస్య పదం ౫౩౦౮౬౫', '౫౩౦౮౬౫'],
  ['Odia borrowed word', 'ପାସୱର୍ଡ: Dulo!Kemi', 'Dulo!Kemi'],
  ['Sinhala borrowed word', 'පාස්වර්ඩ් එක Rino!Vela', 'Rino!Vela'],
  ['Marathi', 'संकेतांक: Siro!Tamu', 'Siro!Tamu'],
  ['Hindi misspelled, Devanagari digits', 'पासवड ७२५१९४', '७२५१९४'],
  ['Bengali misspelled', 'পাসওআর্ড: Holo!Wimi', 'Holo!Wimi'],
  ['Thai borrowed word', 'พาสเวิร์ด: Kiro!Zabu', 'Kiro!Zabu'],
  ['Thai password word, Thai digits', 'รหัสผ่าน ๔๘๒๑๙๓', '๔๘๒๑๙๓'],
  ['Thai code and digits', 'รหัส 4821', '4821'],
  ['Japanese, inside a longer word', 'ログインパスワード Lumi!Pado', 'Lumi!Pado'],
  ['Chinese word as the value', '密码：蓝鲸松竹岚', '蓝鲸松竹岚'],
  ['Chinese, value first', '4821937 是我的密码', '4821937'],
  ['Chinese table row', '| 密码 | 4821938 |', '4821938'],
  ['Korean', '비밀번호: Firo!Mesa', 'Firo!Mesa'],
  ['Japanese, value in corner brackets', 'パスワードは「さちぜなち」', 'さちぜなち'],
  // The third round: the Latin word in disguise, romanised forms, a spaced Chinese value, other-script digits after the Latin word, three lines down.
  ['Latin word with Cyrillic letters', 'раssword: Nedo!Tisi', 'Nedo!Tisi'],
  ['Latin word with a Greek omicron', 'passwοrd: Guke!Kesi', 'Guke!Kesi'],
  ['Latin word in fullwidth letters', 'ｐａｓｓｗｏｒｄ：Vati!Doru', 'Vati!Doru'],
  ['symbol for a letter', 'p@ssword: 535364', '535364'],
  ['a space inside the word', 'pass word: Siru!Moru', 'Siru!Moru'],
  ['a hyphen inside the word', 'pass-word = Rula!Siru', 'Rula!Siru'],
  ['romanised Hindi, ASCII digits', 'mera password hai 536229', '536229'],
  ['romanised Hindi, Devanagari digits', 'mera password ५३६०५६ hai', '५३६०५६'],
  ['romanised Persian', 'gozarvazhe: Nedo!Tiru', 'Nedo!Tiru'],
  ['Chinese value after the copula and a space', '密碼是 蓝柳竹峰岚', '蓝柳竹峰岚'],
  ['Latin word, Persian digits', 'PASSWORD ۵۳۵۸۸۳', '۵۳۵۸۸۳'],
  ['card PIN, Gujarati digits', 'card pin ૫૪૬૬૦૯', '૫૪૬૬૦૯'],
  ['value three lines below', 'پسورد\n\n\nRula!Sila', 'Rula!Sila'],
  ['table without outer pipes', 'سرویس | گذرواژه\n--- | ---\nبانک | Rulasimoqa', 'Rulasimoqa'],
  ['bullet under the word', 'پاسورڈ\n- Dovaneqa', 'Dovaneqa'],
  ['label with a colon over a passphrase', 'رمز عبور:\nDovane Rusika Nemo', 'Dovane Rusika Nemo'],
];
const OPEN = ['비밀번호를 잊어버렸어요', 'Password policy changed in 2025', 'I forgot my password again', 'pin code 560001', 'the password is required', '密码是必需的', 'Run pwd to see the folder', 'パスワードは英数字8文字以上', 'パスワードを忘れました', 'รหัสไปรษณีย์ 10110', 'Я забыл пароль', 'ΞΕΧΑΣΑ ΤΟΝ ΚΩΔΙΚΟ', 'رمز عبور را فراموش کردم'];

describe('the vault holds each line', () => {
  for (const [kind, text, value] of HELD) it(kind, () => { expect(secretText(text)).toContain(value); });
  for (const t of OPEN) it(`stays open: ${t}`, () => { expect(secretText(t)).toBe(''); });
});

describe('Guard withholds each line from an answer and a log line', () => {
  for (const [kind, text, value] of HELD) it(kind, () => {
    const c = guard();
    c.fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_note', arguments: {} } });
    expect(JSON.stringify(c.fromServer({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: `Notes\n${text}\nBuy bread` }] } }).toClient)).not.toContain(value);
    expect(guard().screenLog(`note: ${text}`) ?? '').not.toContain(value);
  });
});

describe('Guard log lines', () => {
  // The referee of 827c6dd: a table behind a prefix ("note: | ... |") had its columns read one off, and its values passed.
  for (const t of ['| سرویس | ایمیل | گذرواژه |\n| :--- | :--- | :--- |\n| بانک | a@example.com | Rulasimoqa |', '| ਪਾਸਵਰਡ |\n|---|\n| Tinevamo#Tinevagu |', '| سرویس | رمز عبور |\n|---|---|\n| بانک | ۴۸۹۳۱۶ |'])
    it(`a table after a prefix: ${t.split('\n')[0]}`, () => {
      const v = t.split('|').map(x => x.trim()).filter(Boolean).pop()!;
      expect(guard().screenLog(`note: ${t}`) ?? '').not.toContain(v);
    });
  it('a password word on one log line and its value on the next', () => {
    const c = guard();
    expect(c.screenLog('گذرواژه جدید:')).not.toBeNull();
    expect(c.screenLog('Kotegelo!Kotegeko')).toBeNull();
  });
});

describe('time', () => {
  it('400,000 characters of Greek capitals, CJK and pipe rows take time in step with their length', () => {
    const big = (n: number) => { let s = ''; for (let i = 0; s.length < n; i++) s += ['ΚΩΔΙΚΟΣ ΤΟΥ ΣΠΙΤΙΟΥ', 'パスワードは英数字8文字以上', 'a | b | c', '--- | ---', 'ﺭﻣﺰ'][i % 5] + '\n'; return s; };
    const t = (s: string) => { const a = performance.now(); passwordLines(s, []); return performance.now() - a; };
    const one = t(big(100_000)), four = t(big(400_000));
    expect(four).toBeLessThan(one * 8 + 200);
    expect(four).toBeLessThan(5_000);
  });
});
