// Page wording from the persona walk of 2026-11-18, wave C (a working note kept outside this repository):
//   P2-12: raw messages from the local model and the index reached the person ("embedding failed (500)", "the local model
//          failed (500)", "file is not a database");
//   P2-17: after the last sentence was sorted, the page sat at 100% "Sorting N of N" for about 10 minutes while the search index
//          was rebuilt, with a note blaming the local AI.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { inPlainWords } from '../src/ui/plain-errors.js';
import { renderMe } from '../src/ui/me.js';
import { addItem } from '../src/context/vault.js';

describe('P2-12: model and index errors in plain words', () => {
  it.each([
    // 2026-11-26 (referee on 605e297, reviewed): the plain words name no place, since they are also shown by a Shrugbit on a server.
    ['embedding failed (500)', 'The local AI could not read the text (it answered with error 500). Check that Ollama is running and has its models, then try again.'],
    ['the local model failed (503)', 'The local AI could not answer (it answered with error 503). Check that Ollama is running, then try again.'],
    ['file is not a database', 'A Shrugbit data file could not be read, so this could not be done; it may be damaged.'],
    ['The apps could not connect: embedding failed (500). Is Shrugbit running?', 'The local AI could not read the text (it answered with error 500). Check that Ollama is running and has its models, then try again.'],
  ])('%s', (raw, plain) => { expect(inPlainWords(raw)).toBe(plain); });
  it('a message it does not know is left as it is', () => {
    expect(inPlainWords('The vault is locked.')).toBe('The vault is locked.');
  });
});

describe('P2-12: the Ask page gets plain words when the local AI answers with an error', () => {
  const made: string[] = [];
  const servers: http.Server[] = [];
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });
  const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const post = (port: number, p: string, body: unknown) => new Promise<{ status: number; json: Record<string, unknown> }>((resolve, reject) => {
    const raw = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(raw)) } },
      res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(t || '{}') })); });
    r.on('error', reject); r.write(raw); r.end();
  });
  it('a stand-in model that answers 500 to everything: the error the page shows has no raw code text', async () => {
    const model = http.createServer((req, res) => {
      // Lists two models so Shrugbit finds an embedder and a chat model, then fails every real call with 500.
      if (req.url?.startsWith('/api/tags')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ models: [{ name: 'embeddinggemma:300m-qat-q8_0' }, { name: 'granite4:tiny-h' }] })); return; }
      res.writeHead(500); res.end('boom');
    });
    const mport = await freePort();
    await new Promise<void>(r => model.listen(mport, '127.0.0.1', () => r()));
    servers.push(model);
    process.env.SHRUGBIT_OLLAMA_URL = `http://127.0.0.1:${mport}`;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-words-')); made.push(root);
    addItem({ kind: 'note', text: 'The dentist is on Thursday at ten.', share: 'personal' }, root);
    const { createUiServer } = await import('../src/server.js');
    const port = await freePort();
    const s = createUiServer({ port, mcpPort: port + 1, root }); servers.push(s);
    await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
    const r = await post(port, '/api/ask', { question: 'When is the dentist?' });
    const said = String(r.json.error ?? r.json.answer ?? JSON.stringify(r.json));
    expect(said).not.toMatch(/embedding failed \(\d+\)|the local model failed \(\d+\)/);
    expect(r.status).toBe(400);
    expect(said).toMatch(/^The local AI could not/);
  }, 60_000);
});

describe('P2-17: after the last sentence, the page says the index is being updated', () => {
  /** The Me page's script when a sort is running, from its first line to the call that fills the Tidy card. */
  function meScript(): string {
    const h = renderMe([], [], path.join(os.homedir(), '.shrugbit', 'context'), 'n', new Map(), { running: true });
    const starts = ['// One save per press', "document.getElementById('quick-add')"].map(a => h.indexOf(a)).filter(i => i >= 0);
    const start = Math.min(...starts);
    const end = h.indexOf('loadTidy();\n', start);
    return h.slice(start, end);
  }
  it('stage "index" at 100%: the words say what is happening, and do not blame the local AI', async () => {
    const els = new Map<string, Record<string, unknown>>();
    const el = () => ({ listeners: {}, dataset: {}, style: {}, hidden: true, textContent: '', firstElementChild: { style: {} as Record<string, string> }, classList: { add() {}, remove() {} }, addEventListener() {}, querySelector() { return null; } });
    const document = { getElementById: (id: string) => { if (!els.has(id)) els.set(id, el()); return els.get(id)!; } };
    const api = async (url: string) => (url === '/api/silo/status' ? { running: true, stage: 'index', done: 87585, total: 87585 } : { items: [], trash: [] });
    const timers: Array<() => void> = [];
    // eslint-disable-next-line no-new-func
    new Function('document', 'api', 'toast', 'handlers', 'location', 'esc', 'setTimeout', meScript())(document, api, () => {}, {}, { reload() {} }, (s: unknown) => String(s), (f: () => void) => { timers.push(f); return 0; });
    await new Promise(r => setImmediate(r));
    const text = String(els.get('sort-progress')!.textContent);
    expect(text).toBe('All 87585 sentences are sorted. Now updating the search index so your apps can find them; on a large vault this can take a few minutes.');
    expect(text).not.toMatch(/local AI/);
  });
  it('the server marks that phase as stage "index" before it rebuilds the index after a sort', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../src/server.ts'), 'utf8');
    expect(src).toContain("{ Object.assign(sorting, { stage: 'index' }); await refreshIndex(); }");
    expect(src).toContain("stage: 'sorting', report: null });");
  });
});
