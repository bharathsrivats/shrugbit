/**
 * R7I-1 (2026-11-29): every change to vault.json rewrote the whole record from the copy this process had read, with no lock between
 * processes. A change made by another Shrugbit process in between was undone: a removed passkey opened the vault again, a replaced
 * recovery key worked again and the new one did not. Two separately loaded copies of the module stand for two processes here: each
 * keeps its own copy of the record. Made-up passphrases only; never the Keychain.
 */
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

beforeAll(() => { process.env.CI = '1'; });
type Vfs = typeof import('../src/secure/vault-fs.js');
const PASS = 'made up passphrase for p2 wa';
const dirs: string[] = [];
const loaded: Vfs[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { for (const m of loaded) m.forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } loaded.length = 0; });

async function fresh(): Promise<Vfs> {
  vi.resetModules();
  const m = await import('../src/secure/vault-fs.js');
  loaded.push(m);
  return m;
}
const META = (root: string) => path.join(root, 'vault.json');
const LOCK = (root: string) => path.join(root, 'sentinel', 'vault.json.lock');
const json = (root: string) => JSON.parse(fs.readFileSync(META(root), 'utf8')) as { wraps: Array<{ type: string; cred?: string }>; holds?: string[]; chest?: { n: number } };
/** Whole-second time, so the record's time can be put back exactly: the moment before another process notices a change. */
const pin = (root: string) => { const t = new Date(1_700_000_000_000); fs.utimesSync(META(root), t, t); };

/** One encrypted vault, open for changes in two processes that both read the same record. */
async function two(): Promise<{ root: string; a: Vfs; b: Vfs }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p2x-')); dirs.push(root);
  const a = await fresh();
  a.registerRoot(root);
  a.encryptVault(root, { keychain: false, passphrase: PASS, snapshot: () => null });
  expect(a.unlockForChanges(root, PASS)).toBe(true);
  a.addPasskeyWrap(root, 'key-one', new Uint8Array(32).fill(7));
  pin(root);
  a.registerRoot(root);
  const b = await fresh();
  b.registerRoot(root);
  expect(b.unlockForChanges(root, PASS)).toBe(true);
  return { root, a, b };
}

const CHANGED = /changed while this was running/;
describe('R7I-1, M9-6: a change to the vault record never undoes another process\'s change', () => {
  it('a passkey removed by one process stays removed: the other\'s recovery-key change is refused, then works', async () => {
    const { root, a, b } = await two();
    a.removePasskeyWrap(root, 'key-one');
    pin(root); // as if the removal had landed right after the other process looked
    const was = fs.readFileSync(META(root), 'utf8');
    expect(() => b.newRecoveryKey(root)).toThrow(CHANGED);
    expect(fs.readFileSync(META(root), 'utf8')).toBe(was);
    const key = b.newRecoveryKey(root);
    expect(json(root).wraps.some(w => w.cred === 'key-one')).toBe(false);
    const c = await fresh();
    c.registerRoot(root);
    expect(c.unlockWithPasskey(root, 'key-one', new Uint8Array(32).fill(7))).toBe(false);
    expect(c.unlock(root, key)).toBe(true);
  });

  it('a replaced recovery key stays replaced when another process changes the passphrase: the new one opens, the old one does not', async () => {
    const { root, a, b } = await two();
    const old = b.newRecoveryKey(root);
    a.registerRoot(root);
    pin(root); a.registerRoot(root); b.registerRoot(root);
    const now = a.newRecoveryKey(root);
    pin(root);
    expect(() => b.setPassphrase(root, `${PASS} two`)).toThrow(CHANGED);
    b.setPassphrase(root, `${PASS} two`);
    const c = await fresh();
    c.registerRoot(root);
    expect(c.unlock(root, old)).toBe(false);
    expect(c.unlock(root, now)).toBe(true);
    c.lock(root);
    expect(c.unlock(root, `${PASS} two`)).toBe(true);
  });

  it.each([
    ['addPasskeyWrap', (m: Vfs, root: string) => m.addPasskeyWrap(root, 'key-two', new Uint8Array(32).fill(9))],
    ['removePasskeyWrap', (m: Vfs, root: string) => m.removePasskeyWrap(root, 'no-such-key')],
    ['decryptVault', (m: Vfs, root: string) => m.decryptVault(root)],
  ])('%s on an older record is refused and writes nothing', async (name, change) => {
    const { root, a, b } = await two();
    a.removePasskeyWrap(root, 'key-one');
    pin(root);
    if (name === 'decryptVault') fs.rmSync(path.join(root, 'presence.lock'), { recursive: true, force: true });
    const was = fs.readFileSync(META(root), 'utf8');
    expect(() => change(b, root)).toThrow(CHANGED);
    expect(fs.readFileSync(META(root), 'utf8')).toBe(was);
  });

  it.each([
    ['writeChestRecord', (m: Vfs, root: string) => m.writeChestRecord(root, { n: 3, sha256: null })],
    ['markVaultHeld', (m: Vfs, root: string) => m.markVaultHeld(root, 'made-up-kind')],
  ])('%s from a process that has not noticed the change goes on top of it', async (name, change) => {
    const { root, a, b } = await two();
    a.removePasskeyWrap(root, 'key-one');
    const key = a.newRecoveryKey(root);
    pin(root);
    change(b, root);
    expect(json(root).wraps.some(w => w.cred === 'key-one')).toBe(false);
    const c = await fresh();
    c.registerRoot(root);
    expect(c.unlock(root, key)).toBe(true);
    if (name === 'writeChestRecord') expect(json(root).chest?.n).toBe(3);
    else expect(json(root).holds).toContain('made-up-kind');
  });

  it('a chest record the caller saw earlier never replaces a newer one, in either copy', async () => {
    const { root, a, b } = await two();
    a.writeChestRecord(root, { n: 1, sha256: 'one' });
    pin(root);
    b.registerRoot(root);
    const seen = b.chestRecord(root);
    a.writeChestRecord(root, { n: 2, sha256: 'two' });
    pin(root);
    b.writeChestRecord(root, { n: 1, sha256: 'one' }, seen);
    expect(json(root).chest).toEqual({ n: 2, sha256: 'two' });
    expect(a.chestRecordCopy(root)).toEqual({ n: 2, sha256: 'two' });
  });

  it('held by a running process: the change is refused as busy and the record is unchanged; let go, it goes through', async () => {
    const { root, a } = await two();
    const before = fs.readFileSync(META(root), 'utf8');
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    try {
      fs.writeFileSync(LOCK(root), `${holder.pid}:abc`);
      expect(() => a.removePasskeyWrap(root, 'key-one')).toThrow(new RegExp(`being changed by another.*vault\\.json\\.lock`));
      expect(fs.readFileSync(META(root), 'utf8')).toBe(before);
      // The lock refuses a change and nothing else: the vault opens, reads, writes a note, locks and opens again.
      const c = await fresh();
      c.registerRoot(root);
      expect(c.unlock(root, PASS)).toBe(true);
      c.writeText(path.join(root, 'note.json'), '{"a":2}');
      expect(c.readText(path.join(root, 'note.json'))).toBe('{"a":2}');
      c.lock(root);
      expect(c.unlockWithPasskey(root, 'key-one', new Uint8Array(32).fill(7))).toBe(true);
    } finally { holder.kill(); }
    fs.rmSync(LOCK(root), { force: true });
    a.removePasskeyWrap(root, 'key-one');
    expect(json(root).wraps.some(w => w.cred === 'key-one')).toBe(false);
  }, 30_000);

  it('left by a process that has ended: no lockout, and no lock file stays behind', async () => {
    const { root, a } = await two();
    const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
    await new Promise(r => gone.on('exit', r));
    fs.writeFileSync(LOCK(root), `${gone.pid}:abc`);
    a.removePasskeyWrap(root, 'key-one');
    expect(json(root).wraps.some(w => w.cred === 'key-one')).toBe(false);
    expect(fs.existsSync(LOCK(root))).toBe(false);
  });

  it('a record edited outside Shrugbit meanwhile is never signed over: the change is refused', async () => {
    const { root, a } = await two();
    const m = JSON.parse(fs.readFileSync(META(root), 'utf8'));
    fs.writeFileSync(META(root), JSON.stringify({ ...m, holds: ['planted'] }, null, 2) + '\n');
    expect(() => a.newRecoveryKey(root)).toThrow(/changed outside Shrugbit/);
    expect(json(root).holds).toEqual(['planted']);
    a.registerRoot(root);
    expect(a.vaultStatus(root).unlocked).toBe(false);
  });

  it('encryption still turns on, off and on again under the lock, with a plain record kept from before', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p2x-onoff-')); dirs.push(root);
    const a = await fresh();
    a.registerRoot(root);
    a.writeText(path.join(root, 'note.json'), '{"a":1}');
    for (let i = 0; i < 2; i++) {
      a.encryptVault(root, { keychain: false, passphrase: PASS, snapshot: () => null });
      expect(a.vaultStatus(root)).toMatchObject({ encrypted: true, unlocked: true, state: 'ready' });
      a.decryptVault(root);
      expect(a.vaultStatus(root).encrypted).toBe(false);
      expect(fs.readFileSync(path.join(root, 'note.json'), 'utf8')).toBe('{"a":1}');
    }
    expect(fs.existsSync(LOCK(root))).toBe(false);
  });
});
