// LXC-2 (audit 2026-11-19, logs lane): "Lock" wrote the lock marker before it ran the lock hooks. The phone door's hook writes its held
// count of wrong guesses to the access log; that write found a marker this process had not yet obeyed, locked again from inside the hook
// and failed with "locked", so the count was lost. The hooks now run first, while the key is still held; the marker is written after
// them even when a hook fails, and the key is wiped last: the lock still fails closed.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PhoneMode, markerFile } from '../src/phone/controller.js';
import { readAccess } from '../src/connect/ledger.js';
import { addItem, listContext } from '../src/context/vault.js';
import { encryptVault, forgetRoot, lock, onLock, registerRoot, unlock, vaultStatus } from '../src/secure/vault-fs.js';

const CODE = 'phone access: wrong pairing code at the approval page';
const roots: string[] = [];
afterAll(() => { for (const r of roots) { try { forgetRoot(r); } catch { /* gone */ } fs.rmSync(r, { recursive: true, force: true }); fs.rmSync(markerFile(r), { force: true }); } });
const sealed = (tag: string) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `sb-fix-lxc2-${tag}-`));
  roots.push(root);
  registerRoot(root);
  return { root, key: encryptVault(root, { keychain: false }).recoveryKey };
};

describe('LXC-2: the lock hooks run before the lock marker is written', () => {
  it('four wrong codes, then Lock: the first guess and the held count of 3 are both in the log, in order; locking again adds nothing', () => {
    const { root, key } = sealed('door');
    const pm = new PhoneMode(root, { tailscale: null, caffeinate: null }) as any;
    const clock = { t: 1_800_000_000_000 };
    pm.now = () => clock.t;
    pm.window.open();
    for (let i = 0; i < 4; i++) pm.doorEvent({ kind: 'wrong-code' });
    lock(root);
    expect(unlock(root, key)).toBe(true);
    const l = readAccess(root, 1000).reverse() as unknown as Array<{ action: string; outcome: string }>;
    expect(l.map(x => x.action)).toEqual([CODE, 'phone access: 3 more wrong pairing codes in the minute before']);
    expect(l.every(x => x.outcome === 'denied')).toBe(true);
    lock(root);
    expect(unlock(root, key)).toBe(true);
    expect(readAccess(root, 1000).length).toBe(2);
  });

  it('a hook that throws does not stop the lock: the marker is written, the key is gone, reads refuse; each hook runs once', () => {
    const { root, key } = sealed('throw');
    addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, root);
    let calls = 0;
    const offA = onLock(root, () => { calls++; throw new Error('a hook that fails'); });
    let seen = '';
    const offB = onLock(root, () => { seen = listContext(root).map(f => f.body).join(''); });
    lock(root);
    offA(); offB();
    expect(calls).toBe(1);
    expect(seen, 'a hook still sees the open vault').toContain('A made-up note.');
    expect(fs.existsSync(path.join(root, '.locked'))).toBe(true);
    expect(vaultStatus(root).unlocked).toBe(false);
    expect(() => listContext(root)).toThrow(/locked/);
    expect(unlock(root, key)).toBe(true);
  });
});
