/**
 * Referee on 34dda12 (2026-11-26), four repairs, made-up data only:
 * 1. a forged or inconsistent 'clearing' step record never drops a key wrap: the vault stays openable and whole;
 * 2. a live but different process with the recorded pid (pid reuse, pid 1) does not block recovery;
 * 3. no surface calls a vault stopped part-way simply "encrypted";
 * 4. another window's write during the switch is refused instead of silently lost.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import * as vfs from '../src/secure/vault-fs.js';
import { syncedWarning } from '../src/secure/synced.js';
import { addItem } from '../src/context/vault.js';

const REPO = path.join(import.meta.dirname, '..');
const HELPER = path.join(REPO, 'tests', 'helpers', 'decrypt-crash-child.ts');
const run = (mode: string, root: string, failpoint?: string, fakePid?: number) => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', HELPER, mode, root], { cwd: REPO, encoding: 'utf8', timeout: 120_000, env: { ...process.env, SHRUGBIT_FAILPOINT: failpoint ?? '', SHRUGBIT_TEST_FAKE_PID: fakePid ? String(fakePid) : '' } });
  const line = r.stdout.split('\n').find(l => l.startsWith('RESULT '));
  return { killed: r.signal === 'SIGKILL' || r.status === 137, out: line ? JSON.parse(line.slice(7)) : null, err: r.stderr };
};
const copyVault = (from: string, to: string) => { fs.cpSync(from, to, { recursive: true }); fs.copyFileSync(`${from}.token`, `${to}.token`); };
const editMeta = (root: string, fn: (m: Record<string, unknown>) => void) => { const f = path.join(root, 'vault.json'); const m = JSON.parse(fs.readFileSync(f, 'utf8')); fn(m); fs.writeFileSync(f, JSON.stringify(m)); };
const cleanup: string[] = [];
afterEach(() => { for (const d of cleanup.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function expectWhole(root: string, seed: unknown, label: string) {
  const c = run('check', root);
  expect(c.out, `${label}: ${c.err.slice(-300)}`).not.toBeNull();
  expect(c.out.unlocked, label).toBe(true);
  expect(c.out.afterUnlock.snap, `${label}: whole after unlock`).toEqual(seed);
  if (c.out.afterUnlock.encrypted) { expect(c.out.afterUnlock.state, label).toBe('ready'); expect(c.out.afterUnlock.plain, label).toEqual([]); }
  expect(c.out.afterRetry.encrypted, `${label}: retry ${JSON.stringify(c.out.afterRetry.retry)}`).toBe(false);
  expect(c.out.afterRetry.snap, `${label}: whole after retry`).toEqual(seed);
  return c.out;
}

describe('referee repairs to turning encryption off', () => {
  it('1 and 2: genuine stops in the middle of the clearing step and a reused pid fail closed and recover with nothing lost; hand-forged records are refused', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-decref-')); cleanup.push(base);
    const seedRoot = path.join(base, 'seed'); fs.mkdirSync(seedRoot);
    const seed = run('seed', seedRoot).out.snap;
    // A genuine stop in the 'clearing' step: the turn-off is killed at the first write at or after its 'clearing' record is on disk.
    const clearing = (dest: string): void => {
      for (let n = 1; n < 200; n++) {
        copyVault(seedRoot, dest);
        const r = run('decrypt', dest, `write:after-rename:${n}`);
        expect(r.killed, `a stop in clearing was reached before the turn-off finished (n=${n})`).toBe(true);
        const m = JSON.parse(fs.readFileSync(path.join(dest, 'vault.json'), 'utf8'));
        if (m.state === 'decrypting' && m.decrypt?.phase === 'clearing') { expect(m.mac, 'the record is signed').toBeTruthy(); return; }
        fs.rmSync(dest, { recursive: true, force: true }); fs.rmSync(`${dest}.token`, { force: true });
      }
      throw new Error('never reached the clearing step');
    };
    // 1a. 'clearing' with a dead pid and no journal (the journal file lost; vault.json untouched and signed).
    const a = path.join(base, 'a'); clearing(a);
    fs.rmSync(path.join(a, 'decrypt-journal.json'), { force: true });
    const outA = expectWhole(a, seed, 'clearing, no journal');
    expect(outA.atStart.encrypted, 'wraps kept at start').toBe(true);
    // 1b. 'clearing' with a journal that names nothing (inconsistent: sealed notes remain).
    const b = path.join(base, 'b'); clearing(b);
    fs.writeFileSync(path.join(b, 'decrypt-journal.json'), JSON.stringify({ pairs: [], remove: [] }));
    expect(expectWhole(b, seed, 'clearing, empty journal').atStart.encrypted).toBe(true);
    // 2. A real stop in 'writing', then the recorded pid is a live process that is not the writer (pid 1, and this test's own process):
    // the writer ran as that pid (SHRUGBIT_TEST_FAKE_PID), so the signed record names it with a start time that is not its own.
    for (const pid of [1, process.pid]) {
      const c = path.join(base, `c${pid}`); copyVault(seedRoot, c);
      expect(run('decrypt', c, 'write:after-rename:6', pid).killed).toBe(true);
      const rec = JSON.parse(fs.readFileSync(path.join(c, 'vault.json'), 'utf8'));
      expect(rec.decrypt, `the stopped record names pid ${pid}`).toMatchObject({ pid, phase: 'writing' });
      expectWhole(c, seed, `writing, pid ${pid}`);
    }
    // 3. NEW: the hand-forged versions of the same records are refused, never recovered. The right passphrase gets "damaged", the
    // record is left as found, and no sealed file is removed.
    const forges: Array<[string, (m: Record<string, unknown>) => void]> = [
      ['forged clearing, dead pid', m => { m.state = 'decrypting'; m.decrypt = { pid: 999999, phase: 'clearing' }; }],
      ['forged writing, pid 1', m => { m.state = 'decrypting'; m.decrypt = { pid: 1, started: 1, phase: 'writing' }; }],
      ['forged migrating', m => { m.state = 'migrating'; }],
    ];
    for (const [label, fn] of forges) {
      const f = path.join(base, `forge-${label.replace(/\W/g, '')}`); copyVault(seedRoot, f);
      editMeta(f, fn);
      const forged = fs.readFileSync(path.join(f, 'vault.json'), 'utf8');
      const sealedBefore = fs.readdirSync(path.join(f, 'context')).sort();
      vfs.registerRoot(f);
      expect(() => vfs.unlock(f, 'correct horse battery staple'), `${label}: refused`).toThrow(/changed outside Shrugbit|older copy|lost its signature/);
      expect(vfs.vaultStatus(f), label).toMatchObject({ encrypted: true, unlocked: false, damaged: true });
      expect(fs.readFileSync(path.join(f, 'vault.json'), 'utf8'), `${label}: record left as found`).toBe(forged);
      expect(fs.readdirSync(path.join(f, 'context')).sort(), `${label}: nothing removed`).toEqual(sealedBefore);
      vfs.forgetRoot(f);
    }
  }, 300_000);

  it('3: a vault stopped part-way is never called simply "encrypted"', () => {
    const words = vfs.protectionWords({ encrypted: true, unlocked: false, state: 'decrypting' });
    expect(words).not.toMatch(/^encrypted/);
    expect(words).toMatch(/plain/);
    const w = syncedWarning({ provider: 'Dropbox' } as Parameters<typeof syncedWarning>[0], true, 'decrypting');
    expect(w).not.toMatch(/cannot be read without your key/);
    expect(w).toMatch(/plain copies/);
  });

  it('4: another window writing during the switch is refused, not lost', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-decref4-')); cleanup.push(root);
    vfs.registerRoot(root);
    vfs.encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
    addItem({ kind: 'note', text: 'first note.', share: 'personal', title: 'First' }, root);
    // Another process turning encryption off: alive, and its start time recorded.
    const other = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 20000)']);
    try {
      await new Promise(r => setTimeout(r, 300));
      const started = Date.parse(spawnSync('ps', ['-o', 'lstart=', '-p', String(other.pid)], { encoding: 'utf8' }).stdout.trim());
      editMeta(root, m => { m.state = 'decrypting'; m.decrypt = { pid: other.pid, started, phase: 'writing' }; });
      expect(() => addItem({ kind: 'note', text: 'second note.', share: 'personal', title: 'Second' }, root)).toThrow(/being turned off/);
    } finally { other.kill('SIGKILL'); vfs.forgetRoot(root); }
  });
});
