// Keyword search reads every script (2026-10-03). Only a to z and digits were words, so a note in Hindi, Japanese or
// Russian had nothing a keyword could find, and only the meaning search could reach it (it must also clear the relevance
// floor, which English questions about notes in another script often do not). Found before two code-blind people writing
// in Devanagari and Japanese script were tested.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { buildIndex } from '../src/understand/indexer.js';
import { retrieve, DEFAULT_FLOOR } from '../src/understand/retrieve.js';
import { tokenize } from '../src/context/tokenize.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-scripts-'));
let fake: FakeOllama;
const prev = process.env.SHRUGBIT_OLLAMA_URL;
const all = () => true;

beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  addItem({ kind: 'note', text: 'साइकिल की सर्विस गुरुवार को, दुकान वाले भैया को फोन करना', share: 'personal' }, root);
  addItem({ kind: 'note', text: '自転車の修理は木曜日。店に電話する。', share: 'personal' }, root);
  addItem({ kind: 'note', text: 'Велосипед в ремонт в четверг', share: 'personal' }, root);
  addItem({ kind: 'note', text: 'Basen: pływalnia na Wielickiej we wtorki', share: 'personal' }, root);
  addItem({ kind: 'note', text: 'Climbing at the north wall on Tuesdays.', share: 'personal' }, root);
  for (const f of listContext(root)) updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
  await buildIndex(root, { withNotes: false });
});
afterAll(async () => {
  await fake.close();
  if (prev === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prev;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('keyword search in other scripts', () => {
  it('finds a note by a word in its own script', async () => {
    for (const [q, want] of [['साइकिल', 'साइकिल'], ['修理', '自転車'], ['велосипед', 'Велосипед'], ['pływalnia', 'pływalnia']] as const) {
      const r = await retrieve(root, q, { allow: all, k: 5, floor: DEFAULT_FLOOR, mode: 'keyword' });
      expect(r.hits[0]?.chunk.text, q).toContain(want);
    }
  });
  it('English words read as before, and accents fold', () => {
    expect(tokenize('Learning Rust on weekends')).toEqual(['learn', 'rust', 'on', 'weekend']);
    expect(tokenize('café')).toEqual(tokenize('cafe'));
  });
});
