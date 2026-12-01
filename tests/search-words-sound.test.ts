// The search tool's word search (what an app gets when meaning search is not available, or slower than 3 seconds, and what an ask carries
// for a reading connection) finds a note written in Devanagari or kana by a name in Latin letters, by the same rule the meaning search's
// keyword half uses (retrieve.ts soundMatches, D-ACC-1). Before 2026-11-20 only the meaning search had it, so "Pinki" found
// "पिंकी (मौसी) - 19 दिसंबर" when the embedder answered in time and nothing when it did not.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const BIRTHDAYS = 'जन्मदिन - सबके\nचिंटू - 8 फ़रवरी\nपिंकी (मौसी) - 19 दिसंबर';
let fake: FakeOllama;
const prev = process.env.SHRUGBIT_OLLAMA_URL;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-search-sound-'));
beforeAll(async () => {
  fake = await startFakeOllama();
  fake.fail.embed = true;
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  for (const text of [BIRTHDAYS, 'Pinball night at the club on Friday.']) {
    const n = addItem({ kind: 'note', text, share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
  }
  createGrant({ vendor: 'Sound search test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], mode: 'read' }, root);
});
afterAll(async () => {
  await fake.close();
  if (prev === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prev;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the word search, across scripts', () => {
  it('finds the Devanagari note by a name in Latin letters, and not by an unrelated word', async () => {
    resetRateLimits();
    const grant = loadGrants(root).find(g => g.vendor === 'Sound search test')!;
    const search = async (query: string) => (await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query } } }, { root, grant, surface: 'mcp-http' }) as { result: { structuredContent: { results: Array<{ id: string; title: string }>; mode: string } } }).result.structuredContent;
    const hit = await search('Pinki Mausi birthday');
    expect(hit.mode).toBe('keyword');
    expect(hit.results.some(r => r.title.includes('जन्मदिन') || r.title.includes('पिंकी'))).toBe(true);
    const miss = await search('dentist appointment');
    expect(miss.results).toHaveLength(0);
  });
});
