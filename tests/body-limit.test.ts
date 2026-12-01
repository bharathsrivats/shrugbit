// A request over the size limit must still get a readable "too large" answer. The server answered 413 and closed the
// connection while the client was still sending; on a busy machine the client's system then dropped the answer and the
// client saw "connection reset" instead (tests/input-matrix.test.ts failed this way in 4 of about 27 full-suite runs on
// 2026-10-02, and always passed alone). A raw socket makes the timing exact: send past the limit, pause, send the rest.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { startBoard } from '../src/demand/board.js';

import { pinToMidWeek } from './helpers/mid-week.js';
// The clock stays inside one ISO week (tests/week-pin.test.ts): gate round 44 lost a cell to a week turning mid-test.
beforeEach(() => pinToMidWeek());
afterEach(() => { vi.useRealTimers(); });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-body-limit-'));
let server: http.Server;
let port = 0;
beforeAll(async () => {
  port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });

/** Announce `total` bytes, send `first` of them, wait, send the rest; report what the server did meanwhile and its answer. */
async function upload(route: string, total: number, first: number, to = port) {
  const sock = net.connect(to, '127.0.0.1');
  const closed = new Promise(r => sock.once('close', r));
  await new Promise(r => sock.once('connect', r));
  let closedEarly = false;
  let sending = true;
  let answer = '';
  let error: string | undefined;
  sock.on('data', c => { answer += c.toString('latin1'); });
  sock.on('end', () => { if (sending) closedEarly = true; });
  sock.on('close', () => { if (sending) closedEarly = true; });
  sock.on('error', e => { error = (e as NodeJS.ErrnoException).code ?? e.message; });
  sock.write(`POST ${route} HTTP/1.1\r\nHost: 127.0.0.1:${to}\r\nOrigin: http://127.0.0.1:${to}\r\nContent-Type: application/json\r\nContent-Length: ${total}\r\n\r\n`);
  sock.write(Buffer.alloc(first, 0x78));
  await new Promise(r => setTimeout(r, 400));
  const early = closedEarly;
  await new Promise<void>(r => sock.write(Buffer.alloc(total - first, 0x78), () => r()));
  sending = false;
  // Done when the server closes, or when a whole answer has arrived on a connection it keeps open for the next request.
  const whole = () => { const h = answer.indexOf('\r\n\r\n'); const n = /content-length: (\d+)/i.exec(answer); return h >= 0 && (n ? answer.length - h - 4 >= Number(n[1]) : answer.endsWith('\r\n0\r\n\r\n')); };
  while (!sock.destroyed && !whole()) await Promise.race([closed, new Promise(r => setTimeout(r, 20))]);
  sock.destroy();
  return { early, answer, error };
}

describe('a request over the size limit', () => {
  it('the server keeps the connection open until the client has sent what it announced, then answers 413', async () => {
    // /api/me/add takes 256 KB: send 320 KB of a 2.3 MB body, pause, then the rest.
    const r = await upload('/api/me/add', 256 * 1024 + 2 * 1024 * 1024, 320 * 1024);
    expect(r.early, 'the server hung up while the client was still sending').toBe(false);
    expect(r.error).toBeUndefined();
    expect(r.answer).toMatch(/^HTTP\/1\.1 413 /);
    expect(r.answer).toContain('request too large');
  });

  it('a client that keeps sending far past the limit is cut off, and the server goes on serving', async () => {
    // 64 MB past the limit is the most the server reads and throws away; this sends 68 MB past it.
    const r = await upload('/api/me/add', 256 * 1024 + 68 * 1024 * 1024, 320 * 1024);
    expect(r.early).toBe(false);
    expect(r.error, 'the server read all 68 MB instead of cutting the client off').toMatch(/EPIPE|ECONNRESET/);
    const next = await upload('/api/me/add', 1000, 1000);
    expect(next.answer).toMatch(/^HTTP\/1\.1 400 /);
  });

  it('a body within the limit is read whole and answered as before', async () => {
    // 1,000 bytes of "x" is not JSON: the answer is 400 "invalid JSON", given after the whole body was read.
    const r = await upload('/api/me/add', 1000, 600);
    expect(r.early).toBe(false);
    expect(r.answer).toMatch(/^HTTP\/1\.1 400 /);
    expect(r.answer).toContain('invalid JSON');
  });
});

describe('the shops board, over its size limit', () => {
  it('keeps the connection open until the client has sent everything, then answers 413', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-body-limit-board-'));
    const boardPort = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const { server: board, ready } = startBoard({ port: boardPort, dir });
    await ready;
    await new Promise(r => setTimeout(r, 50));
    try {
      // The board takes 512 KB: send 600 KB of a 2.5 MB body, pause, then the rest.
      const r = await upload('/signal', 512 * 1024 + 2 * 1024 * 1024, 600 * 1024, boardPort);
      expect(r.early, 'the board hung up while the client was still sending').toBe(false);
      expect(r.error).toBeUndefined();
      expect(r.answer).toMatch(/^HTTP\/1\.1 413 /);
    } finally {
      board.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
