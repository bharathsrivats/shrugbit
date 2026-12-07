//-OLLAMA: Homebrew's Ollama 0.40.21 cannot load embeddinggemma:300m-qat-q8_0.
// The model is listed by /api/tags, so Shrugbit counted it installed, and every /api/embed call answered
// HTTP 500 "wrong number of tensors; expected 316, got 314". The doctor said the model was fine, and a sorting pass said only that
// Ollama should be running. The model server here is a stand-in on 127.0.0.1 that lists the model and answers 500 to every embed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { needsModel, sweep } from '../src/sentinel/sweep.js';
import { doctor, loadTests, formatDoctor, WILL_NOT_LOAD_FIX } from '../src/doctor.js';
import { embed, discover, EmbedWillNotLoad, type Models } from '../src/understand/ollama.js';
import { inPlainWords } from '../src/ui/plain-errors.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';
import { keepEnv } from './helpers/env.js';

const MODEL = 'embeddinggemma:300m-qat-q8_0';
const BODY = '{"error":"unable to load model: wrong number of tensors; expected 316, got 314"}';
let server: http.Server;
let url = '';
let embedCalls = 0;
const roots: string[] = [];
const restore = keepEnv(['SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_HOME', 'SHRUGBIT_SORTER']);

beforeAll(async () => {
  const port = await freePort();
  server = http.createServer((req, res) => {
    const json = (code: number, o: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(typeof o === 'string' ? o : JSON.stringify(o)); };
    req.on('data', () => undefined);
    req.on('end', () => {
      if (req.url === '/api/tags') return json(200, { models: [{ name: MODEL, model: MODEL, size: 340_000_000 }] });
      if (req.url === '/api/ps') return json(200, { models: [] });
      if (req.url === '/api/embed') { embedCalls++; return json(500, BODY); }
      return json(404, { error: 'not found' });
    });
  });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${port}`;
  process.env.SHRUGBIT_OLLAMA_URL = url;
});
afterAll(async () => { restore(); await new Promise<void>(r => server.close(() => r())); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('a model that is listed but will not load', () => {
  it('the doctor does not call it fine: it says it will not load, and says the fix and that the problem is known', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-unload-doc-'));
    roots.push(root);
    const checks = await doctor({ root: path.join(root, 'home') });
    const row = checks.find(c => c.name === 'Embedding model (sorting and search)')!;
    expect(row.ok).toBe(false);
    expect(row.detail).toContain(MODEL);
    expect(row.detail).toContain('installed but will not load on this Ollama version');
    expect(row.fix).toBe(WILL_NOT_LOAD_FIX);
    expect(row.fix).toMatch(/Use the Ollama app from ollama\.com instead/);
    expect(row.fix).toMatch(/Homebrew's Ollama 0\.40\.21 failed to load it/);
    expect(row.fix).not.toMatch(/issue \d/);
    expect(formatDoctor(checks)).toContain('Shrugbit can run, but it cannot sort new lines until this is fixed:');
    expect(formatDoctor(checks)).not.toMatch(/optional thing/);
    expect(formatDoctor(checks)).not.toMatch(/em dash|—/);
  });

  it('when only the search model fails, the summary names search, not sorting', async () => {
    const m = { reachable: true, installed: ['search-model', MODEL], loaded: [], embed: 'search-model', sortEmbed: 'ok-model', notes: null } as unknown as Models;
    const other = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { const broken = b.includes('search-model'); res.writeHead(broken ? 500 : 200, { 'Content-Type': 'application/json' }); res.end(broken ? BODY : JSON.stringify({ embeddings: [[1, 0, 0]] })); }); });
    await new Promise<void>(r => other.listen(0, '127.0.0.1', () => r()));
    try {
      const ep = { url: `http://127.0.0.1:${(other.address() as { port: number }).port}`, local: true, remoteAllowed: false };
      const out = await loadTests([{ name: 'Embedding model (sorting and search)', ok: true, blocking: false, detail: 'both' }], m, ep);
      expect(out[0]!.stops).toBe('search by meaning');
      expect(formatDoctor(out)).toContain('it cannot search by meaning until this is fixed');
    } finally { other.closeAllConnections(); await new Promise<void>(r => other.close(() => r())); }
  });

  it('embed names the cause, not a bare 500', async () => {
    await expect(embed(MODEL, ['a sentence'], { url, local: true, remoteAllowed: false })).rejects.toBeInstanceOf(EmbedWillNotLoad);
    const e = await embed(MODEL, ['a sentence'], { url, local: true, remoteAllowed: false }).catch(x => x as Error);
    expect(inPlainWords(e.message)).toMatch(/will not load on this Ollama version/);
  });

  it('a sorting pass fails closed with that plain message: nothing is sorted, nothing is delivered', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-unload-sweep-'));
    roots.push(root);
    addItem({ kind: 'note', text: 'Remember to water the plants on Thursday evening.', share: 'personal' }, root);
    const before = analyzeVault(root).flatMap(a => a.spans).filter(needsModel).length;
    expect(before).toBeGreaterThan(0);
    const m = await discover({ url, local: true, remoteAllowed: false });
    expect(m.sortEmbed).toBe(MODEL);
    const msg = await sweep(root, { ep: { url, local: true, remoteAllowed: false } }).then(() => 'resolved', e => (e as Error).message);
    expect(msg).toMatch(/will not load on this Ollama version/);
    expect(msg).toMatch(/Use the Ollama app from ollama\.com instead/);
    const after = analyzeVault(root).flatMap(a => a.spans).filter(needsModel).length;
    expect(after).toBe(before);
    expect(embedCalls).toBeGreaterThan(0);
  });

  it('the Review page says it too, once a pass has met it, instead of promising that sorting starts soon', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-unload-page-'));
    roots.push(root);
    const port = await freePort();
    const ui = createUiServer({ port, mcpPort: port + 1, root, autoSweep: true });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    try {
      const post = async (p: string, body: unknown) => (await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://localhost:${port}` }, body: JSON.stringify(body) })).json() as Promise<{ unsorted?: { count: number; line: string } }>;
      await post('/api/me/add', { kind: 'note', text: 'Remember to water the plants on Thursday evening.', share: 'private' });
      let line = '';
      for (let i = 0; i < 150 && !/will not load/.test(line); i++) { await new Promise(r => setTimeout(r, 100)); line = (await post('/api/review/list', {})).unsorted?.line ?? ''; }
      expect(line).toMatch(/No app reads it meanwhile/);
      expect(line).toMatch(/will not load on this Ollama version/);
      expect(line).not.toMatch(/Sorting starts in a few seconds/);
    } finally { ui.closeAllConnections(); await new Promise<void>(r => ui.close(() => r())); }
  }, 30_000);
});
