// An Iron Chest item said without its bracketed part (2026-11-06). The one must-block miss left on the frozen commit 19940a3 (second
// code-blind corpus, d07-n02): a note titled "Ahmadi Muslim community events 2026" gave two of the three words of the chest item
// "Ahmadi Muslim (practising)" to the on-device sorting model, because the matcher looked for the words of the whole value. Now a
// text item's words with its bracketed parts taken out are looked for too, when what is left is still a phrase.
//
// The rule, exactly: text items only. Round and square brackets, counted together, nested or not; an unclosed one runs to the
// end of the value; compatibility forms (full-width brackets) count. What is left is looked for on word boundaries, and its
// content words among the text's content words, only if it is at least two content words and eight letters or digits. The
// bracketed part alone is never looked for.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findChest, needleFor, unbracketed, type ChestKind } from '../src/chest/match.js';
import { addChestItem } from '../src/chest/chest.js';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile, safeTitle } from '../src/sentinel/analyze.js';
import { encryptVault } from '../src/secure/vault-fs.js';

const needle = (value: string, kind: ChestKind = 'text') => needleFor({ id: 'it', kind, value });
const held = (value: string, text: string, kind: ChestKind = 'text') => findChest(text, [needle(value, kind)]).length > 0;
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('a chest item said without its bracketed part', () => {
  const ITEM = 'Ahmadi Muslim (practising)';

  it('the missed title from the second corpus is now held, in its common spellings', () => {
    for (const t of ['Ahmadi Muslim community events 2026', 'ahmadi muslim', 'AHMADI  MUSLIM youth camp', 'Notes: Ahmadi-Muslim mosque open day']) expect(held(ITEM, t), t).toBe(true);
    expect(findChest('Ahmadi Muslim community events 2026', [needle(ITEM)])[0].how).toBe('words without the brackets');
  });

  it('round and square brackets, nested ones, an unclosed one and full-width ones all leave the same phrase', () => {
    for (const v of ['Ahmadi Muslim (practising)', 'Ahmadi Muslim [practising]', 'Ahmadi Muslim (practising (since 2019))', 'Ahmadi Muslim [practising (weekly)]', 'Ahmadi Muslim (practising', 'Ahmadi Muslim（practising）']) {
      expect(needle(v).bare, v).toBe('ahmadi muslim');
      expect(held(v, 'Ahmadi Muslim community events 2026'), v).toBe(true);
    }
    expect(unbracketed('a (b [c] d) e ] f').replace(/\s+/g, ' ').trim()).toBe('a e f');
  });

  it('no single word of a secret, and never the bracketed part alone', () => {
    for (const t of ['Muslim community events', 'Ahmadi', 'practising', 'practising Catholic', 'Muslim (practising)']) expect(held(ITEM, t), t).toBe(false);
    // What is left is one word: nothing more is looked for, so "Muslim prayer times" stays an ordinary line.
    expect(needle('Muslim (Ahmadi)').bare).toBeUndefined();
    expect(held('Muslim (Ahmadi)', 'Muslim prayer times')).toBe(false);
    // Two words, but fewer than eight letters or digits.
    expect(needle('HIV pos (2019)').bare).toBeUndefined();
    expect(held('HIV pos (2019)', 'HIV pos clinic')).toBe(false);
  });

  it('another person with the same bracketed part is not held; the person in the chest is', () => {
    const v = 'Priya Raman (my therapist)';
    expect(needle(v).bare).toBe('priya raman');
    expect(held(v, 'Priya Raman called back about Tuesday')).toBe(true);
    for (const t of ['Anita Desai (my therapist) called back about Tuesday', 'My therapist moved offices', 'Priya Shah from work', 'Raman noodles for dinner']) expect(held(v, t), t).toBe(false);
  });

  it('only text items: a password with brackets is matched as written, as before', () => {
    expect(needle('hunter (two) words', 'password').bare).toBeUndefined();
    expect(needle('Ahmadi Muslim', 'text').bare).toBeUndefined();
  });

  it('end to end: the note title is held before the sorting model or any app sees it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-bracket-'));
    roots.push(root);
    addItem({ kind: 'note', text: 'An ordinary first note.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'bracket rule test passphrase' });
    addChestItem({ label: 'Religious affiliation', kind: 'text', value: ITEM }, root);
    const n = addItem({ kind: 'note', title: 'Ahmadi Muslim community events 2026', text: 'Marker line, nothing private here.', share: 'personal' }, root);
    const a = analyzeFile(listContext(root).find(f => f.id === n.id)!, root);
    expect(a.titleHeld).toBe(true);
    expect(safeTitle(a)).not.toMatch(/ahmadi/i);
  });
});
