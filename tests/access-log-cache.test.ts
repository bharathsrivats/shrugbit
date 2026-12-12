// A8 fix: the access log is kept in memory between
// reads and only the lines appended since are opened and parsed (src/connect/access-log-cache.ts). A kept copy of a privacy record must never give an answer a fresh read would not,
// so this is a differential test: random sequences of everything that changes the log (appends one at a time and in batches, a
// write cut off half way, a garbled line, a whole-log restore that is shorter, longer or the same length, an emptied log, a line
// written by something that is not Shrugbit, encryption turned on and off, the vault locked and unlocked, a connection revoked,
// an area closed and opened for a connection), and after every step what readAccess returns, at several limits, must be byte for
// byte what the old reader (tests/helpers/ref-access-log.ts, the code before this change) returns from the same file. While the
// vault is locked both must refuse. Fixed seeds; each test builds its own vault.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendAccess, readAccess } from '../src/connect/ledger.js';
import { addItem } from '../src/context/vault.js';
import { ensureHome } from '../src/home.js';
import { decryptVault, encryptVault, lock, unlock, vaultStatus, writeLines, appendLines } from '../src/secure/vault-fs.js';
import { createGrant, revokeGrant, updateGrantScope } from '../src/connect/grants.js';
import { refReadAccess } from './helpers/ref-access-log.js';
import { accessSince } from '../src/connect/access-since.js';
import { isRehearsal } from '../src/connect/owner-rehearsal.js';

function rng(seed: number) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (n: number) => Math.floor(next() * n) };
}

const LIMITS = [0, 1, 3, -2, 200, 5000, Number.MAX_SAFE_INTEGER];

function vault(tag: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-accesslog-${tag}-`));
  addItem({ kind: 'note', text: 'A simulated note for the access log test.', share: 'personal', now: '2026-09-01T09:00:00.000Z' }, root);
  return root;
}

/** Both readers on the same file: the same entries, or both refusing with the same kind of error. */
function same(root: string, step: string): void {
  for (const limit of LIMITS) {
    let want: string, got: string;
    try { want = JSON.stringify(refReadAccess(root, limit)); } catch (e) { want = `throws ${(e as Error).name}: ${(e as Error).message}`; }
    try { got = JSON.stringify(readAccess(root, limit)); } catch (e) { got = `throws ${(e as Error).name}: ${(e as Error).message}`; }
    expect(got, `after ${step}, limit ${limit}`).toBe(want);
  }
  // The counts the pages make (access-since.ts), as the old reader would give them.
  for (const since of [0, Date.UTC(2026, 10, 1, 12)]) {
    let want: string, got: string;
    try { want = JSON.stringify(refReadAccess(root, Number.MAX_SAFE_INTEGER).filter(e => !isRehearsal(e) && new Date(e.ts).getTime() >= since)); } catch (e) { want = `throws ${(e as Error).name}: ${(e as Error).message}`; }
    try { got = JSON.stringify(accessSince(root, since)); } catch (e) { got = `throws ${(e as Error).name}: ${(e as Error).message}`; }
    expect(got, `after ${step}, accessSince ${since}`).toBe(want);
  }
}

const entry = (i: number) => ({ grantId: `g_${String(i % 7).padStart(12, '0')}`, vendor: `Example App ${i % 5}`, surface: 'mcp-http' as const, action: i % 3 ? 'search' : 'fetch', ids: [`n_${i}`], bytes: i, outcome: (i % 11 ? 'ok' : 'denied') as 'ok' | 'denied', ts: new Date(Date.UTC(2026, 10, 1) + i * 60_000).toISOString() });

function run(seed: number, encrypted: boolean): void {
  const root = vault(`s${seed}`);
  try {
    let recovery: string | null = encrypted ? encryptVault(root, { keychain: false }).recoveryKey : null;
    const log = ensureHome(root).accessLog;
    const r = rng(seed);
    const grant = createGrant({ vendor: 'Example App', kinds: ['note'], shares: ['personal'], silos: ['work', 'style'], mode: 'read', now: new Date('2026-09-01T09:00:00Z') }, root).grant;
    let i = 0;
    let revoked = false;
    const seen = new Set<string>();
    same(root, 'start');
    for (let step = 0; step < 120; step++) {
      const vs = vaultStatus(root);
      const open = !vs.encrypted || vs.unlocked;
      const k = r.int(14);
      let what = '';
      if (k <= 3 && open) { appendAccess(entry(i++), root); what = 'one append'; }
      else if (k === 4 && open) { appendLines(log, Array.from({ length: 1 + r.int(5) }, () => JSON.stringify(entry(i++)))); what = 'a batch'; }
      else if (k === 5) { fs.appendFileSync(log, '{"ts":"2026-11-0'); what = 'a write cut off half way'; }
      else if (k === 6) { fs.appendFileSync(log, 'not a log line at all\n'); what = 'a line not written by Shrugbit'; }
      else if (k === 7 && open) {
        // A restore: the log replaced whole, shorter, longer or the same length as now.
        const n = [0, 2, i, i + 3][r.int(4)];
        writeLines(log, Array.from({ length: n }, (_, j) => JSON.stringify(entry(1000 + seed + j))));
        what = `a restore of ${n} lines`;
      } else if (k === 8 && fs.existsSync(log)) {
        // The same length, other bytes: a line's characters changed in place (the kept text must not be trusted on length alone).
        const raw = fs.readFileSync(log, 'utf8');
        const at = raw.indexOf('Example App');
        if (at >= 0) { fs.writeFileSync(log, raw.slice(0, at) + 'Sample Ap  ' + raw.slice(at + 11)); what = 'changed in place, same length'; }
      } else if (k === 9 && encrypted && open && vs.encrypted) { lock(root); what = 'locked'; }
      else if (k === 10 && encrypted && vs.encrypted && !vs.unlocked && recovery) { expect(unlock(root, recovery)).toBe(true); what = 'unlocked'; }
      else if (k === 11 && open && !revoked) { updateGrantScope(grant.id, { silos: r.int(2) ? ['work'] : ['work', 'style'] }, root); appendAccess({ ...entry(i++), action: 'area removed: Style for Example App', surface: 'export' }, root); what = 'an area closed or opened'; }
      else if (k === 12 && open && step > 60 && !revoked) { revokeGrant(grant.id, root); revoked = true; appendAccess({ ...entry(i++), action: 'revoke', surface: 'export' }, root); what = 'a connection revoked'; }
      else if (k === 13 && encrypted && open) {
        if (vs.encrypted) { decryptVault(root, {}); recovery = null; what = 'encryption off'; } else { recovery = encryptVault(root, { keychain: false }).recoveryKey; what = 'encryption on'; }
      } else if (open && fs.existsSync(log) && r.int(4) === 0) { fs.writeFileSync(log, ''); what = 'emptied'; }
      if (what) seen.add(what.replace(/ of \d+ lines/, ''));
      if (what) same(root, `step ${step}: ${what}`);
      // Read twice: the second read comes from the kept copy.
      if (what) same(root, `step ${step}: ${what} (again)`);
    }
    // The sequence really did what it is meant to test.
    const must = ['one append', 'a batch', 'a write cut off half way', 'a line not written by Shrugbit', 'a restore', ...(encrypted ? ['locked', 'unlocked'] : ['changed in place, same length'])];
    expect(must.filter(m => !seen.has(m)), `seen: ${[...seen].join(', ')}`).toEqual([]);
  } finally {
    try { lock(root); } catch { /* plain */ }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe('the access log read from its kept copy is what a fresh read says', () => {
  for (const seed of [1, 2, 3]) it(`encrypted vault, seed ${seed}: 120 random changes, every read the same as the old reader`, () => run(seed, true), 120_000);
  for (const seed of [4, 5]) it(`plain vault, seed ${seed}: 120 random changes, every read the same as the old reader`, () => run(seed, false), 120_000);

  it('a locked vault refuses at once, though the log was just read and kept', () => {
    const root = vault('lock');
    try {
      const { recoveryKey } = encryptVault(root, { keychain: false });
      for (let i = 0; i < 30; i++) appendAccess(entry(i), root);
      expect(readAccess(root, 100).length).toBe(30);
      lock(root);
      expect(() => readAccess(root, 100)).toThrow(/locked/i);
      expect(() => refReadAccess(root, 100)).toThrow(/locked/i);
      // A line added on disk while locked (another Shrugbit process can append nothing it cannot seal; this is a stray line): still refused.
      fs.appendFileSync(ensureHome(root).accessLog, 'stray\n');
      expect(() => readAccess(root, 100)).toThrow(/locked/i);
      expect(unlock(root, recoveryKey)).toBe(true);
      expect(JSON.stringify(readAccess(root, 100))).toBe(JSON.stringify(refReadAccess(root, 100)));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }, 60_000);

  it('a log that does not exist yet reads as empty, locked or not, as it always did; once written, a locked vault refuses', () => {
    const root = vault('missing');
    try {
      const { recoveryKey } = encryptVault(root, { keychain: false });
      const log = ensureHome(root).accessLog;
      fs.rmSync(log, { force: true });
      same(root, 'no log, unlocked');
      lock(root);
      same(root, 'no log, locked');
      expect(readAccess(root, 10)).toEqual([]);
      expect(unlock(root, recoveryKey)).toBe(true);
      appendAccess(entry(1), root);
      same(root, 'one line');
      lock(root);
      same(root, 'one line, locked');
      expect(() => readAccess(root, 10)).toThrow(/locked/i);
      fs.rmSync(log, { force: true });
      same(root, 'log removed while locked');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }, 60_000);

  it('a caller that changes what it was given cannot change what the next caller reads', () => {
    const root = vault('mutate');
    try {
      for (let i = 0; i < 5; i++) appendAccess(entry(i), root);
      const a = readAccess(root, 10);
      a[0].vendor = 'changed'; a[0].ids.push('n_extra'); a.pop();
      // A field nested deeper than ids (a line written by a later version): changed by a caller, never in what is kept.
      fs.appendFileSync(ensureHome(root).accessLog, JSON.stringify({ ...entry(9), extra: { deep: [1, { x: 2 }] } }) + '\n');
      const b = readAccess(root, 10) as unknown as Array<{ extra?: { deep: Array<unknown> } }>;
      b[0].extra!.deep.push('changed'); (b[0].extra!.deep[1] as { x: number }).x = 99;
      expect(JSON.stringify(readAccess(root, 10))).toBe(JSON.stringify(refReadAccess(root, 10)));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }, 60_000);

  it('a line holding a "__proto__" key reads as the old reader reads it', () => {
    const root = vault('proto');
    try {
      appendAccess(entry(1), root);
      fs.appendFileSync(ensureHome(root).accessLog, '{"ts":"2026-11-01T00:00:00.000Z","vendor":"x","ids":[],"__proto__":{"polluted":1}}\n');
      same(root, 'proto line');
      same(root, 'proto line (again)');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }, 60_000);

  it('two vaults in one process never read each other\'s log', () => {
    const a = vault('two-a'), b = vault('two-b');
    try {
      appendAccess({ ...entry(1), vendor: 'Only in A' }, a);
      appendAccess({ ...entry(2), vendor: 'Only in B' }, b);
      for (let n = 0; n < 2; n++) {
        expect(readAccess(a, 10).map(e => e.vendor)).toEqual(['Only in A']);
        expect(readAccess(b, 10).map(e => e.vendor)).toEqual(['Only in B']);
      }
    } finally { fs.rmSync(a, { recursive: true, force: true }); fs.rmSync(b, { recursive: true, force: true }); }
  }, 60_000);
});
