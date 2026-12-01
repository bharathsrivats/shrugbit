// Crash safety. A process can die between any two bytes it writes (a forced quit, a power cut, a full disk). What must
// hold afterwards: every file is either the old version or the new one, never a mix; a log line cut off half-way is
// dropped on the next write and never swallows the line written after it; a tamper-evident log reads a cut-off last
// line as an unfinished write, not as tampering; temporary files left by a dead process are cleaned up.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendLine, encryptVault, forgetRoot, readLines, registerRoot, writeText, readText, sweepStaleTemp } from '../src/secure/vault-fs.js';
import { appendChained, readChain } from '../src/sentinel/chain.js';
import { sqliteSnapshot } from '../src/understand/store.js';
import { appendAccess, readAccess } from '../src/connect/ledger.js';

const tmp = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-dur-${tag}-`));

function vault(kind: 'plain' | 'sealed'): string {
  const root = tmp(kind);
  registerRoot(root);
  if (kind === 'sealed') encryptVault(root, { keychain: false, passphrase: 'correct horse battery', snapshot: sqliteSnapshot });
  return root;
}

/** What a process killed in the middle of appending leaves behind: the start of a line and no newline. */
function tear(file: string, fragment: string): void { fs.appendFileSync(file, fragment); }

describe.each(['plain', 'sealed'] as const)('a log line cut off by a crash (%s vault)', kind => {
  let root: string;
  beforeEach(() => { root = vault(kind); });

  it('the next line written after the cut is kept, and the cut-off piece is dropped', () => {
    const f = path.join(root, 'access-log.jsonl');
    appendLine(f, JSON.stringify({ n: 1 }));
    const whole = fs.readFileSync(f, 'utf8');
    tear(f, kind === 'plain' ? '{"n":2,"half' : whole.slice(0, 30));
    appendLine(f, JSON.stringify({ n: 3 }));
    // What every log reader does: skip a line it cannot read.
    const parsed = readLines(f).flatMap(l => { try { return [JSON.parse(l).n]; } catch { return []; } });
    expect(parsed).toEqual([1, 3]);
    expect(fs.readFileSync(f, 'utf8').endsWith('\n')).toBe(true);
  });

  it('through the real access log: the read recorded after a crash is not lost', () => {
    const e = (id: string) => ({ grantId: 'g', vendor: 'App', surface: 'mcp-http' as const, action: 'fetch', ids: [id], bytes: 1, outcome: 'ok' as const });
    appendAccess(e('before'), root);
    const f = path.join(root, 'access-log.jsonl');
    tear(f, kind === 'plain' ? '{"grantId":"g","ven' : fs.readFileSync(f, 'utf8').slice(0, 40));
    appendAccess(e('after'), root);
    expect(readAccess(root).flatMap(a => a.ids).sort()).toEqual(['after', 'before']);
  });

  it('a line that was complete but lost only its newline is kept', () => {
    const f = path.join(root, 'ledger.jsonl');
    appendLine(f, JSON.stringify({ n: 1 }));
    const raw = fs.readFileSync(f, 'utf8');
    fs.writeFileSync(f, raw.slice(0, -1)); // the newline is the last byte written; a crash can cut just that
    appendLine(f, JSON.stringify({ n: 2 }));
    expect(readLines(f).map(l => JSON.parse(l).n)).toEqual([1, 2]);
  });

  it('the tamper-evident log reads a cut-off last line as an unfinished write, then continues unbroken', () => {
    const f = path.join(root, 'sentinel', 'egress.jsonl');
    for (let i = 1; i <= 3; i++) appendChained(f, 'test', { i });
    const before = fs.readFileSync(f, 'utf8');
    tear(f, kind === 'plain' ? '{"seq":4,"ts":"2026' : before.split('\n')[0].slice(0, 25));
    const torn = readChain(f);
    expect(torn.ok).toBe(true);
    expect(torn.torn).toBe(true);
    expect(torn.entries.map(e => e.seq)).toEqual([1, 2, 3]);
    appendChained(f, 'test', { i: 4 });
    const after = readChain(f);
    expect(after.ok).toBe(true);
    expect(after.torn).toBe(false);
    expect(after.entries.map(e => e.seq)).toEqual([1, 2, 3, 4]);
  });

  it('a real edit in the middle of the log still reads as tampering', () => {
    const f = path.join(root, 'sentinel', 'egress.jsonl');
    for (let i = 1; i <= 3; i++) appendChained(f, 'test', { i });
    if (kind === 'plain') {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      lines[1] = lines[1].replace('"i":2', '"i":9');
      fs.writeFileSync(f, lines.join('\n'));
    } else {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      lines.splice(1, 1); // a sealed line cannot be edited unnoticed; deleting one must still break the chain
      fs.writeFileSync(f, lines.join('\n'));
    }
    const r = readChain(f);
    expect(r.ok).toBe(false);
  });
});

describe('temporary files left by a process that died mid-write', () => {
  it('are removed when they belong to a dead process, and kept while their writer is alive', () => {
    const root = vault('plain');
    const ctx = path.join(root, 'context');
    fs.mkdirSync(ctx, { recursive: true });
    writeText(path.join(ctx, 'a.md'), 'kept');
    // A pid that cannot be running: above the largest pid the kernel hands out.
    const dead = path.join(ctx, 'a.md.tmp-99999999-0a0b0c0d');
    const live = path.join(ctx, 'a.md.tmp-' + process.pid + '-0e0f1011');
    fs.writeFileSync(dead, 'half');
    fs.writeFileSync(live, 'in progress');
    const removed = sweepStaleTemp(root);
    expect(removed).toBe(1);
    expect(fs.existsSync(dead)).toBe(false);
    expect(fs.existsSync(live)).toBe(true);
    expect(readText(path.join(ctx, 'a.md'))).toBe('kept');
    forgetRoot(root);
  });
});

describe('one server per vault', () => {
  it('a second server on the same vault is refused while the first is running and answering', async () => {
    const { acquireServeLock, AlreadyServing, LOCK_NAME } = await import('../src/serve-lock.js');
    const { spawn } = await import('node:child_process');
    const root = tmp('lock');
    // Another live process holds the lock (a child that sleeps), and Shrugbit answers on its port.
    const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' });
    try {
      fs.writeFileSync(path.join(root, LOCK_NAME), JSON.stringify({ pid: other.pid, port: 3999, started: 'x' }));
      await expect(acquireServeLock(root, 4001, async () => true)).rejects.toBeInstanceOf(AlreadyServing);
      // The same live process number, but nothing answers as Shrugbit: the number was reused by something else. Taken over,
      // once the lock is older than a server's start (2026-10-27: a young lock is believed, see tests/serve-lock-race.test.ts).
      const old = (Date.now() - 120_000) / 1000;
      fs.utimesSync(path.join(root, LOCK_NAME), old, old);
      const release = await acquireServeLock(root, 4001, async () => false);
      expect(JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')).pid).toBe(process.pid);
      release();
      expect(fs.existsSync(path.join(root, LOCK_NAME))).toBe(false);
    } finally { other.kill('SIGKILL'); }
  });

  it('a lock left by a process that is gone is taken over', async () => {
    const { acquireServeLock, LOCK_NAME } = await import('../src/serve-lock.js');
    const root = tmp('stale');
    fs.writeFileSync(path.join(root, LOCK_NAME), JSON.stringify({ pid: 99999999, port: 3999, started: 'x' }));
    const release = await acquireServeLock(root, 4002, async () => true);
    expect(JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')).port).toBe(4002);
    release();
  });

  it('a damaged lock file is treated as stale, not as a reason to refuse forever', async () => {
    const { acquireServeLock, LOCK_NAME } = await import('../src/serve-lock.js');
    const root = tmp('damaged');
    fs.writeFileSync(path.join(root, LOCK_NAME), '{"pid": 12');
    const release = await acquireServeLock(root, 4003, async () => true);
    expect(JSON.parse(fs.readFileSync(path.join(root, LOCK_NAME), 'utf8')).pid).toBe(process.pid);
    release();
  });
});

describe('whole-or-nothing writes', () => {
  it('an exclusive write refuses an existing name and leaves no temporary file behind', () => {
    const root = vault('plain');
    const f = path.join(root, 'slices', 'g1', 'v', '000001.md');
    writeText(f, 'first', { exclusive: true });
    expect(() => writeText(f, 'second', { exclusive: true })).toThrow(/EEXIST/);
    expect(readText(f)).toBe('first');
    expect(fs.readdirSync(path.dirname(f)).filter(n => n.includes('.tmp-'))).toEqual([]);
  });
});
