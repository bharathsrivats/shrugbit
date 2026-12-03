// 3 December 2026, audit: whatever answers on a port of this computer is not trusted. A status that cannot be, a request to change
// protocols or a control byte must be a refused request, never a stopped process or a wait without end; a download's words are shown
// without control characters, and a silent or endless download is stopped.
import { afterEach, describe, expect, it } from 'vitest';
import net from 'node:net';
import http from 'node:http';
import { localFetch } from '../src/net/local-fetch.js';
import { modelsInstall } from '../src/understand/models.js';

const closers: Array<() => void> = [];
afterEach(() => { for (const c of closers.splice(0)) c(); });

async function raw(reply: string): Promise<string> {
  const socks: net.Socket[] = [];
  const s = net.createServer(c => { socks.push(c); c.on('error', () => undefined); c.once('data', () => c.write(reply)); });
  await new Promise<void>(r => s.listen(0, '127.0.0.1', () => r()));
  closers.push(() => { for (const c of socks) c.destroy(); s.close(); });
  return `http://127.0.0.1:${(s.address() as net.AddressInfo).port}/`;
}

describe('a hostile answer on this computer', () => {
  for (const [what, reply] of [['600', 'HTTP/1.1 600 X\r\nContent-Length: 0\r\n\r\n'], ['999', 'HTTP/1.1 999 X\r\nContent-Length: 0\r\n\r\n'], ['101', 'HTTP/1.1 101 Switching Protocols\r\n\r\n'], ['101 with upgrade', 'HTTP/1.1 101 S\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n']] as const) {
    it(`${what} is a refused request`, async () => {
      await expect(localFetch(await raw(reply), { signal: AbortSignal.timeout(3000) })).rejects.toThrow();
    }, 10_000);
  }
  it('a control byte in the reason does not stop anything', async () => {
    const r = await localFetch(await raw('HTTP/1.1 200 \x01bad\r\nContent-Length: 2\r\n\r\nok'), { signal: AbortSignal.timeout(3000) }).then(x => x.status, () => 'refused');
    expect([200, 'refused']).toContain(r);
  });
});

describe('a hostile download', () => {
  async function server(pull: (res: http.ServerResponse) => void): Promise<NodeJS.ProcessEnv> {
    const s = http.createServer((q, res) => { q.resume(); q.on('end', () => { if (q.url === '/api/pull') return pull(res); res.end(JSON.stringify({ models: [] })); }); });
    await new Promise<void>(r => s.listen(0, '127.0.0.1', () => r()));
    closers.push(() => { s.closeAllConnections(); s.close(); });
    return { PATH: '', SHRUGBIT_OLLAMA_APP_CHECK: 'off', SHRUGBIT_OLLAMA_URL: `http://127.0.0.1:${(s.address() as net.AddressInfo).port}` } as NodeJS.ProcessEnv;
  }
  const run = (env: NodeJS.ProcessEnv, said: string[]) => modelsInstall(['qwen3:8b'], { env, tty: true, ask: async () => 'yes', say: l => said.push(l), idleMs: 700 });
  const control = /[\u0000-\u001f\u007f-\u009f]/;

  it('control characters never reach the terminal', async () => {
    const said: string[] = [];
    const out = await run(await server(res => res.end(`${JSON.stringify({ status: 'a\u001b[2J\u0007\r\nType your passphrase:' })}\n${JSON.stringify({ error: 'x\u001b]52;c;AAAA\u0007' })}\n`)), said);
    expect(out.ok).toBe(false);
    for (const l of [...said, out.message]) expect(l).not.toMatch(control);
    expect(said.join(' ')).toContain('Type your passphrase');
  }, 10_000);
  it('a silent download is stopped', async () => {
    const out = await run(await server(res => { res.write(`${JSON.stringify({ status: 'pulling' })}\n`); }), []);
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/too long/);
  }, 10_000);
  it('a line without end is stopped', async () => {
    const out = await run(await server(res => { res.write('x'.repeat(1_200_000)); }), []);
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/too long/);
  }, 10_000);
});
