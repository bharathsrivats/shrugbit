// A model call whose connection the server closed before answering is sent once more on a new connection (2026-10-10).
// Gate round 10's connection simulator, 13 apps asking at once on a loaded machine, saw three questions fail with "fetch
// failed": a reused idle connection the model server had just shut. Shrugbit gave up at once and the apps were told "could not
// answer right now", while Shrugbit's own tests already retried such a reset, as browsers do. A refused connection (no server)
// and a timeout are not tried again: those are answers, not accidents.
import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import { embed } from '../src/understand/ollama.js';

let server: http.Server | null = null;
afterEach(async () => { if (server) await new Promise<void>(r => server!.close(() => r())); server = null; });

/** A stand-in that closes the connection without a word on the first `drop` requests, then answers. */
async function standIn(drop: number): Promise<{ url: string; seen: () => number }> {
  let n = 0;
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
      n++;
      if (n <= drop) { req.socket.destroy(); return; }
      const input = (JSON.parse(body) as { input: string[] }).input;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ embeddings: input.map(() => [0.6, 0.8]) }));
    });
  });
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', () => r()));
  return { url: `http://127.0.0.1:${(server!.address() as net.AddressInfo).port}`, seen: () => n };
}

describe('a model call whose connection was closed', () => {
  it('is sent again once, on a new connection, and answers', async () => {
    const s = await standIn(1);
    const v = await embed('test-embed', ['Walks the dog at seven.'], { url: s.url, local: true, remoteAllowed: false });
    expect(v.length).toBe(1);
    expect(s.seen()).toBe(2);
  });
  it('is not tried a third time: a server that keeps closing still fails, after two tries', async () => {
    const s = await standIn(5);
    await expect(embed('test-embed', ['x'], { url: s.url, local: true, remoteAllowed: false })).rejects.toThrow();
    expect(s.seen()).toBe(2);
  });
  it('a refused connection is not a closed one: no server means no second try', async () => {
    const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
    const e = await embed('test-embed', ['x'], { url: `http://127.0.0.1:${port}`, local: true, remoteAllowed: false }).catch(x => x);
    expect(e).toBeInstanceOf(Error);
    expect((e as { cause?: { code?: string } }).cause?.code).toBe('ECONNREFUSED');
  });
});
