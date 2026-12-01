// A request's body can arrive long after its key or session was checked. A session signed out, or a key revoked, in between must not
// be served (audit J, 30 November 2026). Made-up vault in a temporary folder, loopback.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { cleanup, hosted, req, signIn, ORIGIN, HOST } from './helpers/fix-hosted.js';

afterAll(cleanup);

/** Headers go now; the body follows when `release` is called. */
function held(port: number, route: string, cookie: string, body: unknown): { release: () => void; status: Promise<number> } {
  const data = JSON.stringify(body);
  let release = () => {};
  const status = new Promise<number>((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: route, headers: { Host: HOST, Origin: ORIGIN, Cookie: cookie, 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
    r.on('error', reject);
    r.flushHeaders();
    release = () => r.end(data);
  });
  return { release: () => release(), status };
}

describe('a session that ends while a body is on its way', () => {
  it('(control) a held request is answered when the session still holds; after sign-out the same held request is refused', async () => {
    const { port } = await hosted('late-sid', () => undefined);
    const s = await signIn(port);
    expect(s.status).toBe(200);
    const ok = held(port, '/api/palette/notes', s.cookie, {});
    await new Promise(r => setTimeout(r, 300));
    ok.release();
    expect(await ok.status).toBe(200);
    const late = held(port, '/api/palette/notes', s.cookie, {});
    await new Promise(r => setTimeout(r, 300));
    expect((await req(port, 'POST', '/logout', { cookie: s.cookie, body: {} })).status).toBe(200);
    late.release();
    expect(await late.status).toBe(401);
  }, 90_000);
});

describe('no body is read behind a check without the check being made again', () => {
  const src = (f: string) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  it('the signed-in part of the server reads bodies only through ownBody and ownBytes', () => {
    const s = src('src/server.ts');
    const from = s.indexOf("if (url.pathname === '/oauth/authorize' && req.method === 'GET')");
    const to = s.indexOf("if (url.pathname.startsWith('/note/'))", from);
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    expect(s.slice(from, to).match(/await read(Body|Bytes)\(/g) ?? []).toEqual([]);
  });
  it('the app door and the standby door test the key again after the body', () => {
    const m = src('src/connect/mcp-http.ts');
    expect(m.indexOf('const keyStill =')).toBeGreaterThan(m.indexOf('const raw = await readBody(req);'));
    const b = src('src/standby/http.ts');
    const at = b.indexOf("if (p === '/mcp') {");
    const route = b.slice(at, b.indexOf('o.core.handle(', at));
    expect(route.lastIndexOf('tokens.slotFor(token, mcpResource) !== slot')).toBeGreaterThan(route.indexOf('await readBody(req)'));
  });
});

describe('no answer leaves after the person stopped it, while the route was waiting (audit L)', () => {
  /** A stand-in model server whose replies are held until `release`. */
  async function heldModel() {
    let release = () => {};
    const go = new Promise<void>(r => { release = r; });
    let asked = 0;
    const srv = http.createServer(async (q, r) => { q.resume(); asked++; await go; r.writeHead(500); r.end('{}'); });
    await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, release: () => release(), asked: () => asked, close: () => new Promise(r => { srv.closeAllConnections?.(); srv.close(r); }) };
  }
  const waitFor = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 50)); };
  const suggest = { name: 'gardening', description: 'plants and beds' };
  for (const how of ['sign-out', 'panic-free lock'] as const) {
    it(`a tag suggestion waiting on the model is not answered after ${how}`, async () => {
      const m = await heldModel();
      const was = process.env.SHRUGBIT_OLLAMA_URL;
      process.env.SHRUGBIT_OLLAMA_URL = m.url;
      try {
        const { port } = await hosted(`late-ans-${how.length}`, () => undefined);
        const s = await signIn(port);
        expect(s.status).toBe(200);
        const p = req(port, 'POST', '/api/tags/suggest', { cookie: s.cookie, body: suggest });
        await waitFor(() => m.asked() > 0);
        expect(m.asked(), 'the request is waiting on the model').toBeGreaterThan(0);
        const stop = how === 'sign-out' ? '/logout' : '/api/vault/lock';
        expect((await req(port, 'POST', stop, { cookie: s.cookie, body: {} })).status).toBe(200);
        m.release();
        const out = await p;
        expect([401, 423]).toContain(out.status);
        expect(out.text).not.toContain('suggestions');
      } finally { if (was === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = was; m.release(); await m.close(); }
    }, 90_000);
  }
  it('(control) the same request is answered when nothing was stopped', async () => {
    const m = await heldModel();
    const was = process.env.SHRUGBIT_OLLAMA_URL;
    process.env.SHRUGBIT_OLLAMA_URL = m.url;
    try {
      const { port } = await hosted('late-ans-ok', () => undefined);
      const s = await signIn(port);
      const p = req(port, 'POST', '/api/tags/suggest', { cookie: s.cookie, body: suggest });
      await waitFor(() => m.asked() > 0);
      m.release();
      expect((await p).status).toBe(200);
    } finally { if (was === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = was; m.release(); await m.close(); }
  }, 90_000);
});
