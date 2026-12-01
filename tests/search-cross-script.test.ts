// A question in Latin letters finds a note written in Devanagari or kana by the names in it (2026-11-20, development persons F and
// G: "When is Pinki Mausi's birthday?" over "पिंकी (मौसी) - 19 दिसंबर" and "When is Obaachan's birthday?" over "おばあちゃん 1/15"
// shared no word with their notes, and the passage was not found at all, at any depth). Search only: the answer checks are unchanged.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { buildIndex } from '../src/understand/indexer.js';
import { retrieve, soundMatches, questionSounds, DEFAULT_FLOOR } from '../src/understand/retrieve.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-xscript-'));
let fake: FakeOllama;
const prev = process.env.SHRUGBIT_OLLAMA_URL;
const all = () => true;
const BIRTHDAYS = 'जन्मदिन - सबके\nचिंटू - 8 फ़रवरी\nपिंकी (मौसी) - 19 दिसंबर\nपापा - 2 अक्टूबर';
const CAT = 'ちくわのお世話メモ\nごはん：ドライ 1日50g（朝25g・夜25g）';
const GRANNY = '誕生日メモ\nおばあちゃん 1/15\nたっくん 9/9';

beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  for (const text of [BIRTHDAYS, CAT, GRANNY, 'Pinball night at the club on Friday.', 'The cat flap needs a new magnet.']) addItem({ kind: 'note', text, share: 'personal' }, root);
  for (const f of listContext(root)) updateItem(f.id, { silo: 'family', siloBy: 'user' }, root);
  await buildIndex(root, { withNotes: false });
});
afterAll(async () => {
  await fake.close();
  if (prev === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prev;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('a name in Latin letters matches it in Devanagari or kana', () => {
  it('soundMatches: the same sound in Devanagari, inside a kana run, and never an everyday word', () => {
    expect(soundMatches("When is Pinki Mausi's birthday?", BIRTHDAYS)).toEqual(expect.arrayContaining(['~pinki', '~mausi']));
    expect(soundMatches('How much food does Chikuwa get a day?', CAT)).toContain('~chikuva');
    expect(soundMatches("When is Obaachan's birthday?", GRANNY).length).toBe(1);
    expect(soundMatches('What shoe size does Takkun wear?', GRANNY).length).toBe(1);
    // A note in Latin letters, and a question whose words name nothing there, add nothing.
    expect(soundMatches("When is Pinki Mausi's birthday?", 'Pinball night at the club on Friday.')).toEqual([]);
    expect(soundMatches('When is the party?', BIRTHDAYS)).toEqual([]);
    expect(questionSounds('What is the time and where is it?')).toEqual(['time']);
  });
  it('keyword search finds the note in the other script first', async () => {
    for (const [q, want] of [["When is Pinki Mausi's birthday?", 'पिंकी'], ['How much food does Chikuwa get a day?', 'ちくわ'], ["When is Obaachan's birthday?", 'おばあちゃん']] as const) {
      const r = await retrieve(root, q, { allow: all, k: 5, floor: DEFAULT_FLOOR, mode: 'keyword' });
      expect(r.hits[0]?.chunk.text, q).toContain(want);
    }
  });
  it('a question that names nothing in those notes does not find them', async () => {
    const r = await retrieve(root, 'When is pinball night?', { allow: all, k: 5, floor: DEFAULT_FLOOR, mode: 'keyword' });
    expect(r.hits.map(h => h.chunk.text).join(' ')).not.toMatch(/पिंकी|ちくわ|おばあちゃん/);
  });
});
