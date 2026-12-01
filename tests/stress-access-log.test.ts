// The access log's write cost must not grow with the log (2026-10-27, scripts/stress/). Each append used to open the log
// once to see whether it ended cleanly and once more to append; an on-access antivirus reads a file again on the first
// open after it changed, so on a Mac with such a scanner an append cost 1.2 ms on an empty log and 5 ms from about 100 KB on,
// about 9 ms of the scanner's CPU each time (scripts/stress/scan-attribution.ts). Logs now stay open between appends.
// The cost itself depends on the machine's scanner, so the first test checks what causes it, deterministically: once a
// log is open, an append opens nothing. The others check what keeping a log open could break: a log replaced, deleted or
// made read-only under a running process must still be written correctly, or refuse.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendLine, closeLogHandles, encryptVault, forgetRoot, openLogHandles, readLines, registerRoot } from '../src/secure/vault-fs.js';
import { appendAccess, readAccess } from '../src/connect/ledger.js';
import { appendChained, readChain } from '../src/sentinel/chain.js';
import * as chainModule from '../src/sentinel/chain.js';
import { sqliteSnapshot } from '../src/understand/store.js';

const tmp = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-stress-log-${tag}-`));
const entry = (id: string) => ({ grantId: 'g_0123456789ab', vendor: 'App', surface: 'mcp-http' as const, action: 'search', ids: [id], bytes: 10, outcome: 'ok' as const });

describe.each(['plain', 'sealed'] as const)('the access log, written many times (%s vault)', kind => {
  let root: string;
  beforeEach(() => {
    root = tmp(kind);
    registerRoot(root);
    if (kind === 'sealed') encryptVault(root, { keychain: false, passphrase: 'correct horse battery', snapshot: sqliteSnapshot });
  });
  afterEach(() => { vi.restoreAllMocks(); forgetRoot(root); fs.rmSync(root, { recursive: true, force: true }); });

  it('once the log is open, appending a line opens no file: an on-access scanner has nothing to read again', () => {
    const log = path.join(root, 'access-log.jsonl');
    appendAccess(entry('first'), root);
    const touched: string[] = [];
    const watch = (name: 'openSync' | 'appendFileSync' | 'readFileSync' | 'writeFileSync') => {
      const real = fs[name] as (...a: unknown[]) => unknown;
      vi.spyOn(fs, name).mockImplementation(((...a: unknown[]) => { if (typeof a[0] === 'string' && path.resolve(a[0]) === log) touched.push(name); return real.apply(fs, a); }) as never);
    };
    for (const n of ['openSync', 'appendFileSync', 'readFileSync', 'writeFileSync'] as const) watch(n);
    for (let i = 0; i < 50; i++) appendAccess(entry(`n${i}`), root);
    vi.restoreAllMocks();
    expect(touched, 'files opened by 50 appends to a log already open').toEqual([]);
    expect(readAccess(root, 1000).map(e => e.ids[0]).reverse()).toEqual(['first', ...Array.from({ length: 50 }, (_, i) => `n${i}`)]);
  });

  it('a log replaced under the running process (a restore, encryption turned on or off) gets the next line, not the old file', () => {
    const f = path.join(root, 'ledger.jsonl');
    appendLine(f, JSON.stringify({ n: 1 }));
    const before = fs.readFileSync(f);
    const aside = `${f}.replacement`;
    fs.writeFileSync(aside, before, { mode: 0o600 });
    fs.renameSync(aside, f); // a new file at the same path, as an atomic rewrite leaves it
    appendLine(f, JSON.stringify({ n: 2 }));
    expect(readLines(f).map(l => JSON.parse(l).n)).toEqual([1, 2]);
  });

  it('a log deleted under the running process is made again with the next line', () => {
    const f = path.join(root, 'ledger.jsonl');
    appendLine(f, JSON.stringify({ n: 1 }));
    fs.rmSync(f);
    appendLine(f, JSON.stringify({ n: 2 }));
    expect(readLines(f).map(l => JSON.parse(l).n)).toEqual([2]);
  });

  it('a log made read-only after it was opened refuses the next line (a read that cannot be logged is not served), and takes it again once writable', () => {
    appendAccess(entry('before'), root);
    const log = path.join(root, 'access-log.jsonl');
    const size = fs.statSync(log).size;
    fs.chmodSync(log, 0o444);
    try {
      expect(() => appendAccess(entry('while-read-only'), root)).toThrow();
      expect(fs.statSync(log).size).toBe(size);
    } finally { fs.chmodSync(log, 0o600); }
    appendAccess(entry('after'), root);
    expect(readAccess(root, 100).map(e => e.ids[0]).reverse()).toEqual(['before', 'after']);
  });

  it('a line cut off by a crash, written through another handle, is still ended before the next line', () => {
    const f = path.join(root, 'sentinel', 'egress.jsonl');
    for (let i = 1; i <= 3; i++) appendChained(f, 'test', { i });
    fs.appendFileSync(f, kind === 'plain' ? '{"seq":4,"ts":"2026' : fs.readFileSync(f, 'utf8').split('\n')[0].slice(0, 25));
    appendChained(f, 'test', { i: 4 });
    const c = readChain(f);
    expect(c.ok).toBe(true);
    expect(c.entries.map(e => e.seq)).toEqual([1, 2, 3, 4]);
  });
});

describe('the tamper-evident log\'s lock', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it('is released without reading back the lock file it just made (an on-access scanner reads every new file opened)', () => {
    const dir = tmp('lock');
    const f = path.join(dir, 'sentinel', 'egress.jsonl');
    try {
      appendChained(f, 'test', { i: 0 });
      const reads: string[] = [];
      const real = fs.readFileSync;
      vi.spyOn(fs, 'readFileSync').mockImplementation(((...a: unknown[]) => { if (typeof a[0] === 'string' && a[0].endsWith('.lock')) reads.push(a[0]); return (real as (...x: unknown[]) => unknown).apply(fs, a); }) as never);
      for (let i = 1; i <= 30; i++) appendChained(f, 'test', { i });
      vi.restoreAllMocks();
      expect(reads, 'lock files read back by 30 appends').toEqual([]);
      const c = readChain(f);
      expect(c.ok).toBe(true);
      expect(c.entries.map(e => e.seq)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
      expect(fs.existsSync(`${f}.lock`), 'the lock is gone after each append').toBe(false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('a lock another process put in its place is left alone at release', () => {
    const dir = tmp('lock-other');
    const f = path.join(dir, 'egress.jsonl');
    try {
      // While this process holds the lock, it is replaced by another holder's (another file at the same name, with the same
      // words in it as a copy would have): releasing must not remove it.
      // The lock is told apart from a replacement by its file number. A file system may hand a number freed a moment ago to the
      // next file made (ext4 on Linux does, at once; APFS does not), so a replacement made after the old file is gone could
      // carry the old number and look like the lock. The old file is therefore kept alive under a second name for the swap, as
      // it is in the real case, where the other holder's file was made while the lock still existed: its number is then
      // different on every file system.
      const other = `${process.pid}:copied-mark`;
      const spare = `${f}.lock.spare`;
      let swapped = false;
      chainModule.withFileLock(`${f}.lock`, () => { fs.linkSync(`${f}.lock`, spare); fs.rmSync(`${f}.lock`); fs.writeFileSync(`${f}.lock`, other); swapped = true; });
      expect(swapped).toBe(true);
      expect(fs.statSync(`${f}.lock`).ino).not.toBe(fs.statSync(spare).ino);
      expect(fs.readFileSync(`${f}.lock`, 'utf8')).toBe(other);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('logs kept open stay few', () => {
  it('a process that writes to many logs keeps at most 16 open, and forgetting a vault closes its own', () => {
    const roots = Array.from({ length: 3 }, (_, i) => tmp(`many${i}`));
    try {
      closeLogHandles();
      for (const r of roots) { registerRoot(r); for (let i = 0; i < 15; i++) appendLine(path.join(r, `log-${i}.jsonl`), '{}'); }
      expect(openLogHandles()).toBeLessThanOrEqual(16);
      // Every line is there, whichever handles were closed on the way.
      for (const r of roots) for (let i = 0; i < 15; i++) expect(readLines(path.join(r, `log-${i}.jsonl`))).toEqual(['{}']);
      const open = openLogHandles();
      forgetRoot(roots[2]);
      expect(openLogHandles()).toBeLessThan(open);
    } finally { for (const r of roots) { forgetRoot(r); fs.rmSync(r, { recursive: true, force: true }); } }
  });
});
