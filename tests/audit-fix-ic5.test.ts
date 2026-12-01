// Audit 2026-11-19, IC-5: a chest file that does not match its record (an older copy put back, a newer one synced from another computer, one
// sealed by a different vault) refused everything, but apps were answered "Internal error" and the Chest page "internal error". A protection
// that cannot be read is refused in words (SECURITY.md control 187), as a missing chest already was. Made-up values in temporary vaults.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { encryptVault, writeText } from '../src/secure/vault-fs.js';
import { addChestItem, listChest, ChestUnavailable } from '../src/chest/chest.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { createUiServer } from '../src/server.js';

const PASS = 'a made-up passphrase for this test only';
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(); } });

function vault(tag: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `audit-fix-ic5-${tag}-`));
  addItem({ kind: 'note', text: 'Tea on Friday at four.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  addChestItem({ label: 'Social', kind: 'id', value: '532-71-9046' }, root);
  return root;
}
const chestFile = (root: string) => path.join(root, 'chest', 'chest.json');

async function askApp(root: string): Promise<string> {
  const g = createGrant({ vendor: 'Fix app', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).grant;
  const out = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 5000 } } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' });
  return JSON.stringify(out);
}
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
async function chestPage(root: string): Promise<{ status: number; text: string }> {
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/chest/list', headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json', 'Content-Length': '2' } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject); r.end('{}');
  });
}

const cases: Array<[string, (root: string) => void]> = [
  ['an older copy put back', root => { const older = fs.readFileSync(chestFile(root)); addChestItem({ label: 'Second', kind: 'password', value: 'Tangerine-Walrus-4417' }, root); fs.writeFileSync(chestFile(root), older); }],
  ['a newer chest synced from another computer', root => { writeText(chestFile(root), JSON.stringify({ v: 1, n: 9, items: [] })); }],
  ['a chest sealed by a different vault', root => { const other = vault('other'); fs.copyFileSync(chestFile(other), chestFile(root)); }],
];

describe('IC-5: a chest that does not match its record is refused in words', () => {
  it.each(cases)('%s', async (_what, damage) => {
    const root = vault('case');
    damage(root);
    expect(() => listChest(root)).toThrow(ChestUnavailable);
    const app = await askApp(root);
    expect(app).not.toMatch(/Internal error/i);
    expect(app).toMatch(/cannot check its protections right now, so it shares nothing/);
    expect(app).not.toContain('Friday at four');
    expect(app).not.toContain('9046');
    const page = await chestPage(root);
    expect(page.status).toBe(503);
    expect(page.text).toMatch(/nothing is shared/);
    expect(page.text).not.toContain('9046');
  }, 60_000);
});
