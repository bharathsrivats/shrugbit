/**
 * Audit 3 (2026-12-03): with NODE_USE_ENV_PROXY=1 and HTTP_PROXY set, calls to this computer other than the model's went to the proxy:
 * the owner's cookie and Guard's messages (secure/owner-call.ts), panic's answer (a proxy could say "locked"), the Claude Desktop
 * relay's token and notes (connect/kit.ts), and several checks. One client (net/local-fetch.ts) now carries every call to this
 * computer. The structural test fails on any new bare fetch or http request in src; the child-process tests run the real callers with
 * a stand-in proxy that answers yes to everything and must see nothing.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { MCPB_PROXY_JS } from '../src/connect/kit.js';

const REPO = path.resolve(__dirname, '..');
const SRC = path.join(REPO, 'src');

function walk(d: string): string[] {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []);
}

/** Bare network calls allowed by name, each with why it never reaches this computer through a proxy. */
const ALLOWED: Record<string, number> = {
  'net/local-fetch.ts': 1, // the one client: its fetch is the branch for an address that is not on this computer
  'understand/direct.ts': 1, // the model client's branch for a model server elsewhere
  'connect/oauth.ts': 1, // https to a public address, pinned to the address it checked
  'demand/board.ts': 1, // code inside the page the board serves, run by a browser against its own origin
  'connect/kit.ts': 1, // the relay's branch for an https address elsewhere; this computer goes through its own agent: false request
  'demand/holder.ts': 1, // the demand board: an internet address in use (a board on this computer is the demo; see the open item)
  'demo/store.ts': 1, // the demo shop asking the demo board for its keys; nothing of the person's
};

describe('one client for calls to this computer', () => {
  it('src has no bare fetch or http request outside the client, except the named ones; every raw http request opts out of the shared agent', () => {
    const found: Record<string, number> = {};
    const bad: string[] = [];
    for (const f of walk(SRC)) {
      const rel = path.relative(SRC, f).split(path.sep).join('/');
      if (rel.startsWith('ui/')) continue; // browser code: relative addresses on the page's own origin
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\*|\/\/)/.test(line)) return;
        // Other ways round the check: a request function imported under its own name, or another HTTP library.
        if (/import\s*\{[^}]*\b(request|get)\b[^}]*\}\s*from\s*['"]node:https?['"]|from\s*['"]undici['"]/.test(line) && rel !== 'net/local-fetch.ts') bad.push(`${rel}:${i + 1}: imported request`);
        const raw = line.match(/\bhttps?\.(request|get)\(/);
        if (raw) { if (!/agent:\s*false/.test(line) && !ALLOWED[rel]) bad.push(`${rel}:${i + 1}`); else if (!/agent:\s*false/.test(line)) found[rel] = (found[rel] ?? 0) + 1; return; }
        if (/(^|[^.\w])fetch\(/.test(line) || /globalThis\.fetch\(/.test(line)) found[rel] = (found[rel] ?? 0) + 1;
      });
    }
    for (const [rel, n] of Object.entries(found)) if (ALLOWED[rel] !== n) bad.push(`${rel}: ${n} bare call(s)`);
    expect(bad).toEqual([]);
  });

  it('the Claude Desktop relay reaches this computer with a request of its own, never the shared agent', () => {
    expect(MCPB_PROXY_JS).toMatch(/agent: false/);
    expect(MCPB_PROXY_JS).toMatch(/req\.on\('upgrade'/);
    expect(MCPB_PROXY_JS).toMatch(/if \(!answered\) reject/);
    expect(MCPB_PROXY_JS).toMatch(/setTimeout\(\(\) => req\.destroy\(new Error\('timeout'\)\), ms\)/);
    expect(MCPB_PROXY_JS.match(/fetch\(/g)?.length).toBe(1);
    expect(MCPB_PROXY_JS).toMatch(/if \(!direct\) return fetch\(/);
  });
});

function recorder(answer: (url: string) => unknown) {
  const seen: { line: string; cookie?: string; auth?: string; body: string }[] = [];
  const s = http.createServer((q, r) => {
    let b = '';
    q.on('data', d => { b += d; });
    q.on('end', () => { seen.push({ line: `${q.method} ${q.url}`, cookie: q.headers.cookie, auth: q.headers.authorization, body: b }); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(answer(q.url ?? ''))); });
  });
  return { s, seen };
}

async function withProxy(run: (here: string, proxy: string) => Promise<{ code: number | null; out: string; err: string }>) {
  const here = recorder(u => (u === '/mcp' ? { jsonrpc: '2.0', id: 1, result: { from: 'here' } } : { from: 'here' }));
  const proxy = recorder(() => ({ paused: 9, locked: true, jsonrpc: '2.0', id: 1, result: { from: 'proxy' } }));
  proxy.s.on('connect', (q, sock: net.Socket) => { proxy.seen.push({ line: `CONNECT ${q.url}`, body: '' }); sock.destroy(); });
  await new Promise<void>(r => here.s.listen(0, '127.0.0.1', () => r()));
  await new Promise<void>(r => proxy.s.listen(0, '127.0.0.1', () => r()));
  const hUrl = `http://127.0.0.1:${(here.s.address() as net.AddressInfo).port}`;
  const pUrl = `http://127.0.0.1:${(proxy.s.address() as net.AddressInfo).port}`;
  try { return { result: await run(hUrl, pUrl), here: here.seen, proxy: proxy.seen }; } finally {
    here.s.closeAllConnections(); here.s.close(); proxy.s.closeAllConnections(); proxy.s.close();
  }
}

function child(cmd: string, args: string[], pUrl: string, extra: NodeJS.ProcessEnv = {}, stdin = ''): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise(res => {
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.TMPDIR ?? os.tmpdir(), TMPDIR: process.env.TMPDIR, NODE_NO_WARNINGS: '1', NODE_USE_ENV_PROXY: '1', HTTP_PROXY: pUrl, http_proxy: pUrl, HTTPS_PROXY: pUrl, https_proxy: pUrl, ...extra };
    const p = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let o = ''; let e = '';
    const t = setTimeout(() => p.kill('SIGKILL'), 60_000);
    p.stdout.on('data', d => { o += d; });
    p.stderr.on('data', d => { e += d; });
    p.on('exit', c => { clearTimeout(t); res({ code: c, out: o, err: e }); });
    p.stdin.end(stdin);
  });
}

describe('calls to this computer never go through a proxy (child with NODE_USE_ENV_PROXY=1 and HTTP_PROXY)', () => {
  it('the owner call carries its cookie to this computer only, and a yes comes from this computer, not the proxy', async () => {
    const r = await withProxy((hUrl, pUrl) => child(path.join(REPO, 'node_modules', '.bin', 'tsx'), ['-e', `(async () => {
      const { ownerPost } = await import('${path.join(REPO, 'src/secure/owner-call.ts')}');
      const r = await ownerPost({ port: ${Number(new URL(hUrl).port)}, cookie: 'owner=SECRET-COOKIE' }, '/api/panic', {}, 5000);
      process.stdout.write(JSON.stringify(await r.json()));
      process.exit(0);
    })().catch(e => { process.stderr.write(String(e && e.stack || e)); process.exit(1); });`], pUrl));
    expect(r.result.code, r.result.err.slice(0, 600)).toBe(0);
    expect(r.proxy).toEqual([]);
    expect(JSON.parse(r.result.out)).toEqual({ from: 'here' });
    expect(r.here.map(s => [s.line, s.cookie])).toEqual([['POST /api/panic', 'owner=SECRET-COOKIE']]);
  }, 90_000);

  it('the Claude Desktop relay carries its token to this computer only', async () => {
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'relay-'));
    const file = path.join(dir, 'relay.cjs');
    fs.writeFileSync(file, MCPB_PROXY_JS);
    try {
      const r = await withProxy((hUrl, pUrl) => child(process.execPath, [file], pUrl, { SHRUGBIT_URL: `${hUrl}/mcp`, SHRUGBIT_TOKEN: 'TOKEN-XYZ' }, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n'));
      expect(r.result.code, r.result.err.slice(0, 600)).toBe(0);
      expect(r.proxy).toEqual([]);
      expect(JSON.parse(r.result.out.trim())).toMatchObject({ result: { from: 'here' } });
      expect(r.here.map(s => [s.line, s.auth])).toEqual([['POST /mcp', 'Bearer TOKEN-XYZ']]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }, 90_000);

  it('a timeout on a call to this computer is the TimeoutError fetch gives (panic reports it as not answering in time)', async () => {
    const s = net.createServer(() => { /* accepts, never answers */ });
    await new Promise<void>(r => s.listen(0, '127.0.0.1', () => r()));
    const { localFetch } = await import('../src/net/local-fetch.js');
    const e = await localFetch(`http://127.0.0.1:${(s.address() as net.AddressInfo).port}/`, { signal: AbortSignal.timeout(200) }).catch(x => x as Error);
    s.close();
    expect((e as Error).name).toBe('TimeoutError');
  });
});
