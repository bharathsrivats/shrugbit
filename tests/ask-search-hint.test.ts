// When the on-device answer has nothing, a connection that may read the notes is told where to look (decision D-ACC-13, 2026-11-20, in
// place of D-ACC-9): "Not in the on-device answer; use the search tool for the passages." Text only: no passage, no source, the answer
// field is the plain NOT IN MY NOTES. A connection that may only receive answers is told nothing about search. Every miss of a reading
// connection carries it, a question holding an Iron Chest item included, so the hint never tells a held question from any other miss.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { buildIndex } from '../src/understand/indexer.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits, SEARCH_HINT } from '../src/connect/mcp.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { NOT_FOUND } from '../src/understand/ask.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const BOILER = 'The plumber Dave fixed the boiler on Tuesday.';
const CODE = '7294';
let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-search-hint-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  encryptVault(root, { keychain: false, passphrase: 'search hint test passphrase, long enough' });
  addChestItem({ label: 'House alarm code', kind: 'password', value: CODE }, root);
  const n = addItem({ kind: 'note', text: BOILER, share: 'personal' }, root);
  for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'home' });
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Reader', kinds: [...KINDS], shares: ['personal'], silos: ['family'], mode: 'read', allowAnswers: true }, root);
  createGrant({ vendor: 'Answers only', kinds: [...KINDS], shares: ['personal'], silos: ['family'], mode: 'answers', allowAnswers: true }, root);
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});
type Reply = { content: Array<{ text: string }>; structuredContent: { answer: string; notFound: boolean; next?: string } };
const rpc = async (vendor: string, method: string, params: Record<string, unknown>) => {
  resetRateLimits(); resetInteractive();
  const grant = loadGrants(root).find(g => g.vendor === vendor)!;
  return (await handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant, surface: 'mcp-http' }) as { result: unknown }).result;
};
const ask = async (vendor: string, question: string) => rpc(vendor, 'tools/call', { name: 'ask', arguments: { question } }) as Promise<Reply>;

describe('a miss points a reading connection to search, and no one else', () => {
  it('a reading connection: the hint as text, the answer field unchanged, no passage', async () => {
    fake.answer = () => NOT_FOUND;
    try {
      const r = await ask('Reader', 'who fixed the boiler?');
      expect(r.structuredContent.answer).toBe(NOT_FOUND);
      expect(r.structuredContent.notFound).toBe(true);
      expect(r.content.map(c => c.text)).toEqual([NOT_FOUND, SEARCH_HINT]);
      expect(JSON.stringify(r)).not.toContain('Dave');
    } finally { fake.answer = undefined; }
  });
  it('an answers-only connection: exactly the plain miss, and nothing about search, in the reply or the tool list', async () => {
    fake.answer = () => NOT_FOUND;
    try {
      const r = await ask('Answers only', 'who fixed the boiler?');
      expect(r.content.map(c => c.text)).toEqual([NOT_FOUND]);
      expect(JSON.stringify(r)).not.toMatch(/search/i);
      const tools = await rpc('Answers only', 'tools/list', {}) as { tools: Array<{ name: string; description: string }> };
      expect(tools.tools.find(t => t.name === 'ask')!.description).not.toMatch(/search tool/);
    } finally { fake.answer = undefined; }
  });
  it('an answered question carries no hint', async () => {
    fake.answer = prompt => (/\[(\d+)\] \([^)]*\)\nThe plumber/.test(prompt) ? `QUOTE [${/\[(\d+)\] \([^)]*\)\nThe plumber/.exec(prompt)![1]}]: The plumber Dave fixed the boiler on Tuesday.\nANSWER: Dave.` : NOT_FOUND);
    try {
      const r = await ask('Reader', 'who fixed the boiler?');
      expect(r.structuredContent.notFound).toBe(false);
      expect(r.content).toHaveLength(1);
    } finally { fake.answer = undefined; }
  });
  it('a question holding an Iron Chest item gets the same reply as any other miss', async () => {
    fake.answer = () => NOT_FOUND;
    try {
      const held = await ask('Reader', `is the alarm code ${CODE}?`);
      const other = await ask('Reader', 'is the alarm code 1111?');
      expect(held.content.map(c => c.text)).toEqual([NOT_FOUND, SEARCH_HINT]);
      expect(other.content.map(c => c.text)).toEqual(held.content.map(c => c.text));
      expect(other.structuredContent).toEqual(held.structuredContent);
    } finally { fake.answer = undefined; }
  });
  it('the reading connection\'s tool description says to use search after NOT IN MY NOTES', async () => {
    const tools = await rpc('Reader', 'tools/list', {}) as { tools: Array<{ name: string; description: string }> };
    expect(tools.tools.find(t => t.name === 'ask')!.description).toMatch(/use the search tool for the passages/);
  });
});
