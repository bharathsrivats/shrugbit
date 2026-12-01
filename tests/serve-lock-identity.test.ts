// Who holds the vault's lock (2026-10-29). A process number alone said too little: two containers on one vault both run
// Shrugbit as process 1, so the second read the first one's lock as its own and served too; on a folder shared by two
// computers, the other computer's process looked gone here. The lock now names a random instance and the computer, and its
// holder touches it every 20 seconds.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { acquireServeLock, AlreadyServing, LOCK_NAME } from '../src/serve-lock.js';

const roots: string[] = [];
const releases: Array<() => void> = [];
afterEach(() => {
  for (const r of releases.splice(0)) r();
  for (const d of roots.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
function vault(): string { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lock-id-')); roots.push(d); return d; }
function writeLock(root: string, lock: Record<string, unknown>, ageMs = 0): string {
  const f = path.join(root, LOCK_NAME);
  fs.writeFileSync(f, JSON.stringify({ port: 4891, started: new Date().toISOString(), ...lock }));
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(f, t, t);
  return f;
}
/** A process number that belonged to a process that has exited. */
function deadPid(): number { const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']); return Number(r.stdout.toString()); }
const nobody = async () => false;
const hostHash = () => createHash('sha256').update(os.hostname()).digest('hex').slice(0, 16);

describe('the lock names who holds it, not only a process number', () => {
  it('a lock with this process\'s number but another instance is not taken (a second container, also process 1)', async () => {
    const root = vault();
    const f = writeLock(root, { pid: process.pid, instance: 'a'.repeat(32), host: hostHash() });
    const err = await acquireServeLock(root, 4892, nobody).then(r => { releases.push(r); return null; }, e => e);
    expect(err).toBeInstanceOf(AlreadyServing);
    expect(JSON.parse(fs.readFileSync(f, 'utf8')).instance).toBe('a'.repeat(32));
  });

  it('releasing never removes a lock written by another instance with the same process number', async () => {
    const root = vault();
    const release = await acquireServeLock(root, 4893, nobody);
    const f = path.join(root, LOCK_NAME);
    fs.writeFileSync(f, JSON.stringify({ pid: process.pid, port: 4894, started: new Date().toISOString(), instance: 'b'.repeat(32), host: hostHash() }));
    release();
    expect(fs.existsSync(f)).toBe(true);
  });

  it('a lock from another computer is believed while it is being touched, whatever its process number says here', async () => {
    const root = vault();
    const f = writeLock(root, { pid: deadPid(), instance: 'c'.repeat(32), host: 'another-computer.example' });
    const err = await acquireServeLock(root, 4895, nobody).then(r => { releases.push(r); return null; }, e => e);
    expect(err).toBeInstanceOf(AlreadyServing);
    expect((err as AlreadyServing).elsewhere).toBe(true);
    expect((err as Error).message).toContain('another computer or container');
    expect(JSON.parse(fs.readFileSync(f, 'utf8')).host).toBe('another-computer.example');
  });

  it('a lock from another computer that nobody has touched for ten minutes is stale and taken', async () => {
    const root = vault();
    writeLock(root, { pid: deadPid(), instance: 'd'.repeat(32), host: 'another-computer.example' }, 10 * 60_000);
    const release = await acquireServeLock(root, 4896, nobody);
    releases.push(release);
    const held = JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8'));
    expect(held.pid).toBe(process.pid);
    // The computer as a short hash: the vault folder never holds the computer's name.
    expect(held.host).toMatch(/^[0-9a-f]{16}$/);
    expect(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')).not.toContain(os.hostname());
    expect(held.instance).toMatch(/^[0-9a-f]{32}$/);
  });

  it('on this computer, a running process whose lock is still being touched keeps it even when its port is busy', async () => {
    const root = vault();
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    try {
      // Older than a server's start (60 s), but touched within two minutes: a server busy in a long step, not a dead one.
      writeLock(root, { pid: child.pid, instance: 'e'.repeat(32), host: hostHash() }, 90_000);
      const err = await acquireServeLock(root, 4897, nobody).then(r => { releases.push(r); return null; }, e => e);
      expect(err).toBeInstanceOf(AlreadyServing);
    } finally { child.kill('SIGKILL'); }
  });

  it('the holder touches its lock, so others can tell it is still running', async () => {
    const root = vault();
    const release = await acquireServeLock(root, 4898, nobody, 40);
    releases.push(release);
    const f = path.join(root, LOCK_NAME);
    const old = new Date(Date.now() - 10 * 60_000);
    fs.utimesSync(f, old, old);
    await new Promise(r => setTimeout(r, 250));
    expect(Date.now() - fs.statSync(f).mtimeMs).toBeLessThan(5_000);
  });

  it('a lock written before instances existed is judged as before: one left by a gone process is taken', async () => {
    const root = vault();
    writeLock(root, { pid: deadPid() }, 10 * 60_000);
    const release = await acquireServeLock(root, 4899, nobody);
    releases.push(release);
    expect(JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')).pid).toBe(process.pid);
  });
});
