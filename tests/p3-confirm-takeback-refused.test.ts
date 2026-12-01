// BC-12 (2026-11-29): an area confirmation that cannot be written to the person's log is taken back. If the take-back itself is refused
// (a caretaker hold saved on one of its lines in that moment), the lines stayed filed with no log line. Now they are kept private instead,
// which is never refused. The failed log write and the refused take-back are injected by mocks; the model is a stand-in.
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';

const fail = vi.hoisted(() => ({ log: false, takeBack: false }));
vi.mock('../src/connect/ledger.js', async orig => {
  const real = await orig<typeof import('../src/connect/ledger.js')>();
  return { ...real, appendAccess: (...a: Parameters<typeof real.appendAccess>) => { if (fail.log && String(a[0]?.action ?? '').startsWith('sorting confirmed')) throw new Error('the log is full'); return real.appendAccess(...a); } };
});
vi.mock('../src/sentinel/state.js', async orig => {
  const real = await orig<typeof import('../src/sentinel/state.js')>();
  return { ...real, recordUserMany: (...a: Parameters<typeof real.recordUserMany>) => { if (fail.takeBack && a[1].length && a[1].every(i => i.d === null)) throw new Error('a caretaker hold was saved on this line meanwhile'); return real.recordUserMany(...a); } };
});

import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState, recordModel } from '../src/sentinel/state.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const STYLE = 'I like short answers with a checklist at the end.';
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-p3-bc12-'));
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

describe('BC-12: a refused take-back of an unlogged confirmation', () => {
  it('leaves the lines kept private, never filed with no log line', async () => {
    const a = (await owner('/api/import/sorted', { area: 'style' })).json.areas[0];
    expect(a?.oneTap).toBe(true);
    const key = analyzeVault(root).flatMap(x => x.spans).find(s => s.text === STYLE)!.key;
    fail.log = true; fail.takeBack = true;
    const r = await owner('/api/import/confirm-area', { area: 'style', sig: a.sig });
    fail.log = false; fail.takeBack = false;
    expect(r.status).toBe(500);
    expect(loadState(root).state.user[key]?.hold, 'kept private').toBe(true);
  }, 60_000);
});
