/**
 * Audit F-ASK-3 and F-ASK-4 (2026-11-28). A model server that answers with a redirect must not make Shrugbit send the prompt
 * to the address it names, and a reply larger than any real answer must fail closed instead of filling memory.
 * Loopback servers on ports the system picks; made-up text only.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { chat, discover, embed, MAX_MODEL_REPLY_BYTES } from '../src/understand/ollama.js';

const servers: http.Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map(s => new Promise<void>(r => { s.closeAllConnections(); s.close(() => r()); }))); });

function listen(h: http.RequestListener): Promise<string> {
  return new Promise(r => {
    const s = http.createServer(h);
    servers.push(s);
    s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
  });
}

const SECRET = 'MADEUP-EXCERPT-ZEBRA-4417';

describe('a redirect from the model server is never followed (F-ASK-3)', () => {
  for (const code of [301, 302, 303, 307, 308]) {
    it(`chat and embed throw on ${code}, and the named address receives nothing`, async () => {
      const got: string[] = [];
      const b = await listen((req, res) => { const c: Buffer[] = []; req.on('data', d => c.push(d)); req.on('end', () => { got.push(`${req.method} ${req.url} ${Buffer.concat(c).toString()}`); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message: { content: 'hi' }, embeddings: [[1, 0]], models: [{ name: 'granite4:tiny-h' }, { name: 'mxbai-embed-large:latest' }] })); }); });
      const a = await listen((req, res) => { req.resume(); req.on('end', () => { res.writeHead(code, { Location: `${b}${req.url}` }); res.end(); }); });
      const ep = { url: a, local: true, remoteAllowed: false };
      await expect(chat('granite4:tiny-h', [{ role: 'user', content: `Excerpts: [1] ${SECRET}` }], {}, ep)).rejects.toThrow(/redirect/);
      await expect(embed('mxbai-embed-large', [SECRET], ep)).rejects.toThrow(/redirect/);
      const m = await discover(ep, { SHRUGBIT_DISCOVER_TIMEOUT_MS: '3000' } as NodeJS.ProcessEnv);
      expect(m.reachable).toBe(false);
      expect(got).toEqual([]);
    });
  }
});

describe('a model reply larger than the cap fails closed (F-ASK-4)', () => {
  it('a streamed reply with no length is cut at the cap and the call throws', async () => {
    let sent = 0;
    const a = await listen((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        const chunk = Buffer.alloc(1024 * 1024, 0x20);
        res.write('{"message":{"content":"');
        const push = () => { while (sent < MAX_MODEL_REPLY_BYTES * 3) { sent += chunk.length; if (!res.write(chunk)) { res.once('drain', push); return; } } res.end('"}}'); };
        res.on('error', () => {});
        push();
      });
    });
    const ep = { url: a, local: true, remoteAllowed: false };
    await expect(chat('granite4:tiny-h', [{ role: 'user', content: 'hi' }], {}, ep)).rejects.toThrow(/larger than 16 MB/);
    expect(sent).toBeLessThan(MAX_MODEL_REPLY_BYTES * 3);
  });

  it('a declared length beyond the cap is refused before reading', async () => {
    const a = await listen((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': String(MAX_MODEL_REPLY_BYTES + 1) }); res.write('{"embeddings":['); res.on('error', () => {}); }); });
    const ep = { url: a, local: true, remoteAllowed: false };
    await expect(embed('mxbai-embed-large', ['x'], ep)).rejects.toThrow(/larger than 16 MB/);
  });

  it('a normal reply under the cap is still read', async () => {
    const a = await listen((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ message: { content: 'ok answer' } })); }); });
    const r = await chat('granite4:tiny-h', [{ role: 'user', content: 'hi' }], {}, { url: a, local: true, remoteAllowed: false });
    expect(r.content).toBe('ok answer');
  });
});
