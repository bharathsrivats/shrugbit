// The Verify page shows only questions that can still be answered (2026-10-10, found walking the demo: an app's question from
// the morning still had an Allow button in the afternoon, and pressing it could only say "the request expired").
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { appRequest } from '../src/verify/holder.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-expired-cards-'));
let server: http.Server;
let port = 0;
beforeAll(async () => {
  port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); });
const page = () => new Promise<string>((res, rej) => { http.get({ host: '127.0.0.1', port, path: '/verify', headers: { Host: `127.0.0.1:${port}` } }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => res(b)); }).on('error', rej); });

describe('questions past their time', () => {
  it('are not shown as cards; a question that can still be answered is', async () => {
    // An app's question lives an hour: one asked two hours ago, one asked now.
    appRequest(root, { id: 'g_0123456789ab', vendor: 'Old app' }, [{ type: 'inSet', attr: 'region', set: ['US'] }], 'Morning deals', new Date(Date.now() - 2 * 3_600_000));
    appRequest(root, { id: 'g_ba9876543210', vendor: 'New app' }, [{ type: 'inSet', attr: 'region', set: ['US'] }], 'Evening deals');
    const html = await page();
    expect(html).toContain('New app asks');
    expect(html).not.toContain('Old app asks');
  });
});
