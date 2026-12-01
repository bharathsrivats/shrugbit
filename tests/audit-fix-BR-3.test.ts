// BR-3 (audit 2026-11-19): a passphrase set with a space at either end (a phone keyboard adds one after a word; a paste brings one)
// was stored as typed, while the Vault page's unlock box drops those spaces: the passphrase could never be typed again and only the
// recovery key opened the vault. A new passphrase is now kept without the spaces at its ends (the Vault page's unlock box drops them
// too); opening is unchanged and exact. A passphrase that is too weak once the spaces are gone is refused. Nothing else opens.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem, listContext } from '../src/context/vault.js';
import { encryptVault, forgetRoot, lock, registerRoot, setPassphrase, unlock, unlockForChanges } from '../src/secure/vault-fs.js';
import { newDataKey, passphraseWrap, unwrapDataKey } from '../src/secure/crypto.js';
import { passphraseOpens } from '../src/phone/passphrase-check.js';
import { createUiServer } from '../src/server.js';
import { listenInRange } from './helpers/lane-ports.js';

const STRONG = 'lantern pickle orbit meadow';
const made: string[] = [];
const servers: http.Server[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `sb-fix-br3-${tag}-`)); made.push(d); return d; };
afterAll(() => { for (const s of servers) s.close(); for (const d of made) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });

async function start() {
  const root = tmp('srv');
  registerRoot(root);
  addItem({ kind: 'note', text: 'A made-up note for the passphrase test.', share: 'personal' }, root);
  // The server checks the Host against the port it was made for, so the port is taken at the moment of listening (tests/helpers/lane-ports.ts).
  const { server, port } = await listenInRange(p => createUiServer({ port: p, mcpPort: 4123, root }));
  servers.push(server);
  const origin = `http://localhost:${port}`;
  const send = async (route: string, body: unknown) => {
    const r = await fetch(`${origin}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
    const text = await r.text();
    let json: Record<string, any> = {};
    try { json = JSON.parse(text); } catch { /* a page */ }
    return { status: r.status, text, json };
  };
  return { root, send };
}

describe('BR-3: a passphrase set with a space at an end', () => {
  it.each([['a trailing space', `${STRONG} `], ['a leading space', ` ${STRONG}`], ['spaces at both ends', `  ${STRONG}\t`]])('the Vault page: set with %s, it opens when typed exactly as it was set, and without the spaces', async (_what, pass) => {
    const s = await start();
    const set = await s.send('/api/vault/encrypt', { keychain: false, passphrase: pass, again: pass });
    expect(set.status, set.text.slice(0, 160)).toBe(200);
    expect((await s.send('/api/vault/lock', {})).status).toBe(200);
    expect((await s.send('/api/vault/unlock', { secret: pass })).status).toBe(200);
    expect((await s.send('/api/vault/lock', {})).status).toBe(200);
    expect((await s.send('/api/vault/unlock', { secret: STRONG })).status).toBe(200);
    // The phone approval page and the command line do not drop spaces: there the passphrase opens without them, and a space typed at
    // an end is a near miss, refused like any other.
    expect(passphraseOpens(s.root, STRONG)).toBe(true);
    expect(passphraseOpens(s.root, pass)).toBe(false);
    expect(unlock(s.root, pass)).toBe(false);
  }, 60_000);

  it('a passphrase too weak once the spaces at its ends are gone is refused, and nothing changes', () => {
    const root = tmp('weak');
    registerRoot(root);
    expect(() => encryptVault(root, { keychain: false, passphrase: '   abcdefghij  ' })).toThrow(/Spaces at the start or end do not count/);
    expect(fs.existsSync(path.join(root, 'vault.json'))).toBe(false);
    const { recoveryKey } = encryptVault(root, { keychain: false });
    expect(unlockForChanges(root, recoveryKey)).toBe(true);
    expect(() => setPassphrase(root, ' 1234567890ab ')).toThrow(/Spaces at the start or end do not count/);
    lock(root);
    expect(unlock(root, recoveryKey)).toBe(true);
  });

  it('nothing else opens: a near miss, a space typed at an end, the passphrase with an inner space removed, an empty or spaces-only secret', () => {
    const root = tmp('lib');
    registerRoot(root);
    addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: `${STRONG} ` });
    lock(root);
    for (const wrong of [`${STRONG}x`, `${STRONG} `, ` ${STRONG}`, STRONG.replace(' ', ''), '', '   ', ` ${STRONG.slice(1)} `]) expect(unlock(root, wrong), JSON.stringify(wrong)).toBe(false);
    expect(unlock(root, STRONG)).toBe(true);
    expect(listContext(root).length).toBe(1);
  });

  it('a passphrase kept with its spaces before this fix still opens exactly as it was typed', () => {
    const dk = newDataKey();
    const w = passphraseWrap(dk, 'vault-id-made-up', ` ${STRONG} `, { t: 1, m: 8192, p: 1 });
    expect(Buffer.from(unwrapDataKey([w], 'vault-id-made-up', ` ${STRONG} `)!)).toEqual(Buffer.from(dk));
  });
});
