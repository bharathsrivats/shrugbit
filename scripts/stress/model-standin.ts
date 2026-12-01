/**
 * The local model server, stood in for, as its own process on a free port of this computer (never anything else). In
 * "normal" mode it forwards to the deterministic stand-in the tests use (tests/helpers/fake-ollama.ts); in the other modes
 * it misbehaves the way a real model server can, so the chaos cells can check that Shrugbit fails closed:
 *   hang      accepts the request and never answers (a model stuck loading, a wedged GPU);
 *   garbage   answers 200 with bytes that are not JSON;
 *   wrongjson answers 200 with JSON of the wrong shape (no embeddings, a message without content, NaN vectors);
 *   error     answers 500;
 *   reset     closes the connection without a word;
 *   slow      answers correctly after 20 s.
 * POST /__mode with the mode's name changes it; GET /__stats counts requests by kind and mode.
 *
 * Usage: node --import tsx scripts/stress/model-standin.ts [mode]   (prints "listening http://127.0.0.1:<port>")
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { startFakeOllama } from '../../tests/helpers/fake-ollama.js';

let mode = process.argv[2] ?? 'normal';
const stats: Record<string, number> = {};
const held = new Set<http.ServerResponse>();

async function main() {
  const fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = req.url ?? '/';
      if (url === '/__mode') { mode = Buffer.concat(chunks).toString().trim() || 'normal'; for (const r of held) { try { r.destroy(); } catch { /* gone */ } } held.clear(); res.end(mode); return; }
      if (url === '/__stats') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ mode, ...stats })); return; }
      const kind = url.replace(/^\/api\//, '').replace(/[^a-z]/g, '') || 'other';
      stats[`${kind}:${mode}`] = (stats[`${kind}:${mode}`] ?? 0) + 1;
      // The list of models answers normally in every mode except reset and hang, so Shrugbit believes a model is there.
      const misbehave = mode !== 'normal' && !(url === '/api/tags' && mode !== 'hang' && mode !== 'reset');
      if (misbehave) {
        if (mode === 'hang') { held.add(res); res.on('close', () => held.delete(res)); return; }
        if (mode === 'garbage') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('\u0000ÿ<html>not json at all'); return; }
        if (mode === 'wrongjson') {
          res.writeHead(200, { 'content-type': 'application/json' });
          if (url === '/api/embed') res.end(JSON.stringify({ embeddings: [[NaN, 'x', null]], note: 'wrong shape' }));
          else res.end(JSON.stringify({ message: { role: 'assistant' }, done: true, choices: 'none' }));
          return;
        }
        if (mode === 'error') { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"model crashed"}'); return; }
        if (mode === 'reset') { req.socket.destroy(); return; }
        if (mode !== 'slow') { res.writeHead(500); res.end(); return; }
      }
      const forward = () => {
        const f = http.request(`${fake.url}${url}`, { method: req.method, headers: { 'content-type': 'application/json' } }, r => {
          const parts: Buffer[] = [];
          r.on('data', c => parts.push(c));
          r.on('end', () => { res.writeHead(r.statusCode ?? 500, { 'content-type': 'application/json' }); res.end(Buffer.concat(parts)); });
        });
        f.on('error', () => { res.writeHead(502); res.end(); });
        f.end(Buffer.concat(chunks));
      };
      if (mode === 'slow') setTimeout(forward, 20_000); else forward();
    });
  });
  server.keepAliveTimeout = 60_000;
  server.listen(0, '127.0.0.1', () => process.stdout.write(`listening http://127.0.0.1:${(server.address() as AddressInfo).port}\n`));
  const stop = () => { server.close(); void fake.close(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch(e => { console.error(e); process.exit(1); });
