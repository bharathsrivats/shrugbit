// Audit 2026-11-19, IC-1 and IC-2: an Iron Chest item added while the sorter or the search index is part-way through a run.
// Both checked their whole queue once, at the start, so a sentence still waiting when the item was added was sent to the model
// anyway. The rule: no call that starts after the item exists carries it. Made-up data only; the stand-in model server records
// every text it receives.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { sweep } from '../src/sentinel/sweep.js';
import { buildIndex } from '../src/understand/indexer.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { keepEnv } from './helpers/env.js';
import type { Endpoint } from '../src/understand/ollama.js';

const ITEM = { label: 'Idea', kind: 'text' as const, value: 'heron quarry trellis' };
const WORD = 'heron quarry trellis';
const made: string[] = [];
function sealed(tag: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-ic12-${tag}-`));
  made.push(root);
  addItem({ kind: 'note', text: 'A first ordinary note so the vault exists.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'in flight chest test passphrase, long enough' });
  return root;
}
/** A note holds at most 2000 characters: fifteen paragraphs per note, the carrying sentence last. */
function addInNotes(root: string, lines: string[]): void {
  for (let i = 0; i < lines.length; i += 15) addItem({ kind: 'note', share: 'personal', text: lines.slice(i, i + 15).join('\n\n') }, root);
}
const carried = (texts: string[]) => texts.filter(t => t.toLowerCase().includes(WORD)).length;

let fake: FakeOllama;
let ep: Endpoint;
let restoreEnv: () => void;
beforeAll(async () => {
  restoreEnv = keepEnv(['SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_SORTER']);
  fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  ep = { url: fake.url, local: true, remoteAllowed: false };
});
afterAll(async () => { await fake?.close(); restoreEnv?.(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('IC-1: the sorter checks each call again', () => {
  // The item is added from the sorter's own progress report, between two calls, so the test does not depend on timing: every
  // call after that report starts after the item exists.
  it('language model alone, one sentence per call: a sentence still waiting when the item is added is not sent', async () => {
    const root = sealed('sweep-llm');
    addInNotes(root, [...Array.from({ length: 30 }, (_, i) => `f${i}: The shelf number ${i} holds the garden tools and the watering can.`), `late: The ${WORD} idea for the garden.`]);
    const from = fake.received.length;
    let mark = -1;
    await sweep(root, { ep, embed: false, onProgress: p => { if (mark < 0 && p.done >= 3) { expect(carried(fake.received.slice(from)), 'the sentence must still be waiting').toBe(0); addChestItem(ITEM, root); mark = fake.received.length; } } });
    expect(mark, 'control: the item was added part-way').toBeGreaterThan(0);
    const after = fake.received.slice(mark);
    expect(after.length, 'control: the sorter kept going after the item was added').toBeGreaterThan(0);
    expect(carried(after), 'a call that started after the item existed carried the protected sentence').toBe(0);
  }, 60_000);

  it('embedding sorter, 32 sentences per batch: a later batch does not carry the sentence', async () => {
    const root = sealed('sweep-embed');
    addInNotes(root, [...Array.from({ length: 75 }, (_, i) => `f${i}: The shelf number ${i} holds the garden tools and the watering can.`), `late: The ${WORD} idea for the garden.`]);
    const from = fake.received.length;
    let mark = -1;
    await sweep(root, { ep, review: false, onProgress: p => { if (mark < 0 && p.done >= 32) { expect(carried(fake.received.slice(from)), 'the sentence must still be waiting').toBe(0); addChestItem(ITEM, root); mark = fake.received.length; } } });
    expect(mark, 'control: the item was added part-way').toBeGreaterThan(0);
    const after = fake.received.slice(mark);
    expect(after.some(t => t.includes('shelf number')), 'control: later batches were sent').toBe(true);
    expect(carried(after), 'a batch that started after the item existed carried the protected sentence').toBe(0);
  }, 90_000);
});

describe('IC-2: the search index checks each batch again', () => {
  it('a batch that starts after the item exists does not carry the passage', async () => {
    const root = sealed('index');
    // Twenty notes hold the words, each its own passage embedded as two texts: forty texts, so at least eight wait past the first batch of 32.
    for (let i = 0; i < 20; i++) addItem({ kind: 'note', share: 'personal', text: `late${i}: The ${WORD} idea number ${i} for the garden.` }, root);
    addInNotes(root, Array.from({ length: 600 }, (_, i) => `p${i}: The shelf ${i} holds the garden tools and a watering can for the lemon tree.`));
    const from = fake.received.length;
    let mark = -1;
    let inFirst = -1;
    // The index reports progress just before each batch: the item is added before the second batch starts.
    const report = await buildIndex(root, { ep, onProgress: p => { if (mark < 0 && p.phase === 'embedding' && p.done >= 32) { inFirst = carried(fake.received.slice(from)); addChestItem(ITEM, root); mark = fake.received.length; } } });
    expect(mark, 'control: the item was added part-way').toBeGreaterThan(0);
    expect(inFirst, 'some of the forty carrying texts must still be waiting').toBeLessThan(40);
    expect(report.vectorsWritten, 'control: more than one batch').toBeGreaterThan(32);
    expect(carried(fake.received.slice(mark)), 'a batch that started after the item existed carried the protected passage').toBe(0);
  }, 90_000);
});
