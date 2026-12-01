// A damaged key-settings file on this Mac (green audit A5-1, 2026-11-28). Bad JSON, the wrong type, an unreadable file or a folder read
// as "no time limit, no close on sleep", the two protections the person set, and turning close-on-sleep on wrote a fresh file over an
// unreadable one, erasing the panic code, the time limit and the Touch ID records. Now a damaged file means the strictest behaviour
// (close on sleep, the shortest time) and nothing is written over it. Made-up vault, loopback, port 0.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault, lock, vaultStatus } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { custodyFile, readCustody, saveCustody, LEASE_CHOICES } from '../src/secure/custody.js';

const PASS = 'made up passphrase for a custody test, long enough';
const made: string[] = [];
const servers: http.Server[] = [];
const env0 = { tick: process.env.SHRUGBIT_LEASE_TICK_MS, gap: process.env.SHRUGBIT_SLEEP_GAP_MS };
beforeAll(() => { process.env.SHRUGBIT_LEASE_TICK_MS = '40'; process.env.SHRUGBIT_SLEEP_GAP_MS = '1'; });
afterAll(() => {
  for (const s of servers) s.close();
  for (const d of made) { try { fs.chmodSync(custodyFile(path.join(d, 'vault')), 0o600); } catch { /* not a file */ } fs.rmSync(d, { recursive: true, force: true }); }
  if (env0.tick === undefined) delete process.env.SHRUGBIT_LEASE_TICK_MS; else process.env.SHRUGBIT_LEASE_TICK_MS = env0.tick;
  if (env0.gap === undefined) delete process.env.SHRUGBIT_SLEEP_GAP_MS; else process.env.SHRUGBIT_SLEEP_GAP_MS = env0.gap;
});
const freePort = () => new Promise<number>(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => r(p)); }); });
function req(port: number, method: string, p: string, body?: unknown): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const b = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}` };
    if (b) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(b)); }
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); });
    r.on('error', reject); if (b) r.write(b); r.end();
  });
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const STORED = { v: 1, leaseHours: 1, panic: 'a'.repeat(64), salt: 'madeupsalt', passkeys: [], closeOnSleep: true, enclaves: [{ id: 'e1', blob: 'b', peer: 'p', guard: 'fingerprint', created: '2026-11-01T00:00:00Z' }] };
const shaOf = (f: string) => { const st = fs.statSync(f); return st.isDirectory() ? `dir:${fs.readdirSync(f).join(',')}` : createHash('sha256').update(fs.readFileSync(f)).digest('hex'); };
const SHORTEST = Math.min(...LEASE_CHOICES.filter((x): x is number => x !== null));

async function cell(damage: (f: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-a5-1-')); made.push(dir);
  const root = path.join(dir, 'vault');
  addItem({ kind: 'note', text: 'Made-up note: the garden gate sticks in winter.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS }); lock(root);
  const f = custodyFile(root);
  fs.writeFileSync(f, JSON.stringify(STORED));
  damage(f);
  const port = await freePort();
  const s = createUiServer({ port, mcpPort: await freePort(), root });
  servers.push(s);
  await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
  return { root, f, port, s };
}

const DAMAGES: Array<[string, (f: string) => void]> = [
  ['bad JSON', f => fs.writeFileSync(f, '{"v":1,"leaseHours":1,')],
  ['the wrong type', f => fs.writeFileSync(f, '[]')],
  ['unreadable (chmod 000)', f => fs.chmodSync(f, 0o000)],
  ['a folder', f => { fs.rmSync(f); fs.mkdirSync(f); }],
];

describe('a damaged key-settings file means the strictest behaviour and is never written over (A5-1)', () => {
  it('control: an intact file is read as written', async () => {
    const c = await cell(() => {});
    const r = readCustody(c.root, false);
    expect(r.leaseHours).toBe(1); expect(r.closeOnSleep).toBe(true); expect(r.enclaves?.length).toBe(1); expect(r.panic).toBe(STORED.panic); expect(r.damaged).toBeUndefined();
    c.s.close();
  });
  it('control: no file at all is a fresh start that can be saved', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-a5-1-')); made.push(dir);
    const root = path.join(dir, 'vault');
    const r = readCustody(root, false);
    expect(r.damaged).toBeUndefined();
    expect(() => saveCustody(root, { ...r, closeOnSleep: true })).not.toThrow();
  });
  for (const [name, damage] of DAMAGES) {
    it(`${name}: reads as close on sleep and the shortest time, closes after a sleep, and the close-on-sleep click leaves the file untouched`, async () => {
      const c = await cell(damage);
      const r = readCustody(c.root, false);
      expect(r.closeOnSleep).toBe(true);
      expect(r.leaseHours).toBe(SHORTEST);
      expect(r.damaged).toBe(true);
      expect(readCustody(c.root, true).leaseHours).toBe(SHORTEST); // on a server too: never the 24 h default
      expect(() => saveCustody(c.root, { ...r, closeOnSleep: true })).toThrow(/cannot be read/);
      const u = await req(c.port, 'POST', '/api/vault/unlock', { secret: PASS });
      expect(u.status, u.text).toBe(200);
      let open = true;
      for (let i = 0; i < 25 && open; i++) { await wait(40); open = vaultStatus(c.root).unlocked; }
      expect(open).toBe(false); // closed within a few ticks of a sleep
      c.s.close();
      // The click, on a server whose sleep check runs at its usual pace, so the vault is open when the person clicks.
      delete process.env.SHRUGBIT_LEASE_TICK_MS; delete process.env.SHRUGBIT_SLEEP_GAP_MS;
      const port2 = await freePort();
      const s2 = createUiServer({ port: port2, mcpPort: await freePort(), root: c.root });
      servers.push(s2);
      await new Promise<void>(r => s2.listen(port2, '127.0.0.1', () => r()));
      process.env.SHRUGBIT_LEASE_TICK_MS = '40'; process.env.SHRUGBIT_SLEEP_GAP_MS = '1';
      expect((await req(port2, 'POST', '/api/vault/unlock', { secret: PASS })).status).toBe(200);
      expect(vaultStatus(c.root).unlocked).toBe(true);
      const isDir = fs.statSync(c.f).isDirectory();
      const mode = fs.statSync(c.f).mode & 0o777;
      if (!isDir) fs.chmodSync(c.f, 0o600);
      const before = shaOf(c.f);
      if (!isDir) fs.chmodSync(c.f, mode);
      const k = await req(port2, 'POST', '/api/custody/close-on-sleep', { on: true });
      expect(k.status, k.text).toBe(503);
      expect(k.text).toMatch(/cannot read its key settings/);
      expect(fs.statSync(c.f).isDirectory()).toBe(isDir);
      if (!isDir) fs.chmodSync(c.f, 0o600);
      expect(shaOf(c.f)).toBe(before); // SHA-256 of the damaged file unchanged
      s2.close();
    }, 20_000);
  }
});
