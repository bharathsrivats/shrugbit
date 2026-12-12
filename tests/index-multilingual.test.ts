// A new index for notes written mostly outside the Latin alphabet is built with a multilingual embedder when one is installed
// (the English-first default found 1 of 14 answerable questions in Hindi notes).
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

  // A vault in a Latin-script language other than English (German, Spanish,
  // Portuguese, Dutch, Indonesian...) counted as English, so it was searched with the English-first model; one person of the
  // first four found 14 of 20 everyday answers. English is told apart by its short function words: 17.6% or more of the words
  // in every English development vault (31 people), 9.4% or less in every Latin-script vault in another language (11 people).
  it('a vault in a Latin-script language other than English picks the multilingual model; English and short vaults do not', () => {
    const GERMAN = 'Der Elternabend ist am Dienstag um sieben Uhr in der Aula. Oma bringt den Kuchen mit, und wir holen die Kinder vom Training ab. '
      + 'Die Werkstatt hat angerufen: der Wagen ist ab Freitag fertig, die Reifen sind schon gewechselt. Im Garten müssen noch die Tomaten hoch.';
    const SPANISH = 'La reunión de padres es el martes a las siete en el salón. La abuela trae la tarta y recogemos a los niños del entrenamiento. '
      + 'El taller llamó: el coche estará listo el viernes, ya cambiaron las ruedas. En el huerto todavía hay que atar los tomates.';
    const ENGLISH_LONG = 'The parents evening is on Tuesday at seven in the hall. Gran is bringing the cake and we pick the kids up from training. '
      + 'The garage called: the car will be ready on Friday, they have already changed the tyres. In the garden the tomatoes still need tying up.';
    const GEMMA = ['mxbai-embed-large:latest', 'embeddinggemma:300m-qat-q8_0'];
    expect(multilingualEmbedder([GERMAN], GEMMA)).toBe('embeddinggemma:300m-qat-q8_0');
    expect(multilingualEmbedder([SPANISH], INSTALLED)).toBe('bge-m3');
    expect(multilingualEmbedder([ENGLISH_LONG], GEMMA)).toBeNull();
    expect(multilingualEmbedder([ENGLISH, ENGLISH_LONG], INSTALLED)).toBeNull();
    // Too few words to judge a language: unchanged (the default model).
    expect(multilingualEmbedder(['Tomaten hochbinden.'], GEMMA)).toBeNull();
    // No multilingual model installed: unchanged.
    expect(multilingualEmbedder([GERMAN], ['mxbai-embed-large:latest'])).toBeNull();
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
