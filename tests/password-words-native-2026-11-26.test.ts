// The word for password in Persian, Urdu, Hindi and Bengali as people also write it (2026-11-26, the PER-14 referee's second pass). Ten words
// ("گذرواژه", "کلمه عبور", "رمز ورود", "پسورد", "پاسورڈ", "خفیہ لفظ", "कूटशब्द", "गुप्त शब्द", "পাসকোড", "গোপন শব্দ") were in no list, and a value
// written as digits in groups ("٤٨ ٢١") after a word the rules did know was not read. Once such a line was filed in an area an app may read
// (by the person, or by the local model), get_context, search, fetch, the export and the standby copy carried the password: before this
// change 168 of 196 probe lines did. Each line is checked on the detector, on the sorter's verdict, and through every path that leaves the
// device, with the widest connection. Ordinary lines with these words and no value stay open. All values are made up.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ruleSilos, SILOS, detectRanges } from '../src/context/silo.js';
import * as REF from './helpers/ref-silo.js';
import { toContextFile, KINDS } from '../src/context/doc.js';
import { analyzeText, analyzeVault } from '../src/sentinel/analyze.js';
import { secretIn } from '../src/profile/privacy.js';
import { credentialShapes } from '../src/context/credential-shapes.js';
import { addItem } from '../src/context/vault.js';
import { closedAreas } from '../src/context/closed.js';
import { recordUser } from '../src/sentinel/state.js';
import { composeExport } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { buildPack } from '../src/standby/pack.js';

const secretText = (body: string): string[] => {
  const a = analyzeText(toContextFile('pw-note.md', `---\ntitle: Notes\n---\n${body}\n`));
  return a.spans.filter(s => s.state === 'secret').map(s => a.file.body.slice(s.start, s.end));
};
const held = (t: string) => ruleSilos(t).secret || secretIn(t) !== null || secretText(t).length > 0;
const inRange = (t: string, v: string) => credentialShapes(t).some(d => t.slice(d.start, d.end).includes(v));

// [line, value that must be inside a secret range]
const LINES: Array<[string, string]> = [
  ['گذرواژه: Purple!Elephant', 'Purple!Elephant'],
  ['گذرواژه‌ام kx7wq2 است', 'kx7wq2'],
  ['کلمه عبور: نیلوفرآبی', 'نیلوفرآبی'],
  ['کلمه\u200cی عبور ایمیل: Sarv-۱۴۰۲!', 'Sarv-۱۴۰۲!'],
  ['کلمه\u0654 عبور بانک: ۴۸۲۱', '۴۸۲۱'],
  ['کلم\u06c0 عبور: Sarv!Sabz', 'Sarv!Sabz'],
  ['رمز ورود: ٤٨ ٢١', '٤٨ ٢١'],
  ['پسورد وای\u200cفای خانه Kaj!Sabz است', 'Kaj!Sabz'],
  // Without a joiner too: a line with one is quarantined for its hidden character until PER-14 lands, so this one is what shows the words-between rule.
  ['پسورد ایمیل خانه ما Anar!Torsh است', 'Anar!Torsh'],
  ['پسوردم neelam२०२४ است', 'neelam२०२४'],
  ['رمز: Tr0ub4dor&3x', 'Tr0ub4dor&3x'],
  ['رمز وای‌فای: نیلوفرآبی', 'نیلوفرآبی'],
  ['میرا پاسورڈ Gulab#77 ہے', 'Gulab#77'],
  ['خفیہ لفظ: ۴ ۸ ۲ ۱', '۴ ۸ ۲ ۱'],
  ['मेरा कूटशब्द Neela@हाथी है', 'Neela@हाथी'],
  ['गुप्त शब्द: ४८-२१', '४८-२१'],
  ['আমার পাসকোড ৪৮২১', '৪৮২১'],
  ['গোপন শব্দ: Shapla!9', 'Shapla!9'],
  // Words the rules already knew, with a value written as digits in groups or as a plain word after a colon.
  ['رمز عبور: ٤٨ ٢١', '٤٨ ٢١'],
  ['پاس ورڈ: ۴ ۸ ۲ ۱', '۴ ۸ ۲ ۱'],
  ['পাসওয়ার্ড: শাপলা', 'শাপলা'],
  ['पिन ४८ २१', '४८ २१'],
  ['پین کارت: ۴۸۲۱', '۴۸۲۱'],
  // The word alone on its line, the value on the next.
  ['گذرواژه:\nKaj!Sabz-7', 'Kaj!Sabz-7'],
  ['गुप्त शब्द\nNeela@2291', 'Neela@2291'],
  ['رمز عبور:\n\nGolsorkh#58', 'Golsorkh#58'],
];
// The same words with no value: everyday, they stay open.
const OPEN = [
  'رمز ورود را فراموش کردم و باید عوضش کنم.',
  'گذرواژه‌ام را عوض کردم.',
  'پسورد جدید را به کسی نگو.',
  'رمز موفقیت پشتکار است.',
  'رمزارز خریدم.',
  'کلمه عبور باید حداقل هشت حرف باشد.',
  'گذرواژه باید ۱۲ حرف داشته باشد.',
  'میرا پاسورڈ بھول گیا ہوں۔',
  'خفیہ لفظ کسی کو مت بتانا۔',
  'मैं अपना कूटशब्द भूल गया।',
  'गुप्त शब्द किसी को मत बताना।',
  'আমার পাসকোড বদলাতে হবে।',
  'গোপন শব্দ কাউকে বলো না।',
  'पिन कोड 110001 है।',
  'پین کردن پیام در گروه',
  'পাসকোড ভুলে গেছি, ৪ বার চেষ্টা করেছি',
];

describe('password words in Persian, Urdu, Hindi and Bengali', () => {
  for (const [line, value] of LINES) {
    it(`holds: ${line}`, () => {
      expect(held(line), line).toBe(true);
      expect(inRange(line, value), value).toBe(true);
      expect(secretText(line).some(s => s.includes(value)), `sorter: ${value}`).toBe(true);
    });
  }
  it('the same words with no value stay open', () => {
    expect(OPEN.filter(held)).toEqual([]);
  });
  it('the Guard view is unchanged: detectRanges still matches its frozen copy on these lines', () => {
    for (const t of [...LINES.map(([l]) => l), ...OPEN]) expect(JSON.stringify(detectRanges(t)), t).toBe(JSON.stringify(REF.detectRanges(t)));
  });
});

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('a password line filed as everyday leaves by no path; an everyday line by every path', () => {
  const OK = 'The corner bakery on Wexley Road opens at seven.';
  let root = '';
  let G: Grant;
  beforeAll(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pw-native-'));
    made.push(dir);
    root = path.join(dir, 'vault');
    for (const t of [...LINES.map(([l]) => l), OK]) addItem({ kind: 'note', text: t, share: 'personal' }, root);
    // The worst case: every sentence filed by the person as an everyday one, so only the rules can hold the password.
    for (const a of analyzeVault(root)) for (const s of a.spans) if (s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: 'other', sub: 'misc' });
    const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS] }, root).grant;
    G = loadGrants(root).find(x => x.id === g.id)! as Grant;
  });
  const leaked = (text: string) => LINES.filter(([, v]) => text.includes(v)).map(([l]) => l);

  it('get_context, search and fetch carry no password', async () => {
    const call = (name: string, args: Record<string, unknown>) => { resetRateLimits(); return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: G, surface: 'mcp-stdio' }).then(r => JSON.stringify(r)); };
    const ctx = await call('get_context', { max_tokens: 50_000 });
    const listing = await call('search', { query: '' });
    const ids = [...listing.matchAll(/"id\\?":\\?"([^"\\]+)/g)].map(m => m[1]);
    const fetched = (await Promise.all(ids.map(id => call('fetch', { id })))).join('\n');
    const searched = (await Promise.all(['گذرواژه', 'پسورد', 'کلمه عبور', 'पिन', 'কোড', 'رمز'].map(q => call('search', { query: q })))).join('\n');
    expect(ids.length).toBeGreaterThan(0);
    for (const [where, text] of [['get_context', ctx], ['search', listing], ['fetch', fetched], ['search by the words', searched]] as const) expect(leaked(text), where).toEqual([]);
    expect(ctx).toContain(OK);
    expect(fetched).toContain(OK);
  });

  for (const preset of ['shareable', 'device'] as const) {
    it(`the export (${preset}) carries no password and the everyday line`, () => {
      const { markdown } = composeExport(analyzeVault(root), preset, { maxTokens: 50_000, audience: 'a test', closed: closedAreas(root) });
      expect(leaked(markdown)).toEqual([]);
      expect(markdown).toContain(OK);
    });
  }

  it('the standby copy carries no password and the everyday line', () => {
    const { pack } = buildPack(root, [{ id: 'sb_000000000001', grantId: G.id, label: 'My phone', created: new Date().toISOString() }], [], { seq: 1 });
    const packed = JSON.stringify(pack);
    expect(leaked(packed)).toEqual([]);
    expect(packed).toContain(OK);
  });
});
