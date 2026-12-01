// Pages must render whatever is in the logs: every kind of entry, one that is malformed, and entries an earlier version wrote
// with simulated money (a price on a read, a coupon claim, a purchase): shown, but never as an amount (2026-10-27).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { appendChained } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pages-'));
let server: http.Server;
let base = '';

beforeAll(async () => {
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  base = `http://localhost:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => server.close());

describe('the Ledger page', () => {
  it('shows every kind of entry that left this computer, and survives one it cannot read', async () => {
    const egress = sentinelPaths(root).egress;
    fs.mkdirSync(path.dirname(egress), { recursive: true });
    appendChained(egress, 'egress', { grant: 'g_1', vendor: 'Claude Code', tool: 'ask', delivered: ['a'], tokens: { delivered: 12, withheld: {}, total: 12, sent: 18 }, sha256: 'ab'.repeat(32), priceCents: 0 });
    appendChained(egress, 'proof', { rp: 'shop', vendor: 'Shop', statements: ['over 21'], bits: 1, requestHash: 'x', responseSha256: 'cd'.repeat(32), priceCents: 25 });
    appendChained(egress, 'demand', { board: 'http://127.0.0.1:3472', what: 'joined board' });
    appendChained(egress, 'demand', { board: 'http://127.0.0.1:3472', what: 'demand signal', cell: 'couch|oakland|<=100|2026-W40', anonymitySet: 41 });
    appendChained(egress, 'demand', { board: 'http://127.0.0.1:3472', what: 'anonymous interest', seller: 'Oakland Furniture Co', revealed: 'budget covers $95', refused: 'this person already said they are interested' });
    appendChained(egress, 'demand', { board: 'http://127.0.0.1:3472', what: 'coupons collected', checked: 1, claims: 1, cents: 15 });
    appendChained(egress, 'demand', { board: 'http://127.0.0.1:3472', what: 'purchase', seller: 'Oakland Furniture Co', paidCents: 8485, coupons: 3 });
    appendChained(egress, 'from-a-future-version', { anything: true });
    appendChained(egress, 'egress', { vendor: 'broken, no token counts' });
    const r = await fetch(`${base}/ledger`);
    const text = await r.text();
    expect(r.status).toBe(200);
    for (const want of ['Claude Code', 'yes-or-no answer', 'joined board', 'couch, oakland, &lt;=100, as one of 41 people', 'refused: this person already said', 'claim fingerprints for 1 signal(s), through an earlier version', 'a purchase through an earlier version', 'from-a-future-version entry', 'this entry could not be shown', 'What left this computer']) {
      expect(text, want).toContain(want);
    }
    expect(text).not.toMatch(/\$0\.15|\$84\.85|\$0\.25|coupons came back|you paid/);
  });
});
