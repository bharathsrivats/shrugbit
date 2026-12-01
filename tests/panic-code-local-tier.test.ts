// A panic code can be made only where something accepts it (2026-11-18, persona test D5). On a Mac vault POST /api/custody/panic-new
// returned a code and stored its hash, while /panic does not exist on that tier: a person could believe they had a working panic
// code. Now the Mac tier refuses in plain words and stores nothing; the hosted tier is unchanged (tests/custody.test.ts).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { readCustody } from '../src/secure/custody.js';

const PASS = 'panic local tier passphrase, long enough';
const dirs: string[] = []; const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

describe('panic codes on this Mac', () => {
  it('the route refuses in plain words, makes no code and stores nothing', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-panic-local-')); dirs.push(d);
    const root = path.join(d, 'vault');
    addItem({ kind: 'note', text: 'A note.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: await freePort(), root, localAuth: true });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const body = JSON.stringify({ secret: PASS });
    const res = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/custody/panic-new', headers: { Cookie: `${localCookieName(port)}=${readLocalKey(root)}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } }, x => { let t = ''; x.setEncoding('utf8'); x.on('data', c => { t += c; }); x.on('end', () => resolve({ status: x.statusCode ?? 0, text: t })); });
      r.on('error', reject); r.write(body); r.end();
    });
    expect(res.status).toBe(400);
    expect(res.text).toContain('Panic codes work on a hosted server. On this Mac, use Lock everything.');
    expect(res.text).not.toMatch(/"code"/);
    expect(readCustody(root, true).panic ?? null).toBeNull();
  });
});
