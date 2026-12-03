/**
 * Audit finding 3 (2026-12-03): with NODE_USE_ENV_PROXY=1 and HTTP_PROXY set, Node's fetch sent calls to the model server on this
 * computer, sentences included, through the proxy. A child process runs with exactly those settings and a stand-in proxy that records
 * whatever reaches it; the model calls (the list of models, a chat, a download request) must reach the model server directly and the
 * proxy must see nothing.
 */
import { describe, expect, it } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

const REPO = path.resolve(__dirname, '..');

function server(handler: (url: string, body: string) => unknown) {
  const seen: string[] = [];
  const bodies: string[] = [];
  const s = http.createServer((q, r) => {
    let b = '';
    q.on('data', d => { b += d; });
    q.on('end', () => { seen.push(`${q.method} ${q.url}`); bodies.push(b); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(handler(q.url ?? '', b))); });
  });
  return { s, seen, bodies };
}

describe('model calls to this computer never go through a proxy', () => {
  it('a child with NODE_USE_ENV_PROXY=1 and HTTP_PROXY reaches the model server directly; the proxy sees nothing', async () => {
    const model = server(url => (url.endsWith('/api/tags') ? { models: [{ name: 'helper-test:14b' }] } : url.endsWith('/api/ps') ? { models: [] } : url.endsWith('/api/chat') ? { message: { content: '{"fits":false,"evidence":""}' } } : { status: 'success' }));
    const proxied: string[] = [];
    const proxy = server(url => { proxied.push(url); return {}; });
    proxy.s.on('connect', (q, sock: net.Socket) => { proxied.push(`CONNECT ${q.url}`); sock.write('HTTP/1.1 200 OK\r\n\r\n'); model.s.emit('connection', sock); });
    await new Promise<void>(r => model.s.listen(0, '127.0.0.1', () => r()));
    await new Promise<void>(r => proxy.s.listen(0, '127.0.0.1', () => r()));
    const mUrl = `http://127.0.0.1:${(model.s.address() as net.AddressInfo).port}`;
    const pUrl = `http://127.0.0.1:${(proxy.s.address() as net.AddressInfo).port}`;
    const code = `(async () => {
      const { chat, discover, endpoint } = await import('${path.join(REPO, 'src/understand/ollama.ts')}');
      const { modelFetch } = await import('${path.join(REPO, 'src/understand/direct.ts')}');
      const ep = endpoint();
      const m = await discover(ep);
      const r = await chat('helper-test:14b', [{ role: 'user', content: 'PROXY-SENTENCE water the leeks' }], { timeoutMs: 10000 }, ep);
      const p = await modelFetch(ep.url + '/api/pull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"model":"x"}', redirect: 'error' });
      await p.text();
      process.stdout.write(JSON.stringify({ reachable: m.reachable, content: r.content }));
      process.exit(0);
    })().catch(e => { process.stderr.write(String(e && e.stack || e)); process.exit(1); });`;
    const out = await new Promise<{ code: number | null; out: string; err: string }>(res => {
      const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.TMPDIR ?? process.env.HOME, TMPDIR: process.env.TMPDIR, NODE_NO_WARNINGS: '1', NODE_USE_ENV_PROXY: '1', HTTP_PROXY: pUrl, http_proxy: pUrl, HTTPS_PROXY: pUrl, https_proxy: pUrl, SHRUGBIT_OLLAMA_URL: mUrl };
      const p = spawn(path.join(REPO, 'node_modules', '.bin', 'tsx'), ['-e', code], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      let o = ''; let e = '';
      const t = setTimeout(() => p.kill('SIGKILL'), 60_000);
      p.stdout.on('data', d => { o += d; });
      p.stderr.on('data', d => { e += d; });
      p.on('exit', c => { clearTimeout(t); res({ code: c, out: o, err: e }); });
    });
    model.s.closeAllConnections(); model.s.close(); proxy.s.closeAllConnections(); proxy.s.close();
    expect(out.code, out.err.slice(0, 600)).toBe(0);
    expect(proxied).toEqual([]);
    expect(JSON.parse(out.out)).toMatchObject({ reachable: true, content: '{"fits":false,"evidence":""}' });
    expect(model.seen).toEqual(expect.arrayContaining(['GET /api/tags', 'POST /api/chat', 'POST /api/pull']));
    expect(model.bodies.some(b => b.includes('PROXY-SENTENCE'))).toBe(true);
  }, 90_000);
});
