// R4-FR-2: "Looks right" files every line of an area, so the list the person can read before the tap must hold every one.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel } from '../src/sentinel/state.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { writeLastImport } from '../src/review/confirm-areas.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

describe('a one-tap area lists every line it would file', () => {
  it('over 200 lines: every one is listed, and the tap files exactly those', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-confirm-all-'));
    const line = (i: number) => `I like short answers about topic ${'abcdefghij'[i % 10]}${'klmnopqrst'[Math.floor(i / 10) % 10]}${'uvw'[Math.floor(i / 100)]}.`;
    const ids = Array.from({ length: 11 }, (_, k) => addItem({ kind: 'note', title: `Part ${'abcdefghijk'[k]}`, text: Array.from({ length: 220 }, (_, i) => i).filter(i => i % 11 === k).map(line).join('\n'), share: 'personal' }, root).id);
    for (const a of analyzeVault(root)) recordModel(root, a.file.id, a.spans.map(s => ({ key: s.key, silo: 'style', sub: 'answers', flag: 'ok' as const, margin: 0.9 })), { model: 'embed:test', prompt: 'embed-v1' });
    writeLastImport(root, { ids, at: new Date().toISOString() });
    const p = await freePort();
    const s = createUiServer({ port: p, mcpPort: await freePort(), root, localAuth: true });
    await new Promise<void>(r => s.listen(p, '127.0.0.1', () => r()));
    const o = `http://localhost:${p}`;
    const call = async (route: string, body: unknown) => { const r = await fetch(`${o}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: o, Cookie: `${localCookieName(p)}=${readLocalKey(root)}` }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
    try {
      const a = (await call('/api/import/sorted', { area: 'style' })).json.areas[0];
      expect(a.count, 'control: more than 200 are on offer').toBeGreaterThan(200);
      expect(a.lines.length).toBe(a.count);
      const r = await call('/api/import/confirm-area', { area: 'style', sig: a.sig });
      expect(r.json.filed).toBe(a.lines.length);
    } finally {
      await new Promise<void>(r => s.close(() => r()));
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
