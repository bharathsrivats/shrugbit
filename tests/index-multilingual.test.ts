// A new index for notes written mostly outside the Latin alphabet is built with a multilingual embedder when one is installed
// (2026-11-18, development person F: the English-first default found 1 of 14 answerable questions in Hindi notes).
// An index that already exists keeps its model, a model the person named is used as named, and English notes keep the default.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { buildIndex, multilingualEmbedder } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const HINDI = 'गुड़िया की कथक क्लास हर शनिवार सुबह सात बजे है। राशन लिस्ट में आटा दस किलो लिखना है।';
const ENGLISH = 'The kathak class is every Saturday at seven. The ration list says ten kilos of flour.';
const INSTALLED = ['mxbai-embed-large:latest', 'bge-m3:latest', 'granite4:tiny-h'];

describe('which embedder a new index uses', () => {
  it('multilingualEmbedder: Hindi or Japanese picks bge-m3, English picks nothing, a missing model picks nothing', () => {
    expect(multilingualEmbedder([HINDI], INSTALLED)).toBe('bge-m3');
    expect(multilingualEmbedder(['豚汁の味噌は大さじ4です。ごみの日は火曜日と金曜日。'], INSTALLED)).toBe('bge-m3');
    expect(multilingualEmbedder([ENGLISH], INSTALLED)).toBeNull();
    expect(multilingualEmbedder([HINDI], ['mxbai-embed-large:latest'])).toBeNull();
    expect(multilingualEmbedder([], INSTALLED)).toBeNull();
  });
});

describe('buildIndex', () => {
  let fake: FakeOllama | undefined;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  afterEach(async () => {
    await fake?.close();
    if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
    delete process.env.SHRUGBIT_EMBED_MODEL;
  });
  const start = async () => { fake = await startFakeOllama(INSTALLED); process.env.SHRUGBIT_OLLAMA_URL = fake.url; resetInteractive(); };
  const vault = (text: string) => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ml-')); addItem({ kind: 'note', text, share: 'personal' }, root); return root; };

  it('Hindi notes: the new index is built with bge-m3', async () => {
    await start();
    const root = vault(HINDI);
    expect((await buildIndex(root, {})).models.embed).toBe('bge-m3');
    fs.rmSync(root, { recursive: true, force: true });
  });
  it('English notes keep the default, and a model named by the person is used as named', async () => {
    await start();
    const en = vault(ENGLISH);
    expect((await buildIndex(en, {})).models.embed).toBe('mxbai-embed-large');
    fs.rmSync(en, { recursive: true, force: true });
    process.env.SHRUGBIT_EMBED_MODEL = 'mxbai-embed-large';
    resetInteractive();
    const hi = vault(HINDI);
    expect((await buildIndex(hi, {})).models.embed).toBe('mxbai-embed-large');
    fs.rmSync(hi, { recursive: true, force: true });
  });
  it('an index that already exists keeps its model when Hindi notes are added', async () => {
    await start();
    const root = vault(ENGLISH);
    expect((await buildIndex(root, {})).models.embed).toBe('mxbai-embed-large');
    for (let i = 0; i < 3; i++) addItem({ kind: 'note', text: `${HINDI} ${i}`, share: 'personal' }, root);
    expect((await buildIndex(root, {})).models.embed).toBe('mxbai-embed-large');
    fs.rmSync(root, { recursive: true, force: true });
  });
});
