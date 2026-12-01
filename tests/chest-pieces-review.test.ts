// Control 215, review changes of 2026-11-18. Every value is made up. Each block says what must be held and, beside it, what must stay shared.
//  1. Machine-made values that the first rule left out (2FA seed, AWS-style key, hex key): halves are held; word-built and short values keep their old rules.
//  2. The public start of an IBAN or card number (bank code, issuer range) is shared by every customer of the bank: not withheld; pieces past it are.
//  3. Pieces written backwards.
//  4. Name parts of 3 and 4 letters, only with a capital initial beside another part of the name or an initial.
//  5. A mostly-digit value kept as a password or text is read as digits whatever its kind (and two-digit number words).
//  6. A street with its type, in any spelling, and an email kept as text written with "at" and "dot".
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findChest, nameHits, nameParts, needleFor, shortNameParts, withoutPieces, type ChestKind } from '../src/chest/match.js';
import { addChestItem, CHEST_REASON } from '../src/chest/chest.js';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile, type FileAnalysis } from '../src/sentinel/analyze.js';
import { encryptVault } from '../src/secure/vault-fs.js';

const n = (id: string, kind: ChestKind, value: string) => needleFor({ id, kind, value });
const held = (needles: ReturnType<typeof n>[], t: string) => findChest(t, needles).map(h => h.item);

describe('machine-made values the first rule left out', () => {
  const SEED = 'KRSXG5CTMVRXEZLU2A3B';              // base32 2FA seed, 20 characters
  const AWS = 'AKIA' + '7QX3M9ZK2PLV84TN';               // AWS-style access key
  const HEX = '9f3a7c21b84d05e6a1c7f2d9';           // 24 lower-case hex characters
  const N = [n('seed', 'password', SEED), n('aws', 'password', AWS), n('hex', 'password', HEX)];

  it('either half of a seed, a key or a hex key is held, with or without a digit in the half', () => {
    for (const t of ['secret KRSXG5CT', 'second half: MVRXEZLU2A3B', 'letters only: CTMVRXEZ', 'seed kr sxg5 ctmv']) expect(held(N, t), t).toContain('seed');
    for (const t of ['key AKIA7QX3', 'M9ZK2PLV84TN is the end', 'AKIA 7QX3 M9ZK']) expect(held(N, t), t).toContain('aws');
    expect(held(N, 'half 9f3a7c21')).toContain('hex');
  });

  it('a hex piece inside a long unbroken hex run (a hash) is not held, as before', () => {
    expect(held(N, 'build 9f3a7c21ffeeddccbbaa0011 done')).not.toContain('hex');
  });

  it('values that are not machine-made, or too short to take 8 in a row from, keep no pieces', () => {
    for (const [kind, v] of [['password', 'SUMMERHOLIDAY2024PLAN'], ['password', 'Sunflower7Garden3Table'], ['password', 'ABCDEFGH1JKLMN2'], ['id', '482916370'], ['id', 'K83024917'], ['password', 'Q7M2X9'], ['password', 'KRSXG5CTMVRXEZLUXXXX']] as const) {
      expect(n('x', kind, v).pieces, v).toBeUndefined();
    }
  });

  it('ordinary lines stay shared', () => {
    for (const t of ['Booked the summer holiday for the family.', 'Order 20261118 shipped, tracking ZK4P7WQM.', 'The AKIA prefix marks an access key id.']) expect(held(N, t), t).toEqual([]);
  });

  it('Shrugbit Guard still reads none of the pieces', () => {
    expect(withoutPieces(N).some(x => x.pieces)).toBe(false);
  });
});

describe('the public start of an IBAN or card number is not withheld; the rest is', () => {
  const IBAN = 'NL91 ABNA 0417 1643 00';            // passes the IBAN check
  const CARD = '4539 1488 0343 6467';              // passes the Luhn check
  const BADCARD = '4539 5787 6362 1480';           // does not pass it: a mistyped card keeps every piece
  const N = [n('iban', 'account', IBAN), n('card', 'account', CARD), n('bad', 'account', BADCARD)];

  it('country, check digits and bank code of the IBAN, and the issuer range of the card, pass', () => {
    for (const t of ['The bank code is NL91 ABNA for the Amsterdam branch.', 'BIN 45391488 is a Visa range.', 'Prefix 4539 1488 on the new cards.']) expect(held(N.slice(0, 2), t), t).toEqual([]);
  });

  it('a piece with 4 or more characters past that start is still held, forwards and backwards', () => {
    for (const t of ['pay ABNA 0417 to the account', 'ending 0417 1643 00', 'digits 1488 0343 of the card', '3430 8841']) expect(held(N.slice(0, 2), t).length, t).toBeGreaterThan(0);
    expect(held(N, 'reversed 34308841')).toContain('card');
    expect(held(N, 'reversed 78417654')).toEqual([]);
  });

  it('a card that fails its own check, and an account of 16 digits that is no card, keep every piece', () => {
    expect(held(N, 'BIN 45395787')).toContain('bad');
    expect(held([n('acct', 'account', '7302 5819 4467 2093')], 'num 7302 5819')).toContain('acct');
  });
});

describe('digits that count up or down are no piece', () => {
  it('a value with a counting stretch keeps its other pieces, and the counting one passes', () => {
    const x = n('c', 'account', 'GB82 WEST 1234 5698 7654 32');
    expect(x.pieces).not.toContain('98765432');
    expect(x.pieces).not.toContain('23456789');
    expect(held([x], 'Social 123-45-6789 on file')).toEqual([]);
    expect(held([x], 'num 5698 7654 32 end')).toContain('c');
  });
});

describe('pieces written backwards', () => {
  const N = [n('code', 'password', 'W4TJ-8KXN-Q3FB-6MZD'), n('acct', 'account', '7302 5819 4467 2093')];
  it('a half of a code or an account written backwards is held', () => {
    expect(held(N, 'first half NXK8JT4W')).toContain('code');
    expect(held(N, 'tail DZM6BF3Q')).toContain('code');
    expect(held(N, 'digits 76449185')).toContain('acct');
  });
  it('a reversed piece of a different code is not held', () => {
    expect(held(N, 'first half NXK8JT4Z')).toEqual([]);
  });
});

describe('name parts of 3 and 4 letters', () => {
  const M = [n('m', 'email', 'ravi.nair@example.org')];
  const inNote = new Set(['m']);
  it('the short parts, never a mailbox word', () => {
    expect(shortNameParts('ravi.nair@example.org')).toEqual(['ravi', 'nair']);
    expect(shortNameParts('ravi.nair.priv@example.org')).toEqual(['ravi', 'nair']);
  });
  it('held with a capital initial beside another part of the name or an initial', () => {
    for (const t of ['Signed, Ravi Nair', 'Regards, R. Nair', 'Nair, R.', 'Nair R', 'NAIR and Ravi']) expect(nameHits(t, M, inNote), t).toEqual(['m']);
  });
  it('not held alone, in lower case, or without a companion', () => {
    for (const t of ['Nair', 'nair and ravi', 'Ravi bought bread', 'The Nair family left early', 'Ms. Nair called']) expect(nameHits(t, M, inNote), t).toEqual([]);
  });
  it('not held in a note without the address', () => {
    expect(nameHits('Signed, Ravi Nair', M, new Set())).toEqual([]);
    expect(findChest('Lunch with Ms. Nair on Friday.', M)).toEqual([]);
  });
  it('an ordinary-word surname stays held inside the note (the stricter reading, a stated over-hold)', () => {
    const B = [n('b', 'email', 'jordan.baker@example.org')];
    expect(nameParts('jordan.baker@example.org')).toContain('baker');
    expect(nameHits('I bought bread at the Baker street shop.', B, new Set(['b']))).toEqual(['b']);
  });
  it('a name in another script is held when the address is in that script, 5 letters or more', () => {
    const C = [n('c', 'email', 'иванов.сергей@example.ru')];
    expect(nameHits('Подпись: С. Иванов', C, new Set(['c']))).toEqual(['c']);
    expect(nameHits('Подпись: С. Иванов', M, inNote)).toEqual([]);
  });
});

describe('a mostly-digit value is read as digits whatever its kind', () => {
  const SAFE = '57-03-28';
  const N = [n('pw', 'password', SAFE), n('tx', 'text', SAFE), n('pin', 'password', '804217')];
  it('without its separators, spaced, and as number words (including two-digit words)', () => {
    for (const t of ['it was 570328', 'combination 57 03 28', '5-7-0-3-2-8', 'fifty-seven oh three twenty-eight', 'fifty seven zero three twenty eight', 'five seven zero three two eight']) {
      expect(held(N.slice(0, 2), t), t).toEqual(['pw', 'tx']);
    }
    for (const t of ['pin 804217', 'pin 804 217', 'eight zero four two one seven', 'eighty four two seventeen']) expect(held([N[2]], t).length, t).toBeGreaterThan(0);
  });
  it('not inside a longer number, not another number, not a value that is mostly letters', () => {
    expect(held(N, 'order 5703289 shipped')).toEqual([]);
    expect(held(N, 'order 570329 shipped')).toEqual([]);
    expect(n('x', 'password', 'Pelican 123456').digits).toBeUndefined();
  });
  it('the number words not read are stated: hundreds', () => {
    expect(held([N[2]], 'eight hundred four seventeen')).toEqual([]);
  });
});

describe('a street with its type, in any spelling', () => {
  const N = [n('t', 'text', '15 Fernwick Close, Flat 2'), n('a', 'address', '7 Oldcastle Crescent'), n('plain', 'text', 'Oldcastle Crescent')];
  it('is held with or without the number or the unit, whichever way the type is written', () => {
    for (const t of ['Fernwick Cl, Flat 2', 'on Fernwick Close with other words', '15 Fernwick Cl #2', 'Moved to FERNWICK CLOSE.']) expect(held(N, t), t).toContain('t');
    for (const t of ['Oldcastle Cres.', 'the Oldcastle Crescent house']) expect(held(N, t), t).toContain('a');
  });
  it('the same street with another house number is a neighbour\'s: not held (the older rule stands)', () => {
    expect(held(N, '23 Fernwick Close')).toEqual([]);
    expect(held(N, '15 Fernwick Cl')).toContain('t');
  });
  it('Shrugbit Guard and an app\'s own question read the address without the street alone (a guess could be tested), as without pieces', () => {
    const g = withoutPieces(N);
    expect(g.some(x => x.street || x.pieces)).toBe(false);
    expect(held(g, 'Fernwick Cl, Flat 2')).toEqual([]);
    expect(held(g, '15 Fernwick Close, Flat 2')).toEqual(['t']);
  });
  it('a text item that names no number has no street rule, a common word is no street name, another type is another street', () => {
    expect(N[2].street).toBeUndefined();
    expect(n('c', 'address', '4 High Street').street).toBeUndefined();
    expect(held(N, 'Fernwick Road runs north')).toEqual([]);
    expect(held(N, 'a close friend of the Fernwick family')).toEqual([]);
  });
});

describe('an email kept as text, written with "at" and "dot"', () => {
  const N = [n('m', 'text', 'dune.keeper.7731@proton.example')];
  it('is read as an email', () => {
    expect(N[0].kind).toBe('email');
    for (const t of ['dune.keeper.7731 at proton.example', 'dune dot keeper dot 7731 (at) proton [dot] example', 'DUNE.KEEPER.7731@PROTON.EXAMPLE']) expect(held(N, t), t).toEqual(['m']);
  });
  it('ordinary text is not held', () => {
    expect(held(N, 'Meet the dune keeper at the proton lab at 7.')).toEqual([]);
  });
});

describe('control 215 review, end to end in a vault', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-215b-'));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  addItem({ kind: 'note', text: 'An ordinary first note.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'review changes test passphrase for 215' });
  addChestItem({ label: 'Safe combination', kind: 'password', value: '57-03-28' }, root);
  addChestItem({ label: '2FA seed', kind: 'password', value: 'KRSXG5CTMVRXEZLU2A3B' }, root);
  addChestItem({ label: 'Home', kind: 'text', value: '15 Fernwick Close, Flat 2' }, root);
  const analysis = (id: string): FileAnalysis => analyzeFile(listContext(root).find(f => f.id === id)!, root);
  const heldLine = (a: FileAnalysis, line: string) => { const s = a.spans.find(x => x.text.includes(line)); expect(s, line).toBeDefined(); return s!.state === 'secret' && s!.detections.some(d => d.reason === CHEST_REASON); };
  it('each variant is held in its note and the ordinary line beside it is not', () => {
    const doc = addItem({ kind: 'note', text: 'Typed it differently once: 570328.\n\nSaid aloud: fifty-seven oh three twenty-eight.\n\nSeed half: KRSXG5CT.\n\nMoved to Fernwick Cl, Flat 2.\n\nThe kettle needs descaling.', share: 'personal' }, root);
    const a = analysis(doc.id);
    for (const l of ['570328', 'fifty-seven', 'KRSXG5CT', 'Fernwick Cl']) expect(heldLine(a, l), l).toBe(true);
    expect(heldLine(a, 'kettle')).toBe(false);
  });
});
