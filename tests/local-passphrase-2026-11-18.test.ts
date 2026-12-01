// A passphrase for a vault on this Mac: typed twice, and never a common one (2026-11-18, control 216, defects D2 and D9 of the
// naive-user test). Before, a local vault took "password", "12345678" and "qwertyui" (only "8 characters" was checked, and
// only a hosted server ran the stronger rule) and asked once, so a typing slip locked the person out; and the Vault page spoke
// of the Keychain on a vault that never used it.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { encryptVault, unlockForChanges, vaultStatus } from '../src/secure/vault-fs.js';
import { newPassphraseProblem } from '../src/secure/passphrase.js';
import { createUiServer } from '../src/server.js';
import { renderVault } from '../src/ui/vault.js';
import { runPage } from './helpers/page-vm.js';

const STRONG = 'lantern pickle orbit meadow';
const WEAK = ['password', '12345678', 'qwertyui', 'password1234', 'abcdefghijkl', 'aaaaaaaaaaaaaaaa', 'short'];
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const cleanup: Array<() => void> = [];
afterAll(() => { for (const c of cleanup) c(); });

async function start(encrypted: string | null) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-localpass-'));
  addItem({ kind: 'note', text: 'An ordinary note about the garden.', share: 'personal' }, root);
  if (encrypted) encryptVault(root, { keychain: false, passphrase: encrypted });
  const port = await freePort();
  const server: http.Server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  cleanup.push(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const origin = `http://localhost:${port}`;
  const post = async (route: string, body: unknown) => {
    const r = await fetch(`${origin}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> };
  };
  if (encrypted) expect((await post('/api/vault/unlock', { secret: encrypted })).status).toBe(200);
  return { root, post };
}

describe('turning encryption on, on this Mac', () => {
  it('refuses common and trivial passphrases with a plain reason, and the vault stays plain', async () => {
    const { root, post } = await start(null);
    for (const w of WEAK) {
      const r = await post('/api/vault/encrypt', { keychain: false, passphrase: w, again: w });
      expect(r.status, w).toBe(400);
      expect(String(r.body.error), w).toMatch(/passphrase/i);
      expect(String(r.body.error), w).toMatch(/Nothing changed/);
      expect(vaultStatus(root).encrypted, w).toBe(false);
    }
    const r = await post('/api/vault/encrypt', { keychain: false, passphrase: 'password1234', again: 'password1234' });
    expect(String(r.body.error)).toMatch(/four|unrelated words/i);
  });
  it('asks twice: a mismatch, or no second copy at all, is refused', async () => {
    const { root, post } = await start(null);
    expect((await post('/api/vault/encrypt', { keychain: false, passphrase: STRONG, again: STRONG + 'x' })).status).toBe(400);
    expect((await post('/api/vault/encrypt', { keychain: false, passphrase: STRONG })).status).toBe(400);
    expect((await post('/api/vault/encrypt', { keychain: false, passphrase: STRONG, again: '' })).status).toBe(400);
    expect(vaultStatus(root).encrypted).toBe(false);
  });
  it('accepts a strong passphrase typed twice, and it opens the vault', async () => {
    const { root, post } = await start(null);
    const r = await post('/api/vault/encrypt', { keychain: false, passphrase: STRONG, again: STRONG });
    expect(r.status).toBe(200);
    expect(vaultStatus(root).encrypted).toBe(true);
    expect(unlockForChanges(root, STRONG)).toBe(true);
  });
});

describe('changing the passphrase, on this Mac', () => {
  it('refuses a weak one and a mismatch, and the old passphrase still opens it', async () => {
    const { root, post } = await start(STRONG);
    for (const w of ['password', '12345678', 'qwertyui']) expect((await post('/api/vault/passphrase', { passphrase: w, again: w, current: STRONG })).status, w).toBe(400);
    expect((await post('/api/vault/passphrase', { passphrase: 'cedar harbor violin teapot', again: 'cedar harbor violin teapo', current: STRONG })).status).toBe(400);
    expect((await post('/api/vault/passphrase', { passphrase: 'cedar harbor violin teapot', current: STRONG })).status).toBe(400);
    expect(unlockForChanges(root, STRONG)).toBe(true);
    expect(unlockForChanges(root, 'cedar harbor violin teapot')).toBe(false);
    expect((await post('/api/vault/passphrase', { passphrase: 'cedar harbor violin teapot', again: 'cedar harbor violin teapot', current: STRONG })).status).toBe(200);
    expect(unlockForChanges(root, 'cedar harbor violin teapot')).toBe(true);
  });
});

describe('the shared rule', () => {
  it('says what is wrong in plain words', () => {
    expect(newPassphraseProblem(STRONG, STRONG)).toBeNull();
    expect(newPassphraseProblem(STRONG, 'other')).toMatch(/not the same/);
    expect(newPassphraseProblem('password', 'password')).toMatch(/at least 12 characters/);
    expect(newPassphraseProblem('password1234', 'password1234')).toMatch(/common password/);
    expect(newPassphraseProblem(undefined, undefined)).toMatch(/Type a passphrase/);
  });
});

describe('the pages', () => {
  const plain = { status: { encrypted: false, unlocked: true, methods: [], state: 'plain' } as never, keychainAvailable: true, notes: 2, busy: false };
  const api = (path_: string) => (p: string) => (p === path_ ? { recoveryKey: 'SHRUGBIT-X', files: 1, databases: 1 } : {});
  it('the encryption form has a second box and refuses a mismatch before anything is sent', async () => {
    const html = renderVault(plain, 'n');
    expect(html).toContain('id="pass2"');
    const p = runPage(html, { path: '/vault', api: api('/api/vault/encrypt') });
    p.el('kc').checked = false; p.el('pass').value = STRONG; p.el('pass2').value = STRONG + 'x';
    await expect(p.handlers.encrypt(p.el('encrypt'))).rejects.toThrow(/not the same/);
    expect(p.calls.find(c => c.path === '/api/vault/encrypt')).toBeUndefined();
    p.el('pass2').value = STRONG;
    await p.handlers.encrypt(p.el('encrypt'));
    expect(p.calls.find(c => c.path === '/api/vault/encrypt')!.body).toMatchObject({ passphrase: STRONG, again: STRONG });
  });
  it('the change-passphrase form has a second box and refuses a mismatch before anything is sent', async () => {
    const enc = { status: { encrypted: true, unlocked: true, methods: ['passphrase', 'recovery'], state: 'encrypted' } as never, keychainAvailable: true, notes: 2, busy: false };
    const html = renderVault(enc, 'n');
    expect(html).toContain('id="newpass2"');
    const p = runPage(html, { path: '/vault', api: api('/api/vault/passphrase') });
    p.el('newpass').value = STRONG; p.el('newpass2').value = 'nope';
    await expect(p.handlers.passphrase()).rejects.toThrow(/not the same/);
    expect(p.calls.find(c => c.path === '/api/vault/passphrase')).toBeUndefined();
  });
  it('the Keychain box says what ticking it means', () => {
    const html = renderVault(plain, 'n');
    expect(html).toContain('Anyone who can use this Mac while you are signed in can then open the vault without the passphrase.');
    expect(html).toContain('<input type="checkbox" id="kc" checked>');
  });
  it('a vault that uses only a passphrase never talks about the Keychain; one that uses it does', () => {
    const onlyPass = renderVault({ status: { encrypted: true, unlocked: true, methods: ['passphrase', 'recovery'], state: 'encrypted' } as never, keychainAvailable: true, notes: 2, busy: false }, 'n');
    // What the person reads: the page without its script and style.
    expect(onlyPass.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '')).not.toMatch(/Keychain/);
    const withKc = renderVault({ status: { encrypted: true, unlocked: true, methods: ['keychain', 'passphrase', 'recovery'], state: 'encrypted' } as never, keychainAvailable: true, notes: 2, busy: false }, 'n');
    expect(withKc).toContain("if this Mac's Keychain is lost");
    expect(withKc).toContain('removes the key from the Keychain');
  });
});
