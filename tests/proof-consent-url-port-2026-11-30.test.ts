// A proof request hands back a link to the page where the person decides it. A first run with a real model (2026-11-30) found the
// link always said port 3456 while Shrugbit was serving on other ports. Graded through the real MCP HTTP door and the real
// handler: the link must carry the port the page is served on. Made-up data only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { createGrant } from '../src/connect/grants.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { getDemoCredentials } from '../src/verify/holder.js';
import { forgetRoot } from '../src/secure/vault-fs.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });

describe('the proof request link names the port the page is served on', () => {
  it('through the real door: a link built from the page address the server was started with', async () => {
    delete process.env.SHRUGBIT_UI_URL;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'consent-port-'));
    dirs.push(root);
    getDemoCredentials(root, { balance: 5273, region: 'US' }, 12);
    const made = createGrant({ vendor: 'Made-up agent', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root);
    const { server, port } = await startMcpHttp({ port: 0, root, uiUrl: 'http://127.0.0.1:5610' });
    try {
      resetRateLimits();
      const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${made.token}`, 'MCP-Protocol-Version': '2025-03-26' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_proof', arguments: { statements: [{ type: 'atLeast', attr: 'balance_usd', min: 1000 }], purpose: 'Made-up check' } } }),
      });
      const body = await res.json() as { result?: { structuredContent?: { consent_url?: string } } };
      const url = body.result?.structuredContent?.consent_url ?? '';
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:5610\/verify#/);
      expect(url).not.toContain('3456');
    } finally { await new Promise<void>(r => server.close(() => r())); }
  });

  it('with no address given the link keeps the standard page port (unchanged)', async () => {
    delete process.env.SHRUGBIT_UI_URL;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'consent-port-'));
    dirs.push(root);
    getDemoCredentials(root, { balance: 5273, region: 'US' }, 12);
    const made = createGrant({ vendor: 'Made-up agent', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root);
    resetRateLimits();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_proof', arguments: { statements: [{ type: 'atLeast', attr: 'balance_usd', min: 1000 }], purpose: 'Made-up check' } } }, { root, grant: made.grant, surface: 'mcp-stdio' }) as any;
    expect(r.result.structuredContent.consent_url).toMatch(/^http:\/\/127\.0\.0\.1:3456\/verify#/);
  });
});
