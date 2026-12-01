// A lock left by a process that had this process's number (2026-11-29, referee on 1f3b6735). The server kit always runs Shrugbit as process
// 1, so a kill inside a save left a lock that was never stale. It is now taken over when its mark is from this very place (computer or
// container) and this process does not hold it; a held one, another place's and an older build's never are. Made-up data, temp folders.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as chain from '../src/sentinel/chain.js';
import { appendChained, lockPlace, readChain, withFileLock } from '../src/sentinel/chain.js';
import { addItem } from '../src/context/vault.js';
import { createGrant, loadGrants, pauseAllGrants } from '../src/connect/grants.js';
import { loadState, recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { encryptVault, forgetRoot, removePasskeyWrap, addPasskeyWrap, unlockForChanges } from '../src/secure/vault-fs.js';
import { ensureHome } from '../src/home.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p2x-own-')); dirs.push(d); return d; };
const left = (lock: string, place = lockPlace()) => fs.writeFileSync(lock, `${process.pid}:0123456789abcdef:${place}`);
const PASS = 'made up passphrase for own number';

describe('a lock left by an ended process with this process\'s number', () => {
  it.each([
    ['the decisions', (root: string) => { recordUser(root, 'n', 'k0', { hold: true }); const l = `${sentinelPaths(root).state}.lock`; left(l); recordUser(root, 'n', 'k', { hold: true }); expect(loadState(root).state.user.k.hold).toBe(true); return l; }],
    ['the vault record', (root: string) => {
      encryptVault(root, { keychain: false, passphrase: PASS, snapshot: () => null });
      expect(unlockForChanges(root, PASS)).toBe(true);
      addPasskeyWrap(root, 'key-one', new Uint8Array(32).fill(7));
      const l = path.join(root, 'sentinel', 'vault.json.lock'); left(l);
      removePasskeyWrap(root, 'key-one');
      expect(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')).not.toContain('key-one');
      return l;
    }],
    ['the connections', (root: string) => { createGrant({ vendor: 'Made Up', kinds: ['note'], shares: ['public'], days: null }, root); const l = `${ensureHome(root).grants}.lock`; left(l); expect(pauseAllGrants(root)).toBe(1); expect(loadGrants(root)[0].paused).toBeTruthy(); return l; }],
    ['a chained log', (root: string) => { const f = path.join(root, 'made.jsonl'); appendChained(f, 't', { n: 1 }); const l = `${f}.lock`; left(l); appendChained(f, 't', { n: 2 }); expect(readChain(f).entries.map(e => e.seq)).toEqual([1, 2]); return l; }],
  ])('%s: the change goes through at once and the lock is gone', (_n, run) => {
    const root = mk();
    addItem({ kind: 'note', text: 'The blue kettle is on the top shelf.', share: 'personal' }, root);
    const t0 = Date.now();
    const lock = run(root);
    expect(Date.now() - t0).toBeLessThan(4_500);
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('a lock this process holds is never taken, by another loaded copy of the module either', async () => {
    const lock = path.join(mk(), 'x.lock');
    vi.resetModules();
    const copy = await import('../src/sentinel/chain.js');
    expect(copy.withFileLock).not.toBe(chain.withFileLock);
    for (const [a, b] of [[chain, copy], [copy, chain], [chain, chain]]) {
      let ran = false;
      a.withFileLock(lock, () => {
        const mark = fs.readFileSync(lock, 'utf8');
        expect(() => b.withFileLock(lock, () => { ran = true; }, 'busy here')).toThrow(/busy here/);
        expect(fs.readFileSync(lock, 'utf8')).toBe(mark);
      });
      expect(ran).toBe(false);
      expect(fs.existsSync(lock)).toBe(false);
    }
  }, 30_000);

  it('another place\'s lock, and one with no place (an older build), are never taken', () => {
    const lock = path.join(mk(), 'y.lock');
    for (const mark of [`${process.pid}:0123456789abcdef:ffffffffffffffff`, `${process.pid}:0123456789abcdef`, `${process.pid}:0123456789abcdef:`]) {
      fs.writeFileSync(lock, mark);
      expect(() => withFileLock(lock, () => 1, 'busy here')).toThrow(/busy here/);
      expect(fs.readFileSync(lock, 'utf8')).toBe(mark);
    }
  }, 30_000);

  it('a change that fails, and a lock that could not be removed, leave nothing counted as held', () => {
    const lock = path.join(mk(), 'z.lock');
    expect(() => withFileLock(lock, () => { throw new Error('made up failure'); })).toThrow('made up failure');
    const real = fs.rmSync;
    vi.spyOn(fs, 'rmSync').mockImplementation(((f: fs.PathLike, o?: fs.RmOptions) => { if (f === lock) throw new Error('EIO'); return real(f, o); }) as never);
    expect(withFileLock(lock, () => 1)).toBe(1);
    vi.restoreAllMocks();
    expect(fs.existsSync(lock)).toBe(true);
    const t0 = Date.now();
    expect(withFileLock(lock, () => 2)).toBe(2);
    expect(Date.now() - t0).toBeLessThan(1_000);
  });
});

describe('the place a process number belongs to', () => {
  const A = 'a1'.repeat(32), B = 'b2'.repeat(32);
  const docker = (id: string, dir = '/var/lib/docker') => `700 600 0:50 / / ro,relatime - overlay overlay rw\n712 700 254:1 ${dir}/containers/${id}/hostname /etc/hostname rw,relatime - ext4 /dev/vda1 rw\n`;
  const podman = (id: string) => `712 700 254:1 /containers/storage/overlay-containers/${id}/userdata/hostname /etc/hostname rw - ext4 /dev/vda1 rw\n`;
  const at = (mounts: string, ns = 'pid:[4026531836]', boot = 'boot-1') => lockPlace('linux', f => (f.endsWith('mountinfo') ? mounts : `${boot}\n`), () => ns);
  it('the same container after a restart is the same place; another container, with the same hostname, is not', () => {
    for (const m of [docker, podman]) {
      expect(at(m(A), 'pid:[1]', 'boot-1')).toBe(at(m(A), 'pid:[2]', 'boot-2'));
      expect(at(m(A))).not.toBe(at(m(B)));
      expect(at(m(A))).toMatch(/^[0-9a-f]{16}$/);
    }
    expect(at(docker(A, '/data/docker'))).toBe(at(docker(A)));
  });
  it('Linux with no container id: the number space and the boot; a pod\'s shared folder is not a container id', () => {
    const pod = `712 700 254:1 /var/lib/containerd/io.containerd.grpc.v1.cri/sandboxes/${A}/hostname /etc/hostname rw - ext4 /dev/vda1 rw\n`;
    expect(at(pod, 'pid:[1]')).not.toBe(at(pod, 'pid:[2]'));
    expect(at('', 'pid:[1]')).toBe(at('', 'pid:[1]'));
    expect(at('', 'pid:[1]', 'boot-1')).not.toBe(at('', 'pid:[1]', 'boot-2'));
  });
  it('unreadable: no place, so nothing is ever taken that way', () => {
    expect(lockPlace('linux', () => { throw new Error('no'); }, () => 'x')).toBe('');
    expect(lockPlace('linux', f => { if (f.endsWith('mountinfo')) return ''; throw new Error('no'); }, () => 'x')).toBe('');
  });
});
