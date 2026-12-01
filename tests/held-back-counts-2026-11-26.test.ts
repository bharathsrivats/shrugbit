// UX walk F3 (2026-11-26): Start's seal said "2 things were held back today" while the status line on the same page said "1 held back".
// They counted from different sources: the line counted every refusal in the access log (missing Guard's held sends, kept in the
// holds list, and calling a Guard stop "held back"); the seal added the held sends but ignored Guard's other refusals. Now one rule:
// stopped = Guard's stops of a password or an Iron Chest item (and the Iron Chest's own blocks); held back = every other refusal today,
// Guard's included, with a held send counted once (from the holds list, not again from Guard's "held: N new destination" line).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const roots: string[] = [];
const servers: http.Server[] = [];
afterAll(async () => { for (const s of servers) { (s as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => s.close(() => r())); } for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const freePort = () => new Promise<number>((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const get = (port: number, p: string) => new Promise<string>((res, rej) => { http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}` } }, r => { let t = ''; r.setEncoding('utf8'); r.on('data', c => { t += c; }); r.on('end', () => res(t)); }).on('error', rej); });

describe('the status line and the seal count held back and stopped the same way', () => {
  it('one of each kind: an app refused, Guard not allowed in the app, Guard asked in the app, a held send (logged and listed), a Guard stop', async () => {
    const { createUiServer } = await import('../src/server.js');
    const { appendAccess } = await import('../src/connect/ledger.js');
    const { createGrant } = await import('../src/connect/grants.js');
    const { recordHold } = await import('../src/guard/destinations.js');
    const { addItem } = await import('../src/context/vault.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-held-')); roots.push(root);
    addItem({ kind: 'note', text: 'An ordinary line.', share: 'personal' }, root);
    const { grant } = createGrant({ vendor: 'Counter app', kinds: ['note'], shares: ['personal'] }, root);
    const guard = (detail: string) => appendAccess({ grantId: null, vendor: 'Guard: Mail', surface: 'guard', action: 'tools/call send_email', ids: [], bytes: 0, outcome: 'denied', detail }, root);
    appendAccess({ grantId: grant.id, vendor: grant.vendor, surface: 'mcp-http', action: 'search', ids: [], bytes: 10, outcome: 'ok' }, root);
    appendAccess({ grantId: grant.id, vendor: grant.vendor, surface: 'mcp-http', action: 'search', ids: [], bytes: 0, outcome: 'denied' }, root);
    guard('not allowed in the app: the person said no');
    guard('asked the person in the app about 1 new address');
    recordHold(root, { at: new Date().toISOString(), server: 'Mail', tool: 'send_email', destinations: ['drop@evil.example'] });
    guard('held: 1 new destination');
    guard('would send a password, key, card or ID number');
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root }); servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const home = await get(port, '/');
    const status = /<div class="status">[\s\S]*?<\/div>/.exec(home)?.[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') ?? '';
    expect(status).toContain('4 held back, 1 stopped at the gate');
    expect(home).toContain('Today: 1 read by your apps, 4 items held back, 1 secret stopped at the gate.');
  }, 60_000);
});

describe('on the practice vault, the two numbers on the Start page agree', () => {
  it('the status line\'s "held back" is the seal\'s', async () => {
    const { openPractice } = await import('./helpers/ui-pages.js');
    const p = await openPractice();
    try {
      const home = (await p.get('/')).text;
      const line = /(\d+) held back/.exec(/<div class="status">[\s\S]*?<\/div>/.exec(home)?.[0] ?? '')?.[1];
      const seal = /(\d+|One) things? (?:were|was) held back today/.exec(home)?.[1];
      expect(line).toBeTruthy();
      expect(seal).toBeTruthy();
      expect(seal === 'One' ? '1' : seal).toBe(line);
    } finally { await p.close(); }
  }, 120_000);
});
