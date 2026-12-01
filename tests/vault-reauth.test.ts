// Changing how the vault opens takes what opens it today (2026-10-20), from an independent red-team: a browser that was
// already let in, or a program holding its cookie, could set a new passphrase, make a new recovery key (the old one stops
// working) and turn encryption off with only the words "turn off". Now each needs the current passphrase or recovery key.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { encryptVault, unlockForChanges, vaultStatus } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';

const PASS = 'reauth test passphrase';
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const cleanup: Array<() => void> = [];
afterAll(() => { for (const c of cleanup) c(); });

/** Each case gets its own encrypted vault and server, unlocked with the passphrase as on the Vault page. */
async function start() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-reauth-'));
  addItem({ kind: 'note', text: 'Ordinary note about the garden.', share: 'personal' }, root);
  const recovery = encryptVault(root, { keychain: false, passphrase: PASS }).recoveryKey;
  const port = await freePort();
  const server: http.Server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  cleanup.push(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const origin = `http://localhost:${port}`;
  const post = async (route: string, body: unknown) => {
    const r = await fetch(`${origin}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  };
  expect((await post('/api/vault/unlock', { secret: PASS })).status).toBe(200);
  return { root, recovery, post };
}

describe('changing how the vault opens', () => {
  it('without the current passphrase or recovery key, nothing changes', async () => {
    const { root, recovery, post } = await start();
    const meta = fs.readFileSync(path.join(root, 'vault.json'), 'utf8');
    for (const current of [undefined, '', 'a wrong guess entirely', 42]) {
      expect((await post('/api/vault/passphrase', { passphrase: 'attacker chosen phrase', current })).status, String(current)).toBe(401);
      const rk = await post('/api/vault/recovery', { current });
      expect(rk.status, String(current)).toBe(401);
      expect(rk.body.recoveryKey).toBeUndefined();
      expect((await post('/api/vault/decrypt', { confirm: 'turn off', current })).status, String(current)).toBe(401);
    }
    expect(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')).toBe(meta);
    expect(vaultStatus(root).encrypted).toBe(true);
    expect(unlockForChanges(root, PASS)).toBe(true);
    expect(unlockForChanges(root, recovery)).toBe(true);
  });
  it('with it, the person can change each one', async () => {
    const { root, recovery, post } = await start();
    expect((await post('/api/vault/passphrase', { passphrase: 'a new phrase of mine', again: 'a new phrase of mine', current: PASS })).status).toBe(200);
    expect(unlockForChanges(root, 'a new phrase of mine')).toBe(true);
    const rk = await post('/api/vault/recovery', { current: recovery });
    expect(rk.status).toBe(200);
    expect(String(rk.body.recoveryKey)).toMatch(/^SHRUGBIT-/);
    expect((await post('/api/vault/decrypt', { confirm: 'turn off', current: 'a new phrase of mine' })).status).toBe(200);
    expect(vaultStatus(root).encrypted).toBe(false);
  });
});
