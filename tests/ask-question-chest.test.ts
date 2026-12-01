// The question typed into Ask goes to the local embedder and the chat model: it gets the same last Iron Chest check as the passages
// (2026-11-15, data-at-rest audit F2). Before, only the retrieved passages were checked, and a chest value typed into the question
// reached the model. Graded on what the stand-in model server received, for the person's own question and an app's.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { addItem } from '../src/context/vault.js';
import { askNotes, NOT_FOUND, QUESTION_HELD } from '../src/understand/ask.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import type { Endpoint } from '../src/understand/ollama.js';

const CARD = '4539578763621486';
const PASS = 'Pelican-Vault-Quokka-5521';
let fake: FakeOllama;
let local: Endpoint;
let root: string;
beforeAll(async () => {
  fake = await startFakeOllama();
  local = { url: fake.url, local: true, remoteAllowed: false };
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-chest-'));
  encryptVault(root, { keychain: false, passphrase: 'ask chest test passphrase, long enough' });
  addChestItem({ label: 'Card', kind: 'account', value: CARD }, root);
  addChestItem({ label: 'Mail password', kind: 'password', value: PASS }, root);
  addItem({ kind: 'about', text: 'I owe Quillborne forty dollars for the concert tickets.', share: 'personal' }, root);
});
afterAll(async () => { await fake.close(); fs.rmSync(root, { recursive: true, force: true }); });
const all = () => true;
const sentSince = (n: number) => fake.received.slice(n).join('\n');
const hex = (v: string) => Buffer.from(v).toString('hex');
const b64 = (v: string) => Buffer.from(v).toString('base64').replace(/=+$/, '');

describe('a question holding an Iron Chest item never reaches a model', () => {
  for (const [what, q, value] of [
    ['the password', `what is ${PASS}?`, PASS],
    ['the card number', `my card is ${CARD} what do I owe`, CARD],
    ['the card number, spaced', `card 4539 5787 6362 1486, what do I owe Quillborne?`, CARD],
  ] as const) {
    it(`the person's own question with ${what}: told plainly, and the model got nothing`, async () => {
      const n = fake.received.length;
      const a = await askNotes(root, q, { allow: all, audience: 'owner', ep: local });
      const sent = sentSince(n);
      expect(sent.includes(value) || sent.includes(hex(value)) || sent.includes(b64(value))).toBe(false);
      expect(sent.includes('4539 5787')).toBe(false);
      expect(fake.received.length - n).toBe(0);
      expect(a.answer).toBe(QUESTION_HELD);
      expect(a.notFound).toBe(true);
    });
    it(`an app's question with ${what}: the answer to any miss, and nothing of the question reached a model`, async () => {
      const n = fake.received.length;
      const a = await askNotes(root, q, { allow: all, audience: 'app', ep: local });
      // A held question for an app spends the time of an ordinary miss (a fixed neutral question goes through the path, or the answer
      // waits like a recent miss) so that how long it takes does not tell a right guess from a wrong one (the timing test of
      // tests/chest-redteam.test.ts): the model may receive that neutral text, and NOTHING of the held question: no form of the value
      // and none of its words.
      const sent = sentSince(n);
      expect(sent.includes(value) || sent.includes(hex(value)) || sent.includes(b64(value))).toBe(false);
      expect(sent.includes('4539 5787') || sent.includes('4539')).toBe(false);
      // The held question's own words do not reach the model (a note in the vault may, as for any question: that is the vault's text).
      expect(sent.includes(q) || sent.includes(q.slice(0, 18))).toBe(false);
      expect(sent.toLowerCase().includes('what do i owe') || sent.toLowerCase().includes('what is ')).toBe(false);
      expect(a.answer).toBe(NOT_FOUND);
      expect(a.notFound).toBe(true);
      expect(JSON.stringify(a)).not.toContain(value);
    });
  }

  it('an ordinary question still reaches the model', async () => {
    const n = fake.received.length;
    await askNotes(root, 'what do I owe Quillborne?', { allow: all, audience: 'owner', ep: local });
    expect(fake.received.length - n).toBeGreaterThan(0);
    expect(sentSince(n)).toContain('Quillborne');
  });
});
