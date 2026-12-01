// The time limits Shrugbit's servers rely on against a client that sends slowly (2026-10-29). Node's own defaults (60 s for
// the headers, 300 s for a whole request) protect the app's pages and its MCP endpoint; the phone door, open to the
// internet, sets tighter ones. A server option, a framework change or a new Node default must not remove them unnoticed.
// (Not 30 s for everything: a 64 MB import over a slow link would be cut.)
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUiServer } from '../src/server.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { createPublicEntry } from '../src/phone/public-entry.js';
import { ConnectionWindow } from '../src/phone/window.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { Codes } from '../src/connect/oauth.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-timeouts-'));
afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(`${path.resolve(root)}.phone-devices.json`, { force: true }); });

const within = (s: { headersTimeout: number; requestTimeout: number }, headers: number, request: number) => {
  expect(s.headersTimeout).toBeGreaterThan(0);
  expect(s.headersTimeout).toBeLessThanOrEqual(headers);
  expect(s.requestTimeout).toBeGreaterThan(0);
  expect(s.requestTimeout).toBeLessThanOrEqual(request);
  expect(s.requestTimeout).toBeGreaterThanOrEqual(s.headersTimeout);
};

describe('a client that sends slowly is cut off', () => {
  it('the app\'s pages and its MCP endpoint: headers within 60 s, a whole request within 300 s', () => {
    within(createUiServer({ port: 4881, mcpPort: 4882, root }), 60_000, 300_000);
    within(createMcpHttpServer({ port: 0, root }), 60_000, 300_000);
  });
  it('the phone door, open to the internet: headers within 20 s, a whole request within 60 s', () => {
    const mcp = createMcpHttpServer({ port: 0, root, publicUrl: 'https://mac.example.ts.net' });
    const door = createPublicEntry({ root, publicUrl: 'https://mac.example.ts.net', window: new ConnectionWindow(() => Date.now()), mcp, limiter: new Sessions(), devices: new TrustedDevices(`${path.resolve(root)}.phone-devices.json`), codes: new Codes(), probe: () => null });
    within(door, 20_000, 60_000);
  });
});
