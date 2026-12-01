// A slow request must not cost another request its connection. Browsers and AI apps keep idle connections open and send
// their next request on one. Node closes an idle connection after 5 seconds (plus 1 of grace), but its timer cannot run
// while the server is busy; after a request that kept it busy longer, the late timer closed idle connections in the same
// moment a client sent a request on one, and that request was lost ("connection reset"). Found 2026-10-02:
// tests/input-matrix.test.ts failed this way in 4 of about 27 full-suite runs and in 20 of 32 runs with eight copies at
// once; tracing showed the server busy 8 to 9 s on a preview, then closing a connection idle that long as it was reused.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { keepIdleConnections } from '../src/keep-alive.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-keep-alive-'));
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); fs.rmSync(root, { recursive: true, force: true }); });

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
async function listen(server: http.Server, port: number) {
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  // A busy machine: a request marked "X-Test-Busy" keeps the whole process busy for 7 s, as a large preview did.
  server.on('request', (req: http.IncomingMessage) => { if (req.headers['x-test-busy']) { const t = Date.now() + 7000; while (Date.now() < t) { /* busy */ } } });
}

/** A client connection that sends one request at a time and reports each answer, or that none came. */
function connection(port: number) {
  const sock = net.connect(port, '127.0.0.1');
  let buf = '';
  let waiting: ((answered: boolean) => void) | null = null;
  const whole = () => { const h = buf.indexOf('\r\n\r\n'); if (h < 0) return -1; const n = /content-length: (\d+)/i.exec(buf.slice(0, h)); const end = n ? h + 4 + Number(n[1]) : buf.indexOf('\r\n0\r\n\r\n', h) + 7; return end >= h + 4 && buf.length >= end ? end : -1; };
  sock.on('data', c => { buf += c.toString('latin1'); const end = whole(); if (end >= 0 && waiting) { buf = buf.slice(end); const w = waiting; waiting = null; w(true); } });
  const gone = () => { if (waiting) { const w = waiting; waiting = null; w(false); } };
  sock.on('error', gone);
  sock.on('close', gone);
  return {
    /** Writes at once, in the caller's turn; resolves true on a whole answer, false if the connection ended first. */
    send(text: string): Promise<boolean> { const p = new Promise<boolean>(r => { waiting = r; }); if (sock.destroyed || sock.writableEnded) gone(); else sock.write(text); return p; },
    close() { sock.destroy(); },
  };
}

describe('a slow request does not cost another request its connection', () => {
  it('on the Shrugbit page server and on the connection AI apps use (MCP)', async () => {
    const uiPort = await freePort();
    await listen(createUiServer({ port: uiPort, mcpPort: uiPort + 1, root }), uiPort);
    const mcpPort = await freePort();
    await listen(createMcpHttpServer({ port: mcpPort, root }), mcpPort);
    const page = (busy = false) => `GET / HTTP/1.1\r\nHost: 127.0.0.1:${uiPort}\r\n${busy ? 'X-Test-Busy: 1\r\n' : ''}\r\n`;
    // Without a token the MCP answer is "unauthorized"; what matters is that an answer comes at all.
    const mcp = () => `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${mcpPort}\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}`;

    // One idle connection to each server, as a browser and an app keep them.
    const idlePage = connection(uiPort);
    const idleApp = connection(mcpPort);
    expect(await idlePage.send(page())).toBe(true);
    expect(await idleApp.send(mcp())).toBe(true);

    // A slow request on another connection; the moment its answer is in, both idle connections are used again.
    const busy = connection(uiPort);
    let again: Promise<[boolean, boolean]> | undefined;
    const slow = busy.send(page(true)).then(ok => { again = Promise.all([idlePage.send(page()), idleApp.send(mcp())]); return ok; });
    expect(await slow).toBe(true);
    expect(await again!, 'a request sent on an idle connection after the slow one got no answer').toEqual([true, true]);
    for (const c of [idlePage, idleApp, busy]) c.close();
  }, 30_000);
});

describe('idle connections, by Node version', () => {
  it('with a grace setting, apps are told 5 s and the server waits a minute longer; without one (Node 20), apps are told a minute', () => {
    const withGrace = keepIdleConnections({ keepAliveTimeout: 5000, keepAliveTimeoutBuffer: 1000 } as unknown as http.Server) as unknown as { keepAliveTimeout: number; keepAliveTimeoutBuffer: number };
    expect([withGrace.keepAliveTimeout, withGrace.keepAliveTimeoutBuffer]).toEqual([5_000, 60_000]);
    const without = keepIdleConnections({ keepAliveTimeout: 5000 } as unknown as http.Server);
    expect(without.keepAliveTimeout).toBe(65_000);
  });
});
