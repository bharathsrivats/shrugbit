// A folder Shrugbit cannot write, and pages that cannot read a protection (2026-11-06, failure runs). With the vault folder read-only the
// app answered 500 "internal error" or the system's own message with a path in it ("EACCES: permission denied, open '/Users/.../x.sbe.tmp-..'"),
// and with the Iron Chest file or the connections file damaged the pages answered raw JSON. Now each is one plain sentence a person can
// act on, with no path, and nothing is written.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault, forgetRoot, unlock } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';

const PASS = 'folder trouble, test passphrase';
const made: string[] = [];
const servers: http.Server[] = [];
const toRestore: string[] = [];
afterAll(() => { for (const f of toRestore) { try { fs.chmodSync(f, 0o700); } catch { /* gone */ } } for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

function req(port: number, method: string, p: string, body?: unknown, html = false): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const raw = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, ...(html ? { Accept: 'text/html', 'Sec-Fetch-Dest': 'document' } : {}) };
    if (raw) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(raw)); }
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); });
    r.on('error', reject);
    if (raw) r.write(raw);
    r.end();
  });
}
async function serve(encrypted: boolean) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-folder-')); made.push(root);
  addItem({ kind: 'note', text: 'The dentist is on Thursday at ten.', share: 'personal' }, root);
  if (encrypted) { encryptVault(root, { keychain: false, passphrase: PASS }); unlock(root, PASS); addChestItem({ label: 'Door code', kind: 'id', value: 'QX7741-CANARY-2290' }, root); }
  const port = await freePort();
  const s = createUiServer({ port, mcpPort: port + 1, root }); servers.push(s);
  await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
  return { root, port };
}

describe('a folder that cannot be written', () => {
  it('adding a note says so in one plain sentence, with no path, and writes nothing', async () => {
    const { root, port } = await serve(false);
    const ctx = path.join(root, 'context');
    toRestore.push(ctx);
    const before = fs.readdirSync(ctx).length;
    fs.chmodSync(ctx, 0o500);
    const r = await req(port, 'POST', '/api/me/add', { kind: 'note', text: 'A note that cannot be saved.', share: 'personal' });
    fs.chmodSync(ctx, 0o700);
    expect(r.status).toBe(507);
    expect(r.text).toMatch(/could not read or write its folder/);
    expect(r.text).not.toMatch(/EACCES|tmp-|\/var\/|\/Users\//);
    expect(fs.readdirSync(ctx).length).toBe(before);
  }, 60_000);
});

describe('a page that cannot read the Iron Chest', () => {
  it('shows a page that says why, not raw JSON', async () => {
    const { root, port } = await serve(true);
    forgetRoot(root); unlock(root, PASS);
    fs.rmSync(path.join(root, 'chest', 'chest.json'));
    const r = await req(port, 'GET', '/me', undefined, true);
    expect(r.status).toBe(503);
    expect(r.text).toMatch(/<html/i);
    expect(r.text).toMatch(/Iron Chest file is missing/);
    expect(r.text).not.toMatch(/^\s*\{"error"/);
  }, 60_000);
});
