// Shared pieces for the audit-fix tests of 2026-11-19 (chest and server tier). Not a test file. Made-up vaults in temporary folders, servers on
// ports the system hands out, passphrases only (no Keychain), a stand-in for the Touch ID chip, no network.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { addItem } from '../../src/context/vault.js';
import { encryptVault, lock } from '../../src/secure/vault-fs.js';
import { createUiServer } from '../../src/server.js';

// A test that closes the vault must not end the test process.
delete process.env.SHRUGBIT_HARD_LOCK;

export const HOST = 'vault.example.test';
export const ORIGIN = `https://${HOST}`;
export const PASS = 'lantern pebble orbit meadow harbour';
export const CODE = 'K7QM3XRPW9TDHV4C';
export const SHOWN = 'k7qm-3xrp-w9td-hv4c';
export const CODE_HASH = createHash('sha256').update(CODE).digest('hex');

const made: string[] = [];
const servers: http.Server[] = [];
export function cleanup(): void {
  for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* already closed */ } }
  servers.length = 0;
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
  made.length = 0;
}
export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
export const tempDir = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `audit-fix-${tag}-`)); made.push(d); return d; };
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

export interface Res { status: number; headers: http.IncomingHttpHeaders; text: string; json: () => any }
export interface ReqOpts { host?: string; origin?: string | null; cookie?: string; body?: unknown; headers?: Record<string, string> }
/** A request as the HTTPS proxy forwards it (hosted), or as a browser tab on this computer sends it (host given as localhost). */
export function req(port: number, method: string, p: string, o: ReqOpts = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const body = o.body === undefined ? undefined : JSON.stringify(o.body);
    const headers: Record<string, string> = { Host: o.host ?? HOST, 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '198.51.100.7' };
    if (o.origin !== null) headers.Origin = o.origin ?? ORIGIN;
    if (o.cookie) headers.Cookie = o.cookie;
    Object.assign(headers, o.headers ?? {});
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(body)); }
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', c => { t += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t, json: () => JSON.parse(t) }));
    });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

export async function listen(root: string, opts: { publicUrl?: string; setupCodeSha256?: string; localAuth?: boolean } = {}): Promise<number> {
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false, publicUrl: opts.publicUrl, setupCodeSha256: opts.setupCodeSha256, localAuth: opts.localAuth });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  return port;
}

/** An encrypted vault with one note. `onOpen` runs while it is open; then it is locked (a hosted vault starts locked). */
export function sealedVault(tag: string, onOpen?: (root: string) => void): string {
  const root = path.join(tempDir(tag), 'vault');
  addItem({ kind: 'note', text: 'Tea on Friday at four.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  onOpen?.(root);
  return root;
}
export async function hosted(tag: string, onOpen?: (root: string) => void): Promise<{ root: string; port: number }> {
  const root = sealedVault(tag, onOpen);
  lock(root);
  return { root, port: await listen(root, { publicUrl: ORIGIN }) };
}
export async function signIn(port: number, secret = PASS): Promise<{ status: number; cookie: string }> {
  const r = await req(port, 'POST', '/login', { body: { secret } });
  return { status: r.status, cookie: (r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]).find(c => c.startsWith('shrugbit_session=')) ?? '' };
}

/** A stand-in for the Secure Enclave helper: `derive` answers yes (a 32-byte secret) or no (exit 2), by the word in <dir>/finger. */
export function chip(): { helper: string; finger: (a: 'yes' | 'no') => void } {
  const dir = tempDir('chip');
  const helper = path.join(dir, 'chip.sh');
  const secret = Buffer.alloc(32, 7).toString('base64');
  fs.writeFileSync(helper, `#!/bin/sh\ncat >/dev/null\nif [ "$1" != "derive" ]; then exit 2; fi\na=$(cat "${dir}/finger")\nif [ "$a" = "no" ]; then exit 2; fi\nprintf '{"secret":"%s"}' "${secret}"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'finger'), 'yes');
  return { helper, finger: a => fs.writeFileSync(path.join(dir, 'finger'), a) };
}
