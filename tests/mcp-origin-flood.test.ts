// A stranger who can reach the connector address needs no token to make the server write to the person's access log:
// a request to /mcp that carries an Origin header the server does not allow was written every time (independent review, 2026-11-18:
// 300 such requests gave 300 log lines, while the same 300 without an Origin gave none). Every refusal of a stranger is throttled
// to one line a minute (strangerDenied); this one now is too.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { readAccess } from '../src/connect/ledger.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-origin-flood-'));
let server: http.Server;
let port = 0;

beforeAll(async () => { resetRateLimits(); const s = await startMcpHttp({ port: 0, root }); server = s.server; port = s.port; });
afterAll(() => { server.close(); });

const post = (headers: Record<string, string>) => new Promise<number>((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/mcp', headers: { 'Content-Type': 'application/json', ...headers } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
  r.on('error', reject); r.end('{}');
});

describe('a stranger sending requests with an Origin the server does not allow', () => {
  it('is refused every time, and writes at most two lines to the access log however many arrive', async () => {
    const before = readAccess(root, 1000).length;
    const codes: number[] = [];
    for (let i = 0; i < 300; i++) codes.push(await post({ Origin: `https://evil-${i % 7}.example` }));
    expect(new Set(codes)).toEqual(new Set([403]));
    const written = readAccess(root, 1000).length - before;
    expect(written, `the log gained ${written} lines`).toBeLessThanOrEqual(2);
  }, 60_000);
  it('a request with no Origin still gets its usual answer', async () => {
    expect(await post({})).not.toBe(403);
  });
});
