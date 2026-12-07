// The relevance floor: a passage that matches neither a keyword nor the meaning of the question is not returned.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { buildIndex } from '../src/understand/indexer.js';
import { retrieve, DEFAULT_FLOOR } from '../src/understand/retrieve.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-floor-'));
let fake: FakeOllama;
const prev = process.env.SHRUGBIT_OLLAMA_URL;
const all = () => true;

beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  addItem({ kind: 'about', text: 'Favorite editor is Helix, with vim keys.', share: 'personal' }, root);
  addItem({ kind: 'about', text: 'Climbs at Mission Cliffs on Tuesdays and Thursdays.', share: 'personal' }, root);
  for (const f of listContext(root)) updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
  await buildIndex(root, { withNotes: false });
});
afterAll(async () => {
  await fake.close();
  if (prev === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prev;
});

describe('relevance floor', () => {
  it('without it, an unrelated question still gets passages back', async () => {
    const r = await retrieve(root, 'zebra quantum mortgage', { allow: all, k: 5 });
    expect(r.mode).toBe('hybrid');
    expect(r.hits.length).toBeGreaterThan(0);
  });
  it('with it, an unrelated question gets nothing', async () => {
    const r = await retrieve(root, 'zebra quantum mortgage', { allow: all, k: 5, floor: DEFAULT_FLOOR });
    expect(r.hits).toEqual([]);
  });
  it('a related question still finds its passage', async () => {
    const r = await retrieve(root, 'which editor', { allow: all, k: 5, floor: DEFAULT_FLOOR });
    expect(r.hits[0]?.chunk.text).toContain('Helix');
    expect(r.hits.some(h => h.chunk.text.includes('Mission Cliffs'))).toBe(false);
  });
});
