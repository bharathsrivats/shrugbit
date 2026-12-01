// EX-F2 (2026-11-28, cov/export.md): /api/export/preview carried a whole export to the page, where its Copy button moves it on, and
// wrote no access record; the download (GET /export.md) did. Now the preview is recorded the same way, before the text is returned,
// and a log that cannot be written stops the preview. Made-up notes, loopback only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem } from '../src/context/vault.js';
import { readAccess } from '../src/connect/ledger.js';
import { ensureHome } from '../src/home.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SUBS } from '../src/context/silo.js';
import { accessWords } from '../src/ui/access-words.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-expv-'));
const root = path.join(dir, 'vault');
const LINE = 'The public library on Dunmore Street opens at nine.';
let port = 0;
let server: http.Server;

function post(p: string, body: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json' } }, res => {
      const chunks: Buffer[] = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    r.end(data);
  });
}

beforeAll(async () => {
  addItem({ kind: 'note', text: LINE, share: 'public' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) recordUser(root, a.file.id, s.key, { silo: 'other', sub: SUBS.other[0] });
  port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('EX-F2: the export preview is recorded like the download', () => {
  it('a preview that returns the text writes one access record naming the notes it carried', async () => {
    const r = await post('/api/export/preview', { preset: 'public', budget: 4000, audience: 'ChatGPT' });
    expect(r.status, r.text).toBe(200);
    const body = JSON.parse(r.text);
    expect(body.markdown).toContain(LINE);
    const rec = readAccess(root).filter(e => e.surface === 'export' && e.action === 'export preview public');
    expect(rec).toHaveLength(1);
    expect(rec[0].vendor).toBe('preview for ChatGPT');
    expect(rec[0].ids.length).toBeGreaterThan(0);
    expect(rec[0].bytes).toBe(Buffer.byteLength(body.markdown));
    expect(JSON.stringify(rec[0])).not.toContain('Dunmore');
    expect(accessWords(rec[0], () => null).sentence.toLowerCase()).toContain('preview');
  });
  it('a log that cannot be written stops the preview: no export text reaches the page', async () => {
    const log = ensureHome(root).accessLog;
    const saved = fs.existsSync(log) ? fs.readFileSync(log) : null; // none yet when this test runs before the one above
    fs.rmSync(log, { force: true });
    fs.mkdirSync(log, { recursive: true });
    try {
      const r = await post('/api/export/preview', { preset: 'public', budget: 4000 });
      expect(r.status).not.toBe(200);
      expect(r.text).not.toContain('Dunmore');
    } finally {
      fs.rmSync(log, { recursive: true, force: true });
      if (saved) fs.writeFileSync(log, saved);
    }
  });
});
