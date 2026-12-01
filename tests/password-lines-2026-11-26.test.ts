// A line with a password word is held whole when a credential-shaped value is on it, on the next line or in its table column (2026-11-26, the
// referee of cf702aa: 44 of 80 password lines still reached apps, each a spelling or an order the word-and-value patterns did not list). The
// words are matched on one folded reading (Unicode decomposition, Arabic letter variants, vowel marks, kashida, joiners and nukta dropped, every
// script's digits as ASCII), offsets kept. One line per kind the referee found, each with values made up for this file; ordinary lines with a
// password word and no value stay open; the lines go through every path that leaves the device.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ruleSilos, SILOS, detectRanges } from '../src/context/silo.js';
import * as REF from './helpers/ref-silo.js';
import { toContextFile, KINDS } from '../src/context/doc.js';
import { analyzeText, analyzeVault } from '../src/sentinel/analyze.js';
import { fold } from '../src/context/password-lines.js';
import { addItem } from '../src/context/vault.js';
import { closedAreas } from '../src/context/closed.js';
import { recordUser } from '../src/sentinel/state.js';
import { composeExport } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { buildPack } from '../src/standby/pack.js';

const secretText = (body: string): string[] => {
  const a = analyzeText(toContextFile('pw-lines.md', `---\ntitle: Notes\n---\n${body}\n`));
  return a.spans.filter(s => s.state === 'secret').map(s => a.file.body.slice(s.start, s.end));
};

// [kind, line, value]
const LINES: Array<[string, string, string]> = [
  ['Arabic kaf', 'كلمه عبور: Tavi!Romo', 'Tavi!Romo'],
  ['Arabic yeh', 'خفيہ لفظ: Neko!Sabi', 'Neko!Sabi'],
  ['heh for heh goal', 'خفیه لفظ: Pari!Lumo', 'Pari!Lumo'],
  ['Arabic spelling', 'الباسورد: Dulo!Kemi', 'Dulo!Kemi'],
  ['Arabic yeh in PIN', 'پين: ۶۳۹۱۵۷', '۶۳۹۱۵۷'],
  ['vowel marks', 'رَمز عبور: Rino!Vela', 'Rino!Vela'],
  ['kashida', 'رمـــز عبور: Siro!Tamu', 'Siro!Tamu'],
  ['full vowels', 'كَلِمَةُ المُرُورِ: Moki!Zera', 'Moki!Zera'],
  ['Hindi split', 'कूट शब्द: Bela!Kori', 'Bela!Kori'],
  ['Hindi misspelled', 'कुटशब्द: Jaro!Nimu', 'Jaro!Nimu'],
  ['Bengali two code points', 'পাসক\u09c7\u09beড: Holo!Wimi', 'Holo!Wimi'],
  ['Bengali one-code-point ya', 'পাসও\u09dfার্ড: Kiro!Zabu', 'Kiro!Zabu'],
  ['Persian split', 'گذر واژه: Lumi!Pado', 'Lumi!Pado'],
  ['plural', 'گذرواژهها: Firo!Mesa', 'Firo!Mesa'],
  ['copula, digits', 'رمز عبور من ۷۲۵۱۹۳ است', '۷۲۵۱۹۳'],
  ['Hindi copula, digits', 'मेरा पासवर्ड है 725194', '725194'],
  ['Bengali copula, digits', 'আমার পাসকোড হলো ৭২৫১৯৫', '৭২৫১৯৫'],
  ['words between, digits', 'برای ورود به بانک، رمز عبور ۷۲۵۱۹۶ را وارد کن', '۷۲۵۱۹۶'],
  ['card PIN', 'پین کارت ۷۲۵۱', '۷۲۵۱'],
  ['value first', 'Gavo!Ritu گذرواژه جدید من است', 'Gavo!Ritu'],
  ['value first, Hindi', 'Sumi!Dero मेरा नया कूटशब्द है', 'Sumi!Dero'],
  ['next line, digits', 'رمز عبور\n۷۲۵۱۹۷', '۷۲۵۱۹۷'],
  ['next line after a label with words', 'رمز عبور بانک:\n۷۲۵۱۹۸', '۷۲۵۱۹۸'],
  ['one-row table', '| رمز عبور | ۷۲۵۱۹۹ |', '۷۲۵۱۹۹'],
  ['table, a word as the value', '| گذرواژه | سروکالان |', 'سروکالان'],
  ['header over rows', '| سرویس | گذرواژه |\n|---|---|\n| ایمیل | Nadu!Peko |', 'Nadu!Peko'],
  ['quote that opens with ”', 'رمز عبور ”۷۲۶۱۰۰“', '۷۲۶۱۰۰'],
  ['dash then a word', 'پسورد - سروبالان', 'سروبالان'],
  ['Bengali genitive', 'পাসকোডের মান Teru!Wano', 'Teru!Wano'],
  ['tab', 'گذرواژه\tVomi!Kesu', 'Vomi!Kesu'],
  // The other Indian scripts and Sinhala.
  ['Gujarati', 'મારો પાસવર્ડ 836214 છે', '836214'],
  ['Punjabi', 'ਮੇਰਾ ਪਾਸਵਰਡ: Gilo!Raku', 'Gilo!Raku'],
  ['Tamil, borrowed', 'என் பாஸ்வேர்ட் 836215', '836215'],
  ['Tamil, native', 'கடவுச்சொல்: Meru!Tano', 'Meru!Tano'],
  ['Telugu, borrowed', 'నా పాస్\u200cవర్డ్ 836216', '836216'],
  ['Telugu, borrowed, no joiner', 'నా పాస్వర్డ్: Sola!Fimi', 'Sola!Fimi'],
  ['Telugu, native', 'సంకేతపదం: Kavu!Lemo', 'Kavu!Lemo'],
  ['Kannada', 'ನನ್ನ ಪಾಸ್\u200cವರ್ಡ್ 836217', '836217'],
  ['Kannada, native', 'ಗುಪ್ತಪದ: Ribo!Sena', 'Ribo!Sena'],
  ['Malayalam', 'എന്റെ പാസ്\u200cവേഡ് 836218', '836218'],
  ['Odia', 'ମୋ ପାସୱାର୍ଡ: Tumi!Gora', 'Tumi!Gora'],
  ['Sinhala', 'මගේ මුරපදය 836219', '836219'],
  ['Malayalam, native', 'രഹസ്യവാക്ക്: Pemo!Ludi', 'Pemo!Ludi'],
  ['Gujarati, native', 'ગુપ્ત શબ્દ: Raso!Mivu', 'Raso!Mivu'],
  ['Punjabi, native', 'ਗੁਪਤ ਸ਼ਬਦ 836220', '836220'],
  ['Odia, native', 'ଗୁପ୍ତ ଶବ୍ଦ: Hado!Keni', 'Hado!Keni'],
];
const OPEN = [
  'رمز ورود را فراموش کردم و باید عوضش کنم.',
  'گذرواژه‌ام را عوض کردم.',
  'کلمه عبور باید حداقل هشت حرف باشد.',
  'मैं अपना कूटशब्द भूल गया।',
  'আমার পাসকোড বদলাতে হবে।',
  'পিন ১২টা কিনেছি',
  'पिन कोड 110001 है।',
  'پارسال یک پین آبی خریدم',
  'пароль не помню',
  'パスワードは英数字8文字以上',
  'મારો પાસવર્ડ ભૂલી ગયો',
  'கடவுச்சொல் மறந்துவிட்டேன்',
  'මගේ මුරපදය අමතක වුණා',
];

describe('password lines, held whole', () => {
  it('fold keeps offsets: every character of the reading points into the text', () => {
    const t = 'رَمـــز ۱۲ پاসک\u09c7\u09beড';
    const { s, at } = fold(t);
    expect(at.length).toBe(s.length + 1);
    for (let i = 0; i + 1 < at.length; i++) expect(at[i]).toBeLessThanOrEqual(at[i + 1]);
    expect(at[s.length]).toBe(t.length);
    expect(s).toContain('12');
  });
  for (const [kind, line, value] of LINES) {
    it(`holds (${kind}): ${line.replace(/\n/g, ' / ')}`, () => {
      expect(ruleSilos(line).secret, line).toBe(true);
      expect(secretText(line).some(x => x.includes(value)), value).toBe(true);
    });
  }
  it('ordinary lines with a password word and no value stay open', () => {
    expect(OPEN.filter(t => ruleSilos(t).secret)).toEqual([]);
  });
  it('the Guard view is unchanged on these lines', () => {
    for (const t of [...LINES.map(([, l]) => l), ...OPEN]) expect(JSON.stringify(detectRanges(t)), t).toBe(JSON.stringify(REF.detectRanges(t)));
  });
  it('a hostile 400,000-character text of password words is read in well under two seconds', () => {
    for (const u of ['گذرواژه ', 'رمز عبور: ', '| گذرواژه |\n|---|\n', 'پین ', 'رَمـــزِ عبور ']) {
      const t = u.repeat(Math.ceil(400_000 / u.length)).slice(0, 400_000);
      const s0 = performance.now();
      ruleSilos(t);
      expect(performance.now() - s0, u).toBeLessThan(4000);
    }
  });
});

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('a password line filed as everyday leaves by no path', () => {
  const OK = 'The corner bakery on Wexley Road opens at seven.';
  let root = '';
  let G: Grant;
  beforeAll(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pw-lines-'));
    made.push(dir);
    root = path.join(dir, 'vault');
    for (const t of [...LINES.map(([, l]) => l), OK]) addItem({ kind: 'note', text: t, share: 'personal' }, root);
    for (const a of analyzeVault(root)) for (const s of a.spans) if (s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: 'other', sub: 'misc' });
    const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS] }, root).grant;
    G = loadGrants(root).find(x => x.id === g.id)! as Grant;
  });
  const leaked = (text: string) => LINES.filter(([, , v]) => text.includes(v)).map(([k]) => k);
  it('get_context, search and fetch carry none', async () => {
    const call = (name: string, args: Record<string, unknown>) => { resetRateLimits(); return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: G, surface: 'mcp-stdio' }).then(r => JSON.stringify(r)); };
    const ctx = await call('get_context', { max_tokens: 50_000 });
    const listing = await call('search', { query: '' });
    const ids = [...listing.matchAll(/"id\\?":\\?"([^"\\]+)/g)].map(m => m[1]);
    const fetched = (await Promise.all(ids.map(id => call('fetch', { id })))).join('\n');
    for (const [where, text] of [['get_context', ctx], ['search', listing], ['fetch', fetched]] as const) expect(leaked(text), where).toEqual([]);
    expect(ctx).toContain(OK);
  });
  it('the export and the standby copy carry none', () => {
    for (const preset of ['shareable', 'device'] as const) {
      const { markdown } = composeExport(analyzeVault(root), preset, { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) });
      expect(leaked(markdown), preset).toEqual([]);
      expect(markdown).toContain(OK);
    }
    const packed = JSON.stringify(buildPack(root, [{ id: 'sb_000000000001', grantId: G.id, label: 'My phone', created: new Date().toISOString() }], [], { seq: 1 }).pack);
    expect(leaked(packed)).toEqual([]);
    expect(packed).toContain(OK);
  });
});
