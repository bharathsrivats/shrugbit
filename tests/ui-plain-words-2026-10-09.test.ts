// Words and times on the ledger, from walking the demo (2026-10-09). The ledger showed UTC as if it were the viewer's time
// (14:17 on a Mac where it was 07:17), "1 yes-or-no answers" and "1 new bits", and said every waiting sentence would be
// "sorted on the next sweep" though most waited for the person's OK. Times are now written in UTC with a label and shown
// in the viewer's own time by the page; the server's page stays the same in every time zone.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { appendChained } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { createUiServer } from '../src/server.js';
import { appendAccess } from '../src/connect/ledger.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-plain-words-'));
fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n'); // the demo runs in a practice vault (2026-10-11)
let server: http.Server;
let origin = '';
beforeAll(async () => {
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  origin = `http://127.0.0.1:${port}`;
  addItem({ kind: 'note', title: 'Errands', text: 'Pick up the dry cleaning.', share: 'personal' }, root);
  appendChained(sentinelPaths(root).egress, 'proof', { rp: 'shop', vendor: 'Maple & Pine', statements: ['age >= 21'], bits: 1, requestHash: 'x', responseSha256: 'a'.repeat(64), priceCents: 0 }, new Date('2026-10-09T14:17:12Z'));
  appendAccess({ grantId: 'g_test', vendor: 'Test app', surface: 'mcp-http', action: 'search', ids: [], bytes: 10, outcome: 'ok' }, root);
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
const page = async (p: string) => (await fetch(`${origin}${p}`)).text();

describe('the ledger in plain words', () => {
  it('a time is marked as UTC and carries the exact moment for the page to show in local time', async () => {
    const html = await page('/ledger');
    expect(html).toContain('<time datetime="2026-10-09T14:17:12');
    expect(html).toContain('2026-10-09 14:17:12 UTC</time>');
    expect(html).toContain("document.querySelectorAll('time[datetime]')");
  });
  it('the demo page says waiting, not pending, when it first loads', async () => {
    const r = await fetch(`${origin}/api/demo/load`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' });
    expect(r.status).toBe(200);
    const html = await page('/demo');
    expect(html).toMatch(/\d+ waiting/);
    expect(html).not.toMatch(/\d+ pending/);
    // The memo's work lines may wait for an OK when the sorter is unsure: the step must not promise they are work.
    expect(html).not.toContain('while the rest is work');
  });
  it('the Ask page does not promise analyst notes it does not write by default', async () => {
    expect(await page('/ask')).not.toContain('writes an analyst note for each piece');
  });
  it('no column says UTC while showing the viewer\'s own time', async () => {
    expect(await page('/share')).not.toContain('When (UTC)');
  });
  it('one answer and one bit are singular; waiting says what it waits for', async () => {
    const html = await page('/ledger');
    expect(html).toContain('1 yes-or-no answer, no data');
    expect(html).toContain('1 new bit<');
    expect(html).toContain('<b>waiting</b>');
    expect(html).toContain('or sorted with doubt and waiting for your OK');
  });
});
