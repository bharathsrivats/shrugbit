// BC-4 (2026-11-29): an hourly count file that cannot be read for its permissions was called damaged. The Share page now says
// "damaged or cannot be read". Made-up data, loopback only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p3-rate-'));
const servers: http.Server[] = [];
afterAll(async () => {
  for (const s of servers.splice(0)) await new Promise<void>(r => { s.close(() => r()); s.closeAllConnections(); });
  resetRateLimits();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('BC-4: an unreadable hourly count', () => {
  it('the Share page says it cannot be read, not only that it is damaged', async () => {
    resetRateLimits();
    addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, root);
    const app = createGrant({ vendor: 'Locked app', kinds: ['note'], shares: ['personal'] }, root);
    const mcp = await startMcpHttp({ port: 0, root });
    const uiPort = await new Promise<number>(res => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
    const ui = createUiServer({ port: uiPort, mcpPort: mcp.port, root });
    await new Promise<void>(r => ui.listen(uiPort, '127.0.0.1', () => r()));
    servers.push(mcp.server, ui);
    await fetch(`http://127.0.0.1:${mcp.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${app.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }) });
    const file = path.join(root, 'guard', `rate-${createHash('sha256').update(app.grant.id).digest('hex').slice(0, 32)}.json`);
    expect(fs.existsSync(file)).toBe(true);
    fs.chmodSync(file, 0o000);
    try {
      const h = await (await fetch(`http://127.0.0.1:${uiPort}/share`)).text();
      expect(h).toContain('calls each hour is damaged or cannot be read');
    } finally { fs.chmodSync(file, 0o600); }
  }, 60_000);
});
