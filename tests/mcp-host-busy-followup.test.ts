// Follow-ups to 6522992.
// (1) The apps' port refused every call of a standalone `shrugbit mcp --http` behind Caddy or a tunnel (the public name arrives as the Host),
// and in 0.0.0.0 mode refused host.docker.internal, the short host name, and an address the machine gained after the server started.
// The owner's declared names (--allow-host, SHRUGBIT_PUBLIC_URL's host) and the machine's current addresses now pass; foreign Hosts stay 421.
// (2) A key with calls in progress was refused "busy" before it was looked up again, so a key used at another lane's address (or revoked)
// got 503 and a "busy" line in the log instead of its true refusal. It now gets the true refusal (401).
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { readAccess } from '../src/connect/ledger.js';
import { ADMISSION, startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-host-busy-'));
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) { s.closeAllConnections(); s.close(); } vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

function vault(name: string): { root: string; token: string } {
  const root = path.join(dir, name);
  addItem({ kind: 'note', text: 'Zephyr oolong tea is my favourite hot drink.', share: 'personal' }, root);
  return { root, token: createGrant({ vendor: 'Follow-up app', kinds: ['note', 'about'], shares: ['personal'] }, root).token };
}

/** One raw request (so any Host can be sent); resolves with the status code. */
function raw(port: number, host: string, token: string, target = '/mcp', id = 1): Promise<number> {
  const body = JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list', params: {} });
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(`POST ${target} HTTP/1.1\r\nHost: ${host}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`));
    let out = '';
    s.on('data', d => { out += d; });
    s.on('end', () => resolve(Number(/^HTTP\/1\.[01] (\d{3})/.exec(out)?.[1] ?? 0)));
    s.on('error', reject);
  });
}

describe('Hosts the owner declared, and the machine\'s current names in 0.0.0.0 mode (follow-up 1)', () => {
  it('behind Caddy or a tunnel: the declared public name passes, with or without a port; other names stay 421', async () => {
    resetRateLimits();
    const { root, token } = vault('declared');
    const { server, port } = await startMcpHttp({ port: 0, root, allowHosts: ['mcp.owner.example', 'tunnel.owner.example:8443'] });
    servers.push(server);
    expect(await raw(port, 'mcp.owner.example', token)).toBe(200);
    expect(await raw(port, 'MCP.owner.example:443', token)).toBe(200);
    expect(await raw(port, 'tunnel.owner.example:8443', token)).toBe(200);
    expect(await raw(port, 'tunnel.owner.example', token)).toBe(421);
    expect(await raw(port, 'evil.example', token)).toBe(421);
    expect(await raw(port, 'mcp.owner.example.evil.example', token)).toBe(421);
    expect(await raw(port, `127.0.0.1:${port}`, token)).toBe(200);
  });

  it('0.0.0.0: host.docker.internal, the short host name and an address gained after start pass; foreign names stay 421', async () => {
    resetRateLimits();
    const { root, token } = vault('wildcard');
    const { server, port } = await startMcpHttp({ port: 0, root, host: '0.0.0.0' });
    servers.push(server);
    const short = os.hostname().toLowerCase().split('.')[0];
    expect(await raw(port, `127.0.0.1:${port}`, token)).toBe(200);
    expect(await raw(port, `host.docker.internal:${port}`, token)).toBe(200);
    expect(await raw(port, `${short}:${port}`, token)).toBe(200);
    expect(await raw(port, `10.255.77.9:${port}`, token)).toBe(421);
    // The machine joins another network: a new address appears after the server answered its first requests.
    const real = os.networkInterfaces();
    vi.spyOn(os, 'networkInterfaces').mockImplementation(() => ({ ...real, zz9: [{ address: '10.255.77.9', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '10.255.77.9/8' }] }));
    expect(await raw(port, `10.255.77.9:${port}`, token)).toBe(200);
    vi.restoreAllMocks();
    expect(await raw(port, `10.255.77.9:${port}`, token)).toBe(421);
    expect(await raw(port, `evil.example:${port}`, token)).toBe(421);
    expect(await raw(port, `host.docker.internal.evil.example:${port}`, token)).toBe(421);
  });
});

describe('a key with calls in progress, used where it is not valid (follow-up 2)', () => {
  it('gets its true refusal (401), not "busy", and the log does not call it busy', async () => {
    resetRateLimits();
    const { root, token } = vault('busy-truth');
    const { server, port } = await startMcpHttp({ port: 0, root });
    servers.push(server);
    const before = ADMISSION.PER_KEY;
    ADMISSION.PER_KEY = 1;
    try {
      // Twenty pairs, each sent in the same moment: a call at /mcp (valid, in progress) and the same key at a lane's address (not valid there).
      const crossed: number[] = [];
      for (let i = 0; i < 20; i++) {
        const [, c] = await Promise.all([raw(port, `127.0.0.1:${port}`, token, '/mcp', 10 + i), raw(port, `127.0.0.1:${port}`, token, '/mcp/lane/work', 100 + i)]);
        crossed.push(c);
      }
      expect(crossed.filter(c => c !== 401), `statuses: ${crossed.join(',')}`).toEqual([]);
      const lines = readAccess(root, 2000).filter(l => l.surface === 'mcp-http' && l.outcome === 'denied');
      expect(lines.some(l => /busy/.test(String(l.detail ?? ''))), JSON.stringify(lines.slice(-3))).toBe(false);
      expect(lines.some(l => /used at \/mcp\/lane\/work/.test(String(l.detail ?? '')))).toBe(true);
    } finally { ADMISSION.PER_KEY = before; }
  }, 60_000);
});
