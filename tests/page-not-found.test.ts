// A page a person opens at an address that does not exist gets a page, not raw JSON (2026-10-10, found walking the demo in a
// browser: a mistyped address showed {"error":"not found"}). Calls to /api/ and anything that is not a browser page still
// get JSON, and every one of them is still a 404.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-not-found-'));
let server: http.Server;
let port = 0;
beforeAll(async () => {
  port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); });

/** A GET with exactly these headers (Node's fetch adds its own Sec-Fetch headers). */
const get = (p: string, headers: Record<string, string>) => new Promise<{ status: number; type: string; body: string }>((res, rej) => {
  http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}`, ...headers } }, r => {
    let body = '';
    r.on('data', d => { body += d; });
    r.on('end', () => res({ status: r.statusCode ?? 0, type: String(r.headers['content-type'] ?? ''), body }));
  }).on('error', rej);
});
const BROWSER = { Accept: 'text/html,application/xhtml+xml', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' };

describe('an address that does not exist', () => {
  it('opened in a browser: a 404 page that says so and leads back', async () => {
    const r = await get('/nope', BROWSER);
    expect(r.status).toBe(404);
    expect(r.type).toMatch(/text\/html/);
    expect(r.body).toContain('Page not found');
    expect(r.body).toContain('href="/"');
    expect(r.body).not.toContain('{"error"');
  });
  it('asked for by a program, or under /api/: JSON, as before', async () => {
    for (const [p, h] of [['/nope', {}], ['/api/nope', BROWSER]] as const) {
      const r = await get(p, h as Record<string, string>);
      expect(r.status, p).toBe(404);
      expect(r.type, p).toMatch(/application\/json/);
      expect(JSON.parse(r.body)).toEqual({ error: 'not found' });
    }
  });
});
