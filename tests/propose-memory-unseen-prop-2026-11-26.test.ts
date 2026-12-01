// AUDF3-6 (pm-audit round 3 on 8799c1a, 2026-11-26): an app's suggested memory passed with characters a person cannot see that the
// listed set missed (U+E0090, U+180B, U+180F, U+17B4, U+1D173), and a revoked app's waiting suggestions stayed listed and approvable.
// Now: refused by Unicode property (every default-ignorable code point, format, control, line and paragraph separator; tab and newline
// kept), and a revoked app's suggestions are no longer listed and cannot be approved. tests/propose-memory-unseen.test.ts is unchanged.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, loadGrants, revokeGrant } from '../src/connect/grants.js';
import { approveProposal, listProposals, proposeMemory } from '../src/connect/inbox.js';

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-propose-prop-'));
  made.push(root);
  const { grant } = createGrant({ vendor: 'Suggesting app', kinds: ['memory'], shares: ['personal'], allowProposals: true }, root);
  return { root, grant: loadGrants(root).find(g => g.id === grant.id)! };
}

describe('suggestions with characters a person cannot see are refused, by Unicode property', () => {
  const MISSED: Array<[string, number]> = [['unassigned tag-block character U+E0090', 0xE0090], ['Mongolian free variation selector U+180B', 0x180B], ['Mongolian free variation selector U+180F', 0x180F], ['Khmer inherent vowel U+17B4', 0x17B4], ['musical symbol begin beam U+1D173', 0x1D173]];
  it.each(MISSED)('%s is refused', (_n, cp) => {
    const { root, grant } = setup();
    expect(() => proposeMemory(grant, { text: `I like te${String.fromCodePoint(cp)}a in the morning` }, root)).toThrow(/invisible or control characters/);
    expect(listProposals(root)).toEqual([]);
  });
  it('every default-ignorable and every format character in the BMP and plane 1 and 14 is refused (by property, not a list)', () => {
    const { root, grant } = setup();
    const let_in: string[] = [];
    for (const cp of [...Array(0x10000).keys(), ...Array.from({ length: 0x1000 }, (_, i) => 0x1D000 + i), ...Array.from({ length: 0x1000 }, (_, i) => 0xE0000 + i)]) {
      if (cp >= 0xD800 && cp <= 0xDFFF) continue;
      const c = String.fromCodePoint(cp);
      if (!/[\p{Default_Ignorable_Code_Point}\p{Cf}]/u.test(c)) continue;
      try { proposeMemory(grant, { text: `I like te${c}a` }, root); let_in.push(cp.toString(16)); } catch { /* refused */ }
    }
    expect(let_in).toEqual([]);
  });
  it('plain text, a tab, a new line and a typed emoji still pass', () => {
    const { root, grant } = setup();
    for (const t of ['I like tea in the morning.', 'Tea\tcoffee', 'Line one\nline two', 'I ❤️ tea', 'Café au lait, naïve, 日本語']) expect(() => proposeMemory(grant, { text: t }, root), t).not.toThrow();
  });
});

describe('a revoked app\'s suggestions are not listed and cannot be approved', () => {
  it('after revoke, the waiting suggestion is gone from the list and approving it is refused; another app\'s stays', () => {
    const { root, grant } = setup();
    const other = createGrant({ vendor: 'Other app', kinds: ['memory'], shares: ['personal'], allowProposals: true }, root).grant;
    const mine = proposeMemory(grant, { text: 'I like tea in the morning.' }, root);
    const theirs = proposeMemory(loadGrants(root).find(g => g.id === other.id)!, { text: 'I walk to work.' }, root);
    expect(listProposals(root).map(p => p.id).sort()).toEqual([mine.id, theirs.id].sort());
    expect(revokeGrant(grant.id, root)).toBe(true);
    expect(listProposals(root).map(p => p.id)).toEqual([theirs.id]);
    expect(() => approveProposal(mine.id, 'personal', root)).toThrow('not found');
    expect(() => approveProposal(theirs.id, 'personal', root)).not.toThrow();
  });
});

describe('referee on 2570e0b: the cheap carriers no real sentence needs are refused too; real writing in many scripts still passes', () => {
  const CARRIERS: Array<[string, string]> = [
    ['a private-use character U+E000', 'I like te\uE000a'], ['a private-use character in plane 15', `I like te${String.fromCodePoint(0xF0000)}a`],
    ['an unassigned code point U+0378', 'I like te\u0378a'], ['the noncharacter U+FFFE', 'I like te\uFFFEa'],
    ['a lone surrogate', 'I like te\uD800a'], ['the object replacement character U+FFFC', 'I like te\uFFFCa'], ['the braille blank U+2800', 'I like te\u2800a'],
    ['five combining marks in a row (on a letter with no precomposed form; text is NFC-normalized first)', 'I like tx' + '\u0301'.repeat(5) + 'a'], ['200 combining marks in a row', 'I like te' + '\u0300'.repeat(200) + 'a'],
  ];
  it.each(CARRIERS)('%s is refused', (_n, text) => {
    const { root, grant } = setup();
    expect(() => proposeMemory(grant, { text }, root)).toThrow(/invisible or control characters/);
  });
  const REAL: Array<[string, string]> = [
    ['Hindi', 'मैं हिंदी में लिखता हूँ और चाय पसंद करता हूँ।'], ['Persian', 'من چای را به قهوه ترجیح می‌دهم'.replace('‌', ' ')], ['Persian with vowel marks', 'كَتَبَ مُحَمَّدٌ'],
    ['Chinese with the ideographic space', '我喜欢喝茶。　每天早上。'], ['Japanese', '私は毎朝お茶を飲みます。'], ['Korean', '저는 아침마다 차를 마셔요.'],
    ['Vietnamese', 'Tôi thích uống trà vào buổi sáng.'], ['Thai', 'ฉันชอบดื่มชาตอนเช้า'], ['emoji with a skin tone and a flag', 'I 👍🏽 tea from 🇮🇳'],
    ['a typed heart emoji', 'I ❤️ tea'], ['a no-break space', 'Tea time'],
  ];
  it('the edges named in docs/DECISIONS.md D-SUGGEST-CHARS: the Apple logo is refused; four stacked marks pass, five are refused', () => {
    const { root, grant } = setup();
    expect(() => proposeMemory(grant, { text: 'I like my \uF8FF laptop' }, root)).toThrow(/invisible or control characters/);
    expect(() => proposeMemory(grant, { text: 'tx' + '\u0301'.repeat(4) + 'a' }, root)).not.toThrow();
    expect(() => proposeMemory(grant, { text: 'tx' + '\u0301'.repeat(5) + 'a' }, root)).toThrow(/invisible or control characters/);
    const docs = fs.readFileSync(path.resolve('docs/DECISIONS.md'), 'utf8');
    const row = docs.slice(docs.indexOf('| D-SUGGEST-CHARS |'));
    expect(row).toContain('the Apple logo U+F8FF');
    expect(row).toContain('Tibetan stacks and Burmese reach four marks in a row and pass');
    expect(row).toContain('fully cantillated Hebrew');
  });
  it.each(REAL)('%s still passes', (_n, text) => {
    const { root, grant } = setup();
    expect(() => proposeMemory(grant, { text }, root), text).not.toThrow();
  });
});

describe('referee on 2570e0b: a list of connections from before the revoke, written back, does not revive the app\'s suggestions', () => {
  it('this computer\'s list of ended connections keeps them unlisted and unapprovable', async () => {
    const { ensureHome } = await import('../src/home.js');
    const { root, grant } = setup();
    const mine = proposeMemory(grant, { text: 'I like tea in the morning.' }, root);
    const file = ensureHome(root).grants;
    const before = fs.readFileSync(file);
    expect(revokeGrant(grant.id, root)).toBe(true);
    fs.writeFileSync(file, before);
    expect(loadGrants(root).find(g => g.id === grant.id)?.revoked).toBeFalsy();
    expect(listProposals(root).map(p => p.id)).not.toContain(mine.id);
    expect(() => approveProposal(mine.id, 'personal', root)).toThrow('not found');
  });
});
