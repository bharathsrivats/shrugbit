// IMP-3 (2026-11-28, cov/import.md): only the sorting routes of the import were owner-only; preview, sample, commit, cancel and distill
// took a request that carried an app's key like any other. Now every import route refuses a request with an Authorization header before
// any other check, as the sorting routes did. The person's own page never sends one, so the control (no header) still works.
// In-process page server on loopback, made-up text.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { listContext } from '../src/context/vault.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-imp3-'));
let port = 0;
let server: http.Server;
beforeAll(async () => {
  port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
const post = (p: string, body: unknown, auth?: string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
  const data = JSON.stringify(body);
  const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) } }, res => {
    let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
  });
  r.on('error', reject); r.end(data);
});
const TEXT = 'The bakery on Wexley Road opens at seven. Plover marker line.';

describe('IMP-3: every import route is the owner\'s alone', () => {
  it('an app key is refused on preview, sample, commit, cancel and distill, and nothing is saved', async () => {
    const before = listContext(root).length;
    for (const [p, b] of [['/api/import/preview', { text: TEXT }], ['/api/import/sample', {}], ['/api/import/commit', { token: 'x' }], ['/api/import/cancel', {}], ['/api/import/distill', { token: 'x' }]] as const) {
      const r = await post(p, b, 'Bearer sbt_madeupkey0000000000');
      expect(r.status, p).toBe(403);
      expect(r.text, p).toContain('Only you can import notes');
    }
    expect(listContext(root).length).toBe(before);
  });
  it('control: the person\'s own page (no Authorization) previews and saves as before', async () => {
    const pv = await post('/api/import/preview', { text: TEXT });
    expect(pv.status, pv.text).toBe(200);
    const token = JSON.parse(pv.text).token;
    const saved = await post('/api/import/commit', { token, share: 'personal' });
    expect(saved.status, saved.text).toBe(200);
    expect(JSON.stringify(listContext(root))).toContain('Plover');
  });
});
