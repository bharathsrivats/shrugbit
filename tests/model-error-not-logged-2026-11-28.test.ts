// LOG-4 (2026-11-28, cov/logs.md): a model server that answers 200 with a body that is not JSON makes the parser's error carry the start
// of that body, and the ask tool wrote the error's text into the person's access log. A plain-text gateway that echoes a note would put the
// note's words there. Now only the error's class, an HTTP status and a cause code are kept. Graded on the log itself, through the real
// ask path of an app's connection, with a planted word. Made-up notes, a loopback stand-in model.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { buildIndex } from '../src/understand/indexer.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits, errorKind } from '../src/connect/mcp.js';
import { readAccess } from '../src/connect/ledger.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const PLANT = 'Zorblax';
const NOTE = `${PLANT} cleans the gutters every spring for the family.`;
let fake: FakeOllama;
let front: http.Server;
let plainChat = false;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-log4-'));
setOnDeviceAnswers(true, root);

beforeAll(async () => {
  fake = await startFakeOllama();
  // In front of the stand-in: while plainChat is on, a chat call is answered 200 with plain text that starts with the note's words.
  front = http.createServer((req, res) => {
    if (plainChat && req.url?.startsWith('/api/chat')) { req.resume(); res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(`${NOTE} (plain text, not JSON)`); return; }
    const u = new URL(fake.url);
    const p = http.request({ host: u.hostname, port: u.port, method: req.method, path: req.url, headers: req.headers }, r => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    p.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(p);
  });
  await new Promise<void>(r => front.listen(0, '127.0.0.1', () => r()));
  process.env.SHRUGBIT_OLLAMA_URL = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
  delete process.env.SHRUGBIT_ANSWER_MODE;
  encryptVault(root, { keychain: false, passphrase: 'log four test passphrase, long enough' });
  const n = addItem({ kind: 'note', text: NOTE, share: 'personal' }, root);
  for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'home' });
  resetInteractive();
  await buildIndex(root, {});
  createGrant({ vendor: 'Reader', kinds: [...KINDS], shares: ['personal'], silos: ['family'], mode: 'read', allowAnswers: true }, root);
}, 60_000);
afterAll(async () => {
  await new Promise<void>(r => front.close(() => r()));
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('LOG-4: a model error never writes its text into the access log', () => {
  it('the error words of a non-JSON parse carry the note, and errorKind keeps none of them', () => {
    let err: unknown;
    try { JSON.parse(`${NOTE} plain`); } catch (e) { err = e; }
    expect(String((err as Error).message)).toContain(PLANT.slice(0, 5)); // the hazard is real on this Node
    expect(errorKind(err)).toBe('SyntaxError');
    expect(errorKind(new Error('the local model failed (503)'))).toBe('Error HTTP 503');
    expect(errorKind(new TypeError('fetch failed', { cause: { code: 'UND_ERR_SOCKET' } }))).toBe('TypeError (UND_ERR_SOCKET)');
    expect(errorKind(new TypeError('fetch failed', { cause: { code: `${PLANT} words here` } }))).toBe('TypeError');
  });
  it('through an app\'s ask: the log line says the ask failed, and holds no word of the note', async () => {
    plainChat = true;
    try {
      resetRateLimits(); resetInteractive();
      const grant = loadGrants(root).find(g => g.vendor === 'Reader')!;
      await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: 'who cleans the gutters?' } } }, { root, grant, surface: 'mcp-http' });
    } finally { plainChat = false; }
    const asks = readAccess(root, 1000).filter(e => e.action === 'ask');
    expect(asks.length).toBeGreaterThan(0);
    const failed = asks.filter(e => e.outcome === 'error');
    expect(failed.length, JSON.stringify(asks)).toBeGreaterThan(0);
    for (const e of asks) expect(JSON.stringify(e)).not.toContain(PLANT.slice(0, 5));
    expect(failed[0].detail).toMatch(/^[A-Za-z]+Error/);
  }, 60_000);
});
