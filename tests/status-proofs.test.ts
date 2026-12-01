// The line at the top of every page counts proofs as things that left (2026-10-10, found walking the demo in a browser: it
// said "Nothing has left this device today" right after a shop received a proof). Each proof is a yes and a private name, to
// the shop or app that asked. A wallet that cannot be read makes no claim rather than a false "nothing". Each case has its own
// vault and server, so the cases hold in any order (the shuffled-order gate checks that).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { createRequest, newAppKey } from '../src/verify/protocol.js';
import { decide, getDemoCredentials, submitRequest } from '../src/verify/holder.js';

async function serve() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-status-proofs-'));
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  getDemoCredentials(root, { balance: 5200 }, 4, new Date(Date.now() - 3 * 86_400_000));
  const status = () => new Promise<string>((res, rej) => {
    http.get({ host: '127.0.0.1', port, path: '/me', headers: { Host: `127.0.0.1:${port}`, Accept: 'text/html' } }, r => {
      let b = '';
      r.on('data', d => { b += d; });
      r.on('end', () => { const m = /<div class="status">([\s\S]*?)<\/div>/.exec(b); res(m ? m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : ''); });
    }).on('error', rej);
  });
  const prove = (when: Date, shop: string) => {
    const key = newAppKey();
    const req = createRequest({ rpId: `https://${shop.toLowerCase().replace(/\W+/g, '-')}.example`, rpName: shop, secretKeyHex: key.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min: 100 }], purpose: 'Check', now: when });
    return decide(root, submitRequest(root, req, 'web', undefined, when).id, 'allow', when);
  };
  return { root, status, prove, close: () => server.close() };
}

describe('the line at the top of every page and proofs', () => {
  it('a proof given yesterday is not today\'s', async () => {
    const s = await serve();
    try {
      expect(s.prove(new Date(Date.now() - 2 * 86_400_000), 'Old Shop').status).toBe('allowed');
      expect(await s.status()).toContain('Nothing has left this device today.');
    } finally { s.close(); }
  });
  it('a proof given today is named, with whom it went to', async () => {
    const s = await serve();
    try {
      expect(s.prove(new Date(), 'Maple & Pine').status).toBe('allowed');
      const line = await s.status();
      expect(line).not.toContain('Nothing has left');
      expect(line).toContain('Today: 1 proof to Maple &amp; Pine');
    } finally { s.close(); }
  });
  it('a wallet that cannot be read: no claim at all', async () => {
    const s = await serve();
    try {
      fs.writeFileSync(path.join(s.root, 'verify', 'wallet.json'), '{"v":1,');
      expect(await s.status()).toBe('');
    } finally { s.close(); }
  });
});
