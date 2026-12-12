// Caretaker_health returns only what a caretaker needs. The old answer was every doctor line by name, so an app learned
// whether automatic filing (the whole-note reader) was on and whether the vault sits in a synced folder, and each call ran the doctor's
// model load tests. Now: one fixed set of names whatever the settings, and no model is asked anything (only the model list is read).
// A stand-in model server on 127.0.0.1 records every request. Simulated vault, no real model.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createCaretaker, setCaretaker } from '../src/connect/caretaker.js';
import { enableWholeNote } from '../src/sentinel/whole-note.js';
import { freePort } from './helpers/ports.js';
import { keepEnv } from './helpers/env.js';

process.env.CI = '1';
const MODELS = ['embeddinggemma:300m-qat-q8_0', 'mxbai-embed-large:latest', 'gemma4:12b', 'qwen3:14b', 'qwen3:8b', 'granite4:tiny-h'];
const restore = keepEnv(['SHRUGBIT_OLLAMA_URL']);
let server: http.Server;
const asked: string[] = [];
const roots: string[] = [];

beforeAll(async () => {
  const port = await freePort();
  server = http.createServer((req, res) => {
    const json = (code: number, o: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    req.on('data', () => undefined);
    req.on('end', () => {
      asked.push(req.url ?? '');
      if (req.url === '/api/tags') return json(200, { models: MODELS.map(name => ({ name, model: name, size: 1_000_000 })) });
      if (req.url === '/api/ps') return json(200, { models: [] });
      if (req.url === '/api/version') return json(200, { version: '0.40.21' });
      if (req.url === '/api/embed') return json(200, { embeddings: [[1, 0, 0]] });
      if (req.url === '/api/generate' || req.url === '/api/chat') return json(200, { response: 'ok', message: { content: 'ok' }, done: true });
      return json(404, { error: 'not found' });
    });
  });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  process.env.SHRUGBIT_OLLAMA_URL = `http://127.0.0.1:${port}`;
});
afterAll(async () => { restore(); await new Promise<void>(r => server.close(() => r())); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

type Res = { result?: { structuredContent?: { checks?: Array<{ name: string; ok: boolean; blocking: boolean }> } } };
async function health(root: string, grant: Parameters<typeof handleMcp>[1]['grant']) {
  resetRateLimits();
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'caretaker_health', arguments: {} } }, { root, grant, surface: 'mcp-stdio', fromKey: true }) as Res;
  return r.result?.structuredContent?.checks ?? [];
}

describe('Caretaker_health says only what a caretaker needs', () => {
  it('the same names with automatic filing\'s reader off and on; no setting line; no model asked anything', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-h3b9-'));
    roots.push(root);
    addItem({ kind: 'note', text: 'I want to learn the cello this winter.', share: 'personal' }, root);
    setCaretaker(true, root);
    const { grant } = createCaretaker({ vendor: 'My agent', shares: ['personal'], silos: ['learning', 'interests', 'style', 'other'], days: null }, root);
    asked.length = 0;
    const off = await health(root, grant);
    enableWholeNote(root);
    const on = await health(root, grant);
    const names = (c: typeof off) => c.map(x => x.name);
    expect(names(off).length).toBeGreaterThan(0);
    expect(names(on)).toEqual(names(off));
    for (const n of names(on)) expect(['Node.js', 'Vault folder', 'Free disk', 'Local AI (Ollama)', 'Embedding model (sorting and search)', 'Language model (answers, drafts)', 'Memory'], n).toContain(n);
    expect(names(on).some(n => /Whole-note|sync|Standby|port/i.test(n))).toBe(false);
    // Only the model list was read: nothing was loaded, embedded or asked.
    expect(asked.filter(u => !['/api/tags', '/api/ps'].includes(u))).toEqual([]);
  }, 60_000);
});
