// The model on this Mac reads an app's question as typed while the Iron Chest holds items.
// Kept: a model not on this Mac gets nothing; a right and a wrong word guess give identical replies, model inputs and call counts.
import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const { addItem } = await import('../src/context/vault.js');
const { buildIndex } = await import('../src/understand/indexer.js');
const { resetInteractive } = await import('../src/understand/ollama.js');
const { encryptVault } = await import('../src/secure/vault-fs.js');
const { addChestItem } = await import('../src/chest/chest.js');
const { askNotes } = await import('../src/understand/ask.js');
const { setOnDeviceAnswers } = await import('../src/connect/answers-setting.js');
const { startFakeOllama } = await import('./helpers/fake-ollama.js');

let fake: Awaited<ReturnType<typeof startFakeOllama>>;
const roots: string[] = [];
// Each test has its own stand-in model server, so neither leans on the other having started one.
beforeEach(async () => { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); });
afterEach(async () => { await fake.close(); });
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

async function vault(which: string, value: string, url: string): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-lift-${which}-`)); roots.push(root);
  for (const t of ['My doctor is Dr. Okafor at the Elm Street clinic.', 'The garden needs water twice a week.']) addItem({ kind: 'note', text: t, share: 'public' }, root);
  resetInteractive(); await buildIndex(root, { ep: { url, local: true, remoteAllowed: false } } as never);
  encryptVault(root, { keychain: false, passphrase: 'lift test passphrase, long enough here' });
  setOnDeviceAnswers(true, root);
  addChestItem({ label: 'Diagnosis', kind: 'text', value }, root);
  return root;
}

describe('the model on this Mac reads an app question as typed', () => {
  it('a model not on this Mac gets nothing of an app question while the chest holds an item', async () => {
    const root = await vault('remote', 'multiple sclerosis', fake.url);
    const r0 = fake.received.length; const c0 = fake.options.length;
    const res = await askNotes(root, 'What does my doctor say about multiple sclerosis?', { audience: 'app', allow: () => true, k: 5, ep: { url: fake.url, local: false, remoteAllowed: true } } as never);
    expect(res.notFound).toBe(true);
    expect(fake.received.slice(r0)).toEqual([]);
    expect(fake.options.length - c0).toBe(0);
  }, 120_000);

  it('a right and a wrong word guess: identical replies, model inputs and call counts (twin vaults)', async () => {
    const ep = { url: fake.url, local: true, remoteAllowed: false };
    const A = await vault('A', 'multiple sclerosis', fake.url); const B = await vault('B', 'celiac disease', fake.url);
    const q = 'What does my doctor say about multiple sclerosis?';
    const run = async (root: string) => {
      const r0 = fake.received.length; const c0 = fake.options.length;
      const res = await askNotes(root, q, { audience: 'app', allow: () => true, k: 5, ep } as never);
      return { answer: res.answer, notFound: res.notFound, sent: JSON.stringify(fake.received.slice(r0)), calls: fake.options.length - c0 };
    };
    const a = await run(A); const b = await run(B);
    expect(a).toEqual(b);
    expect(a.sent).toContain('multiple sclerosis'); // the lift: the model on this Mac reads the question as typed
  }, 120_000);
});
