// C-1 (2026-11-29): an area confirmation stored the area and then failed to write the decisions log: the lines stayed filed, with no line
// in the access log and no undo. Now they are kept private. The log is made unwritable by putting a folder in its place; stand-in model.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';

import { analyzeVault } from '../src/sentinel/analyze.js';
import { forgetDecisions, loadState, recordModel, sentinelPaths } from '../src/sentinel/state.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const STYLE = 'I like short answers with a checklist at the end.';
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-p3-c1-'));
let ui: http.Server, fake: FakeOllama, origin = '', cookie = '';
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const owner = async (p: string, body: unknown = {}) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };

beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  const port = await freePort();
  ui = createUiServer({ port, mcpPort: await freePort(), root, localAuth: true });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  origin = `http://localhost:${port}`;
  cookie = `${localCookieName(port)}=${readLocalKey(root)}`;
  const pv = await owner('/api/import/preview', { text: STYLE });
  expect(pv.status).toBe(200);
  expect((await owner('/api/import/commit', { token: pv.json.token, share: 'personal' })).status).toBe(200);
  for (const a of analyzeVault(root)) {
    const items = a.spans.filter(s => s.text === STYLE).map(s => ({ key: s.key, silo: 'style' as const, sub: 'answers', flag: 'ok' as const, margin: 0.9 }));
    if (items.length) recordModel(root, a.file.id, items, { model: 'embed:test', prompt: 'embed-v1' });
  }
  expect((await owner('/api/silo/start')).status).toBe(200);
  for (let i = 0; i < 200 && (await owner('/api/silo/status')).json.running; i++) await new Promise(r => setTimeout(r, 50));
}, 60_000);
afterAll(async () => {
  ui.close(); await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('C-1: a confirmation whose decisions log cannot be written', () => {
  it('leaves no line filed without a record: kept private', async () => {
    const a = (await owner('/api/import/sorted', { area: 'style' })).json.areas[0];
    expect(a?.oneTap).toBe(true);
    const key = analyzeVault(root).flatMap(x => x.spans).find(s => s.text === STYLE)!.key;
    const log = sentinelPaths(root).decisions;
    fs.rmSync(log, { force: true });
    fs.mkdirSync(log);
    const r = await owner('/api/import/confirm-area', { area: 'style', sig: a.sig });
    fs.rmdirSync(log);
    forgetDecisions();
    expect(r.status).not.toBe(200);
    expect(JSON.stringify(r.json)).toContain('so no app is given its lines until you file them again'); // R-C1-2: said in words
    const d = loadState(root).state.user[key];
    expect(!d?.area || d.hold === true, JSON.stringify(d)).toBe(true);
  }, 60_000);
});
