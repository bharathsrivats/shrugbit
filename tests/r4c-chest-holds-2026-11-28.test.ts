// Review r4 scope C (2026-11-28): C-1 (a partial copy kept by the crossing rule), C-2 (work of nested encodings in the shape and number
// readers), C-3 (a standing answer follows the item, not the question name). Made-up values only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, writeText } from '../src/secure/vault-fs.js';
import { addChestItem, setChestAsk, type ChestItem } from '../src/chest/chest.js';
import { appRequest, decide, loadWallet } from '../src/verify/holder.js';
import { needleFor, numberReadingsOf, shapeHits } from '../src/chest/match.js';
import { screenParts } from '../src/guard/guard-checks.js';
import { unsaidNumber } from '../src/understand/ask.js';

const roots: string[] = [];
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-r4c-')); roots.push(r); encryptVault(r, { keychain: false, passphrase: 'a long enough passphrase for this test' }); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const g = { id: 'g_probe00000000001', vendor: 'ProbeApp' };
const plain = (root: string) => appRequest(root, g, [{ type: 'chest', ask: 'figure', op: 'atLeast', min: 100000 }], 'probe');

describe('C-3: a standing answer is about the item it was given for', () => {
  function standing(root: string, decision: 'allow' | 'deny') {
    const a = addChestItem({ label: 'Income', kind: 'money', value: '187345' }, root);
    setChestAsk(a.id, { name: 'figure', limit: 9 }, root);
    decide(root, plain(root).id, decision);
    decide(root, plain(root).id, decision, new Date(), { always: true });
    expect(loadWallet(root).rules?.length).toBe(1);
    return a;
  }
  const move = (root: string, a: ChestItem) => {
    setChestAsk(a.id, { name: 'pay', limit: 9 }, root);
    const b = addChestItem({ label: 'Savings', kind: 'money', value: '250417' }, root);
    setChestAsk(b.id, { name: 'figure', limit: 9 }, root);
  };
  for (const d of ['allow', 'deny'] as const) {
    it(`${d}: the same item is still answered with no card`, () => {
      const root = vault();
      standing(root, d);
      expect(plain(root).status).toBe(d === 'allow' ? 'allowed' : 'denied');
    });
    it(`${d}: the name moved to another item: the question waits as a card`, () => {
      const root = vault();
      move(root, standing(root, d));
      const p = plain(root);
      expect(p.status).toBe('pending');
      expect(p.response).toBeUndefined();
      expect(loadWallet(root).rules?.[0].uses).toBe(0);
    });
    it(`${d}: a rule that kept no item waits while an item has the name`, () => {
      const root = vault();
      move(root, standing(root, d));
      const w = loadWallet(root);
      for (const r of w.rules ?? []) delete r.chestOf;
      writeText(path.join(root, 'verify', 'wallet.json'), JSON.stringify(w));
      expect(plain(root).status).toBe('pending');
    });
  }
});

describe('C-2: one work budget over nested encodings', () => {
  const b = (s: string) => Buffer.from(s).toString('base64');
  const flat = (n: number) => { let o = '', k = 1; while (o.length < n) { o += b('A' + (k % 10) + String.fromCharCode(65 + k % 26)).replace(/=/g, '') + ' '; k++; } return o.slice(0, n).trimEnd(); };
  const nested = (n: number) => { const e = b(flat(90) + ' '); let r = ''; while (r.length < n) r += e.match(/.{1,12}/g)!.join(' ') + ' '; return r.slice(0, n); };
  const needles = [{ id: 'a', kind: 'id', value: 'ZX9981QQ4417' }, { id: 'b', kind: 'phone', value: '+1 415 555 0134' }, { id: 'c', kind: 'account', value: '40718829356012' }].map(x => needleFor(x as ChestItem));
  const src = (text: string) => ({ sentences: [{ text }] }) as unknown as Parameters<typeof unsaidNumber>[1];
  const timed = <T,>(f: () => T): [T, number] => { const t = performance.now(); const r = f(); return [r, performance.now() - t]; };
  for (const n of [2_000, 16_000]) for (const [name, text] of [['flat', flat(n)], ['nested', nested(n)]] as const) {
    it(`${name} ${n}: under 1 s`, () => {
      const [, shape] = timed(() => shapeHits(text, needles));
      const [, numbers] = timed(() => numberReadingsOf(text));
      expect(shape).toBeLessThan(1000);
      expect(numbers).toBeLessThan(1000);
    });
  }
  it('past the budget every item is held, and a question counts as unsaid even when a note says it word for word', () => {
    const text = nested(16_000);
    expect(shapeHits(text, needles).sort()).toEqual(['a', 'b', 'c']);
    expect(unsaidNumber(text, src(text))).toBe(true);
  });
  it('ordinary text is not held', () => {
    expect(shapeHits('Lunch with Ines at noon, bring the map.', needles)).toEqual([]);
    expect(unsaidNumber('who has 4417 apples', src('Ines has 4417 apples'))).toBe(false);
  });
});

describe('C-1: a partial copy in the kept part of a piece withholds the whole piece', () => {
  const W = 'the river walks slowly past old stones while people watch boats drift under bridges and talk about lunch plans for autumn'.split(' ');
  const words = (n: number) => Array.from({ length: n }, (_, i) => W[(i * 7) % W.length]).join(' ');
  const needle = [needleFor({ id: 'z', kind: 'id', value: 'ZX9981QQ4417' } as ChestItem)];
  const long = (cut: number, half: string) => { let a = ''; let k = 0; while (a.length < cut) a += W[k++ % W.length] + ' '; a = a.slice(0, cut - 1).replace(/\S$/, 'a') + ' '; return `${a}Z X 9 9 8 1 Q Q 4 4 1 7 ${words(20)} ${half} ${words(80)}`; };
  it('the half copy in the piece past the cut is withheld with the piece; without one, the rest of the piece is still kept', () => {
    for (let cut = 578; cut <= 585; cut++) for (const half of ['Z X 9 9 8 1', 'ZX99 81']) {
      const r = screenParts(long(cut, half), needle);
      expect(/z ?x ?9 ?9/i.test(r.text), `cut ${cut} ${half}`).toBe(false);
      expect(screenParts(long(cut, 'two'), needle).text).toContain('two');
    }
  });
});
