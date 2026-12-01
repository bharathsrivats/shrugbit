// Every page says when a question waits for the person (2026-10-10). A shop or an app asks on the Verify page; a person on
// any other page had no sign of it, and in the walkthrough an AI app's question sat unseen. The line at the top of every
// page now links to it. Making the count never creates a wallet, and a locked vault still renders its pages. Each case has
// its own vault and server, so the cases hold in any order (the shuffled-order gate checks that).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { createRequest, newAppKey } from '../src/verify/protocol.js';
import { decide, submitRequest } from '../src/verify/holder.js';

async function serve() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-status-waiting-'));
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const page = (p: string) => new Promise<string>((res, rej) => {
    http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}`, Accept: 'text/html' } }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => res(b)); }).on('error', rej);
  });
  return { root, page, close: () => server.close() };
}

describe('the line at the top of every page', () => {
  it('says nothing about questions when none wait, and makes no wallet to count them', async () => {
    const s = await serve();
    try {
      expect(await s.page('/me')).not.toContain('class="waiting"');
      expect(fs.existsSync(path.join(s.root, 'verify', 'wallet.json'))).toBe(false);
    } finally { s.close(); }
  });
  it('links to the questions waiting, on every page, until they are answered', async () => {
    const s = await serve();
    try {
      const key = newAppKey();
      const ask = (min: number) => submitRequest(s.root, createRequest({ rpId: 'https://shop.example', rpName: 'Example Shop', secretKeyHex: key.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min }], purpose: 'Financing' }), 'web');
      const a = ask(100);
      for (const p of ['/me', '/share', '/ledger']) expect(await s.page(p)).toContain('<a class="waiting" href="/verify">1 question waits for you</a>');
      ask(200);
      expect(await s.page('/me')).toContain('2 questions wait for you');
      decide(s.root, a.id, 'deny');
      expect(await s.page('/me')).toContain('1 question waits for you');
    } finally { s.close(); }
  });
});
