// The person's decisions about many sentences at once are saved once, with one log entry each, exactly as one call each
// would log them. One call each rewrote the whole sorting state per sentence: building a 12,811-sentence test vault spent
// 790 of 1,226 s doing that (measured 2026-10-03), and a new tag's confirmed sentences (up to 30) were saved one by one.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState, recordUserMany, sentinelPaths } from '../src/sentinel/state.js';
import { readChain } from '../src/sentinel/chain.js';
import { createUiServer } from '../src/server.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-many-')); roots.push(r); return r; };

describe('many decisions at once', () => {
  it('save the state once and log one entry per decision, in order, on an unbroken chain', () => {
    const root = vault();
    for (let i = 0; i < 12; i++) addItem({ kind: 'note', text: `Bouldering at the north wall, route ${i + 1}.`, share: 'personal' }, root);
    const items = analyzeVault(root).flatMap(a => a.spans.map(s => ({ fileId: a.file.id, key: s.key, d: { silo: 'interests' as const, sub: 'hobbies' } })));
    const state = sentinelPaths(root).state;
    const renames = vi.spyOn(fs, 'renameSync');
    try {
      recordUserMany(root, items);
      expect(renames.mock.calls.filter(([, to]) => String(to) === state).length).toBe(1);
    } finally { renames.mockRestore(); }
    expect(Object.keys(loadState(root).state.user).length).toBe(items.length);
    const chain = readChain<{ file: string; key: string }>(sentinelPaths(root).decisions);
    expect(chain.ok).toBe(true);
    const logged = chain.entries.filter(e => e.type === 'user').map(e => e.data.key);
    expect(logged).toEqual(items.map(i => i.key));
  });

  it('save none when one of them is not a known area or tag', () => {
    const root = vault();
    addItem({ kind: 'note', text: 'Climbing on Thursdays.', share: 'personal' }, root);
    const [a] = analyzeVault(root);
    const good = { fileId: a.file.id, key: a.spans[0].key, d: { silo: 'interests' as const, sub: 'hobbies' } };
    expect(() => recordUserMany(root, [good, { fileId: a.file.id, key: 'x', d: { tags: ['NOT A TAG'] } }])).toThrow(/unknown tag/);
    expect(Object.keys(loadState(root).state.user).length).toBe(0);
  });
});

describe('a new tag with its confirmed sentences', () => {
  const root = vault();
  // No local model: the sort the tag starts stays pending, so nothing but the request's own work is timed or counted.
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  beforeAll(() => { process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9'; });
  afterAll(() => { if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });
  let server: http.Server;
  let origin = '';
  beforeAll(async () => {
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    origin = `http://127.0.0.1:${port}`;
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  afterAll(() => { server.close(); });

  it('saves the sorting state once, however many sentences were confirmed', async () => {
    for (let i = 0; i < 20; i++) addItem({ kind: 'note', text: `Pottery class, week ${i + 1}: glazing.`, share: 'personal' }, root);
    const confirmed = analyzeVault(root).map(a => ({ fileId: a.file.id, key: a.spans[0].key }));
    const state = sentinelPaths(root).state;
    // Saves of the person's decisions only (the background sort that follows saves its own verdicts too).
    const real = fs.renameSync;
    let saves = 0;
    // The save now runs under its lock, a few calls deeper: the whole stack is needed to see who is saving.
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 50;
    const renames = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => { if (String(to) === state && /recordUser/.test(new Error().stack ?? '')) saves++; return real.call(fs, from, to); });
    try {
      const r = await fetch(`${origin}/api/tags/create`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ name: 'Pottery', description: 'pottery and ceramics classes', confirmed }) });
      expect(r.status).toBe(200);
      expect((await r.json() as { confirmed: number }).confirmed).toBe(20);
      expect(saves).toBe(1);
    } finally { renames.mockRestore(); Error.stackTraceLimit = limit; }
    expect(listContext(root).length).toBe(20);
  });
});
