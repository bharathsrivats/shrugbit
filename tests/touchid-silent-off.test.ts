// Turning Touch ID on turns silent opening off too, unless the person keeps it (2026-11-06, from the facts check of
// 19940a3). With the data key also in the Keychain, any Shrugbit process opened the vault while the person was logged in, with
// no finger: the fingerprint protected less than the page said. The Keychain here is a stand-in held in this test's memory,
// so nothing is written to, read from or removed from the real Keychain of the Mac running the suite.
import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';

const fakeKeychain = vi.hoisted(() => new Map<string, string>());
vi.mock('../src/secure/keychain.js', async importOriginal => {
  const real = await importOriginal<typeof import('../src/secure/keychain.js')>();
  const key = (account: string, service = real.KEYCHAIN_SERVICE) => `${service}\u0000${account}`;
  return {
    ...real,
    keychainAvailable: () => true,
    keychainGet: (account: string, service?: string) => fakeKeychain.get(key(account, service)) ?? null,
    keychainSet: (account: string, secret: string, service?: string) => { fakeKeychain.set(key(account, service), secret); },
    keychainDelete: (account: string, service?: string) => fakeKeychain.delete(key(account, service)),
  };
});

const { addItem } = await import('../src/context/vault.js');
const { encryptVault, lock, unlock, vaultStatus } = await import('../src/secure/vault-fs.js');
const { createUiServer } = await import('../src/server.js');

const PASS = 'touch id and silent opening, test passphrase';
const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const tmp = (name: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-${name}-`)); made.push(d); return d; };
// Each case starts with an empty stand-in Keychain: with one shared, a case that keeps silent opening left its entry for the next
// (found by the shuffled-order gate, round 36, 2026-11-06).
beforeEach(() => { fakeKeychain.clear(); });

/** The chip, in software: real keys, and a finger that always answers (as in tests/touchid.test.ts). */
function fakeChip(): string {
  const dir = tmp('chip');
  const helper = path.join(dir, 'chip.cjs');
  fs.writeFileSync(helper, `#!/usr/bin/env node
const { createECDH } = require('node:crypto');
const cmd = process.argv[2];
if (cmd === 'status') { console.log(JSON.stringify({ enclave: true, fingerprint: true })); process.exit(0); }
if (cmd === 'enroll') { const e = createECDH('prime256v1'); e.generateKeys(); console.log(JSON.stringify({ blob: e.getPrivateKey('base64'), publicKey: e.getPublicKey('base64'), guard: 'fingerprint' })); process.exit(0); }
if (cmd === 'derive') { let s = ''; process.stdin.on('data', d => { s += d; }); process.stdin.on('end', () => {
  const { blob, peer } = JSON.parse(s); const e = createECDH('prime256v1'); e.setPrivateKey(Buffer.from(blob, 'base64'));
  console.log(JSON.stringify({ secret: e.computeSecret(Buffer.from(peer, 'base64')).toString('base64') })); process.exit(0); }); }
else if (cmd !== 'status' && cmd !== 'enroll') process.exit(2);
`, { mode: 0o755 });
  return helper;
}

type Res = { status: number; text: string };
function req(port: number, method: string, p: string, body?: unknown): Promise<Res> {
  return new Promise((resolve, reject) => {
    const raw = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = { Host: `localhost:${port}`, Origin: `http://localhost:${port}` };
    if (raw) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(raw)); }
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); });
    r.on('error', reject);
    if (raw) r.write(raw);
    r.end();
  });
}

async function setUp(silent: boolean): Promise<{ root: string; port: number }> {
  const root = path.join(tmp('tid-silent'), 'vault');
  addItem({ kind: 'note', text: 'Ordinary note about the greenhouse.', share: 'personal' }, root);
  encryptVault(root, { keychain: silent, passphrase: PASS });
  const port = await freePort();
  const s = createUiServer({ port, mcpPort: port + 1, root });
  servers.push(s);
  await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
  return { root, port };
}
async function withChip<T>(fn: () => Promise<T>): Promise<T> {
  process.env.SHRUGBIT_TOUCHID_HELPER = fakeChip();
  try { return await fn(); } finally { delete process.env.SHRUGBIT_TOUCHID_HELPER; }
}

describe('turning Touch ID on while the vault also opens silently', () => {
  it('by default, silent opening goes: the Keychain copy is removed and the vault opens only with a finger or the passphrase', () => withChip(async () => {
    const { root, port } = await setUp(true);
    expect(vaultStatus(root).methods).toContain('keychain');
    expect(fakeKeychain.size).toBeGreaterThan(0);
    const page = (await req(port, 'GET', '/vault')).text;
    expect(page).toMatch(/id="touchid-silent-off" checked/);
    const r = await req(port, 'POST', '/api/touchid/add', { secret: PASS });
    expect(r.status, r.text).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ ok: true, silentOff: true, silentStillOn: false });
    expect(vaultStatus(root).methods).toContain('touchid');
    expect(vaultStatus(root).methods).not.toContain('keychain');
    expect(fakeKeychain.size).toBe(0);
    // The passphrase still opens it.
    lock(root);
    expect(unlock(root, PASS)).toBe(true);
  }), 60_000);

  it('the person can keep silent opening by unticking the box: it stays, and the answer says it is still on', () => withChip(async () => {
    const { root, port } = await setUp(true);
    const r = await req(port, 'POST', '/api/touchid/add', { secret: PASS, keepSilent: true });
    expect(r.status, r.text).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ ok: true, silentOff: false, silentStillOn: true });
    expect(vaultStatus(root).methods).toEqual(expect.arrayContaining(['touchid', 'keychain']));
    expect(fakeKeychain.size).toBeGreaterThan(0);
  }), 60_000);

  it('a vault that never opened silently: no box, and Touch ID turns on as before', () => withChip(async () => {
    const { root, port } = await setUp(false);
    expect((await req(port, 'GET', '/vault')).text).not.toContain('id="touchid-silent-off"');
    const r = await req(port, 'POST', '/api/touchid/add', { secret: PASS });
    expect(r.status, r.text).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ ok: true, silentOff: false, silentStillOn: false });
    expect(vaultStatus(root).methods).toContain('touchid');
  }), 60_000);
});
