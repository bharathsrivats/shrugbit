// Time matrix, part 6: the vault's one-server lock (src/serve-lock.ts). Another computer or container on a shared folder can only be
// judged by how recently it touched the lock, and that stamp comes from ITS clock. A lock stamped in the future is a clock that is
// ahead (or one that stepped back): the file says "refusing is the safe side", so a lock stamped ahead must still be believed, up to a day
// (clock and time zone mistakes); a lock stamped in a stranger's year is a bad stamp and goes stale. Two servers writing one vault is
// the damage this prevents. Also: a lock touched just now, a minute ago, and two minutes and a second ago, on both sides of the limit.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { acquireServeLock, AlreadyServing, LOCK_NAME, FRESH_MS } from '../src/serve-lock.js';

const HOUR = 3_600_000, DAY = 24 * HOUR, YEAR = 365 * DAY;
const roots: string[] = []; const releases: Array<() => void> = [];
afterEach(() => { for (const r of releases.splice(0)) r(); for (const d of roots.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const vault = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lock-time-')); roots.push(d); return d; };
const nobody = async () => false;
/** A lock written by another computer (a host mark that is not this one's) and stamped `offsetMs` from now (negative: in the past). */
const otherComputer = (root: string, offsetMs: number) => {
  const f = path.join(root, LOCK_NAME);
  fs.writeFileSync(f, JSON.stringify({ pid: 4242, port: 4891, started: new Date().toISOString(), instance: 'c'.repeat(32), host: 'f'.repeat(16) }));
  const t = new Date(Date.now() + offsetMs); fs.utimesSync(f, t, t);
};
const tries = async (root: string) => acquireServeLock(root, 4895, nobody).then(r => { releases.push(r); return 'taken'; }, e => (e instanceof AlreadyServing ? 'refused' : `error: ${(e as Error).message}`));

describe('a lock from another computer is believed by how recently it was touched', () => {
  it.each([['just now', 0], ['a minute ago', -60_000], ['one second inside the limit', -(FRESH_MS - 1000)]] as const)('touched %s: refused', async (_n, off) => {
    const root = vault(); otherComputer(root, off);
    expect(await tries(root)).toBe('refused');
  });
  it.each([['one second past the limit', -(FRESH_MS + 1000)], ['a day old', -DAY]] as const)('touched %s: stale, taken', async (_n, off) => {
    const root = vault(); otherComputer(root, off);
    expect(await tries(root)).toBe('taken');
  });
  it.each([['a minute ahead', 60_000], ['10 minutes ahead (its clock is fast)', 600_000], ['an hour ahead', HOUR], ['14 hours ahead (a time zone mistake)', 14 * HOUR]] as const)('stamped %s: refused, never taken (two servers would damage the vault)', async (_n, off) => {
    const root = vault(); otherComputer(root, off);
    expect(await tries(root)).toBe('refused');
  });
  it.each([['a year ahead', YEAR], ['ten years ahead', 10 * YEAR]] as const)('stamped %s: a bad stamp, taken, and no hang', async (_n, off) => {
    const root = vault(); otherComputer(root, off);
    expect(await tries(root)).toBe('taken');
  });
});

describe('a lock from a live process on this computer whose port answers nothing yet', () => {
  it.each([['just written', 0], ['stamped 5 minutes ahead (this clock stepped back)', 300_000], ['stamped an hour ahead', HOUR]] as const)('%s: refused as starting while its process lives', async (_n, off) => {
    const root = vault();
    const f = path.join(root, LOCK_NAME);
    const me = spawnSync(process.execPath, ['-e', '0']); void me;
    fs.writeFileSync(f, JSON.stringify({ pid: process.ppid, port: 4891, started: new Date().toISOString() }));
    const t = new Date(Date.now() + off); fs.utimesSync(f, t, t);
    expect(await tries(root)).toBe('refused');
  });
});
